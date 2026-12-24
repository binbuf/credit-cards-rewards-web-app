import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	CardsFileSchema,
	CategoriesFileSchema,
	CurrenciesFileSchema,
	KeywordRulesFileSchema,
	MerchantsFileSchema,
	RotationsFileSchema,
	SourcesFileSchema,
	UsStateGazetteerEntrySchema,
	type AttributionSource,
	type Category,
	type CreditCard,
	type KeywordInferenceRule,
	type Merchant,
	type RewardCurrency,
	type RotationalSchedule,
	type SourceConfig,
	type UsStateGazetteerEntry
} from '../../src/lib/schemas/index.js';
import { z } from 'zod';

const GazetteerSeedFileSchema = z.object({
	region: z.literal('US'),
	states: z.array(UsStateGazetteerEntrySchema).min(50)
});

export interface LoadedRawCatalog {
	currencies: RewardCurrency[];
	categories: Category[];
	keywordRules: KeywordInferenceRule[];
	merchants: Merchant[];
	cards: CreditCard[];
	rotations: RotationalSchedule[];
	sources: SourceConfig[];
	attribution: AttributionSource[];
	gazetteerStates: UsStateGazetteerEntry[];
}

export interface ValidationIssue {
	severity: 'error' | 'warning';
	scope: string;
	message: string;
}

function readJsonFile(filePath: string): unknown {
	const raw = readFileSync(filePath, 'utf-8');
	return JSON.parse(raw) as unknown;
}

export function loadRawCatalog(dataDir: string): {
	data: LoadedRawCatalog | null;
	issues: ValidationIssue[];
} {
	const issues: ValidationIssue[] = [];

	const currenciesParsed = CurrenciesFileSchema.safeParse(
		readJsonFile(join(dataDir, 'currencies', 'currencies.json'))
	);
	if (!currenciesParsed.success) {
		for (const err of currenciesParsed.error.issues) {
			issues.push({
				severity: 'error',
				scope: 'data/currencies/currencies.json',
				message: `${err.path.join('.')}: ${err.message}`
			});
		}
	}

	const categoriesParsed = CategoriesFileSchema.safeParse(
		readJsonFile(join(dataDir, 'categories', 'taxonomy.json'))
	);
	if (!categoriesParsed.success) {
		for (const err of categoriesParsed.error.issues) {
			issues.push({
				severity: 'error',
				scope: 'data/categories/taxonomy.json',
				message: `${err.path.join('.')}: ${err.message}`
			});
		}
	}

	const keywordsParsed = KeywordRulesFileSchema.safeParse(
		readJsonFile(join(dataDir, 'categories', 'keyword-rules.json'))
	);
	if (!keywordsParsed.success) {
		for (const err of keywordsParsed.error.issues) {
			issues.push({
				severity: 'error',
				scope: 'data/categories/keyword-rules.json',
				message: `${err.path.join('.')}: ${err.message}`
			});
		}
	}

	const merchantsParsed = MerchantsFileSchema.safeParse(
		readJsonFile(join(dataDir, 'merchants', 'us-chains.json'))
	);
	if (!merchantsParsed.success) {
		for (const err of merchantsParsed.error.issues) {
			issues.push({
				severity: 'error',
				scope: 'data/merchants/us-chains.json',
				message: `${err.path.join('.')}: ${err.message}`
			});
		}
	}

	const cardsDir = join(dataDir, 'cards');
	const cardFiles = readdirSync(cardsDir)
		.filter((f) => f.endsWith('.json'))
		.sort();
	const cards: CreditCard[] = [];
	for (const file of cardFiles) {
		const parsed = CardsFileSchema.safeParse(readJsonFile(join(cardsDir, file)));
		if (!parsed.success) {
			for (const err of parsed.error.issues) {
				issues.push({
					severity: 'error',
					scope: `data/cards/${file}`,
					message: `${err.path.join('.')}: ${err.message}`
				});
			}
		} else {
			cards.push(...parsed.data.cards);
		}
	}

	const rotationsParsed = RotationsFileSchema.safeParse(
		readJsonFile(join(dataDir, 'rotations', 'schedules.json'))
	);
	if (!rotationsParsed.success) {
		for (const err of rotationsParsed.error.issues) {
			issues.push({
				severity: 'error',
				scope: 'data/rotations/schedules.json',
				message: `${err.path.join('.')}: ${err.message}`
			});
		}
	}

	const sourcesParsed = SourcesFileSchema.safeParse(
		readJsonFile(join(dataDir, 'meta', 'sources.json'))
	);
	if (!sourcesParsed.success) {
		for (const err of sourcesParsed.error.issues) {
			issues.push({
				severity: 'error',
				scope: 'data/meta/sources.json',
				message: `${err.path.join('.')}: ${err.message}`
			});
		}
	}

	const gazetteerParsed = GazetteerSeedFileSchema.safeParse(
		readJsonFile(join(dataDir, 'geo', 'us-gazetteer-seed.json'))
	);
	if (!gazetteerParsed.success) {
		for (const err of gazetteerParsed.error.issues) {
			issues.push({
				severity: 'error',
				scope: 'data/geo/us-gazetteer-seed.json',
				message: `${err.path.join('.')}: ${err.message}`
			});
		}
	}

	if (
		issues.length > 0 ||
		!currenciesParsed.success ||
		!categoriesParsed.success ||
		!keywordsParsed.success ||
		!merchantsParsed.success ||
		!rotationsParsed.success ||
		!sourcesParsed.success ||
		!gazetteerParsed.success
	) {
		return { data: null, issues };
	}

	const loaded: LoadedRawCatalog = {
		currencies: currenciesParsed.data.currencies,
		categories: categoriesParsed.data.categories,
		keywordRules: keywordsParsed.data.rules,
		merchants: merchantsParsed.data.merchants,
		cards,
		rotations: rotationsParsed.data.schedules,
		sources: sourcesParsed.data.sources,
		attribution: sourcesParsed.data.attribution,
		gazetteerStates: gazetteerParsed.data.states
	};

	const refIssues = validateReferentialIntegrity(loaded);
	issues.push(...refIssues);

	return { data: loaded, issues };
}

function assertUniqueIds(
	items: Array<{ id: string }>,
	scope: string,
	issues: ValidationIssue[]
): Set<string> {
	const seen = new Set<string>();
	for (const item of items) {
		if (seen.has(item.id)) {
			issues.push({
				severity: 'error',
				scope,
				message: `Duplicate id "${item.id}"`
			});
		}
		seen.add(item.id);
	}
	return seen;
}

export function validateReferentialIntegrity(
	catalog: LoadedRawCatalog,
	referenceDate?: string
): ValidationIssue[] {
	const issues: ValidationIssue[] = [];

	const currencyIds = assertUniqueIds(catalog.currencies, 'currencies', issues);
	const categoryIds = assertUniqueIds(catalog.categories, 'categories', issues);
	assertUniqueIds(catalog.keywordRules, 'keywordRules', issues);
	const merchantIds = assertUniqueIds(catalog.merchants, 'merchants', issues);
	const cardIds = assertUniqueIds(catalog.cards, 'cards', issues);
	const rotationIds = assertUniqueIds(catalog.rotations, 'rotations', issues);
	assertUniqueIds(catalog.sources, 'sources', issues);

	// Categories: parentId integrity and cycle detection
	const categoryMap = new Map(catalog.categories.map((c) => [c.id, c]));
	for (const cat of catalog.categories) {
		if (cat.parentId !== null) {
			if (!categoryIds.has(cat.parentId)) {
				issues.push({
					severity: 'error',
					scope: `category:${cat.id}`,
					message: `Unknown parentId "${cat.parentId}"`
				});
			}
			const visited = new Set<string>([cat.id]);
			let current: string | null = cat.parentId;
			while (current !== null) {
				if (visited.has(current)) {
					issues.push({
						severity: 'error',
						scope: `category:${cat.id}`,
						message: `Circular parentId hierarchy detected at "${current}"`
					});
					break;
				}
				visited.add(current);
				current = categoryMap.get(current)?.parentId ?? null;
			}
		}
	}

	// Keyword rules -> categoryId
	for (const kr of catalog.keywordRules) {
		if (!categoryIds.has(kr.categoryId)) {
			issues.push({
				severity: 'error',
				scope: `keywordRule:${kr.id}`,
				message: `Unknown categoryId "${kr.categoryId}"`
			});
		}
	}

	// Merchants -> categories and coBrandCardIds
	for (const m of catalog.merchants) {
		if (!categoryIds.has(m.primaryCategoryId)) {
			issues.push({
				severity: 'error',
				scope: `merchant:${m.id}`,
				message: `Unknown primaryCategoryId "${m.primaryCategoryId}"`
			});
		}
		for (const sec of m.secondaryCategoryIds ?? []) {
			if (!categoryIds.has(sec)) {
				issues.push({
					severity: 'error',
					scope: `merchant:${m.id}`,
					message: `Unknown secondaryCategoryId "${sec}"`
				});
			}
		}
		for (const ov of m.issuerCategoryOverrides ?? []) {
			for (const ex of ov.excludeFromCategories ?? []) {
				if (!categoryIds.has(ex)) {
					issues.push({
						severity: 'error',
						scope: `merchant:${m.id}`,
						message: `Unknown override excludeFromCategories "${ex}"`
					});
				}
			}
			if (ov.treatAsCategoryId && !categoryIds.has(ov.treatAsCategoryId)) {
				issues.push({
					severity: 'error',
					scope: `merchant:${m.id}`,
					message: `Unknown override treatAsCategoryId "${ov.treatAsCategoryId}"`
				});
			}
		}
		for (const cbCard of m.coBrandCardIds ?? []) {
			if (!cardIds.has(cbCard)) {
				issues.push({
					severity: 'error',
					scope: `merchant:${m.id}`,
					message: `Unknown coBrandCardId "${cbCard}"`
				});
			}
		}
	}

	// Cards -> currencyId, rotationalScheduleId, capGroups, rules, stacking references, unique externalIds
	const globalCapGroupIds = new Set<string>();
	const externalCommunityCardIds = new Map<string, string>();
	const scheduleMap = new Map(catalog.rotations.map((s) => [s.id, s]));

	for (const card of catalog.cards) {
		const extCommunityId = card.provenance.externalIds?.creditCardBonusesApi;
		if (extCommunityId) {
			const existingCardId = externalCommunityCardIds.get(extCommunityId);
			if (existingCardId) {
				issues.push({
					severity: 'error',
					scope: `card:${card.id}`,
					message: `Duplicate provenance.externalIds.creditCardBonusesApi "${extCommunityId}" (already mapped to "${existingCardId}")`
				});
			} else {
				externalCommunityCardIds.set(extCommunityId, card.id);
			}
		}
		if (!currencyIds.has(card.currencyId)) {
			issues.push({
				severity: 'error',
				scope: `card:${card.id}`,
				message: `Unknown currencyId "${card.currencyId}"`
			});
		}
		if (card.rotationalScheduleId) {
			const sched = scheduleMap.get(card.rotationalScheduleId);
			if (!sched) {
				issues.push({
					severity: 'error',
					scope: `card:${card.id}`,
					message: `Unknown rotationalScheduleId "${card.rotationalScheduleId}"`
				});
			} else if (!sched.cardIds.includes(card.id)) {
				issues.push({
					severity: 'error',
					scope: `card:${card.id}`,
					message: `Card references rotationalScheduleId "${card.rotationalScheduleId}" which does not list "${card.id}" in cardIds`
				});
			}
		}
		const capGroupIds = assertUniqueIds(card.capGroups, `card:${card.id}:capGroups`, issues);
		const selectionGroupIds = assertUniqueIds(
			card.selectionGroups,
			`card:${card.id}:selectionGroups`,
			issues
		);
		for (const cgId of capGroupIds) {
			if (globalCapGroupIds.has(cgId)) {
				issues.push({
					severity: 'error',
					scope: `card:${card.id}:capGroups`,
					message: `CapGroup id "${cgId}" is not globally unique across cards/rotations`
				});
			}
			globalCapGroupIds.add(cgId);
		}
		const ruleIds = assertUniqueIds(card.rules, `card:${card.id}:rules`, issues);

		for (const rule of card.rules) {
			if (rule.capGroupId && !capGroupIds.has(rule.capGroupId)) {
				issues.push({
					severity: 'error',
					scope: `card:${card.id}:rule:${rule.id}`,
					message: `Unknown capGroupId "${rule.capGroupId}"`
				});
			}
			if (rule.selectionGroupId && !selectionGroupIds.has(rule.selectionGroupId)) {
				issues.push({
					severity: 'error',
					scope: `card:${card.id}:rule:${rule.id}`,
					message: `Unknown selectionGroupId "${rule.selectionGroupId}"`
				});
			}
			if (rule.selectionGroupId && rule.eligibility !== 'requires_user_selection') {
				issues.push({
					severity: 'error',
					scope: `card:${card.id}:rule:${rule.id}`,
					message: `Rule defines selectionGroupId "${rule.selectionGroupId}" but eligibility is "${rule.eligibility}"`
				});
			}
			// Validate stacking configuration and references
			if (rule.stackableWithIds && rule.stackableWithIds.length > 0) {
				if (card.stackingMode !== 'additive_over_base') {
					issues.push({
						severity: 'error',
						scope: `card:${card.id}:rule:${rule.id}`,
						message: `Rule defines stackableWithIds on a card with stackingMode "${card.stackingMode}"`
					});
				}
				if (rule.additiveBonusDelta === undefined) {
					issues.push({
						severity: 'error',
						scope: `card:${card.id}:rule:${rule.id}`,
						message: `Stackable rule on additive_over_base card must define additiveBonusDelta`
					});
				} else if (Math.abs(card.baseRate + rule.additiveBonusDelta - rule.rate) > 1e-6) {
					issues.push({
						severity: 'error',
						scope: `card:${card.id}:rule:${rule.id}`,
						message: `additiveBonusDelta (${rule.additiveBonusDelta}) + baseRate (${card.baseRate}) does not equal rule.rate (${rule.rate})`
					});
				}
				for (const targetId of rule.stackableWithIds) {
					if (targetId === '*') continue;
					if (targetId === rule.id) {
						issues.push({
							severity: 'error',
							scope: `card:${card.id}:rule:${rule.id}`,
							message: `Rule cannot reference itself in stackableWithIds ("${targetId}")`
						});
					} else if (!ruleIds.has(targetId) && targetId !== card.rotationalScheduleId) {
						issues.push({
							severity: 'error',
							scope: `card:${card.id}:rule:${rule.id}`,
							message: `Unknown stackableWithIds target "${targetId}"`
						});
					}
				}
			}
			for (const cid of [
				...(rule.match.categoryIds ?? []),
				...(rule.match.excludeCategoryIds ?? [])
			]) {
				if (!categoryIds.has(cid)) {
					issues.push({
						severity: 'error',
						scope: `card:${card.id}:rule:${rule.id}`,
						message: `Unknown categoryId "${cid}"`
					});
				}
			}
			for (const mid of [
				...(rule.match.merchantIds ?? []),
				...(rule.match.excludeMerchantIds ?? [])
			]) {
				if (!merchantIds.has(mid)) {
					issues.push({
						severity: 'error',
						scope: `card:${card.id}:rule:${rule.id}`,
						message: `Unknown merchantId "${mid}"`
					});
				}
			}
		}
	}

	// Rotations -> cardIds, unique period IDs, unique capGroup IDs, non-overlapping periods, date coverage
	const todayIso = referenceDate ?? new Date().toISOString().slice(0, 10);
	const cardMap = new Map(catalog.cards.map((c) => [c.id, c]));
	for (const sched of catalog.rotations) {
		for (const cid of sched.cardIds) {
			const card = cardMap.get(cid);
			if (!card) {
				issues.push({
					severity: 'error',
					scope: `rotation:${sched.id}`,
					message: `Unknown cardId "${cid}"`
				});
			} else if (card.rotationalScheduleId !== sched.id) {
				issues.push({
					severity: 'error',
					scope: `rotation:${sched.id}`,
					message: `Card "${cid}" is listed in schedule "${sched.id}" but its rotationalScheduleId is "${card.rotationalScheduleId ?? 'none'}"`
				});
			}
		}
		assertUniqueIds(sched.periods, `rotation:${sched.id}:periods`, issues);
		for (const p of sched.periods) {
			if (globalCapGroupIds.has(p.capGroup.id)) {
				issues.push({
					severity: 'error',
					scope: `rotation:${sched.id}:${p.id}`,
					message: `CapGroup id "${p.capGroup.id}" is not globally unique across cards/rotations`
				});
			}
			globalCapGroupIds.add(p.capGroup.id);
		}
		const sortedPeriods = [...sched.periods].sort((a, b) => a.startDate.localeCompare(b.startDate));
		let coversToday = false;
		for (let i = 0; i < sortedPeriods.length; i++) {
			const p = sortedPeriods[i]!;
			if (p.startDate <= todayIso && todayIso <= p.endDate) {
				coversToday = true;
			}
			if (i > 0) {
				const prev = sortedPeriods[i - 1]!;
				if (p.startDate <= prev.endDate) {
					issues.push({
						severity: 'error',
						scope: `rotation:${sched.id}`,
						message: `Overlapping periods "${prev.id}" and "${p.id}"`
					});
				}
			}
			for (const cat of p.categories) {
				for (const cid of [...(cat.categoryIds ?? []), ...(cat.excludeCategoryIds ?? [])]) {
					if (!categoryIds.has(cid)) {
						issues.push({
							severity: 'error',
							scope: `rotation:${sched.id}:${p.id}`,
							message: `Unknown categoryId "${cid}"`
						});
					}
				}
				for (const mid of [...(cat.merchantIds ?? []), ...(cat.excludeMerchantIds ?? [])]) {
					if (!merchantIds.has(mid)) {
						issues.push({
							severity: 'error',
							scope: `rotation:${sched.id}:${p.id}`,
							message: `Unknown merchantId "${mid}"`
						});
					}
				}
			}
		}
		if (!coversToday) {
			issues.push({
				severity: 'warning',
				scope: `rotation:${sched.id}`,
				message: `No rotation period covers reference date ${todayIso}`
			});
		}
	}

	// Sources -> scheduleId references
	for (const src of catalog.sources) {
		if (src.scheduleId && !rotationIds.has(src.scheduleId)) {
			issues.push({
				severity: 'error',
				scope: `source:${src.id}`,
				message: `Unknown scheduleId "${src.scheduleId}"`
			});
		}
	}

	// Gazetteer state codes unique
	const stateCodes = new Set<string>();
	for (const st of catalog.gazetteerStates) {
		if (stateCodes.has(st.code)) {
			issues.push({
				severity: 'error',
				scope: 'gazetteer',
				message: `Duplicate state code "${st.code}"`
			});
		}
		stateCodes.add(st.code);
	}

	return issues;
}
