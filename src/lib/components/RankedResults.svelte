<script lang="ts">
	import { resolve } from '$app/paths';
	import type { CardEvaluation, EvaluationResult } from '$lib/engine/index.js';
	import { formatNetworkList, formatShortIsoDate } from '$lib/engine/index.js';
	import type {
		Category,
		CreditCard,
		RewardCurrency,
		SavedMerchantMapping
	} from '$lib/schemas/index.js';
	import { normalizeSearchText, type LocationHint, type SearchResultItem } from '$lib/search/index.js';
	import { formatCurrencyUsd, formatRewardGap, formatRewardUsd, formatRateWithUnit, formatReturnPct } from '$lib/utils/format.js';
	import CreditCardVisual from './CreditCardVisual.svelte';

	interface Props {
		selection: SearchResultItem;
		evaluationResult: EvaluationResult;
		categories: Category[];
		currencyById: Map<string, RewardCurrency>;
		savedMerchantCategories?: Record<string, SavedMerchantMapping>;
		storageError?: string | null;
		walletOnly: boolean;
		walletCount: number;
		itemCostUsd: number | undefined;
		channel: 'in_store' | 'online' | 'in_app' | 'travel_portal';
		includeConditionalBonuses: boolean;
		locationHint: LocationHint | null;
		suggestedSubcategories: SearchResultItem[];
		onSelectSubcategory: (item: SearchResultItem) => void;
		onOverrideCategory: (categoryId: string) => void;
		onSaveMerchantCategory?: (label: string, categoryId: string) => void;
		onRemoveSavedMerchantCategory?: (normalizedKey: string) => void;
		onToggleWallet: (cardId: string) => void;
		onOpenCard: (card: CreditCard, event?: MouseEvent) => void;
		onSetRotationActivation: (
			cardId: string,
			scheduleId: string,
			periodId: string,
			state: 'unknown' | 'activated' | 'unactivated'
		) => void;
		onOpenWalletDrawer: () => void;
		onShowAllCardsScope: () => void;
		onEnableConditionalBonuses: () => void;
		onOpenSettings: () => void;
		onClearSearch: () => void;
	}

	let {
		selection,
		evaluationResult,
		categories,
		currencyById,
		savedMerchantCategories = {},
		storageError = null,
		walletOnly,
		walletCount,
		itemCostUsd,
		channel,
		includeConditionalBonuses,
		locationHint,
		suggestedSubcategories,
		onSelectSubcategory,
		onOverrideCategory,
		onSaveMerchantCategory,
		onRemoveSavedMerchantCategory,
		onToggleWallet,
		onOpenCard,
		onSetRotationActivation,
		onOpenWalletDrawer,
		onShowAllCardsScope,
		onEnableConditionalBonuses,
		onOpenSettings,
		onClearSearch
	}: Props = $props();

	let showCategoryPicker = $state(false);
	let categoryPickerFilter = $state('');
	let showBaseline = $state(false);
	let showExcluded = $state(false);

	let scopedEvaluations = $derived(
		walletOnly ? evaluationResult.walletEvaluations : evaluationResult.evaluations
	);

	let eligibleEvaluations = $derived(scopedEvaluations.filter((e) => e.eligible));
	let excludedEvaluations = $derived(scopedEvaluations.filter((e) => !e.eligible));
	let bestPick = $derived(eligibleEvaluations[0]);
	let runnersUp = $derived(
		eligibleEvaluations
			.slice(1)
			.filter((e) => e.tier === 'best' || e.tier === 'strong')
	);
	let baselineCards = $derived(
		eligibleEvaluations
			.slice(1)
			.filter((e) => e.tier === 'baseline')
	);

	let topCurrency = $derived(bestPick ? currencyById.get(bestPick.card.currencyId) : undefined);

	let merchantNetworkAlert = $derived.by(() => {
		const m = selection.merchant;
		if (!m?.acceptedNetworks) return null;
		const accepted =
			channel === 'online' || channel === 'in_app'
				? m.acceptedNetworks.online
				: m.acceptedNetworks.in_store;
		if (!accepted || accepted.length >= 4) return null;
		const where = channel === 'online' || channel === 'in_app' ? 'online' : 'in-store';
		if (accepted.length === 0) {
			return `${m.name} does not accept credit cards ${where} (debit/cash only).`;
		}
		return `${m.name} accepts ${formatNetworkList(accepted)} only ${where}.`;
	});

	let merchantExceptionNotes = $derived(
		selection.merchant?.issuerCategoryOverrides?.map((o) => o.note) ?? []
	);

	let normalizedLocalMerchantKey = $derived(
		!selection.merchant && selection.kind !== 'category'
			? normalizeSearchText(selection.label)
			: ''
	);

	let existingSavedMapping = $derived(
		normalizedLocalMerchantKey ? savedMerchantCategories[normalizedLocalMerchantKey] : undefined
	);

	let isSavedExactMatch = $derived(
		Boolean(existingSavedMapping && existingSavedMapping.categoryId === selection.categoryId)
	);

	let directCategory = $derived(selection.kind === 'category' && selection.label === selection.category.name);

	let canRememberLocalMerchant = $derived(
		Boolean(
			onSaveMerchantCategory &&
				normalizedLocalMerchantKey &&
				selection.confidence !== 'unknown'
		)
	);

	let filteredPickerCategories = $derived.by(() => {
		const term = categoryPickerFilter.trim().toLowerCase();
		const sorted = [...categories].sort((a, b) => a.name.localeCompare(b.name));
		if (!term) return sorted;
		return sorted.filter(
			(c) =>
				c.name.toLowerCase().includes(term) ||
				c.shortName.toLowerCase().includes(term) ||
				c.aliases.some((a) => a.toLowerCase().includes(term))
		);
	});

	function getCurrency(card: CreditCard): RewardCurrency | undefined {
		return currencyById.get(card.currencyId);
	}

	function alternativeRate(item: CardEvaluation): string {
		const currency = getCurrency(item.card);
		const parts: string[] = [];
		if (item.netRewardUsd !== undefined) parts.push(formatReturnPct(item.effectiveReturnPct));
		if (currency?.unitLabel !== '%' || item.effectiveRate !== item.effectiveReturnPct) {
			parts.push(formatRateWithUnit(item.effectiveRate, currency));
		}
		return parts.join(' · ');
	}
</script>

<section aria-label="Credit card recommendations" class="space-y-3 sm:space-y-5">
	<!-- Screen-reader live summary -->
	<div class="sr-only" aria-live="polite" role="status">
		{#if bestPick}
			Showing {eligibleEvaluations.length} eligible cards for {selection.label} ({selection.confidence}).
			Best pick: {bestPick.card.name} at {formatReturnPct(bestPick.effectiveReturnPct)}.
			{#if bestPick.netRewardUsd !== undefined}
				Estimated value {formatCurrencyUsd(bestPick.netRewardUsd)}.
			{/if}
		{:else}
			No eligible cards found for {selection.label} in current scope.
		{/if}
	</div>

	<!-- Classification & Context Banner -->
	<div
		class="rounded-2xl border p-3 sm:p-4 {selection.confidence === 'curated'
			? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/60 dark:bg-emerald-950/30'
			: selection.confidence === 'inferred'
				? 'border-sky-200 bg-sky-50/70 dark:border-sky-900/60 dark:bg-sky-950/30'
				: 'border-amber-200 bg-amber-50/80 dark:border-amber-900/60 dark:bg-amber-950/30'}"
	>
		<div class="flex items-center justify-between gap-2 {directCategory ? 'sm:flex-wrap' : 'flex-wrap'}">
			<div class="min-w-0 space-y-1">
				<div class="flex flex-wrap items-center gap-2">
					<span
						class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold {directCategory ? 'sr-only' : ''} {selection.confidence ===
						'curated'
							? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
							: selection.confidence === 'inferred'
								? 'bg-sky-700 text-white dark:bg-sky-500 dark:text-slate-950'
								: 'bg-amber-800 text-white dark:bg-amber-400 dark:text-slate-950'}"
					>
						{#if isSavedExactMatch}
							✓ Saved on Device
						{:else if selection.confidence === 'curated'}
							✓ Curated
						{:else if selection.confidence === 'inferred'}
							✦ Inferred
						{:else}
							? Category Unknown
						{/if}
					</span>
					<h2 class="wrap-anywhere text-sm font-bold text-slate-900 sm:text-base dark:text-white">
						{selection.label}
					</h2>
					{#if selection.category.name !== selection.label}
						<span class="text-sm text-slate-600 dark:text-slate-300">
							→ {selection.category.name}
						</span>
					{/if}
				</div>

				{#if selection.confidence === 'unknown'}
					<p class="text-xs text-amber-900 dark:text-amber-200">
						We couldn't classify this merchant offline — showing the best everyday cards. Pick a
						category below for exact bonus multipliers.
					</p>
				{:else if selection.confidence === 'inferred'}
					<p class="text-xs text-sky-900 dark:text-sky-200">
						Classified locally via keyword inference. Change category anytime if this business codes
						differently.
					</p>
				{/if}

				{#if merchantNetworkAlert}
					<p
						class="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-amber-100/90 px-2.5 py-1 text-xs font-semibold text-amber-950 dark:bg-amber-950/80 dark:text-amber-200"
					>
						<span aria-hidden="true">⚠</span>
						{merchantNetworkAlert}
					</p>
				{/if}

				{#if merchantExceptionNotes.length > 0}
					<ul class="mt-1.5 space-y-1 text-xs text-slate-700 dark:text-slate-300">
						{#each merchantExceptionNotes as note (note)}
							<li>ⓘ {note}</li>
						{/each}
					</ul>
				{/if}

				{#if storageError}
					<p
						role="alert"
						class="mt-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-200"
					>
						{storageError}
					</p>
				{/if}
			</div>

			<div class="flex items-center gap-1 {directCategory ? 'shrink-0' : 'flex-wrap'}">
				{#if canRememberLocalMerchant}
					{#if isSavedExactMatch && onRemoveSavedMerchantCategory}
						<button
							type="button"
							onclick={() => onRemoveSavedMerchantCategory(normalizedLocalMerchantKey)}
							class="inline-flex min-h-11 items-center rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
						>
							Saved on device ✓ · Forget
						</button>
					{:else if onSaveMerchantCategory}
						<button
							type="button"
							onclick={() => onSaveMerchantCategory(selection.label, selection.categoryId)}
							class="inline-flex min-h-11 items-center rounded-xl border border-sky-300 bg-sky-50 px-3 text-xs font-semibold text-sky-900 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200"
						>
							Remember on this device
						</button>
					{/if}
				{/if}
				<button
					type="button"
					onclick={() => (showCategoryPicker = !showCategoryPicker)}
					aria-expanded={showCategoryPicker}
					class="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 sm:px-3.5 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
				>
					{#if directCategory}
						Change<span class="max-sm:sr-only">&nbsp;Category</span>
					{:else}
						{selection.confidence === 'unknown' ? 'Pick Category' : 'Change Category'}
					{/if}
				</button>
				<button
					type="button"
					onclick={onClearSearch}
					class="inline-flex min-h-11 items-center rounded-xl border border-transparent px-2 text-xs font-semibold text-slate-600 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900/70"
				>
					All Cards
				</button>
			</div>
		</div>

		{#if channel === 'travel_portal'}
			<p class="mt-2 text-xs text-slate-700 dark:text-slate-300">
				Estimates assume eligible bookings through each card’s own portal. Check availability and price.
			</p>
		{/if}

		<!-- Suggested Subcategories for Broad Queries -->
		{#if suggestedSubcategories.length > 1}
			<div class="mt-2 flex flex-wrap items-center gap-1.5 sm:mt-3 sm:border-t sm:border-black/5 sm:pt-3 sm:dark:border-white/10">
				<span class="sr-only mr-1 text-xs font-semibold text-slate-600 sm:not-sr-only dark:text-slate-300">
					Choose a category
				</span>
				{#each suggestedSubcategories as sub (sub.id)}
					<button
						type="button"
						onclick={() => onSelectSubcategory(sub)}
						aria-pressed={selection.categoryId === sub.categoryId}
						class="min-h-11 rounded-full border px-3 text-xs font-medium transition {selection.categoryId ===
						sub.categoryId
							? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-950'
							: 'border-slate-300 bg-white/90 text-slate-700 hover:bg-white dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'}"
					>
						{sub.categoryId === 'dining.restaurants' ? 'Sit-down' : sub.categoryId === 'dining.fast_food' ? 'Counter service' : sub.category.shortName}
					</button>
				{/each}
			</div>
		{/if}

		<!-- Quick Category Pills when Unknown -->
		{#if selection.confidence === 'unknown' && !showCategoryPicker}
			<div class="mt-3 flex flex-wrap gap-1.5 border-t border-amber-200/70 pt-3 dark:border-amber-900/50">
				{#each categories.filter((c) => c.featuredOnHome).slice(0, 8) as cat (cat.id)}
					<button
						type="button"
						onclick={() => onOverrideCategory(cat.id)}
						class="min-h-11 rounded-full border border-amber-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-amber-50 dark:border-amber-800 dark:bg-slate-900 dark:text-slate-100"
					>
						{cat.shortName}
					</button>
				{/each}
			</div>
		{/if}

		<!-- Manual Category Override Panel -->
		{#if showCategoryPicker}
			<div
				class="mt-3 space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900"
			>
				<div class="flex items-center justify-between gap-2">
					<label for="manual-category-filter" class="text-xs font-semibold text-slate-700 dark:text-slate-200">
						Choose exact spending category
					</label>
					<button
						type="button"
						onclick={() => (showCategoryPicker = false)}
						class="min-h-11 px-2 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400"
					>
						Close
					</button>
				</div>
				<input
					id="manual-category-filter"
					type="text"
					placeholder="Filter categories (e.g. Dining, Supermarkets, Drugstores)..."
					bind:value={categoryPickerFilter}
					class="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
				/>
				<div class="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
					{#each filteredPickerCategories as cat (cat.id)}
						<button
							type="button"
							onclick={() => {
								onOverrideCategory(cat.id);
								showCategoryPicker = false;
								categoryPickerFilter = '';
							}}
							class="min-h-11 rounded-lg border px-3 py-2 text-left text-xs font-medium transition {selection.categoryId ===
							cat.id
								? 'border-sky-600 bg-sky-50 font-semibold text-sky-900 dark:border-sky-400 dark:bg-sky-950/60 dark:text-sky-200'
								: 'border-slate-200 bg-slate-50/70 text-slate-800 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800'}"
						>
							{cat.name}
						</button>
					{/each}
				</div>
			</div>
		{/if}
	</div>

	<!-- Passive US Location Hint Banner (Never Auto-Downloads Packs) -->
	{#if locationHint}
		<div
			class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
		>
			<span>
				Detected US location:
				<strong class="font-semibold text-slate-900 dark:text-white">
					{locationHint.stateName} ({locationHint.stateCode})
				</strong>
				— matched locally with zero external lookups. Save local spots on this device anytime.
			</span>
			<button
				type="button"
				onclick={onOpenSettings}
				class="min-h-11 font-semibold text-sky-700 underline hover:text-sky-800 dark:text-sky-400"
			>
				Offline data &amp; saved merchants
			</button>
		</div>
	{/if}

	<!-- Empty Wallet State -->
	{#if walletOnly && walletCount === 0}
		<div
			class="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900"
		>
			<h3 class="text-base font-semibold text-slate-900 dark:text-white">
				Your wallet is empty
			</h3>
			<p class="mx-auto mt-1.5 max-w-md text-sm text-slate-600 dark:text-slate-400">
				Add the cards you carry to see your personal best pick for {selection.label}, or browse
				all cataloged US cards.
			</p>
			<div class="mt-5 flex flex-wrap items-center justify-center gap-3">
				<button
					type="button"
					onclick={onOpenWalletDrawer}
					class="inline-flex min-h-11 items-center rounded-xl bg-sky-700 px-4 text-sm font-semibold text-white hover:bg-sky-800 dark:bg-sky-500 dark:text-slate-950"
				>
					+ Add Cards to My Wallet
				</button>
				<button
					type="button"
					onclick={onShowAllCardsScope}
					class="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
				>
					Browse All Cards
				</button>
			</div>
		</div>

	<!-- No Eligible Wallet Cards State -->
	{:else if !bestPick}
		<div
			class="space-y-4 rounded-2xl border border-rose-200 bg-rose-50/70 p-6 dark:border-rose-900/60 dark:bg-rose-950/30"
		>
			<div class="space-y-1.5">
				<h3 class="text-base font-bold text-rose-950 dark:text-rose-200">
					None of your wallet cards are accepted here
				</h3>
				<p class="text-sm text-rose-900/90 dark:text-rose-300">
					{excludedEvaluations[0]?.ineligibleReason ??
						merchantNetworkAlert ??
						'No cards in your current filter are eligible for this purchase.'}
				</p>
			</div>

			{#if excludedEvaluations.length > 0}
				<ul class="space-y-2">
					{#each excludedEvaluations as item (item.card.id)}
						<li
							class="flex items-center justify-between gap-3 rounded-xl border border-rose-200/80 bg-white/90 px-3.5 py-2.5 text-xs dark:border-rose-900/50 dark:bg-slate-900"
						>
							<span class="font-semibold text-slate-900 dark:text-white">{item.card.name}</span>
							<span class="text-rose-700 dark:text-rose-300">{item.ineligibleReason}</span>
						</li>
					{/each}
				</ul>
			{/if}

			{#if walletOnly}
				<button
					type="button"
					onclick={onShowAllCardsScope}
					class="inline-flex min-h-11 items-center rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950"
				>
					Show Eligible Cards Outside My Wallet
				</button>
			{/if}
		</div>
	{:else}
		<!-- #1 Best Pick Hero Spotlight -->
		<article
			aria-label="Best credit card pick"
			class="best-pick overflow-hidden rounded-2xl border-2 border-emerald-500/80 bg-white shadow-md dark:border-emerald-500/60 dark:bg-slate-900"
		>
			<div
				class="flex flex-wrap items-center justify-between gap-2 bg-emerald-700 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white dark:bg-emerald-500 dark:text-slate-950"
			>
				<span>#1 Best Pick · {includeConditionalBonuses ? 'Includes conditional bonuses' : 'Estimated return'}</span>
				{#if bestPick.isInWallet}
					<span>★ In Your Wallet</span>
				{/if}
			</div>

			<div class="grid grid-cols-1 gap-5 p-4 sm:p-6 md:grid-cols-[260px_1fr]">
				<div class="space-y-3">
					<a
						href={resolve('/card/[slug]', { slug: bestPick.card.id })}
						onclick={(e) => onOpenCard(bestPick.card, e)}
						class="block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
					>
						<CreditCardVisual
							card={bestPick.card}
							size="full"
							inWallet={bestPick.isInWallet}
							liveBadge={formatReturnPct(bestPick.effectiveReturnPct)}
						/>
					</a>
					<div class="flex gap-2">
						<button
							type="button"
							onclick={() => onToggleWallet(bestPick.card.id)}
							aria-pressed={bestPick.isInWallet}
							class="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border text-xs font-semibold transition {bestPick.isInWallet
								? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
								: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}"
						>
							{bestPick.isInWallet ? '★ In Wallet' : '+ Add to Wallet'}
						</button>
						<a
							href={resolve('/card/[slug]', { slug: bestPick.card.id })}
							onclick={(e) => onOpenCard(bestPick.card, e)}
							class="inline-flex min-h-11 items-center justify-center rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950"
						>
							Breakdown
						</a>
					</div>
				</div>

				<div class="order-first flex min-w-0 flex-col justify-between gap-4 md:order-last">
					<div class="space-y-3">
						<div class="flex flex-wrap items-start justify-between gap-3">
							<div class="min-w-0 flex-1 basis-28 sm:basis-44">
								<h3 class="text-base min-[360px]:text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
									{bestPick.card.name}
								</h3>
								<p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
									{bestPick.card.issuerName} ·
									{bestPick.card.annualFeeUsd === 0 ? '$0/yr' : `$${bestPick.card.annualFeeUsd}/yr`}
									· {bestPick.cppUsed.toFixed(2)}¢/{topCurrency?.unitLabel === '%' ? '1%' : 'pt'}
								</p>
							</div>

							<div class="text-right">
								<p class="font-mono text-2xl min-[360px]:text-3xl font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400">
									{bestPick.netRewardUsd !== undefined ? formatRewardUsd(bestPick.netRewardUsd) : formatReturnPct(bestPick.effectiveReturnPct)}
								</p>
								<p class="text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300">
									{#if itemCostUsd !== undefined}
										{formatReturnPct(bestPick.effectiveReturnPct)} on {formatCurrencyUsd(itemCostUsd)}
									{:else}
										{formatRateWithUnit(bestPick.effectiveRate, topCurrency)}
										{topCurrency && topCurrency.unitLabel !== '%' ? topCurrency.unitLabel : 'cash back'}
									{/if}
								</p>
							</div>
						</div>

						{#if runnersUp[0]}
							<p class="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
								{formatRewardGap(bestPick, runnersUp[0], 2)}
							</p>
						{/if}

						<!-- Stacking or Rule Component Breakdown -->
						<div class="flex flex-wrap items-center gap-1.5">
							{#if bestPick.isStacked}
								<span
									class="rounded-md bg-violet-100 px-2 py-0.5 text-xs font-bold text-violet-900 dark:bg-violet-950/70 dark:text-violet-200"
								>
									Stacked
								</span>
							{/if}
							{#each bestPick.components as comp (comp.ruleId + comp.source)}
								<span
									class="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200"
								>
									{comp.label} ({formatRateWithUnit(comp.rateContribution, topCurrency)})
								</span>
							{/each}
						</div>

						<!-- Assumptions, Tips & Warnings -->
						{#if bestPick.assumptions.length > 0}
							<ul class="space-y-1 text-xs text-slate-600 dark:text-slate-400">
								{#each bestPick.assumptions as assumption (assumption)}
									<li>ⓘ {assumption}</li>
								{/each}
							</ul>
						{/if}

						{#if bestPick.methodTip}
							<div
								class="rounded-xl border border-sky-200 bg-sky-50/80 px-3 py-2 text-xs font-medium text-sky-900 dark:border-sky-900/70 dark:bg-sky-950/50 dark:text-sky-200"
							>
								<strong>Tip:</strong> {bestPick.methodTip}
							</div>
						{/if}

						{#if bestPick.warnings.length > 0}
							<ul class="space-y-1 text-xs text-amber-800 dark:text-amber-300">
								{#each bestPick.warnings as warning (warning)}
									<li>⚠ {warning}</li>
								{/each}
							</ul>
						{/if}

						{#if bestPick.missedActivationNotices.length > 0}
							<div
								class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200"
							>
								{#each bestPick.missedActivationNotices as notice (notice)}
									<p>{notice}</p>
								{/each}
							</div>
						{/if}

						<!-- Separate Conditional Potential Disclosure -->
						{#if bestPick.conditionalPotential}
							<div
								class="space-y-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
							>
								<div class="flex flex-wrap items-center justify-between gap-2">
									<span class="font-semibold">
										Conditional potential: up to
										<span class="font-mono tabular-nums">
											{formatReturnPct(bestPick.conditionalPotential.potentialReturnPct)}
										</span>
										{#if bestPick.conditionalPotential.potentialNetRewardUsd !== undefined}
											({formatRewardUsd(bestPick.conditionalPotential.potentialNetRewardUsd)})
										{/if}
									</span>
									{#if !includeConditionalBonuses}
										<button
											type="button"
											onclick={onEnableConditionalBonuses}
											class="min-h-11 rounded-lg bg-amber-900/10 px-2.5 font-semibold text-amber-950 hover:bg-amber-900/20 dark:bg-amber-400/15 dark:text-amber-200"
										>
											Include in ranking
										</button>
									{/if}
								</div>
								{#each bestPick.conditionalPotential.requirements as req (req.label + (req.periodId ?? ''))}
									<div class="flex flex-wrap items-center justify-between gap-2">
										<p>
											{#if req.postDeadlineCaveat && req.activationDeadline}
												Only if activated by {formatShortIsoDate(req.activationDeadline)} ({req.label})
											{:else if req.activationDeadline}
												Requires activation by {formatShortIsoDate(req.activationDeadline)} ({req.label})
											{:else}
												{req.label}
											{/if}
										</p>
										{#if req.eligibility === 'requires_activation' && req.scheduleId && req.periodId}
											<div class="inline-flex items-center gap-1">
												<button
													type="button"
													onclick={() => {
														if (req.scheduleId && req.periodId) {
															onSetRotationActivation(
																bestPick.card.id,
																req.scheduleId,
																req.periodId,
																'activated'
															);
														}
													}}
													class="min-h-11 rounded-lg border border-emerald-600/40 bg-white px-2.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 dark:bg-slate-900 dark:text-emerald-300"
												>
													Activated ✓
												</button>
												<button
													type="button"
													onclick={() => {
														if (req.scheduleId && req.periodId) {
															onSetRotationActivation(
																bestPick.card.id,
																req.scheduleId,
																req.periodId,
																'unactivated'
															);
														}
													}}
													class="min-h-11 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
												>
													{req.postDeadlineCaveat ? 'Missed' : 'Not Activated'}
												</button>
											</div>
										{/if}
									</div>
								{/each}
							</div>
						{/if}
					</div>
				</div>
			</div>
		</article>

		<!-- Top Runners-Up ("Good Options") -->
		{#if runnersUp.length > 0}
			<div class="space-y-2.5">
				<h3 class="text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
					Strong Alternatives ({runnersUp.length})
				</h3>
				<div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
					{#each runnersUp as evalItem, idx (evalItem.card.id)}
						<article
							class="@container flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs transition hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
						>
							<div class="flex items-start gap-3">
								<a
									href={resolve('/card/[slug]', { slug: evalItem.card.id })}
									onclick={(e) => onOpenCard(evalItem.card, e)}
									class="shrink-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
								>
									<span class="sr-only">{evalItem.card.name} details</span>
									<CreditCardVisual
										card={evalItem.card}
										size="mini"
										inWallet={evalItem.isInWallet}
									/>
								</a>

								<div class="min-w-0 flex-1">
									<div class="flex flex-col gap-1 @sm:flex-row @sm:items-start @sm:justify-between @sm:gap-2">
										<div class="min-w-0">
											<a
												href={resolve('/card/[slug]', { slug: evalItem.card.id })}
												onclick={(e) => onOpenCard(evalItem.card, e)}
												class="block wrap-anywhere text-sm font-bold leading-snug text-slate-900 hover:text-sky-700 dark:text-white dark:hover:text-sky-400"
											>
												#{idx + 2} {evalItem.card.name}
											</a>
											<p class="mt-0.5 wrap-anywhere text-xs text-slate-500 dark:text-slate-400">
												{evalItem.components.map((c) => c.label).join(' + ')}
											</p>
										</div>

										<div class="flex shrink-0 flex-wrap items-baseline gap-x-2 font-mono tabular-nums @sm:block @sm:text-right">
											<p class="text-lg font-bold text-slate-900 dark:text-white">
												{evalItem.netRewardUsd !== undefined ? formatRewardUsd(evalItem.netRewardUsd) : formatReturnPct(evalItem.effectiveReturnPct)}
											</p>
											<p class="text-xs text-slate-500 empty:hidden dark:text-slate-400">{alternativeRate(evalItem)}</p>
										</div>
									</div>

									<div class="mt-2 flex flex-wrap items-center gap-1.5">
										<span
											class="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300"
										>
											{formatRewardGap(evalItem, bestPick, 1)}
										</span>
										{#if evalItem.isStacked}
											<span
												class="rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-semibold text-violet-900 dark:bg-violet-950/70 dark:text-violet-200"
											>
												Stacked
											</span>
										{/if}
										{#if evalItem.conditionalPotential}
											<span
												class="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-950/70 dark:text-amber-200"
											>
												Potential up to {formatReturnPct(
													evalItem.conditionalPotential.potentialReturnPct
												)}
												{#if evalItem.conditionalPotential.requirements.some((r) => r.postDeadlineCaveat)}
													(if activated)
												{/if}
											</span>
										{/if}
									</div>

									{#if evalItem.methodTip}
										<p class="mt-1.5 text-[11px] font-medium text-sky-800 dark:text-sky-300">
											Tip: {evalItem.methodTip}
										</p>
									{/if}

									{#if evalItem.missedActivationNotices.length > 0}
										<p class="mt-1.5 text-[11px] text-rose-700 dark:text-rose-300">
											{evalItem.missedActivationNotices[0]}
										</p>
									{/if}
								</div>
							</div>

							<div class="flex items-center justify-end gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
								<button
									type="button"
									onclick={() => onToggleWallet(evalItem.card.id)}
									aria-pressed={evalItem.isInWallet}
									class="inline-flex min-h-11 items-center rounded-lg px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
								>
									{evalItem.isInWallet ? '★ In Wallet' : '+ Wallet'}
								</button>
								<a
									href={resolve('/card/[slug]', { slug: evalItem.card.id })}
									onclick={(e) => onOpenCard(evalItem.card, e)}
									class="inline-flex min-h-11 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
								>
									Details & Cap Slider
								</a>
							</div>
						</article>
					{/each}
				</div>
			</div>
		{/if}

		<!-- Collapsed: Other Eligible Cards (Base Rate) -->
		{#if baselineCards.length > 0}
			<div class="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
				<button
					type="button"
					aria-expanded={showBaseline}
					onclick={() => (showBaseline = !showBaseline)}
					class="flex min-h-12 w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50"
				>
					<span>Other eligible cards (base rate · {baselineCards.length})</span>
					<span class="font-mono text-xs">{showBaseline ? '▾' : '▸'}</span>
				</button>
				{#if showBaseline}
					<ul class="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
						{#each baselineCards as item (item.card.id)}
							<li class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
								<div class="min-w-0">
									<a
										href={resolve('/card/[slug]', { slug: item.card.id })}
										onclick={(e) => onOpenCard(item.card, e)}
										class="font-semibold text-slate-900 hover:text-sky-700 dark:text-white dark:hover:text-sky-400"
									>
										{item.card.name}
									</a>
									{#if item.conditionalPotential}
										<span
											class="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-950/70 dark:text-amber-200"
										>
											Conditional up to {formatReturnPct(item.conditionalPotential.potentialReturnPct)}
										</span>
									{/if}
									{#if item.missedActivationNotices.length > 0}
										<p class="text-[11px] text-rose-700 dark:text-rose-300">
											{item.missedActivationNotices[0]}
										</p>
									{/if}
								</div>
								<div class="flex items-center gap-3">
									<span class="font-mono text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
										{formatReturnPct(item.effectiveReturnPct)}
									</span>
									<a
										href={resolve('/card/[slug]', { slug: item.card.id })}
										onclick={(e) => onOpenCard(item.card, e)}
										class="inline-flex min-h-11 items-center rounded-lg px-2.5 text-xs font-semibold text-sky-700 hover:bg-sky-50 dark:text-sky-400"
									>
										Details
									</a>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}

		<!-- Collapsed: Excluded / Not Accepted Cards -->
		{#if excludedEvaluations.length > 0}
			<div class="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
				<button
					type="button"
					aria-expanded={showExcluded}
					onclick={() => (showExcluded = !showExcluded)}
					class="flex min-h-12 w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/50"
				>
					<span>Not accepted / excluded here ({excludedEvaluations.length})</span>
					<span class="font-mono text-xs">{showExcluded ? '▾' : '▸'}</span>
				</button>
				{#if showExcluded}
					<ul class="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
						{#each excludedEvaluations as item (item.card.id)}
							<li class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
								<span class="font-semibold text-slate-800 dark:text-slate-200">
									{item.card.name}
								</span>
								<span class="text-rose-700 dark:text-rose-300">
									{item.ineligibleReason ?? 'Not eligible'}
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}
	{/if}
</section>

<style>
	@media (prefers-reduced-motion: no-preference) {
		.best-pick {
			animation: reveal 180ms ease-out;
		}
		@keyframes reveal {
			from { opacity: 0; transform: translateY(6px); }
			to { opacity: 1; transform: translateY(0); }
		}
	}
</style>
