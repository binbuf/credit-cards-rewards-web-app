<script lang="ts">
	import { onMount } from 'svelte';
	import { pushState, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import CardDetailSheet from '$lib/components/CardDetailSheet.svelte';
	import CardGallery from '$lib/components/CardGallery.svelte';
	import RankedResults from '$lib/components/RankedResults.svelte';
	import RefinementBar from '$lib/components/RefinementBar.svelte';
	import SearchOmnibox from '$lib/components/SearchOmnibox.svelte';
	import { buildCatalogIndexes, evaluateCatalog, type EvaluationContext } from '$lib/engine/index.js';
	import type { CreditCard } from '$lib/schemas/index.js';
	import type { LocationHint, SearchResultItem } from '$lib/search/index.js';
	import { datasetStore } from '$lib/stores/dataset.svelte.js';
	import { preferencesStore } from '$lib/stores/preferences.svelte.js';
	import { sessionStore } from '$lib/stores/session.svelte.js';
	import { uiStore } from '$lib/stores/ui.svelte.js';
	import type { PageData } from './$types.js';

	let { data }: { data: PageData } = $props();

	// Hydrate datasetStore synchronously from prerendered data so SSR & cold offline load work instantly
	$effect.pre(() => {
		datasetStore.hydrateInitial({
			catalog: data.catalog,
			manifest: data.manifest,
			gazetteer: data.gazetteer
		});
	});

	let activeCatalog = $derived(datasetStore.catalog ?? data.catalog);
	let ssrFallbackIndexes = $derived(buildCatalogIndexes(data.catalog));
	let activeIndexes = $derived(datasetStore.indexes ?? ssrFallbackIndexes);
	let activeSearchEngine = $derived(datasetStore.searchEngine);

	// Optional deep-link category support (?category=<curatedCategoryId>) — client-only for static prerender safety
	onMount(() => {
		const params = new URLSearchParams(window.location.search);
		const catParam = params.get('category');
		if (catParam && activeSearchEngine && !sessionStore.activeSelection) {
			const manual = activeSearchEngine.createManualCategorySelection(catParam);
			if (manual) {
				sessionStore.setSelection(manual, { query: manual.label });
			}
		}
	});

	let evaluationResult = $derived.by(() => {
		const sel = sessionStore.activeSelection;
		if (!sel || !activeIndexes) return null;

		const ctx: EvaluationContext = {
			categoryId: sel.categoryId,
			searchConfidence: sel.confidence,
			...(sel.merchant ? { merchant: sel.merchant } : {}),
			queryLabel: sel.label,
			...(sessionStore.itemCostUsd !== undefined ? { itemCostUsd: sessionStore.itemCostUsd } : {}),
			channel: sessionStore.channel,
			paymentMethod: sessionStore.paymentMethod,
			isForeignTransaction: sessionStore.isForeignTransaction,
			valuationMode: preferencesStore.value.valuationMode,
			customCppByCurrency: preferencesStore.value.customCppByCurrency,
			walletCardIds: preferencesStore.walletSet,
			chosenCategoriesByCard: preferencesStore.value.chosenCategoriesByCard,
			chosenCategoriesByCardPeriod: preferencesStore.value.chosenCategoriesByCardPeriod,
			rotationActivationByPeriod: preferencesStore.value.rotationActivationByPeriod,
			ephemeralCapUsedByGroup: sessionStore.ephemeralCapUsedByGroup,
			includeConditionalBonuses: sessionStore.includeConditionalBonuses,
			referenceDate: sessionStore.referenceDate
		};

		return evaluateCatalog(activeIndexes, ctx);
	});

	// Shallow-routed Card Detail Sheet state
	let fallbackSelectedSlug = $state<string | null>(null);
	let selectedCardSlug = $derived(page.state.selectedCardSlug ?? fallbackSelectedSlug);
	let selectedCard = $derived(
		selectedCardSlug ? activeCatalog.cards.find((c) => c.id === selectedCardSlug) ?? null : null
	);
	let selectedCardEvaluation = $derived(
		selectedCard && evaluationResult
			? evaluationResult.evaluations.find((e) => e.card.id === selectedCard.id)
			: undefined
	);

	function syncUrlCategory(categoryId: string | null): void {
		try {
			const baseHome = resolve('/');
			const target = categoryId
				? `${baseHome}?category=${encodeURIComponent(categoryId)}`
				: baseHome;
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- Built directly from resolve('/')
			replaceState(target, page.state);
		} catch {
			// Ignore if history API unavailable
		}
	}

	function handleSelectSearchItem(
		item: SearchResultItem,
		meta: {
			queryText: string;
			locationHint?: LocationHint;
			suggestedSubcategories?: SearchResultItem[];
			isCategoryChip?: boolean;
		}
	): void {
		sessionStore.setSelection(item, {
			query: meta.queryText,
			locationHint: meta.locationHint ?? null,
			suggestedSubcategories: meta.suggestedSubcategories ?? []
		});
		// URL Hygiene: ONLY canonical category IDs from explicit category chips may appear in URL;
		// NEVER encode merchant names, local place strings, amounts, or refinements in URL!
		if (meta.isCategoryChip && item.kind === 'category') {
			syncUrlCategory(item.categoryId);
		} else {
			syncUrlCategory(null);
		}
	}

	function handleClearSearch(): void {
		sessionStore.clearSearch();
		syncUrlCategory(null);
	}

	function handleOverrideCategory(categoryId: string): void {
		if (!activeSearchEngine || !sessionStore.activeSelection) return;
		const manual = activeSearchEngine.createManualCategorySelection(categoryId, {
			label: sessionStore.activeSelection.label,
			...(sessionStore.activeSelection.merchant
				? { merchant: sessionStore.activeSelection.merchant }
				: {})
		});
		if (manual) {
			sessionStore.setSelection(manual, {
				locationHint: sessionStore.activeLocationHint,
				suggestedSubcategories: []
			});
		}
	}

	function handleSaveMerchantCategory(label: string, categoryId: string): void {
		const res = preferencesStore.saveMerchantCategory(
			label,
			categoryId,
			sessionStore.referenceDate
		);
		if (!res.ok) return;
		if (activeSearchEngine && sessionStore.activeSelection) {
			const updated = activeSearchEngine.createManualCategorySelection(categoryId, {
				label,
				savedMerchantKey: res.key
			});
			if (updated) {
				sessionStore.setSelection(updated, {
					locationHint: sessionStore.activeLocationHint,
					suggestedSubcategories: []
				});
			}
		}
	}

	function handleRemoveSavedMerchantCategory(normalizedKey: string): void {
		const res = preferencesStore.removeSavedMerchantCategory(normalizedKey);
		if (!res.ok) return;
		if (
			sessionStore.activeSelection &&
			sessionStore.activeSelection.savedMerchantKey === normalizedKey &&
			activeSearchEngine
		) {
			const updated = activeSearchEngine.createManualCategorySelection(
				sessionStore.activeSelection.categoryId,
				{ label: sessionStore.activeSelection.label }
			);
			if (updated) {
				sessionStore.setSelection(updated, {
					locationHint: sessionStore.activeLocationHint,
					suggestedSubcategories: []
				});
			}
		}
	}

	function handleOpenCardSheet(card: CreditCard, event?: MouseEvent): void {
		if (event) {
			if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
				return;
			}
			event.preventDefault();
		}
		try {
			pushState(resolve('/card/[slug]', { slug: card.id }), {
				selectedCardSlug: card.id
			});
			fallbackSelectedSlug = null;
		} catch {
			fallbackSelectedSlug = card.id;
		}
	}

	function handleCloseCardSheet(): void {
		if (page.state.selectedCardSlug) {
			history.back();
		} else {
			fallbackSelectedSlug = null;
		}
	}
</script>

<svelte:head>
	<title>CardWise — Privacy-First US Credit Card Rewards Optimizer</title>
</svelte:head>

<div class="space-y-3 sm:space-y-6">
	<!-- Hero Header & Sticky Search Surface -->
	<section class="space-y-4">
		<div class={sessionStore.activeSelection ? 'sr-only sm:not-sr-only sm:pb-4' : 'space-y-1'}>
			<h1 class="text-xl min-[360px]:text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
				Best Card for Any Purchase
			</h1>
			{#if !sessionStore.activeSelection}
				<p class="text-sm text-slate-600 dark:text-slate-400">
					Compare rewards offline. No sign-in or tracking.
				</p>
			{/if}
		</div>

		<div
			class="sticky top-[61px] z-20 -mx-4 border-y border-slate-200/80 bg-slate-50/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border sm:bg-white/95 sm:p-4 sm:shadow-xs dark:border-slate-800 dark:bg-slate-950/95 sm:dark:bg-slate-900/95"
		>
			<div class="space-y-3">
				<SearchOmnibox
					searchEngine={activeSearchEngine}
					savedMerchantCategories={preferencesStore.value.savedMerchantCategories}
					categories={activeCatalog.categories}
					query={sessionStore.query}
					activeSelection={sessionStore.activeSelection}
					onQueryChange={(v) => {
						if (sessionStore.activeSelection) handleClearSearch();
						sessionStore.query = v;
					}}
					onSelect={handleSelectSearchItem}
					onClear={handleClearSearch}
				/>

				<RefinementBar
					valuationMode={preferencesStore.value.valuationMode}
					walletOnly={sessionStore.walletOnly}
					walletCount={preferencesStore.value.walletCardIds.length}
					itemCostUsd={sessionStore.itemCostUsd}
					channel={sessionStore.channel}
					paymentMethod={sessionStore.paymentMethod}
					isForeignTransaction={sessionStore.isForeignTransaction}
					includeConditionalBonuses={sessionStore.includeConditionalBonuses}
					activeRefinementCount={sessionStore.activeRefinementCount}
					onValuationModeChange={(mode) => preferencesStore.setValuationMode(mode)}
					onWalletOnlyToggle={() => (sessionStore.walletOnly = !sessionStore.walletOnly)}
					bind:amountInput={sessionStore.amountInput}
					onChannelChange={(ch) => (sessionStore.channel = ch)}
					onPaymentMethodChange={(pm) => (sessionStore.paymentMethod = pm)}
					onForeignToggle={() =>
						(sessionStore.isForeignTransaction = !sessionStore.isForeignTransaction)}
					onConditionalToggle={() =>
						(sessionStore.includeConditionalBonuses = !sessionStore.includeConditionalBonuses)}
					onResetRefinements={() => sessionStore.resetRefinements()}
				/>
				{#if !sessionStore.activeSelection && sessionStore.itemCostUsd !== undefined}
					<p class="text-sm font-medium text-sky-800 dark:text-sky-300" role="status">
						Choose a category or store to see your estimated reward.
					</p>
				{/if}
			</div>
		</div>
	</section>

	<!-- Main Content: Filtered Recommendations OR Default All-Cards Showcase -->
	{#if sessionStore.activeSelection && evaluationResult && activeIndexes}
		<RankedResults
			selection={sessionStore.activeSelection}
			{evaluationResult}
			categories={activeCatalog.categories}
			currencyById={activeIndexes.currencyById}
			savedMerchantCategories={preferencesStore.value.savedMerchantCategories}
			storageError={preferencesStore.lastStorageError}
			walletOnly={sessionStore.walletOnly}
			walletCount={preferencesStore.value.walletCardIds.length}
			itemCostUsd={sessionStore.itemCostUsd}
			channel={sessionStore.channel}
			includeConditionalBonuses={sessionStore.includeConditionalBonuses}
			locationHint={sessionStore.activeLocationHint}
			suggestedSubcategories={sessionStore.suggestedSubcategories}
			onSelectSubcategory={(sub) =>
				sessionStore.setSelection(sub, {
					locationHint: sessionStore.activeLocationHint,
					suggestedSubcategories: sessionStore.suggestedSubcategories
				})}
			onOverrideCategory={handleOverrideCategory}
			onSaveMerchantCategory={handleSaveMerchantCategory}
			onRemoveSavedMerchantCategory={handleRemoveSavedMerchantCategory}
			onToggleWallet={(cardId) => preferencesStore.toggleWalletCard(cardId)}
			onOpenCard={handleOpenCardSheet}
			onSetRotationActivation={(cardId, schedId, perId, state) =>
				preferencesStore.setRotationActivation(cardId, schedId, perId, state)}
			onOpenWalletDrawer={() => uiStore.openWallet()}
			onShowAllCardsScope={() => (sessionStore.walletOnly = false)}
			onEnableConditionalBonuses={() => (sessionStore.includeConditionalBonuses = true)}
			onOpenSettings={() => uiStore.openSettings()}
			onClearSearch={handleClearSearch}
		/>
	{:else if activeIndexes}
		<CardGallery
			cards={activeCatalog.cards}
			rotationById={activeIndexes.rotationById}
			walletSet={preferencesStore.walletSet}
			walletOnly={sessionStore.walletOnly}
			issuerFilter={sessionStore.issuerFilter}
			networkFilter={sessionStore.networkFilter}
			showLegacyCards={sessionStore.showLegacyCards}
			referenceDate={sessionStore.referenceDate}
			onIssuerFilterChange={(v) => (sessionStore.issuerFilter = v)}
			onNetworkFilterChange={(v) => (sessionStore.networkFilter = v)}
			onShowLegacyChange={(v) => (sessionStore.showLegacyCards = v)}
			onToggleWallet={(cardId) => preferencesStore.toggleWalletCard(cardId)}
			onOpenCard={handleOpenCardSheet}
			onOpenWalletDrawer={() => uiStore.openWallet()}
			onBrowseAll={() => (sessionStore.walletOnly = false)}
		/>
	{/if}
</div>

{#if selectedCard && activeIndexes}
	<CardDetailSheet
		card={selectedCard}
		currency={activeIndexes.currencyById.get(selectedCard.currencyId)}
		rotation={selectedCard.rotationalScheduleId
			? activeIndexes.rotationById.get(selectedCard.rotationalScheduleId)
			: undefined}
		evaluation={selectedCardEvaluation}
		itemCostUsd={sessionStore.itemCostUsd}
		inWallet={preferencesStore.hasCardInWallet(selectedCard.id)}
		chosenRuleIds={preferencesStore.getChosenTokensForCard(selectedCard, sessionStore.referenceDate)}
		previousQuarterChoices={preferencesStore.getPreviousQuarterChoices(
			selectedCard,
			sessionStore.referenceDate
		)}
		rotationActivationByPeriod={preferencesStore.value.rotationActivationByPeriod}
		ephemeralCapUsedByGroup={sessionStore.ephemeralCapUsedByGroup}
		referenceDate={sessionStore.referenceDate}
		onClose={handleCloseCardSheet}
		onToggleWallet={(cardId) => preferencesStore.toggleWalletCard(cardId)}
		onToggleChoiceRule={(card, ruleId) =>
			preferencesStore.toggleChoiceRule(card, ruleId, sessionStore.referenceDate)}
		onReconfirmPreviousQuarterChoices={(card) =>
			preferencesStore.reconfirmPreviousQuarterChoices(card, sessionStore.referenceDate)}
		onSetRotationActivation={(cardId, schedId, perId, state) =>
			preferencesStore.setRotationActivation(cardId, schedId, perId, state)}
		onSetCapUsed={(cardId, capGroup, amount) =>
			sessionStore.setCapUsed(cardId, capGroup, amount)}
	/>
{/if}
