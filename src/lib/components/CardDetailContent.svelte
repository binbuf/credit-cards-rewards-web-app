<script lang="ts">
	import type { CardEvaluation } from '$lib/engine/index.js';
	import { formatShortIsoDate } from '$lib/engine/index.js';
	import {
		formatQuarterLabel,
		getCalendarQuarterId,
		getCapPeriodKey,
		makeScopedCapOverrideKey,
		type CapGroup,
		type CreditCard,
		type RewardCurrency,
		type RewardRule,
		type RotationalSchedule
	} from '$lib/schemas/index.js';
	import type { PreviousQuarterChoices } from '$lib/stores/preferences.svelte.js';
	import {
		buildReportOutdatedTermsUrl,
		formatCapPeriod,
		formatCurrencyUsd,
		formatRewardUsd,
		formatEligibilityLabel,
		formatRateWithUnit,
		formatReturnPct
	} from '$lib/utils/format.js';
	import CreditCardVisual from './CreditCardVisual.svelte';

	interface Props {
		card: CreditCard;
		currency: RewardCurrency | undefined;
		rotation: RotationalSchedule | undefined;
		evaluation?: CardEvaluation;
		itemCostUsd?: number;
		inWallet: boolean;
		chosenRuleIds: string[];
		previousQuarterChoices?: PreviousQuarterChoices | null;
		rotationActivationByPeriod: Record<string, 'activated' | 'unactivated'>;
		ephemeralCapUsedByGroup: Record<string, number>;
		referenceDate: string;
		onToggleWallet: (cardId: string) => void;
		onToggleChoiceRule: (card: CreditCard, ruleId: string) => { changed: boolean; reason?: string };
		onReconfirmPreviousQuarterChoices?: (card: CreditCard) => boolean;
		onSetRotationActivation: (
			cardId: string,
			scheduleId: string,
			periodId: string,
			state: 'unknown' | 'activated' | 'unactivated'
		) => void;
		onSetCapUsed: (cardId: string, capGroup: CapGroup, amountUsd: number) => void;
		headingTag?: 'h2' | 'h3';
	}

	let {
		card,
		currency,
		rotation,
		evaluation,
		itemCostUsd,
		inWallet,
		chosenRuleIds,
		previousQuarterChoices = null,
		rotationActivationByPeriod,
		ephemeralCapUsedByGroup,
		referenceDate,
		onToggleWallet,
		onToggleChoiceRule,
		onReconfirmPreviousQuarterChoices,
		onSetRotationActivation,
		onSetCapUsed,
		headingTag = 'h3'
	}: Props = $props();

	let choiceFeedback = $state<string | null>(null);
	let activeQuarterId = $derived(getCalendarQuarterId(referenceDate));
	let activeQuarterLabel = $derived(formatQuarterLabel(activeQuarterId));
	let hasQuarterlyChoiceGroup = $derived(
		(card.selectionGroups ?? []).some((g) => g.cadence === 'quarterly')
	);

	let choiceRules = $derived(
		card.rules.filter((r) => r.eligibility === 'requires_user_selection')
	);

	let choiceGroups = $derived.by(() => {
		if (choiceRules.length === 0) return [];
		const groups = card.selectionGroups ?? [];
		const rawGroups =
			groups.length === 0
				? [
						{
							id: 'default',
							label: 'Selectable Bonus Categories',
							maxSelections: 1,
							cadence: 'persistent' as const,
							rules: choiceRules
						}
					]
				: groups.map((group) => ({
						...group,
						rules: choiceRules.filter((r) => r.selectionGroupId === group.id)
					}));
		return rawGroups.map((group) => {
			const ruleViews = group.rules.map((rule) => ({
				rule,
				selected: isChoiceRuleSelected(rule)
			}));
			return {
				...group,
				selectedCount: ruleViews.filter((rv) => rv.selected).length,
				ruleViews
			};
		});
	});

	/** Collect all cap groups applicable to this card (static capGroups + active rotation capGroup). */
	let interactiveCapGroupViews = $derived.by(() => {
		const list: CapGroup[] = [...(card.capGroups ?? [])];
		if (rotation) {
			const activePeriod = rotation.periods.find(
				(p) => p.startDate <= referenceDate && referenceDate <= p.endDate
			);
			if (activePeriod?.capGroup && !list.some((g) => g.id === activePeriod.capGroup?.id)) {
				list.push(activePeriod.capGroup);
			}
		}
		return list.map((capGroup) => {
			const periodKey = getCapPeriodKey(capGroup.period, referenceDate);
			const scopedKey = makeScopedCapOverrideKey(card.id, capGroup.id, periodKey);
			const used = ephemeralCapUsedByGroup[scopedKey] ?? 0;
			return {
				capGroup,
				used,
				remaining: Math.max(0, capGroup.amountUsd - used),
				step: capGroup.amountUsd <= 1000 ? 25 : 50
			};
		});
	});

	let rotationPeriodViews = $derived.by(() => {
		if (!rotation) return [];
		return rotation.periods.map((period) => ({
			period,
			isCurrent: period.startDate <= referenceDate && referenceDate <= period.endDate,
			deadlinePassed:
				period.activationDeadline !== undefined && referenceDate > period.activationDeadline,
			activationState: getActivationState(period.id)
		}));
	});

	let ruleViews = $derived(
		card.rules.map((rule) => ({
			rule,
			capGroup: rule.capGroupId
				? card.capGroups.find((g) => g.id === rule.capGroupId)
				: undefined
		}))
	);

	function isChoiceRuleSelected(rule: RewardRule): boolean {
		return (
			chosenRuleIds.includes(rule.id) ||
			(rule.selectionAliases?.some((a) => chosenRuleIds.includes(a)) ?? false) ||
			(rule.match.categoryIds?.some((c) => chosenRuleIds.includes(c)) ?? false)
		);
	}

	function handleChoiceClick(ruleId: string): void {
		const res = onToggleChoiceRule(card, ruleId);
		choiceFeedback = res.changed ? null : (res.reason ?? null);
	}

	function getActivationState(periodId: string): 'unknown' | 'activated' | 'unactivated' {
		if (!rotation) return 'unknown';
		return rotationActivationByPeriod[`${card.id}:${rotation.id}:${periodId}`] ?? 'unknown';
	}
</script>

<div class="space-y-6">
	<!-- Top Card Visual & Quick Specs -->
	<div class="space-y-4">
		<div class="mx-auto max-w-sm">
			<CreditCardVisual
				{card}
				size="full"
				{inWallet}
				liveBadge={evaluation?.eligible ? formatReturnPct(evaluation.effectiveReturnPct) : undefined}
			/>
		</div>

		<div class="grid grid-cols-3 gap-2 text-center">
			<div class="rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
				<span class="block text-[11px] text-slate-500 dark:text-slate-400">Annual Fee</span>
				<span class="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
					{card.annualFeeUsd === 0 ? '$0' : `$${card.annualFeeUsd}`}
				</span>
			</div>
			<div class="rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
				<span class="block text-[11px] text-slate-500 dark:text-slate-400">Foreign Fee</span>
				<span class="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
					{card.foreignTransactionFeePct === 0 ? 'None (0%)' : `${card.foreignTransactionFeePct}%`}
				</span>
			</div>
			<div class="rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
				<span class="block text-[11px] text-slate-500 dark:text-slate-400">Base Rate</span>
				<span class="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
					{formatRateWithUnit(card.baseRate, currency)}
				</span>
			</div>
		</div>

		<button
			type="button"
			onclick={() => onToggleWallet(card.id)}
			aria-pressed={inWallet}
			class="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition {inWallet
				? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
				: 'border-slate-900 bg-slate-900 text-white hover:bg-slate-800 dark:border-sky-500 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400'}"
		>
			{inWallet ? '★ Saved in My Wallet (Tap to Remove)' : '+ Add to My Wallet'}
		</button>
	</div>

	<!-- Active Filtered Calculation Breakdown -->
	{#if evaluation}
		<section
			aria-label="Active purchase calculation"
			class="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-950/60"
		>
			<div class="flex items-start justify-between gap-3">
				<div>
					<svelte:element this={headingTag} class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
						Active Purchase Breakdown
					</svelte:element>
					{#if !evaluation.eligible}
						<p class="mt-1 text-sm font-semibold text-rose-700 dark:text-rose-300">
							{evaluation.ineligibleReason ?? 'Not eligible for this purchase'}
						</p>
					{:else}
						<p class="mt-1 text-xs text-slate-600 dark:text-slate-300">
							Valued at <strong class="font-mono tabular-nums">{evaluation.cppUsed.toFixed(2)}¢</strong>
							per {currency?.unitLabel === '%' ? '1%' : 'point'}
							{#if evaluation.isStacked}
								· <span class="font-semibold text-violet-700 dark:text-violet-300">Additive Stacking</span>
							{/if}
						</p>
					{/if}
				</div>
				{#if evaluation.eligible}
					<div class="text-right">
						<p class="font-mono text-2xl font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400">
							{formatReturnPct(evaluation.effectiveReturnPct)}
						</p>
						{#if evaluation.netRewardUsd !== undefined && itemCostUsd !== undefined}
							<p class="font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
								{formatRewardUsd(evaluation.netRewardUsd)} on {formatCurrencyUsd(itemCostUsd)}
							</p>
						{/if}
					</div>
				{/if}
			</div>

			{#if evaluation.eligible}
				<ul class="divide-y divide-slate-200/80 rounded-xl border border-slate-200 bg-white text-xs dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
					{#each evaluation.components as comp (comp.ruleId + comp.source)}
						<li class="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
							<div>
								<p class="font-semibold text-slate-900 dark:text-white">{comp.label}</p>
								<p class="text-[11px] text-slate-500 dark:text-slate-400">
									{formatEligibilityLabel(comp.eligibility)}
									{#if comp.bonusedSpendUsd !== undefined && comp.overflowSpendUsd !== undefined && comp.overflowSpendUsd > 0}
										· Bonused on {formatCurrencyUsd(comp.bonusedSpendUsd)}, overflow
										{formatCurrencyUsd(comp.overflowSpendUsd)} at base/post-cap rate
									{:else if comp.capLimitUsd !== undefined && comp.capPeriod}
										· Cap: ${comp.capLimitUsd.toLocaleString('en-US')}/{formatCapPeriod(comp.capPeriod)}
									{/if}
								</p>
							</div>
							<span class="font-mono text-sm font-bold tabular-nums text-sky-700 dark:text-sky-400">
								{formatRateWithUnit(comp.rateContribution, currency)}
							</span>
						</li>
					{/each}
					{#if evaluation.foreignFeePct > 0}
						<li class="flex items-center justify-between gap-2 px-3 py-2 text-rose-700 dark:text-rose-300">
							<span>Foreign Transaction Fee</span>
							<span class="font-mono font-bold tabular-nums">
								-{evaluation.foreignFeePct}%
								{#if evaluation.foreignFeeUsd !== undefined}
									(-{formatCurrencyUsd(evaluation.foreignFeeUsd)})
								{/if}
							</span>
						</li>
					{/if}
				</ul>

				{#if evaluation.methodTip}
					<p class="rounded-lg bg-sky-50 px-3 py-2 text-xs font-medium text-sky-900 dark:bg-sky-950/50 dark:text-sky-200">
						<strong>Tip:</strong> {evaluation.methodTip}
					</p>
				{/if}

				{#if evaluation.warnings.length > 0}
					<ul class="space-y-1 text-xs text-amber-800 dark:text-amber-300">
						{#each evaluation.warnings as warning (warning)}
							<li>⚠ {warning}</li>
						{/each}
					</ul>
				{/if}

				{#if evaluation.conditionalPotential}
					<div class="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
						<p class="font-semibold">
							Conditional potential: up to {formatReturnPct(evaluation.conditionalPotential.potentialReturnPct)}
						</p>
						{#each evaluation.conditionalPotential.requirements as req (req.label + (req.periodId ?? ''))}
							<p class="mt-0.5">
								{#if req.postDeadlineCaveat && req.activationDeadline}
									Only if activated by {formatShortIsoDate(req.activationDeadline)} — confirm below if you activated earlier.
								{:else if req.activationDeadline}
									Requires activation by {formatShortIsoDate(req.activationDeadline)}.
								{:else}
									{req.label}
								{/if}
							</p>
						{/each}
					</div>
				{/if}
			{/if}
		</section>
	{/if}

	<!-- Ephemeral Per-Card Cap Slider (Session-Only, Never Saved to localStorage) -->
	{#if interactiveCapGroupViews.length > 0}
		<section
			aria-label="Temporary spending cap adjustments"
			class="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
		>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<svelte:element this={headingTag} class="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
					Spending Cap Estimator
				</svelte:element>
				<span
					class="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
				>
					Temporary — not saved to your device
				</span>
			</div>

			{#each interactiveCapGroupViews as entry (entry.capGroup.id)}
				<div class="space-y-2 rounded-xl border border-slate-100 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-950/60">
					<div class="flex flex-wrap items-center justify-between gap-2 text-xs">
						<label
							for={`cap-slider-${card.id}-${entry.capGroup.id}`}
							class="font-semibold text-slate-900 dark:text-white"
						>
							{entry.capGroup.label}
						</label>
						<span class="font-mono tabular-nums text-slate-700 dark:text-slate-200">
							Used: <strong>${entry.used.toLocaleString('en-US')}</strong> / ${entry.capGroup.amountUsd.toLocaleString('en-US')}
						</span>
					</div>

					<input
						id={`cap-slider-${card.id}-${entry.capGroup.id}`}
						type="range"
						min="0"
						max={entry.capGroup.amountUsd}
						step={entry.step}
						value={entry.used}
						oninput={(e) =>
							onSetCapUsed(card.id, entry.capGroup, Number((e.currentTarget as HTMLInputElement).value))}
						class="h-11 w-full cursor-pointer accent-sky-600"
					/>

					<div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
						<span>
							Remaining this {formatCapPeriod(entry.capGroup.period)}:
							<strong class="font-mono tabular-nums text-slate-800 dark:text-slate-200">
								${entry.remaining.toLocaleString('en-US')}
							</strong>
							{#if entry.remaining === 0}
								(Cap exhausted → {formatRateWithUnit(entry.capGroup.postCapRate, currency)})
							{/if}
						</span>
						{#if entry.used > 0}
							<button
								type="button"
								onclick={() => onSetCapUsed(card.id, entry.capGroup, 0)}
								class="min-h-11 px-2 font-semibold text-sky-700 hover:underline dark:text-sky-400"
							>
								Reset to $0
							</button>
						{/if}
					</div>
				</div>
			{/each}
		</section>
	{/if}

	<!-- User-Selectable Category Controls (Honoring selectionGroups[].maxSelections) -->
	{#if choiceGroups.length > 0}
		<section
			aria-label="Selectable bonus categories"
			class="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
		>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div>
					<svelte:element this={headingTag} class="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
						Your Selected Bonus Categories
					</svelte:element>
					<p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
						{#if hasQuarterlyChoiceGroup}
							Scoped to <strong class="text-slate-800 dark:text-slate-200">{activeQuarterLabel}</strong> — quarterly cards require reconfirmation each quarter.
						{:else}
							Selected categories count as active in default rankings (saved locally on this device).
						{/if}
					</p>
				</div>
				{#if hasQuarterlyChoiceGroup}
					<span class="rounded-full bg-sky-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-sky-900 dark:bg-sky-950/70 dark:text-sky-200">
						{activeQuarterLabel}
					</span>
				{/if}
			</div>

			{#if previousQuarterChoices}
				<div class="space-y-2 rounded-xl border border-amber-200 bg-amber-50/90 p-3 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
					<p class="font-semibold">
						Your {formatQuarterLabel(previousQuarterChoices.quarterId)} category selections expired.
						Confirm your {activeQuarterLabel} choices to include them in default rankings.
					</p>
					{#if onReconfirmPreviousQuarterChoices}
						<button
							type="button"
							onclick={() => {
								onReconfirmPreviousQuarterChoices(card);
								choiceFeedback = null;
							}}
							class="inline-flex min-h-11 items-center rounded-lg bg-amber-900 px-3 text-xs font-semibold text-white hover:bg-amber-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
						>
							Reconfirm {formatQuarterLabel(previousQuarterChoices.quarterId)} choices for {activeQuarterLabel}
						</button>
					{/if}
				</div>
			{/if}

			{#if choiceFeedback}
				<p class="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
					{choiceFeedback}
				</p>
			{/if}

			{#each choiceGroups as group (group.id)}
				<div class="space-y-2">
					<div class="flex items-center justify-between text-xs">
						<span class="font-semibold text-slate-800 dark:text-slate-200">{group.label}</span>
						<span class="font-mono tabular-nums text-slate-500 dark:text-slate-400">
							{group.selectedCount} / {group.maxSelections} selected
						</span>
					</div>
					<div class="flex flex-wrap gap-2">
						{#each group.ruleViews as rv (rv.rule.id)}
							<button
								type="button"
								aria-pressed={rv.selected}
								onclick={() => handleChoiceClick(rv.rule.id)}
								class="inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition {rv.selected
									? 'border-sky-700 bg-sky-700 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
									: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}"
							>
								<span>{rv.selected ? '✓' : '+'}</span>
								<span>{rv.rule.label}</span>
								<span class="font-mono opacity-80">{formatRateWithUnit(rv.rule.rate, currency)}</span>
							</button>
						{/each}
					</div>
				</div>
			{/each}
		</section>
	{/if}

	<!-- 4-Quarter Rotational Calendar with Three-State Activation Controls -->
	{#if rotation}
		<section
			aria-label="Rotating category calendar"
			class="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
		>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div>
					<svelte:element this={headingTag} class="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
						Rotating Category Calendar ({rotation.cadence})
					</svelte:element>
					<p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
						Confirm activation locally per card — previously activated cards stay eligible past the deadline.
					</p>
				</div>
				{#if rotation.activationUrl}
					<!-- eslint-disable svelte/no-navigation-without-resolve -- External official issuer activation URL -->
					<a
						href={rotation.activationUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex min-h-11 items-center text-xs font-semibold text-sky-700 underline dark:text-sky-400"
					>
						Issuer Activation Page ↗
					</a>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				{/if}
			</div>

			<div class="space-y-2.5">
				{#each rotationPeriodViews as pv (pv.period.id)}
					<div
						class="space-y-2 rounded-xl border p-3 text-xs {pv.isCurrent
							? 'border-sky-300 bg-sky-50/50 dark:border-sky-800 dark:bg-sky-950/30'
							: 'border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/50'}"
					>
						<div class="flex flex-wrap items-center justify-between gap-2">
							<div class="flex items-center gap-2">
								<span class="font-bold text-slate-900 dark:text-white">{pv.period.label}</span>
								{#if pv.isCurrent}
									<span
										class="rounded-full bg-sky-700 px-2 py-0.5 text-[10px] font-bold uppercase text-white dark:bg-sky-400 dark:text-slate-950"
									>
										Active Now
									</span>
								{/if}
							</div>
							<span class="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
								{pv.period.rate}% · {formatShortIsoDate(pv.period.startDate)}–{formatShortIsoDate(pv.period.endDate)}
							</span>
						</div>

						{#if pv.period.status === 'pending_announcement' || pv.period.categories.length === 0}
							<p class="text-slate-500 dark:text-slate-400">
								Categories pending official issuer announcement.
							</p>
						{:else}
							<p class="font-medium text-slate-800 dark:text-slate-200">
								{pv.period.categories.map((c) => c.label).join(' · ')}
							</p>

							{#if rotation.eligibility === 'requires_activation'}
								<div class="flex flex-wrap items-center justify-between gap-2 border-t border-black/5 pt-2 dark:border-white/10">
									<span class="text-[11px] text-slate-600 dark:text-slate-400">
										{#if pv.period.activationDeadline}
											{#if pv.deadlinePassed}
												Deadline passed ({formatShortIsoDate(pv.period.activationDeadline)}):
											{:else}
												Activate by {formatShortIsoDate(pv.period.activationDeadline)}:
											{/if}
										{:else}
											Activation status:
										{/if}
									</span>
									<div
										class="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
										role="group"
										aria-label={`Activation status for ${pv.period.label}`}
									>
										<button
											type="button"
											aria-pressed={pv.activationState === 'unknown'}
											onclick={() =>
												onSetRotationActivation(card.id, rotation.id, pv.period.id, 'unknown')}
											class="min-h-11 rounded-md px-2.5 text-[11px] font-semibold transition {pv.activationState ===
											'unknown'
												? 'bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-950'
												: 'text-slate-600 hover:text-slate-900 dark:text-slate-400'}"
										>
											Unsure
										</button>
										<button
											type="button"
											aria-pressed={pv.activationState === 'activated'}
											onclick={() =>
												onSetRotationActivation(card.id, rotation.id, pv.period.id, 'activated')}
											class="min-h-11 rounded-md px-2.5 text-[11px] font-semibold transition {pv.activationState ===
											'activated'
												? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
												: 'text-slate-600 hover:text-slate-900 dark:text-slate-400'}"
										>
											Activated ✓
										</button>
										<button
											type="button"
											aria-pressed={pv.activationState === 'unactivated'}
											onclick={() =>
												onSetRotationActivation(card.id, rotation.id, pv.period.id, 'unactivated')}
											class="min-h-11 rounded-md px-2.5 text-[11px] font-semibold transition {pv.activationState ===
											'unactivated'
												? 'bg-rose-700 text-white dark:bg-rose-500 dark:text-slate-950'
												: 'text-slate-600 hover:text-slate-900 dark:text-slate-400'}"
										>
											{pv.deadlinePassed ? 'Missed' : 'Not Activated'}
										</button>
									</div>
								</div>
							{/if}
						{/if}
					</div>
				{/each}
			</div>
		</section>
	{/if}

	<!-- Complete Reward Rules & Stacking Terms -->
	<section aria-label="All reward rules" class="space-y-3">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<svelte:element this={headingTag} class="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
				Complete Reward Rules
			</svelte:element>
			<span
				class="rounded-full px-2.5 py-0.5 text-[11px] font-semibold {card.stackingMode ===
				'additive_over_base'
					? 'bg-violet-100 text-violet-900 dark:bg-violet-950/70 dark:text-violet-200'
					: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}"
			>
				{card.stackingMode === 'additive_over_base'
					? 'Additive Stacking Supported'
					: 'Highest Rule Applies'}
			</span>
		</div>

		<ul class="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
			{#each ruleViews as rv (rv.rule.id)}
				<li class="space-y-1.5 p-3.5 text-sm">
					<div class="flex items-start justify-between gap-3">
						<div class="min-w-0">
							<p class="font-semibold text-slate-900 dark:text-white">{rv.rule.label}</p>
							<div class="mt-1 flex flex-wrap gap-1.5 text-[11px]">
								<span
									class="rounded px-1.5 py-0.5 font-medium {rv.rule.eligibility === 'unconditional'
										? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-300'
										: 'bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300'}"
								>
									{formatEligibilityLabel(rv.rule.eligibility)}
								</span>
								{#if rv.capGroup}
									<span class="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700 dark:bg-slate-800 dark:text-slate-300">
										Cap ${rv.capGroup.amountUsd.toLocaleString('en-US')}/{formatCapPeriod(rv.capGroup.period)}
									</span>
								{/if}
								{#if rv.rule.match.channels}
									<span class="rounded bg-sky-100 px-1.5 py-0.5 text-sky-900 dark:bg-sky-950/70 dark:text-sky-200">
										Channel: {rv.rule.match.channels.join(', ')}
									</span>
								{/if}
								{#if rv.rule.match.paymentMethods}
									<span class="rounded bg-sky-100 px-1.5 py-0.5 text-sky-900 dark:bg-sky-950/70 dark:text-sky-200">
										Method: {rv.rule.match.paymentMethods.join(', ')}
									</span>
								{/if}
							</div>
						</div>
						<span class="shrink-0 font-mono text-base font-bold tabular-nums text-sky-700 dark:text-sky-400">
							{formatRateWithUnit(rv.rule.rate, currency)}
						</span>
					</div>

					{#if rv.rule.eligibilityNote}
						<p class="text-xs text-slate-600 dark:text-slate-400">{rv.rule.eligibilityNote}</p>
					{/if}
					{#if rv.rule.caveats && rv.rule.caveats.length > 0}
						<ul class="space-y-0.5 text-xs text-slate-500 dark:text-slate-400">
							{#each rv.rule.caveats as caveat (caveat)}
								<li>• {caveat}</li>
							{/each}
						</ul>
					{/if}
				</li>
			{/each}

			<li class="flex items-center justify-between gap-3 p-3.5 text-sm">
				<div>
					<p class="font-semibold text-slate-800 dark:text-slate-200">All Other Purchases</p>
					<p class="text-xs text-slate-500 dark:text-slate-400">Unconditional base earn rate</p>
				</div>
				<span class="font-mono text-base font-bold tabular-nums text-slate-800 dark:text-slate-200">
					{formatRateWithUnit(card.baseRate, currency)}
				</span>
			</li>
		</ul>
	</section>

	<!-- Valuation & Provenance Footer -->
	<footer
		class="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400"
	>
		{#if currency}
			<p>
				<strong class="text-slate-800 dark:text-slate-200">{currency.name}:</strong>
				Cash valuation {currency.valuations.cashValueCpp.toFixed(2)}¢ · Travel valuation
				{(card.cardPortalValuationOverrideCpp ?? currency.valuations.travelValueCpp).toFixed(2)}¢
			</p>
		{/if}
		<p>
			Verified against official issuer terms on
			<strong class="font-mono text-slate-800 dark:text-slate-200">
				{card.provenance.lastVerifiedAt}
			</strong>.
		</p>
		<div class="flex flex-wrap items-center gap-4 pt-1">
			<!-- eslint-disable svelte/no-navigation-without-resolve -- External HTTPS issuer & GitHub issue URLs -->
			<a
				href={card.provenance.authoritativeTermsUrl}
				target="_blank"
				rel="noopener noreferrer"
				class="inline-flex min-h-11 items-center font-semibold text-sky-700 underline hover:text-sky-900 dark:text-sky-400"
			>
				Official Issuer Terms ↗
			</a>
			<a
				href={buildReportOutdatedTermsUrl(card)}
				target="_blank"
				rel="noopener noreferrer"
				class="inline-flex min-h-11 items-center font-medium text-slate-600 underline hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
			>
				Report outdated terms ↗
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</div>
	</footer>
</div>
