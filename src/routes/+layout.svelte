<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import WalletDrawer from '$lib/components/WalletDrawer.svelte';
	import SettingsDrawer from '$lib/components/SettingsDrawer.svelte';
	import { purgeBrowserLocalData } from '$lib/offline/clear-local-data.js';
	import { datasetStore } from '$lib/stores/dataset.svelte.js';
	import { applyThemeToDocument, preferencesStore } from '$lib/stores/preferences.svelte.js';
	import { sessionStore } from '$lib/stores/session.svelte.js';
	import { uiStore } from '$lib/stores/ui.svelte.js';

	let { children } = $props();

	onMount(() => {
		preferencesStore.init();
		sessionStore.refreshReferenceDate();
		if (preferencesStore.value.walletOnlyDefault && preferencesStore.value.walletCardIds.length > 0) {
			sessionStore.walletOnly = true;
		}

		void datasetStore.bootstrapClient();

		// Refresh local referenceDate when a suspended/backgrounded tab resumes or crosses midnight
		const syncReferenceDate = () => {
			sessionStore.refreshReferenceDate();
		};
		const onVisibilityChange = () => {
			if (document.visibilityState === 'visible') {
				syncReferenceDate();
			}
		};
		document.addEventListener('visibilitychange', onVisibilityChange);
		window.addEventListener('focus', syncReferenceDate);
		window.addEventListener('pageshow', syncReferenceDate);
		const midnightCheckTimer = window.setInterval(syncReferenceDate, 60_000);

		// Listen for OS color-scheme changes when theme is set to 'system'
		const mq =
			typeof window !== 'undefined' && typeof window.matchMedia === 'function'
				? window.matchMedia('(prefers-color-scheme: dark)')
				: null;
		const onSchemeChange = () => {
			if (preferencesStore.value.theme === 'system') {
				applyThemeToDocument('system');
			}
		};
		mq?.addEventListener('change', onSchemeChange);
		return () => {
			document.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('focus', syncReferenceDate);
			window.removeEventListener('pageshow', syncReferenceDate);
			window.clearInterval(midnightCheckTimer);
			mq?.removeEventListener('change', onSchemeChange);
		};
	});

	// Keep activeSelection in sync if a saved merchant mapping is deleted in Settings or another tab
	$effect(() => {
		const sel = sessionStore.activeSelection;
		if (sel?.savedMerchantKey && !preferencesStore.value.savedMerchantCategories[sel.savedMerchantKey]) {
			sessionStore.setSelection(
				{
					...sel,
					id: `manual:${sel.categoryId}`,
					kind: 'inferred',
					subtitle: `Selected category · ${sel.category.name}`,
					savedMerchantKey: undefined
				},
				{
					locationHint: sessionStore.activeLocationHint,
					suggestedSubcategories: sessionStore.suggestedSubcategories
				}
			);
		}
	});

	async function handleClearAllLocalData(): Promise<{ ok: boolean; error?: string }> {
		const purgeReport = await purgeBrowserLocalData();
		const resetRes = preferencesStore.resetAll();
		sessionStore.clearAllSession();
		if (!purgeReport.ok || !resetRes.ok) {
			const errors = [
				...purgeReport.errors,
				...(!resetRes.ok ? [resetRes.error] : [])
			];
			return {
				ok: false,
				error: errors[0] ?? 'In-memory session cleared, but browser storage could not be fully purged.'
			};
		}
		return { ok: true };
	}

	function handleRemoveSavedMerchant(normalizedKey: string): void {
		const res = preferencesStore.removeSavedMerchantCategory(normalizedKey);
		if (!res.ok) return;
		const sel = sessionStore.activeSelection;
		if (sel && sel.savedMerchantKey === normalizedKey) {
			sessionStore.setSelection(
				{
					...sel,
					id: `manual:${sel.categoryId}`,
					kind: 'inferred',
					subtitle: `Selected category · ${sel.category.name}`,
					savedMerchantKey: undefined
				},
				{
					locationHint: sessionStore.activeLocationHint,
					suggestedSubcategories: sessionStore.suggestedSubcategories
				}
			);
		}
	}
</script>

<div class="flex min-h-screen flex-col">
	<header
		class="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95"
	>
		<div class="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-2 sm:px-6">
			<a
				href={resolve('/')}
				onclick={() => sessionStore.clearSearch()}
				class="inline-flex min-h-11 items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 dark:text-white"
			>
				<span
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-xs font-extrabold tracking-tight text-sky-400 dark:bg-sky-500/20"
					aria-hidden="true"
				>
					CW
				</span>
				<span>CardWise</span>
			</a>

			<div class="flex items-center gap-1.5 sm:gap-2">
				{#if datasetStore.offlineReady}
					<span
						class="hidden rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 md:inline-flex dark:border-emerald-900/60 dark:bg-emerald-950/60 dark:text-emerald-300"
					>
						Ready Offline ✓
					</span>
				{/if}

				<button
					type="button"
					onclick={() => uiStore.openWallet()}
					aria-label={`Wallet ${preferencesStore.value.walletCardIds.length}, Open My Wallet`}
					class="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 sm:text-sm dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
				>
					<span>Wallet</span>
					<span
						class="rounded-full bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-200"
					>
						{preferencesStore.value.walletCardIds.length}
					</span>
				</button>

				<button
					type="button"
					onclick={() => uiStore.openSettings()}
					aria-label="Open Settings, Offline Data & Privacy"
					class="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
				>
					<svg
						class="h-5 w-5"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<circle cx="12" cy="12" r="3" />
						<path
							d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
						/>
					</svg>
				</button>
			</div>
		</div>
	</header>

	<main class="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6 sm:py-6">
		{#if preferencesStore.storageBlocked}
			<div
				role="alert"
				class="mb-4 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200"
			>
				Browser storage is blocked. CardWise works in memory for this session, but wallet and
				preference changes will not persist after reload.
			</div>
		{/if}
		{@render children()}
	</main>

	<footer
		class="border-t border-slate-200 py-6 text-center text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400"
	>
		<div class="mx-auto max-w-3xl space-y-1.5 px-4">
			<p class="font-medium text-slate-700 dark:text-slate-300">
				Searches, purchase calculations, and wallet information remain entirely on your device. No
				financial accounts, tracking, or personal information are required.
			</p>
			{#if datasetStore.manifest}
				<p class="font-mono text-[11px] text-slate-600 dark:text-slate-400">
					Catalog v{datasetStore.manifest.datasetVersion} · Verified {datasetStore.manifest.latestVerifiedAt}
				</p>
			{/if}
		</div>
	</footer>
</div>

{#if uiStore.walletDrawerOpen && datasetStore.catalog}
	<WalletDrawer
		cards={datasetStore.catalog.cards}
		walletCardIds={preferencesStore.value.walletCardIds}
		chosenCategoriesByCard={preferencesStore.value.chosenCategoriesByCard}
		chosenCategoriesByCardPeriod={preferencesStore.value.chosenCategoriesByCardPeriod}
		referenceDate={sessionStore.referenceDate}
		onClose={() => uiStore.closeAll()}
		onToggleWallet={(cardId) => preferencesStore.toggleWalletCard(cardId)}
		onToggleChoiceRule={(card, ruleId) =>
			preferencesStore.toggleChoiceRule(card, ruleId, sessionStore.referenceDate)}
		onReconfirmPreviousQuarterChoices={(card) =>
			preferencesStore.reconfirmPreviousQuarterChoices(card, sessionStore.referenceDate)}
	/>
{/if}

{#if uiStore.settingsDrawerOpen}
	<SettingsDrawer
		preferences={preferencesStore.value}
		currencies={datasetStore.catalog?.currencies ?? []}
		categories={datasetStore.catalog?.categories ?? []}
		manifest={datasetStore.manifest}
		attribution={datasetStore.catalog?.buildMeta.attribution ?? []}
		offlineReady={datasetStore.offlineReady}
		updateStatus={datasetStore.updateStatus}
		updateMessage={datasetStore.updateMessage}
		storageBlocked={preferencesStore.storageBlocked}
		storageError={preferencesStore.lastStorageError}
		onClose={() => uiStore.closeAll()}
		onThemeChange={(theme) => preferencesStore.setTheme(theme)}
		onValuationModeChange={(mode) => preferencesStore.setValuationMode(mode)}
		onCustomCppChange={(curId, cpp) => preferencesStore.setCustomCpp(curId, cpp)}
		onResetCustomCpp={() => preferencesStore.resetAllCustomCpp()}
		onRemoveSavedMerchant={handleRemoveSavedMerchant}
		onCheckDatasetUpdate={() => datasetStore.checkForAtomicUpdate({ force: true })}
		onClearAllLocalData={handleClearAllLocalData}
	/>
{/if}
