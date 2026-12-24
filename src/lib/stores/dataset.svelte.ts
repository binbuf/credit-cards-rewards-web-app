import { browser } from '$app/environment';
import { base } from '$app/paths';
import { buildCatalogIndexes, type CatalogIndexes } from '$lib/engine/index.js';
import {
	fetchAndCommitAtomicDataset,
	loadActiveCachedTriad,
	type LoadedDatasetTriad
} from '$lib/offline/atomic-dataset.js';
import type { CompiledCatalog, DatasetManifest, Gazetteer } from '$lib/schemas/index.js';
import { createOfflineSearchEngine, type OfflineSearchEngine } from '$lib/search/index.js';

export type DatasetUpdateStatus = 'idle' | 'checking' | 'up_to_date' | 'updated' | 'failed';

class DatasetStore {
	catalog = $state<CompiledCatalog | null>(null);
	manifest = $state<DatasetManifest | null>(null);
	gazetteer = $state<Gazetteer | null>(null);
	indexes = $state<CatalogIndexes | null>(null);
	searchEngine = $state<OfflineSearchEngine | null>(null);

	offlineReady = $state(false);
	swRegistered = $state(false);
	updateStatus = $state<DatasetUpdateStatus>('idle');
	updateMessage = $state<string | null>(null);
	lastCheckedAt = $state<string | null>(null);

	private bootstrapped = false;
	private inFlightUpdate: Promise<void> | null = null;
	private updateSeq = 0;

	/**
	 * Hydrates synchronously from SSR/prerendered catalog + gazetteer so first paint
	 * has full offline search and evaluation immediately.
	 */
	hydrateInitial(params: {
		catalog: CompiledCatalog;
		manifest: DatasetManifest;
		gazetteer: Gazetteer;
		searchIndexJson?: string;
	}): void {
		if (this.catalog?.buildMeta.datasetVersion === params.catalog.buildMeta.datasetVersion && this.searchEngine) {
			return;
		}
		this.applyTriad({
			catalog: params.catalog,
			manifest: params.manifest,
			gazetteer: params.gazetteer,
			searchIndexJson: params.searchIndexJson
		});
	}

	private applyTriad(params: {
		catalog: CompiledCatalog;
		manifest: DatasetManifest;
		gazetteer: Gazetteer;
		searchIndexJson?: string;
	}): void {
		this.catalog = params.catalog;
		this.manifest = params.manifest;
		this.gazetteer = params.gazetteer;
		this.indexes = buildCatalogIndexes(params.catalog);
		this.searchEngine = createOfflineSearchEngine({
			catalog: params.catalog,
			...(params.searchIndexJson ? { searchIndexJson: params.searchIndexJson } : {}),
			gazetteer: params.gazetteer
		});
	}

	private applyLoadedTriad(triad: LoadedDatasetTriad): void {
		this.applyTriad({
			catalog: triad.catalog,
			manifest: triad.manifest,
			gazetteer: triad.gazetteer,
			searchIndexJson: triad.searchIndexJson
		});
		this.offlineReady = true;
	}

	/**
	 * Runs once on client boot:
	 *  1. Checks CacheStorage for an active verified triad (instant offline upgrade if newer).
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

		// Load active cached triad if already persisted from a prior session
		const cached = await loadActiveCachedTriad(base);
		if (cached) {
			this.offlineReady = true;
			if (cached.manifest.datasetVersion !== this.manifest?.datasetVersion) {
				this.applyLoadedTriad(cached);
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
				this.applyLoadedTriad(result.triad);
				this.updateStatus = 'updated';
				this.updateMessage = `Verified and activated dataset v${result.version} atomically.`;
				return;
			}

			if (result.status === 'up_to_date') {
				if (result.triad) {
					this.applyLoadedTriad(result.triad);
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
}

export const datasetStore = new DatasetStore();
