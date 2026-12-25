import {
	formatQuarterLabel,
	getCapPeriodKey,
	makeCapOverrideKey,
	makeRotationActivationKey,
	makeScopedCapOverrideKey,
	type ActivationConfirmation,
	type BonusEligibility,
	type CapGroup,
	type CompiledCatalog,
	type CreditCard,
	type Merchant,
	type PaymentMethod,
	type PurchaseChannel,
	type RewardRule,
	type RotationCategory,
	type RotationPeriod,
	type RotationalSchedule
} from '$lib/schemas/index.js';
import {
	buildCatalogIndexes,
	dedupeStrings,
	formatNetworkList,
	formatPaymentMethodList,
	formatPctCompact,
	formatShortIsoDate,
	formatUsdCompact,
	getCategoryAncestors,
	resolveActiveUserSelections,
	resolveCardCpp,
	roundTo
} from './helpers.js';
import type {
	AppliedRuleComponent,
	CardEvaluation,
	CatalogIndexes,
	ConditionalPotentialSummary,
	ConditionalRequirement,
	EvaluationContext,
	EvaluationResult
} from './types.js';

interface MatchableRuleSpec {
	categoryIds?: string[];
	merchantIds?: string[];
	excludeMerchantIds?: string[];
	excludeCategoryIds?: string[];
	channels?: PurchaseChannel[];
	paymentMethods?: PaymentMethod[];
	usOnly?: boolean;
}

interface CandidateRule {
	source: 'static_rule' | 'rotating_rule';
	ruleId: string;
	label: string;
	rate: number;
	additiveBonusDelta: number;
	stackableWithIds?: string[];
	stackableWithStaticRules?: boolean;
	scheduleId?: string;
	periodId?: string;
	activationUrl?: string;
	eligibility: BonusEligibility;
	isConditional: boolean;
	activationState?: ActivationConfirmation;
	postDeadlineCaveat?: boolean;
	activationDeadline?: string;
	requirementLabel?: string;
	capGroup?: CapGroup;
	priority: number;
	caveats: string[];
}

interface ResolutionOutcome {
	components: AppliedRuleComponent[];
	nominalRate: number;
	effectiveRate: number;
	isStacked: boolean;
	assumptions: string[];
	warnings: string[];
	appliedCandidates: CandidateRule[];
}

const TIPPABLE_PAYMENT_METHODS: PaymentMethod[] = ['apple_pay', 'google_pay', 'paypal'];

function getEffectiveCategoryAncestors(
	categoryId: string,
	indexes: CatalogIndexes
): Set<string> {
	return indexes.categoryAncestorsById.get(categoryId) ?? getCategoryAncestors(categoryId, indexes.categoryById);
}

function doesMatchWithoutPaymentMethod(
	spec: MatchableRuleSpec,
	effectiveCategoryAncestors: Set<string>,
	excludedByOverride: Set<string>,
	merchant: Merchant | undefined,
	channel: PurchaseChannel,
	isForeignTransaction: boolean
): boolean {
	// 1. Exclusions always enforced
	if (spec.excludeMerchantIds?.length && merchant && spec.excludeMerchantIds.includes(merchant.id)) {
		return false;
	}
	if (spec.excludeCategoryIds?.length) {
		for (const exCat of spec.excludeCategoryIds) {
			if (effectiveCategoryAncestors.has(exCat)) {
				return false;
			}
		}
	}

	// 2. Domestic restriction
	if (spec.usOnly && isForeignTransaction) {
		return false;
	}

	// 3. Purchase channel dimension (omitted = unrestricted)
	if (spec.channels?.length && !spec.channels.includes(channel)) {
		return false;
	}

	// 4. Category / Merchant dimension (both omitted = unrestricted)
	const hasCat = Boolean(spec.categoryIds?.length);
	const hasMer = Boolean(spec.merchantIds?.length);
	if (hasCat || hasMer) {
		const catHit =
			hasCat &&
			spec.categoryIds!.some(
				(cid) => effectiveCategoryAncestors.has(cid) && !excludedByOverride.has(cid)
			);
		const merHit = hasMer && Boolean(merchant && spec.merchantIds!.includes(merchant.id));
		if (!catHit && !merHit) {
			return false;
		}
	}

	return true;
}

function doesRuleMatch(
	spec: MatchableRuleSpec,
	effectiveCategoryAncestors: Set<string>,
	excludedByOverride: Set<string>,
	merchant: Merchant | undefined,
	channel: PurchaseChannel,
	paymentMethod: PaymentMethod,
	isForeignTransaction: boolean
): boolean {
	if (
		!doesMatchWithoutPaymentMethod(
			spec,
			effectiveCategoryAncestors,
			excludedByOverride,
			merchant,
			channel,
			isForeignTransaction
		)
	) {
		return false;
	}

	// 5. Payment method dimension (omitted = unrestricted)
	if (spec.paymentMethods?.length) {
		if (paymentMethod === 'any') {
			return spec.paymentMethods.includes('any');
		}
		if (!spec.paymentMethods.includes(paymentMethod)) {
			return false;
		}
	}

	return true;
}

function readCapUsed(
	cardId: string,
	capGroup: CapGroup,
	referenceDate: string,
	ephemeralCapUsedByGroup: Record<string, number>
): number {
	const periodKey = getCapPeriodKey(capGroup.period, referenceDate);
	const unscopedKey = makeCapOverrideKey(cardId, capGroup.id);

	if (periodKey) {
		const scopedKey = makeScopedCapOverrideKey(cardId, capGroup.id, periodKey);
		const scopedRaw = ephemeralCapUsedByGroup[scopedKey];
		if (typeof scopedRaw === 'number' && Number.isFinite(scopedRaw) && scopedRaw > 0) {
			return scopedRaw;
		}
		// If a period-scoped override exists for a DIFFERENT calendar period, treat it as expired
		const scopedPrefix = `${unscopedKey}:`;
		for (const key of Object.keys(ephemeralCapUsedByGroup)) {
			if (key.startsWith(scopedPrefix)) {
				return 0;
			}
		}
	}

	const raw = ephemeralCapUsedByGroup[unscopedKey];
	if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
		return 0;
	}
	return raw;
}

function canStackTogether(a: CandidateRule, b: CandidateRule): boolean {
	if (a.ruleId === b.ruleId) return false;
	if (a.source === 'rotating_rule' && b.source === 'rotating_rule') {
		return false;
	}
	if (a.source === 'rotating_rule' && b.source === 'static_rule') {
		return canStackTogether(b, a);
	}
	if (a.source === 'static_rule' && b.source === 'rotating_rule') {
		if (!b.stackableWithStaticRules) return false;
		const allow = a.stackableWithIds ?? [];
		return (
			allow.includes('*') ||
			allow.includes(b.ruleId) ||
			(b.scheduleId !== undefined && allow.includes(b.scheduleId))
		);
	}
	// Both are static rules
	const allowA = a.stackableWithIds ?? [];
	const allowB = b.stackableWithIds ?? [];
	const aAllowsB = allowA.includes('*') || allowA.includes(b.ruleId);
	const bAllowsA = allowB.includes('*') || allowB.includes(a.ruleId);
	return aAllowsB && bAllowsA;
}

function buildCapAssumptionText(capGroup: CapGroup, capUsed: number, remainingCap: number): string {
	if (capUsed <= 0) {
		return capGroup.assumptionDisclosure;
	}
	if (remainingCap <= 0) {
		return `${capGroup.label} exhausted (${formatUsdCompact(capUsed)} used)`;
	}
	return `Adjusted cap: ${formatUsdCompact(remainingCap)} remaining of ${formatUsdCompact(capGroup.amountUsd)} (${capGroup.label})`;
}

function evaluateSingleHighestOnly(
	card: CreditCard,
	candidates: CandidateRule[],
	context: EvaluationContext
): ResolutionOutcome {
	const itemCostUsd = context.itemCostUsd;

	let best: ResolutionOutcome = {
		components: [
			{
				source: 'base',
				ruleId: 'base',
				label: 'Base Earn Rate',
				rateContribution: card.baseRate,
				eligibility: 'unconditional'
			}
		],
		nominalRate: card.baseRate,
		effectiveRate: card.baseRate,
		isStacked: false,
		assumptions: [],
		warnings: [],
		appliedCandidates: []
	};

	const exhaustedCapWarnings: string[] = [];

	for (const cand of candidates) {
		const assumptions: string[] = [];
		const warnings: string[] = [...cand.caveats];

		let nominalRate = cand.rate;
		let effectiveRate = cand.rate;
		let capUsedUsd: number | undefined;
		let bonusedSpendUsd: number | undefined;
		let overflowSpendUsd: number | undefined;
		let capExhausted = false;

		if (cand.capGroup) {
			capUsedUsd = readCapUsed(
				card.id,
				cand.capGroup,
				context.referenceDate,
				context.ephemeralCapUsedByGroup
			);
			const remainingCap = Math.max(0, cand.capGroup.amountUsd - capUsedUsd);

			if (remainingCap <= 0) {
				capExhausted = true;
				nominalRate = cand.capGroup.postCapRate;
				effectiveRate = cand.capGroup.postCapRate;
				exhaustedCapWarnings.push(
					`${cand.capGroup.label} exhausted — earning ${cand.capGroup.postCapRate}x post-cap rate`
				);
				assumptions.push(buildCapAssumptionText(cand.capGroup, capUsedUsd, remainingCap));
				if (itemCostUsd !== undefined) {
					bonusedSpendUsd = 0;
					overflowSpendUsd = itemCostUsd;
				}
			} else if (itemCostUsd === undefined) {
				nominalRate = cand.rate;
				effectiveRate = cand.rate;
				assumptions.push(buildCapAssumptionText(cand.capGroup, capUsedUsd, remainingCap));
			} else {
				bonusedSpendUsd = Math.min(itemCostUsd, remainingCap);
				overflowSpendUsd = Math.max(0, itemCostUsd - bonusedSpendUsd);
				nominalRate = cand.rate;
				effectiveRate =
					itemCostUsd > 0
						? (bonusedSpendUsd * cand.rate + overflowSpendUsd * cand.capGroup.postCapRate) /
							itemCostUsd
						: cand.rate;
				assumptions.push(buildCapAssumptionText(cand.capGroup, capUsedUsd, remainingCap));
				if (overflowSpendUsd > 0) {
					warnings.push(
						`${formatUsdCompact(overflowSpendUsd)} exceeds ${cand.capGroup.label} and earns ${cand.capGroup.postCapRate}x`
					);
				}
			}
		} else if (itemCostUsd !== undefined) {
			bonusedSpendUsd = itemCostUsd;
			overflowSpendUsd = 0;
		}

		// Skip cap-exhausted rule if base rate is equal or higher (surface the exhausted warning cleanly)
		if (capExhausted && effectiveRate <= card.baseRate) {
			continue;
		}

		const currentBestCand = best.appliedCandidates[0];
		const isBetter =
			effectiveRate > best.effectiveRate + 1e-9 ||
			(Math.abs(effectiveRate - best.effectiveRate) <= 1e-9 &&
				(nominalRate > best.nominalRate + 1e-9 ||
					(Math.abs(nominalRate - best.nominalRate) <= 1e-9 &&
						currentBestCand !== undefined &&
						((!cand.isConditional && currentBestCand.isConditional) ||
							(cand.isConditional === currentBestCand.isConditional &&
								cand.priority > currentBestCand.priority)))));

		if (isBetter) {
			const component: AppliedRuleComponent = {
				source: cand.source,
				ruleId: cand.ruleId,
				label: cand.label,
				rateContribution: cand.capGroup && capExhausted ? cand.capGroup.postCapRate : cand.rate,
				eligibility: cand.eligibility,
				...(cand.capGroup
					? {
							capGroupId: cand.capGroup.id,
							capGroupLabel: cand.capGroup.label,
							capPeriod: cand.capGroup.period,
							capLimitUsd: cand.capGroup.amountUsd,
							capUsedUsd,
							bonusedSpendUsd,
							overflowSpendUsd
						}
					: itemCostUsd !== undefined
						? { bonusedSpendUsd, overflowSpendUsd }
						: {})
			};
			best = {
				components: [component],
				nominalRate,
				effectiveRate,
				isStacked: false,
				assumptions,
				warnings,
				appliedCandidates: [cand]
			};
		}
	}

	if (best.appliedCandidates.length === 0 && exhaustedCapWarnings.length > 0) {
		best.warnings = dedupeStrings([...best.warnings, ...exhaustedCapWarnings]);
	}

	return best;
}

function evaluateAdditiveSubset(
	card: CreditCard,
	subset: CandidateRule[],
	context: EvaluationContext
): ResolutionOutcome {
	const itemCostUsd = context.itemCostUsd;
	const components: AppliedRuleComponent[] = [
		{
			source: 'base',
			ruleId: 'base',
			label: 'Base Earn Rate',
			rateContribution: card.baseRate,
			eligibility: 'unconditional',
			...(itemCostUsd !== undefined ? { bonusedSpendUsd: itemCostUsd, overflowSpendUsd: 0 } : {})
		}
	];

	const assumptions: string[] = [];
	const warnings: string[] = [];
	const appliedCandidates: CandidateRule[] = [];

	let nominalRate = card.baseRate;
	let effectiveRate = card.baseRate;
	let activeBonusRules = 0;

	// Track remaining cap per capGroupId in case two stacked rules share a cap group
	const remainingByCapGroup = new Map<string, number>();

	for (const cand of subset) {
		const delta = cand.additiveBonusDelta;
		if (delta <= 0) continue;

		if (cand.capGroup) {
			const capUsed = readCapUsed(
				card.id,
				cand.capGroup,
				context.referenceDate,
				context.ephemeralCapUsedByGroup
			);
			const remaining =
				remainingByCapGroup.get(cand.capGroup.id) ?? Math.max(0, cand.capGroup.amountUsd - capUsed);

			if (remaining <= 0) {
				warnings.push(`${cand.capGroup.label} exhausted — ${cand.label} bonus not applied`);
				assumptions.push(buildCapAssumptionText(cand.capGroup, capUsed, 0));
				continue;
			}

			if (itemCostUsd === undefined) {
				nominalRate += delta;
				effectiveRate += delta;
				activeBonusRules += 1;
				appliedCandidates.push(cand);
				assumptions.push(buildCapAssumptionText(cand.capGroup, capUsed, remaining));
				warnings.push(...cand.caveats);
				components.push({
					source: cand.source,
					ruleId: cand.ruleId,
					label: cand.label,
					rateContribution: delta,
					eligibility: cand.eligibility,
					capGroupId: cand.capGroup.id,
					capGroupLabel: cand.capGroup.label,
					capPeriod: cand.capGroup.period,
					capLimitUsd: cand.capGroup.amountUsd,
					capUsedUsd: capUsed
				});
			} else {
				const bonusedSpendUsd = Math.min(itemCostUsd, remaining);
				const overflowSpendUsd = Math.max(0, itemCostUsd - bonusedSpendUsd);
				remainingByCapGroup.set(cand.capGroup.id, Math.max(0, remaining - bonusedSpendUsd));

				const effectiveDelta = itemCostUsd > 0 ? (bonusedSpendUsd * delta) / itemCostUsd : delta;
				nominalRate += delta;
				effectiveRate += effectiveDelta;
				activeBonusRules += 1;
				appliedCandidates.push(cand);
				assumptions.push(buildCapAssumptionText(cand.capGroup, capUsed, remaining));
				warnings.push(...cand.caveats);
				if (overflowSpendUsd > 0) {
					warnings.push(
						`${formatUsdCompact(overflowSpendUsd)} exceeds ${cand.capGroup.label}; bonus delta applies to first ${formatUsdCompact(bonusedSpendUsd)}`
					);
				}
				components.push({
					source: cand.source,
					ruleId: cand.ruleId,
					label: cand.label,
					rateContribution: delta,
					eligibility: cand.eligibility,
					capGroupId: cand.capGroup.id,
					capGroupLabel: cand.capGroup.label,
					capPeriod: cand.capGroup.period,
					capLimitUsd: cand.capGroup.amountUsd,
					capUsedUsd: capUsed,
					bonusedSpendUsd,
					overflowSpendUsd
				});
			}
		} else {
			nominalRate += delta;
			effectiveRate += delta;
			activeBonusRules += 1;
			appliedCandidates.push(cand);
			warnings.push(...cand.caveats);
			components.push({
				source: cand.source,
				ruleId: cand.ruleId,
				label: cand.label,
				rateContribution: delta,
				eligibility: cand.eligibility,
				...(itemCostUsd !== undefined ? { bonusedSpendUsd: itemCostUsd, overflowSpendUsd: 0 } : {})
			});
		}
	}

	return {
		components,
		nominalRate,
		effectiveRate,
		isStacked: activeBonusRules >= 2,
		assumptions: dedupeStrings(assumptions),
		warnings: dedupeStrings(warnings),
		appliedCandidates
	};
}

function findStackableCliques(candidates: CandidateRule[]): CandidateRule[][] {
	const results: CandidateRule[][] = [];
	const current: CandidateRule[] = [];

	function backtrack(startIdx: number): void {
		if (current.length > 0) {
			results.push([...current]);
		}
		for (let i = startIdx; i < candidates.length; i++) {
			const cand = candidates[i];
			if (!cand) continue;
			if (current.every((existing) => canStackTogether(existing, cand))) {
				current.push(cand);
				backtrack(i + 1);
				current.pop();
			}
		}
	}

	backtrack(0);
	return results;
}

function resolveCandidates(
	card: CreditCard,
	candidates: CandidateRule[],
	context: EvaluationContext
): ResolutionOutcome {
	if (card.stackingMode === 'highest_only' || candidates.length === 0) {
		return evaluateSingleHighestOnly(card, candidates, context);
	}

	// For additive_over_base, compare best single standalone rule against all mutually stackable cliques
	let best = evaluateSingleHighestOnly(card, candidates, context);
	const cliques = findStackableCliques(candidates);

	for (const clique of cliques) {
		// Single-item subsets are only interesting if they match/beat best; multi-item cliques test stacking
		const outcome = evaluateAdditiveSubset(card, clique, context);
		const isBetter =
			outcome.effectiveRate > best.effectiveRate + 1e-9 ||
			(Math.abs(outcome.effectiveRate - best.effectiveRate) <= 1e-9 &&
				outcome.nominalRate > best.nominalRate + 1e-9) ||
			(Math.abs(outcome.effectiveRate - best.effectiveRate) <= 1e-9 &&
				Math.abs(outcome.nominalRate - best.nominalRate) <= 1e-9 &&
				outcome.isStacked &&
				!best.isStacked);
		if (isBetter) {
			best = outcome;
		}
	}

	return best;
}

function buildStaticCandidate(
	card: CreditCard,
	rule: RewardRule,
	capGroupById: Map<string, CapGroup>,
	context: EvaluationContext,
	activeChoiceRuleIds: Set<string>,
	activeQuarterId?: string
): CandidateRule {
	let isConditional = false;
	let requirementLabel: string | undefined;

	switch (rule.eligibility) {
		case 'unconditional':
			isConditional = false;
			break;
		case 'requires_issuer_portal':
			isConditional = context.channel !== 'travel_portal';
			if (isConditional) {
				requirementLabel = rule.eligibilityNote ?? 'Requires booking through issuer travel portal';
			}
			break;
		case 'requires_user_selection': {
			const selected = activeChoiceRuleIds.has(rule.id);
			isConditional = !selected;
			if (isConditional) {
				const group = rule.selectionGroupId
					? card.selectionGroups.find((g) => g.id === rule.selectionGroupId)
					: undefined;
				if (group?.cadence === 'quarterly' && activeQuarterId) {
					requirementLabel = `Select ${rule.label} for ${formatQuarterLabel(activeQuarterId)}`;
				} else {
					requirementLabel = rule.eligibilityNote ?? `Select ${rule.label} as your choice category`;
				}
			}
			break;
		}
		case 'auto_highest_category':
			isConditional = true;
			requirementLabel =
				rule.eligibilityNote ??
				'Applies automatically only if this is your highest eligible spend category this billing cycle';
			break;
		case 'requires_merchant_condition':
			isConditional = true;
			requirementLabel =
				rule.eligibilityNote ?? 'Requires meeting a merchant-specific booking or purchase condition';
			break;
		case 'requires_activation':
			isConditional = true;
			requirementLabel = rule.eligibilityNote ?? 'Requires issuer activation';
			break;
	}

	return {
		source: 'static_rule',
		ruleId: rule.id,
		label: rule.label,
		rate: rule.rate,
		additiveBonusDelta: rule.additiveBonusDelta ?? Math.max(0, rule.rate - card.baseRate),
		stackableWithIds: rule.stackableWithIds,
		eligibility: rule.eligibility,
		isConditional,
		requirementLabel,
		capGroup: rule.capGroupId ? capGroupById.get(rule.capGroupId) : undefined,
		priority: rule.priority ?? 50,
		caveats: rule.caveats ?? []
	};
}

function findActiveRotationPeriod(
	schedule: RotationalSchedule,
	referenceDate: string
): RotationPeriod | undefined {
	return schedule.periods.find((p) => p.startDate <= referenceDate && referenceDate <= p.endDate);
}

function evaluateRotationForCard(
	card: CreditCard,
	schedule: RotationalSchedule,
	effectiveCategoryAncestors: Set<string>,
	excludedByOverride: Set<string>,
	context: EvaluationContext
): {
	candidate?: CandidateRule;
	missedActivationNotice?: string;
	warning?: string;
	tippableMethods: PaymentMethod[];
} {
	const period = findActiveRotationPeriod(schedule, context.referenceDate);
	if (!period || period.status === 'pending_announcement') {
		return {
			warning: 'Current quarter rotating categories pending verification',
			tippableMethods: []
		};
	}

	const matchedCategories: RotationCategory[] = [];
	const tippableMethods: PaymentMethod[] = [];

	for (const rotCat of period.categories) {
		const spec: MatchableRuleSpec = {
			categoryIds: rotCat.categoryIds,
			merchantIds: rotCat.merchantIds,
			channels: rotCat.channels,
			paymentMethods: rotCat.paymentMethods,
			excludeMerchantIds: rotCat.excludeMerchantIds,
			excludeCategoryIds: rotCat.excludeCategoryIds
		};

		if (
			doesRuleMatch(
				spec,
				effectiveCategoryAncestors,
				excludedByOverride,
				context.merchant,
				context.channel,
				context.paymentMethod,
				context.isForeignTransaction
			)
		) {
			matchedCategories.push(rotCat);
		} else if (
			context.paymentMethod === 'any' &&
			rotCat.paymentMethods?.length &&
			doesMatchWithoutPaymentMethod(
				spec,
				effectiveCategoryAncestors,
				excludedByOverride,
				context.merchant,
				context.channel,
				context.isForeignTransaction
			)
		) {
			for (const pm of rotCat.paymentMethods) {
				if (TIPPABLE_PAYMENT_METHODS.includes(pm)) {
					tippableMethods.push(pm);
				}
			}
		}
	}

	if (matchedCategories.length === 0) {
		return { tippableMethods };
	}

	const firstMatched = matchedCategories[0];
	const matchedLabel =
		matchedCategories.length === 1 && firstMatched
			? `${period.label}: ${firstMatched.label}`
			: `${period.label}: ${matchedCategories.map((c) => c.label).join(' & ')}`;

	const baseCandidate: Omit<
		CandidateRule,
		'isConditional' | 'activationState' | 'postDeadlineCaveat' | 'requirementLabel'
	> = {
		source: 'rotating_rule',
		ruleId: `${schedule.id}:${period.id}`,
		label: matchedLabel,
		rate: period.rate,
		additiveBonusDelta: period.additiveBonusDelta,
		stackableWithStaticRules: period.stackableWithStaticRules,
		scheduleId: schedule.id,
		periodId: period.id,
		activationUrl: schedule.activationUrl,
		eligibility: schedule.eligibility,
		activationDeadline: period.activationDeadline,
		capGroup: period.capGroup,
		priority: 85,
		caveats: []
	};

	if (schedule.eligibility === 'unconditional') {
		return {
			candidate: {
				...baseCandidate,
				isConditional: false
			},
			tippableMethods
		};
	}

	// Three-state card-scoped activation logic
	const activationKey = makeRotationActivationKey(card.id, schedule.id, period.id);
	const activationState: ActivationConfirmation =
		context.rotationActivationByPeriod[activationKey] ?? 'unknown';
	const isPastDeadline = Boolean(
		period.activationDeadline && context.referenceDate > period.activationDeadline
	);
	const deadlineDisplay = period.activationDeadline
		? formatShortIsoDate(period.activationDeadline)
		: undefined;

	if (activationState === 'activated') {
		return {
			candidate: {
				...baseCandidate,
				isConditional: false,
				activationState: 'activated',
				postDeadlineCaveat: false
			},
			tippableMethods
		};
	}

	if (activationState === 'unactivated') {
		if (isPastDeadline) {
			return {
				missedActivationNotice: deadlineDisplay
					? `${period.label} activation missed (deadline passed ${deadlineDisplay})`
					: `${period.label} activation missed`,
				tippableMethods: []
			};
		}
		return {
			candidate: {
				...baseCandidate,
				isConditional: true,
				activationState: 'unactivated',
				postDeadlineCaveat: false,
				requirementLabel: deadlineDisplay
					? `Activate ${period.label} by ${deadlineDisplay}`
					: `Activate ${period.label}`
			},
			tippableMethods
		};
	}

	// activationState === 'unknown'
	if (isPastDeadline) {
		return {
			candidate: {
				...baseCandidate,
				isConditional: true,
				activationState: 'unknown',
				postDeadlineCaveat: true,
				requirementLabel: deadlineDisplay
					? `Only available if previously activated by ${deadlineDisplay} — confirm Activated or Missed`
					: 'Only available if previously activated before deadline — confirm Activated or Missed'
			},
			tippableMethods
		};
	}

	return {
		candidate: {
			...baseCandidate,
			isConditional: true,
			activationState: 'unknown',
			postDeadlineCaveat: false,
			requirementLabel: deadlineDisplay
				? `Requires activation by ${deadlineDisplay}`
				: `Requires ${period.label} activation`
		},
		tippableMethods
	};
}

function buildRequirementFromCandidate(cand: CandidateRule): ConditionalRequirement {
	return {
		eligibility: cand.eligibility,
		...(cand.activationState ? { activationState: cand.activationState } : {}),
		...(cand.postDeadlineCaveat ? { postDeadlineCaveat: true } : {}),
		label: cand.requirementLabel ?? cand.label,
		...(cand.activationDeadline ? { activationDeadline: cand.activationDeadline } : {}),
		...(cand.scheduleId ? { scheduleId: cand.scheduleId } : {}),
		...(cand.periodId ? { periodId: cand.periodId } : {}),
		...(cand.activationUrl ? { activationUrl: cand.activationUrl } : {}),
		ruleId: cand.ruleId
	};
}

interface InternalEvaluationOutput {
	evaluation: CardEvaluation;
	activeConditionalRequirements: ConditionalRequirement[];
}

function evaluateCardInternal(
	card: CreditCard,
	context: EvaluationContext,
	indexes: CatalogIndexes,
	computeMethodTips: boolean
): InternalEvaluationOutput {
	const currency = indexes.currencyById.get(card.currencyId);
	const cppUsed = resolveCardCpp(card, currency, context);
	const foreignFeePct = context.isForeignTransaction ? card.foreignTransactionFeePct : 0;
	const isInWallet = context.walletCardIds.has(card.id);

	// 0. Discontinued card guard
	if (card.provenance.status === 'discontinued') {
		return {
			evaluation: {
				card,
				eligible: false,
				ineligibleReason: 'This card has been discontinued and is excluded from recommendations.',
				hasConditionalBonus: false,
				eligibilityBadges: [],
				isStacked: false,
				components: [],
				nominalRate: 0,
				effectiveRate: 0,
				cppUsed,
				foreignFeePct,
				effectiveReturnPct: 0,
				missedActivationNotices: [],
				isInWallet,
				assumptions: [],
				warnings: card.provenance.notes ? [card.provenance.notes] : [],
				tier: 'excluded'
			},
			activeConditionalRequirements: []
		};
	}

	// 1. Merchant network acceptance check by channel
	if (context.merchant) {
		const netChannel = context.channel === 'in_store' ? 'in_store' : 'online';
		const accepted = context.merchant.acceptedNetworks[netChannel];
		if (!accepted.includes(card.network)) {
			const channelText = netChannel === 'in_store' ? 'in-store' : 'online';
			const ineligibleReason =
				accepted.length === 0
					? `${context.merchant.name} does not accept credit cards ${channelText} (debit/cash only)`
					: `${context.merchant.name} ${channelText} only accepts ${formatNetworkList(accepted)}`;
			return {
				evaluation: {
					card,
					eligible: false,
					ineligibleReason,
					hasConditionalBonus: false,
					eligibilityBadges: [],
					isStacked: false,
					components: [],
					nominalRate: 0,
					effectiveRate: 0,
					cppUsed,
					foreignFeePct,
					effectiveReturnPct: 0,
					missedActivationNotices: [],
					isInWallet,
					assumptions: [],
					warnings: [],
					tier: 'excluded'
				},
				activeConditionalRequirements: []
			};
		}
	}

	// 2. Issuer merchant category overrides
	let effectiveCategoryId = context.categoryId;
	const excludedByOverride = new Set<string>();
	const warnings: string[] = [];

	if (context.merchant?.issuerCategoryOverrides?.length) {
		for (const override of context.merchant.issuerCategoryOverrides) {
			if (override.issuerId !== card.issuerId) continue;

			const currentAncestors = getEffectiveCategoryAncestors(effectiveCategoryId, indexes);
			const excludesCurrent =
				override.excludeFromCategories?.some((cat) => currentAncestors.has(cat)) ?? false;

			if (override.excludeFromCategories) {
				for (const ex of override.excludeFromCategories) {
					excludedByOverride.add(ex);
				}
			}

			if (
				override.treatAsCategoryId &&
				(context.categoryId === context.merchant.primaryCategoryId || excludesCurrent)
			) {
				effectiveCategoryId = override.treatAsCategoryId;
			}

			warnings.push(override.note);
		}
	}

	const effectiveCategoryAncestors = getEffectiveCategoryAncestors(effectiveCategoryId, indexes);

	// 2b. Resolve user-selected choice categories with issuer selection-group limits & quarterly scoping
	const {
		activeRuleIds: activeChoiceRuleIds,
		warnings: selectionLimitWarnings,
		activeQuarterId
	} = resolveActiveUserSelections(card, context.chosenCategoriesByCard, indexes.categoryById, {
		referenceDate: context.referenceDate,
		chosenCategoriesByCardPeriod: context.chosenCategoriesByCardPeriod
	});
	warnings.push(...selectionLimitWarnings);

	// 3. Collect matching static rules and rotating period rules
	const capGroupById = new Map(card.capGroups.map((cg) => [cg.id, cg]));
	const guaranteedCandidates: CandidateRule[] = [];
	const conditionalCandidates: CandidateRule[] = [];
	const missedActivationNotices: string[] = [];
	const tippableMethodSet = new Set<PaymentMethod>();

	for (const rule of card.rules) {
		if (
			doesRuleMatch(
				rule.match,
				effectiveCategoryAncestors,
				excludedByOverride,
				context.merchant,
				context.channel,
				context.paymentMethod,
				context.isForeignTransaction
			)
		) {
			const cand = buildStaticCandidate(
				card,
				rule,
				capGroupById,
				context,
				activeChoiceRuleIds,
				activeQuarterId
			);
			if (cand.isConditional) {
				conditionalCandidates.push(cand);
			} else {
				guaranteedCandidates.push(cand);
			}
		} else if (
			computeMethodTips &&
			context.paymentMethod === 'any' &&
			rule.match.paymentMethods?.length &&
			doesMatchWithoutPaymentMethod(
				rule.match,
				effectiveCategoryAncestors,
				excludedByOverride,
				context.merchant,
				context.channel,
				context.isForeignTransaction
			)
		) {
			for (const pm of rule.match.paymentMethods) {
				if (TIPPABLE_PAYMENT_METHODS.includes(pm)) {
					tippableMethodSet.add(pm);
				}
			}
		}
	}

	if (card.rotationalScheduleId) {
		const schedule = indexes.rotationById.get(card.rotationalScheduleId);
		if (schedule) {
			const rotEval = evaluateRotationForCard(
				card,
				schedule,
				effectiveCategoryAncestors,
				excludedByOverride,
				context
			);
			if (rotEval.warning) {
				warnings.push(rotEval.warning);
			}
			if (rotEval.missedActivationNotice) {
				missedActivationNotices.push(rotEval.missedActivationNotice);
			}
			if (rotEval.candidate) {
				if (rotEval.candidate.isConditional) {
					conditionalCandidates.push(rotEval.candidate);
				} else {
					guaranteedCandidates.push(rotEval.candidate);
				}
			}
			if (computeMethodTips) {
				for (const pm of rotEval.tippableMethods) {
					tippableMethodSet.add(pm);
				}
			}
		}
	}

	// 4. Resolve active return vs. conditional potential
	const allCandidates = [...guaranteedCandidates, ...conditionalCandidates];
	const activeOutcome = context.includeConditionalBonuses
		? resolveCandidates(card, allCandidates, context)
		: resolveCandidates(card, guaranteedCandidates, context);

	const activeEffectiveReturnPct = roundTo(activeOutcome.effectiveRate * cppUsed - foreignFeePct, 4);

	let conditionalPotential: ConditionalPotentialSummary | undefined;
	if (!context.includeConditionalBonuses && conditionalCandidates.length > 0) {
		const potentialOutcome = resolveCandidates(card, allCandidates, context);
		const potentialReturnPct = roundTo(potentialOutcome.effectiveRate * cppUsed - foreignFeePct, 4);

		if (potentialReturnPct > activeEffectiveReturnPct + 1e-9) {
			const contributingConditional = potentialOutcome.appliedCandidates.filter(
				(c) => c.isConditional
			);
			const requirements = contributingConditional.map(buildRequirementFromCandidate);

			let potentialNetRewardUsd: number | undefined;
			if (context.itemCostUsd !== undefined) {
				const rawGross = (context.itemCostUsd * potentialOutcome.effectiveRate * cppUsed) / 100;
				const rawFee = (context.itemCostUsd * foreignFeePct) / 100;
				potentialNetRewardUsd = roundTo(rawGross - rawFee, 2);
			}

			conditionalPotential = {
				potentialEffectiveRate: roundTo(potentialOutcome.effectiveRate, 4),
				potentialReturnPct,
				...(potentialNetRewardUsd !== undefined ? { potentialNetRewardUsd } : {}),
				components: potentialOutcome.components,
				requirements
			};
		}
	}

	// Surface warnings from active outcome, post-deadline caveats (when toggle ON), and foreign fees
	warnings.push(...activeOutcome.warnings);
	if (context.includeConditionalBonuses) {
		for (const cand of activeOutcome.appliedCandidates) {
			if (cand.postDeadlineCaveat && cand.requirementLabel) {
				warnings.push(cand.requirementLabel);
			}
		}
	}
	if (context.isForeignTransaction && card.foreignTransactionFeePct > 0) {
		warnings.push(`${card.foreignTransactionFeePct}% foreign transaction fee`);
	}

	const activeConditionalRequirements = activeOutcome.appliedCandidates
		.filter((c) => c.isConditional)
		.map(buildRequirementFromCandidate);

	// 5. Compute optional payment method tip when paymentMethod === 'any'
	let methodTip: string | undefined;
	if (computeMethodTips && context.paymentMethod === 'any' && tippableMethodSet.size > 0) {
		interface TipCandidate {
			pm: PaymentMethod;
			boostPct: number;
			guaranteedBoostPct: number;
			conditionalReqs: ConditionalRequirement[];
		}
		const tipCandidates: TipCandidate[] = [];

		for (const pm of TIPPABLE_PAYMENT_METHODS) {
			if (!tippableMethodSet.has(pm)) continue;
			const simulated = evaluateCardInternal(
				card,
				{ ...context, paymentMethod: pm },
				indexes,
				false
			);
			if (simulated.evaluation.effectiveReturnPct > activeEffectiveReturnPct + 1e-4) {
				let guaranteedBoostPct = simulated.evaluation.effectiveReturnPct;
				if (simulated.evaluation.hasConditionalBonus && context.includeConditionalBonuses) {
					const guaranteedSim = evaluateCardInternal(
						card,
						{ ...context, paymentMethod: pm, includeConditionalBonuses: false },
						indexes,
						false
					);
					guaranteedBoostPct = guaranteedSim.evaluation.effectiveReturnPct;
				}
				tipCandidates.push({
					pm,
					boostPct: simulated.evaluation.effectiveReturnPct,
					guaranteedBoostPct,
					conditionalReqs: simulated.activeConditionalRequirements
				});
			}
		}

		if (tipCandidates.length > 0) {
			const maxBoostPct = Math.max(...tipCandidates.map((t) => t.boostPct));
			const bestGroup = tipCandidates.filter(
				(t) => Math.abs(t.boostPct - maxBoostPct) <= 1e-4
			);
			const firstBest = bestGroup[0];
			if (firstBest) {
				const methodsText = formatPaymentMethodList(bestGroup.map((t) => t.pm));
				if (firstBest.conditionalReqs.length === 0) {
					methodTip = `Use ${methodsText} to boost this card from ${formatPctCompact(activeEffectiveReturnPct)} to ${formatPctCompact(maxBoostPct)}`;
				} else {
					const reqLabels = dedupeStrings(firstBest.conditionalReqs.map((r) => r.label)).join('; ');
					if (firstBest.guaranteedBoostPct > activeEffectiveReturnPct + 1e-4) {
						methodTip = `Use ${methodsText} to boost this card from ${formatPctCompact(activeEffectiveReturnPct)} to ${formatPctCompact(firstBest.guaranteedBoostPct)}, or up to ${formatPctCompact(maxBoostPct)} (${reqLabels})`;
					} else {
						methodTip = `Use ${methodsText} to boost this card from ${formatPctCompact(activeEffectiveReturnPct)} to up to ${formatPctCompact(maxBoostPct)} (${reqLabels})`;
					}
				}
			}
		}
	}

	// 6. Compute exact dollar figures when itemCostUsd is provided
	let pointsEarned: number | undefined;
	let grossRewardUsd: number | undefined;
	let foreignFeeUsd: number | undefined;
	let netRewardUsd: number | undefined;

	if (context.itemCostUsd !== undefined) {
		const rawPoints = context.itemCostUsd * activeOutcome.effectiveRate;
		const rawGross = (rawPoints * cppUsed) / 100;
		const rawFee = (context.itemCostUsd * foreignFeePct) / 100;
		pointsEarned = roundTo(rawPoints, 2);
		grossRewardUsd = roundTo(rawGross, 2);
		foreignFeeUsd = roundTo(rawFee, 2);
		netRewardUsd = roundTo(rawGross - rawFee, 2);
	}

	const hasConditionalBonus = activeOutcome.appliedCandidates.some((c) => c.isConditional);
	const eligibilityBadgeSet = new Set<BonusEligibility>();
	for (const comp of activeOutcome.components) {
		if (comp.source !== 'base') {
			eligibilityBadgeSet.add(comp.eligibility);
		}
	}
	if (eligibilityBadgeSet.size === 0) {
		eligibilityBadgeSet.add('unconditional');
	}

	return {
		evaluation: {
			card,
			eligible: true,
			hasConditionalBonus,
			eligibilityBadges: [...eligibilityBadgeSet],
			isStacked: activeOutcome.isStacked,
			components: activeOutcome.components,
			nominalRate: roundTo(activeOutcome.nominalRate, 4),
			effectiveRate: roundTo(activeOutcome.effectiveRate, 4),
			...(pointsEarned !== undefined ? { pointsEarned } : {}),
			cppUsed,
			...(grossRewardUsd !== undefined ? { grossRewardUsd } : {}),
			foreignFeePct,
			...(foreignFeeUsd !== undefined ? { foreignFeeUsd } : {}),
			...(netRewardUsd !== undefined ? { netRewardUsd } : {}),
			effectiveReturnPct: activeEffectiveReturnPct,
			...(conditionalPotential ? { conditionalPotential } : {}),
			missedActivationNotices,
			isInWallet,
			assumptions: dedupeStrings(activeOutcome.assumptions),
			...(methodTip ? { methodTip } : {}),
			warnings: dedupeStrings(warnings),
			tier: 'baseline'
		},
		activeConditionalRequirements
	};
}

function sortAndTierEvaluations(evaluations: CardEvaluation[]): CardEvaluation[] {
	const eligible = evaluations.filter((e) => e.eligible);
	const ineligible = evaluations.filter((e) => !e.eligible);

	// Step 1: strict deterministic descending sort by active return
	eligible.sort((a, b) => {
		if (b.effectiveReturnPct !== a.effectiveReturnPct) {
			return b.effectiveReturnPct - a.effectiveReturnPct;
		}
		if (a.card.annualFeeUsd !== b.card.annualFeeUsd) {
			return a.card.annualFeeUsd - b.card.annualFeeUsd;
		}
		const potA = a.conditionalPotential?.potentialReturnPct ?? a.effectiveReturnPct;
		const potB = b.conditionalPotential?.potentialReturnPct ?? b.effectiveReturnPct;
		if (potB !== potA) {
			return potB - potA;
		}
		if (a.isInWallet !== b.isInWallet) {
			return a.isInWallet ? -1 : 1;
		}
		return a.card.name.localeCompare(b.card.name);
	});

	// Step 2: group near-ties within 0.05% of band leader so lower annual fee wins cleanly
	// while keeping sorting 100% deterministic and transitive.
	const rankedEligible: CardEvaluation[] = [];
	let i = 0;
	while (i < eligible.length) {
		const leader = eligible[i];
		if (!leader) break;
		const leaderReturn = leader.effectiveReturnPct;
		let j = i + 1;
		while (j < eligible.length) {
			const next = eligible[j];
			if (!next || leaderReturn - next.effectiveReturnPct > 0.05) break;
			j++;
		}
		const band = eligible.slice(i, j);
		band.sort((a, b) => {
			if (a.card.annualFeeUsd !== b.card.annualFeeUsd) {
				return a.card.annualFeeUsd - b.card.annualFeeUsd;
			}
			if (b.effectiveReturnPct !== a.effectiveReturnPct) {
				return b.effectiveReturnPct - a.effectiveReturnPct;
			}
			const potA = a.conditionalPotential?.potentialReturnPct ?? a.effectiveReturnPct;
			const potB = b.conditionalPotential?.potentialReturnPct ?? b.effectiveReturnPct;
			if (potB !== potA) {
				return potB - potA;
			}
			if (a.isInWallet !== b.isInWallet) {
				return a.isInWallet ? -1 : 1;
			}
			return a.card.name.localeCompare(b.card.name);
		});
		rankedEligible.push(...band);
		i = j;
	}

	ineligible.sort((a, b) => {
		if (a.isInWallet !== b.isInWallet) return a.isInWallet ? -1 : 1;
		return a.card.name.localeCompare(b.card.name);
	});

	// Assign tiers relative to top eligible active return
	const topReturn = rankedEligible[0]?.effectiveReturnPct ?? 0;
	for (const ev of rankedEligible) {
		if (topReturn > 0 && ev.effectiveReturnPct >= topReturn - 0.1) {
			ev.tier = 'best';
		} else if (ev.effectiveReturnPct >= Math.max(topReturn * 0.5, 1.5)) {
			ev.tier = 'strong';
		} else {
			ev.tier = 'baseline';
		}
	}
	for (const ev of ineligible) {
		ev.tier = 'excluded';
	}

	return [...rankedEligible, ...ineligible];
}

export function evaluateCard(
	card: CreditCard,
	context: EvaluationContext,
	catalogOrIndexes: CompiledCatalog | CatalogIndexes
): CardEvaluation {
	const indexes =
		'categoryById' in catalogOrIndexes ? catalogOrIndexes : buildCatalogIndexes(catalogOrIndexes);
	return evaluateCardInternal(card, context, indexes, true).evaluation;
}

export function evaluateCatalog(
	catalogOrIndexes: CompiledCatalog | CatalogIndexes,
	context: EvaluationContext
): EvaluationResult {
	const indexes =
		'categoryById' in catalogOrIndexes ? catalogOrIndexes : buildCatalogIndexes(catalogOrIndexes);

	// Explicitly exclude discontinued cards from recommendations
	const recommendableCards = indexes.catalog.cards.filter(
		(card) => card.provenance.status !== 'discontinued'
	);

	const rawEvaluations = recommendableCards.map(
		(card) => evaluateCardInternal(card, context, indexes, true).evaluation
	);

	const evaluations = sortAndTierEvaluations(rawEvaluations);
	const walletEvaluations = evaluations.filter((e) => e.isInWallet);
	const bestPick = evaluations.find((e) => e.eligible);
	const activeCategory = indexes.categoryById.get(context.categoryId);

	return {
		evaluations,
		walletEvaluations,
		bestPick,
		activeCategory,
		effectiveCategoryId: context.categoryId
	};
}

export function createDefaultEvaluationContext(
	overrides: Partial<EvaluationContext> & Pick<EvaluationContext, 'categoryId' | 'referenceDate'>
): EvaluationContext {
	return {
		searchConfidence: 'curated',
		channel: overrides.merchant?.defaultChannel ?? 'in_store',
		paymentMethod: 'any',
		isForeignTransaction: false,
		valuationMode: 'cash',
		customCppByCurrency: {},
		walletCardIds: new Set<string>(),
		chosenCategoriesByCard: {},
		chosenCategoriesByCardPeriod: {},
		rotationActivationByPeriod: {},
		ephemeralCapUsedByGroup: {},
		includeConditionalBonuses: false,
		...overrides
	};
}
