<script lang="ts">
	import type {
		AttributionSource,
		Category,
		DatasetManifest,
		LocalUserPreferences,
		RewardCurrency
	} from '$lib/schemas/index.js';
	import type { DatasetUpdateStatus } from '$lib/stores/dataset.svelte.js';
	import { createFocusTrap } from '$lib/utils/focus-trap.js';

	interface Props {
		preferences: LocalUserPreferences;
		currencies: RewardCurrency[];
		categories: Category[];
		manifest: DatasetManifest | null;
		attribution: AttributionSource[];
		offlineReady: boolean;
		updateStatus: DatasetUpdateStatus;
		updateMessage: string | null;
		storageBlocked?: boolean;
		storageError?: string | null;
		onClose: () => void;
		onThemeChange: (theme: LocalUserPreferences['theme']) => void;
		onValuationModeChange: (mode: 'cash' | 'travel') => void;
		onCustomCppChange: (currencyId: string, cpp: number | null) => void;
		onResetCustomCpp: () => void;
		onRemoveSavedMerchant: (normalizedKey: string) => void;
		onCheckDatasetUpdate: () => Promise<void>;
		onClearAllLocalData: () => Promise<{ ok: boolean; error?: string }>;
	}

	let {
		preferences,
		currencies,
		categories,
		manifest,
		attribution,
		offlineReady,
		updateStatus,
		updateMessage,
		storageBlocked = false,
		storageError = null,
		onClose,
		onThemeChange,
		onValuationModeChange,
		onCustomCppChange,
		onResetCustomCpp,
		onRemoveSavedMerchant,
		onCheckDatasetUpdate,
		onClearAllLocalData
	}: Props = $props();

	let categoryNameById = $derived(new Map(categories.map((c) => [c.id, c.name])));
	let savedMerchantEntries = $derived(
		Object.entries(preferences.savedMerchantCategories ?? {})
			.map(([key, mapping]) => ({
				key,
				label: mapping.label,
				categoryName: categoryNameById.get(mapping.categoryId) ?? mapping.categoryId,
				savedAt: mapping.savedAt
			}))
			.sort((a, b) => a.label.localeCompare(b.label))
	);

	let confirmingClear = $state(false);
	let clearCompletedMessage = $state<string | null>(null);
	let clearErrorMessage = $state<string | null>(null);
	let isClearing = $state(false);

	let editableCurrencies = $derived(
		currencies
			.filter((c) => c.unitLabel !== '%')
			.map((cur) => ({
				cur,
				presetVal:
					preferences.valuationMode === 'travel'
						? cur.valuations.travelValueCpp
						: cur.valuations.cashValueCpp,
				customVal: preferences.customCppByCurrency[cur.id]
			}))
	);

	async function handleConfirmClear(): Promise<void> {
		isClearing = true;
		clearErrorMessage = null;
		clearCompletedMessage = null;
		try {
			const res = await onClearAllLocalData();
			confirmingClear = false;
			if (res.ok) {
				clearCompletedMessage =
					'All local wallet data, preferences, and downloaded packs have been cleared.';
			} else {
				clearErrorMessage =
					res.error ??
					'In-memory session cleared, but browser storage could not be purged.';
			}
		} catch (err) {
			confirmingClear = false;
			clearErrorMessage =
				err instanceof Error
					? err.message
					: 'In-memory session cleared, but browser storage could not be purged.';
		} finally {
			isClearing = false;
		}
	}
</script>

<div class="fixed inset-0 z-50 flex justify-end">
	<div
		class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
		aria-hidden="true"
		onclick={onClose}
	></div>

	<div
		role="dialog"
		aria-modal="true"
		aria-labelledby="settings-drawer-title"
		tabindex="-1"
		{@attach createFocusTrap({ onEscape: onClose })}
		class="relative z-10 flex h-full w-full max-w-lg flex-col bg-white shadow-2xl dark:bg-slate-900"
	>
		<!-- Header -->
		<div class="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
			<div>
				<h2 id="settings-drawer-title" class="text-lg font-bold text-slate-900 dark:text-white">
					Settings, Offline Data & Privacy
				</h2>
				<p class="text-xs text-slate-500 dark:text-slate-400">
					All preferences live strictly on this device.
				</p>
			</div>
			<button
				type="button"
				onclick={onClose}
				aria-label="Close settings"
				class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
			>
				<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path d="M18 6 6 18M6 6l12 12" stroke-linecap="round" />
				</svg>
			</button>
		</div>

		<!-- Body -->
		<div class="flex-1 space-y-6 overflow-y-auto px-5 py-5">
			{#if storageBlocked}
				<div
					role="alert"
					class="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/60 dark:text-amber-200"
				>
					Browser storage is blocked. Changes apply in memory for this session only and will not
					persist after reload.
				</div>
			{/if}

			{#if clearErrorMessage}
				<div
					role="alert"
					class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/60 dark:text-rose-200"
				>
					{clearErrorMessage}
				</div>
			{/if}

			{#if clearCompletedMessage}
				<div
					role="status"
					class="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"
				>
					{clearCompletedMessage}
				</div>
			{/if}

			<!-- Appearance -->
			<section class="space-y-2.5">
				<h3 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
					Appearance
				</h3>
				<div class="grid grid-cols-3 gap-2" role="group" aria-label="Color theme">
					{#each ['system', 'light', 'dark'] as mode (mode)}
						<button
							type="button"
							aria-pressed={preferences.theme === mode}
							onclick={() => onThemeChange(mode as LocalUserPreferences['theme'])}
							class="min-h-11 rounded-xl border text-xs font-semibold capitalize transition {preferences.theme ===
							mode
								? 'border-sky-700 bg-sky-700 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
								: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}"
						>
							{mode}
						</button>
					{/each}
				</div>
			</section>

			<!-- Point Valuations -->
			<section class="space-y-3">
				<div class="flex items-center justify-between gap-2">
					<h3 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
						Point Valuations (¢ per point)
					</h3>
					{#if Object.keys(preferences.customCppByCurrency).length > 0}
						<button
							type="button"
							onclick={onResetCustomCpp}
							class="min-h-11 px-2 text-xs font-semibold text-sky-700 hover:underline dark:text-sky-400"
						>
							Reset defaults
						</button>
					{/if}
				</div>

				<div class="grid grid-cols-2 gap-2" role="group" aria-label="Default valuation preset">
					<button
						type="button"
						aria-pressed={preferences.valuationMode === 'cash'}
						onclick={() => onValuationModeChange('cash')}
						class="min-h-11 rounded-xl border text-xs font-semibold transition {preferences.valuationMode ===
						'cash'
							? 'border-sky-700 bg-sky-700 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
							: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}"
					>
						Cash Value Preset
					</button>
					<button
						type="button"
						aria-pressed={preferences.valuationMode === 'travel'}
						onclick={() => onValuationModeChange('travel')}
						class="min-h-11 rounded-xl border text-xs font-semibold transition {preferences.valuationMode ===
						'travel'
							? 'border-sky-700 bg-sky-700 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
							: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}"
					>
						Travel Value Preset
					</button>
				</div>

				<div class="space-y-2">
					{#each editableCurrencies as row (row.cur.id)}
						<div class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800">
							<div class="min-w-0">
								<p class="truncate text-xs font-semibold text-slate-900 dark:text-white">
									{row.cur.name}
								</p>
								<p class="font-mono text-[11px] text-slate-500 dark:text-slate-400">
									Default ({preferences.valuationMode}): {row.presetVal.toFixed(2)}¢
								</p>
							</div>
							<div class="flex items-center gap-1.5">
								<input
									type="number"
									min="0.1"
									max="20"
									step="0.1"
									aria-label={`Custom cents per point for ${row.cur.name}`}
									placeholder={row.presetVal.toFixed(2)}
									value={row.customVal ?? ''}
									onchange={(e) => {
										const raw = (e.currentTarget as HTMLInputElement).value.trim();
										if (!raw) {
											onCustomCppChange(row.cur.id, null);
										} else {
											const parsed = Number.parseFloat(raw);
											onCustomCppChange(row.cur.id, Number.isFinite(parsed) && parsed > 0 ? parsed : null);
										}
									}}
									class="min-h-11 w-20 rounded-lg border border-slate-300 bg-white px-2.5 text-right font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
								/>
								<span class="font-mono text-xs text-slate-500">¢</span>
							</div>
						</div>
					{/each}
				</div>
			</section>

			<!-- Offline Dataset Status & Atomic Update Check -->
			<section class="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
				<div class="flex items-center justify-between gap-2">
					<h3 class="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
						Offline Catalog & Atomic Updates
					</h3>
					<span
						class="rounded-full px-2.5 py-0.5 text-[11px] font-semibold {offlineReady
							? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/80 dark:text-emerald-300'
							: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}"
					>
						{offlineReady ? 'Ready Offline ✓' : 'Caching...'}
					</span>
				</div>

				{#if manifest}
					<dl class="grid grid-cols-2 gap-2 text-xs">
						<div>
							<dt class="text-slate-500 dark:text-slate-400">Dataset Version</dt>
							<dd class="font-mono font-semibold text-slate-900 dark:text-white">
								v{manifest.datasetVersion}
							</dd>
						</div>
						<div>
							<dt class="text-slate-500 dark:text-slate-400">Latest Verified</dt>
							<dd class="font-mono font-semibold text-slate-900 dark:text-white">
								{manifest.latestVerifiedAt}
							</dd>
						</div>
					</dl>
				{/if}

				<button
					type="button"
					disabled={updateStatus === 'checking'}
					onclick={onCheckDatasetUpdate}
					class="flex min-h-11 w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
				>
					{updateStatus === 'checking' ? 'Verifying Checksums...' : 'Check for Dataset Updates'}
				</button>

				{#if updateMessage}
					<p
						role="status"
						class="rounded-lg px-3 py-2 text-xs {updateStatus === 'failed'
							? 'bg-amber-100 text-amber-950 dark:bg-amber-950/70 dark:text-amber-200'
							: 'bg-emerald-100 text-emerald-950 dark:bg-emerald-950/70 dark:text-emerald-200'}"
					>
						{updateMessage}
					</p>
				{/if}

				<p class="text-[11px] text-slate-500 dark:text-slate-400">
					Updates verify SHA-256 digests and schemas across the catalog, search index, and US
					gazetteer together. If any file fails, your existing offline dataset remains intact.
				</p>
			</section>

			<!-- Opt-In Saved Local Merchants (Device-Only) -->
			<section class="space-y-3 rounded-2xl border border-slate-200 p-4 text-xs dark:border-slate-800">
				<div class="flex items-center justify-between gap-2">
					<h3 class="font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
						Saved Local Merchants ({savedMerchantEntries.length})
					</h3>
				</div>
				<p class="text-slate-600 dark:text-slate-400">
					Optional merchant-to-category overrides you explicitly chose to remember on this device.
					Searches are <strong>never</strong> auto-saved, and all entries are removed by Clear All
					Local Data.
				</p>
				{#if storageError}
					<p
						role="alert"
						class="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-200"
					>
						{storageError}
					</p>
				{/if}
				{#if savedMerchantEntries.length === 0}
					<p class="rounded-xl bg-slate-50 px-3 py-2 text-[11px] text-slate-600 dark:bg-slate-950 dark:text-slate-400">
						No local merchants saved yet. After classifying any unlisted business, tap
						<strong>Remember on this device</strong> to save it locally.
					</p>
				{:else}
					<ul class="space-y-2">
						{#each savedMerchantEntries as item (item.key)}
							<li
								class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/70"
							>
								<div class="min-w-0">
									<p class="truncate font-semibold text-slate-900 dark:text-white">
										{item.label}
									</p>
									<p class="truncate text-[11px] text-slate-600 dark:text-slate-400">
										{item.categoryName} · Saved {item.savedAt}
									</p>
								</div>
								<button
									type="button"
									onclick={() => onRemoveSavedMerchant(item.key)}
									class="inline-flex min-h-11 shrink-0 items-center rounded-xl border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950/50"
								>
									Delete
								</button>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			<!-- Data Provenance, Attribution & Deferred State Packs Note -->
			<section class="space-y-2.5 rounded-2xl border border-slate-200 p-4 text-xs dark:border-slate-800">
				<h3 class="font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
					Data Provenance &amp; Attribution
				</h3>
				<p class="text-slate-600 dark:text-slate-400">
					CardWise prioritizes verified US regional chains, merchant-specific issuer exclusions, and
					opt-in local merchant mappings over unverified POI directories. Optional Overture Maps
					state packs are deferred (and remain excluded from automatic Service Worker precaching).
				</p>
				{#if attribution.length > 0}
					<div class="space-y-1.5 rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600 dark:bg-slate-950 dark:text-slate-400">
						<ul class="space-y-1">
							{#each attribution as src (src.name + src.license)}
								<li>
									<strong>{src.name}</strong> ({src.license})
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			</section>

			<!-- Honest Privacy Guarantee -->
			<section class="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/30">
				<h3 class="font-bold uppercase tracking-wider text-emerald-900 dark:text-emerald-300">
					Privacy Guarantee
				</h3>
				<p class="font-medium text-emerald-950 dark:text-emerald-100">
					Searches, purchase calculations, and wallet information remain entirely on your device. No
					financial accounts, tracking, or personal information are required.
				</p>
				<p class="text-[11px] text-emerald-900/80 dark:text-emerald-300/80">
					Transparency note: Loading static site files from GitHub Pages logs visitor IP addresses at
					GitHub's CDN layer, and downloading an optional future state pack requests that state's
					file. Zero analytics, third-party fonts, or external search APIs are used.
				</p>
			</section>

			<!-- Single "Clear All Local Data" Action -->
			<section class="space-y-3 rounded-2xl border border-rose-200 bg-rose-50/50 p-4 dark:border-rose-900/60 dark:bg-rose-950/25">
				<div>
					<h3 class="text-xs font-bold uppercase tracking-wider text-rose-900 dark:text-rose-300">
						Reset Local Storage
					</h3>
					<p class="mt-1 text-xs text-rose-900/85 dark:text-rose-200/85">
						Clears your saved wallet, custom valuations, chosen categories, rotation confirmations,
						theme, ephemeral cap adjustments, and any downloaded packs in one action.
					</p>
				</div>

				{#if !confirmingClear}
					<button
						type="button"
						onclick={() => {
							clearCompletedMessage = null;
							clearErrorMessage = null;
							confirmingClear = true;
						}}
						class="flex min-h-11 w-full items-center justify-center rounded-xl border border-rose-300 bg-white px-4 text-xs font-bold text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950/60"
					>
						Clear All Local Data
					</button>
				{:else}
					<div class="space-y-2 rounded-xl border border-rose-300 bg-white p-3 dark:border-rose-800 dark:bg-slate-900">
						<p class="text-xs font-semibold text-slate-900 dark:text-white">
							Are you sure? This permanently erases your local wallet and preferences on this device.
						</p>
						<div class="flex gap-2">
							<button
								type="button"
								disabled={isClearing}
								onclick={handleConfirmClear}
								class="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60"
							>
								{isClearing ? 'Clearing...' : 'Confirm Clear All Data'}
							</button>
							<button
								type="button"
								onclick={() => (confirmingClear = false)}
								class="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
							>
								Cancel
							</button>
						</div>
					</div>
				{/if}
			</section>
		</div>
	</div>
</div>
