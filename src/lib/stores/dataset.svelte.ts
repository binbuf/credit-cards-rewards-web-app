import { browser } from '$app/environment';
import { base } from '$app/paths';
import { buildCatalogIndexes, type CatalogIndexes } from '$lib/engine/index.js';
import {
	canApplyDatasetSource,
	fetchAndCommitAtomicDataset,
	loadActiveCachedTriad,
	type DatasetSource,
	type LoadedDatasetTriad
} from '$lib/offline/atomic-dataset.js';
import type { CompiledCatalog, DatasetManifest, Gazetteer } from '$lib/schemas/index.js';
import { createOfflineSearchEngine, type OfflineSearchEngine } from '$lib/search/index.js';

export type DatasetUpdateStatus = 'idle' | 'checking' | 'up_to_date' | 'updated' | 'failed';
export type { DatasetSource };

class DatasetStore {
	catalog = $state<CompiledCatalog | null>(null);
	manifest = $state<DatasetManifest | null>(null);
	gazetteer = $state<Gazetteer | null>(null);
	indexes = $state<CatalogIndexes | null>(null);
	searchEngine = $state<OfflineSearchEngine | null>(null);
	source = $state<DatasetSource>('none');

	offlineReady = $state(false);
	swRegistered = $state(false);
	updateStatus = $state<DatasetUpdateStatus>('idle');
	updateMessage = $state<string | null>(null);
	lastCheckedAt = $state<string | null>(null);

	private bootstrapped = false;
	private inFlightUpdate: Promise<void> | null = null;
	private updateSeq = 0;

	/**
	 * Hydrates synchronously from SSR/prerendered catalog + gazetteer ONLY when no
	 * dataset has been loaded yet (`source === 'none'`).
	 * Never downgrades or overwrites an already-active verified cached/updated dataset.
	 */
	hydrateInitial(params: {
		catalog: CompiledCatalog;
		manifest: DatasetManifest;
		gazetteer: Gazetteer;
		searchIndexJson?: string;
	}): void {
		if (!canApplyDatasetSource(this.source, 'prerendered') && this.catalog && this.indexes && this.searchEngine) {
			return;
		}
		this.applyTriad(
			{
				catalog: params.catalog,
				manifest: params.manifest,
				gazetteer: params.gazetteer,
				searchIndexJson: params.searchIndexJson
			},
			'prerendered'
		);
	}

	/**
	 * Seeds manifest metadata on standalone prerendered routes (e.g. /card/[slug])
	 * only before a verified dataset has been loaded.
	 */
	hydrateManifestFallback(manifest: DatasetManifest): void {
		if (this.source === 'none' && !this.manifest) {
			this.manifest = manifest;
		}
	}

	private applyTriad(
		params: {
			catalog: CompiledCatalog;
			manifest: DatasetManifest;
			gazetteer: Gazetteer;
			searchIndexJson?: string;
		},
		nextSource: Exclude<DatasetSource, 'none'>
	): void {
		this.catalog = params.catalog;
		this.manifest = params.manifest;
		this.gazetteer = params.gazetteer;
		this.indexes = buildCatalogIndexes(params.catalog);
		this.searchEngine = createOfflineSearchEngine({
			catalog: params.catalog,
			...(params.searchIndexJson ? { searchIndexJson: params.searchIndexJson } : {}),
			gazetteer: params.gazetteer
		});
		this.source = nextSource;
	}

	private applyLoadedTriad(
		triad: LoadedDatasetTriad,
		nextSource: 'verified_cache' | 'verified_network'
	): void {
		this.applyTriad(
			{
				catalog: triad.catalog,
				manifest: triad.manifest,
				gazetteer: triad.gazetteer,
				searchIndexJson: triad.searchIndexJson
			},
			nextSource
		);
		this.offlineReady = true;
	}

	/**
	 * Runs once on client boot:
	 *  1. Checks CacheStorage for an active verified triad (instant offline upgrade over prerendered data).
	 *  2. Monitors Service Worker readiness.
	 *  3. If online, performs a safe atomic dataset check/cache warm.
	 */
	async bootstrapClient(): Promise<void> {
		if (!browser || this.bootstrapped) return;
		this.bootstrapped = true;

		if ('serviceWorker' in navigator) {
			navigator.serviceWorker.ready
				.then(() => {
					this.swRegistered = true;
					this.offlineReady = true;
				})
				.catch(() => {
					// SW unavailable in restricted browser context
				});
		}

		// Load active cached triad if already persisted from a prior session or SW install
		const cached = await loadActiveCachedTriad(base);
		if (cached) {
			this.offlineReady = true;
			if (canApplyDatasetSource(this.source, 'verified_cache')) {
				this.applyLoadedTriad(cached, 'verified_cache');
			}
		}

		// Check for dataset updates in the background when online
		if (typeof navigator === 'undefined' || navigator.onLine) {
			await this.checkForAtomicUpdate({ force: false, silent: true });
		}
	}

	async checkForAtomicUpdate(options?: { force?: boolean; silent?: boolean }): Promise<void> {
		if (!browser) return;

		// Serialize concurrent checks so background bootstrap never overwrites a manual check
		if (this.inFlightUpdate) {
			if (!options?.force) {
				await this.inFlightUpdate;
				return;
			}
			await this.inFlightUpdate;
		}

		const seq = ++this.updateSeq;
		const run = (async () => {
			this.updateStatus = 'checking';
			if (!options?.silent) {
				this.updateMessage = 'Verifying manifest and dataset checksums...';
			}

			const result = await fetchAndCommitAtomicDataset(base, {
				force: options?.force ?? false,
				currentVersion: this.manifest?.datasetVersion
			});

			if (seq !== this.updateSeq) return;
			this.lastCheckedAt = new Date().toISOString();

			if (result.status === 'updated') {
				this.applyLoadedTriad(result.triad, 'verified_network');
				this.updateStatus = 'updated';
				this.updateMessage = `Verified and activated dataset v${result.version} atomically.`;
				return;
			}

			if (result.status === 'up_to_date') {
				if (result.triad) {
					this.applyLoadedTriad(result.triad, 'verified_cache');
				} else {
					this.offlineReady = true;
				}
				this.updateStatus = 'up_to_date';
				this.updateMessage = options?.silent
					? null
					: `Dataset v${result.version} is already up to date and verified offline.`;
				return;
			}

			// Failure: existing compatible offline triad remains untouched!
			this.updateStatus = 'failed';
			this.updateMessage = result.preservedVersion
				? `Update failed (${result.error}). Kept working offline dataset v${result.preservedVersion}.`
				: `Update failed (${result.error}). Existing catalog remains active.`;
		})();

		this.inFlightUpdate = run;
		try {
			await run;
		} finally {
			if (this.inFlightUpdate === run) {
				this.inFlightUpdate = null;
			}
		}
	}

	/** Reset helper for unit tests. */
	_resetForTesting(): void {
		this.catalog = null;
		this.manifest = null;
		this.gazetteer = null;
		this.indexes = null;
		this.searchEngine = null;
		this.source = 'none';
		this.offlineReady = false;
		this.swRegistered = false;
		this.updateStatus = 'idle';
		this.updateMessage = null;
		this.lastCheckedAt = null;
		this.bootstrapped = false;
		this.inFlightUpdate = null;
		this.updateSeq = 0;
	}
}

export const datasetStore = new DatasetStore();
