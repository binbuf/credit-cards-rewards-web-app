import MiniSearch from 'minisearch';
import {
	CompiledCatalogSchema,
	DatasetManifestSchema,
	GazetteerSchema,
	type CompiledCatalog,
	type DatasetManifest,
	type Gazetteer
} from '$lib/schemas/index.js';
import { SEARCH_INDEX_OPTIONS, type SearchIndexDocument } from '$lib/search/index-config.js';

export const DATASET_CACHE_PREFIX = 'cardwise-dataset-';
export const DATASET_STAGING_PREFIX = 'cardwise-dataset-staging-';
export const DATASET_META_CACHE = 'cardwise-dataset-meta';
export const DYNAMIC_PACKS_CACHE_PREFIX = 'cardwise-packs-';
export const ACTIVE_MANIFEST_CACHE_URL = '/__cardwise_internal__/active-manifest.json';

export type DatasetSource = 'none' | 'prerendered' | 'verified_cache' | 'verified_network';

const DATASET_SOURCE_PRIORITY: Record<DatasetSource, number> = {
	none: 0,
	prerendered: 1,
	verified_cache: 2,
	verified_network: 3
};

/**
 * Enforces monotonic dataset precedence so stale prerendered route props never overwrite
 * an active verified cached or network-updated dataset.
 */
export function canApplyDatasetSource(
	current: DatasetSource,
	next: Exclude<DatasetSource, 'none'>
): boolean {
	if (next === 'prerendered') {
		return current === 'none';
	}
	return DATASET_SOURCE_PRIORITY[next] >= DATASET_SOURCE_PRIORITY[current];
}

export interface LoadedDatasetTriad {
	manifest: DatasetManifest;
	catalog: CompiledCatalog;
	searchIndexJson: string;
	gazetteer: Gazetteer;
}

export type AtomicUpdateResult =
	| {
			status: 'updated';
			version: string;
			triad: LoadedDatasetTriad;
	  }
	| {
			status: 'up_to_date';
			version: string;
			triad?: LoadedDatasetTriad;
	  }
	| {
			status: 'failed';
			error: string;
			preservedVersion?: string;
	  };

export function normalizeBasePath(basePath: string): string {
	if (!basePath || basePath === '/') return '';
	return basePath.endsWith('/') ? basePath.slice(0, -1) : basePath;
}

export function datasetCacheName(version: string): string {
	return `${DATASET_CACHE_PREFIX}${version}`;
}

export function stagingCacheName(version: string): string {
	return `${DATASET_STAGING_PREFIX}${version}`;
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', buffer);
	const bytes = new Uint8Array(digest);
	let hex = '';
	for (const byte of bytes) {
		hex += byte.toString(16).padStart(2, '0');
	}
	return hex;
}

function decodeUtf8(buffer: ArrayBuffer): string {
	return new TextDecoder('utf-8').decode(buffer);
}

export async function verifyAndParseTriad(
	manifest: DatasetManifest,
	catalogBuffer: ArrayBuffer,
	searchIndexBuffer: ArrayBuffer,
	gazetteerBuffer: ArrayBuffer
): Promise<LoadedDatasetTriad> {
	const [catalogHash, searchIndexHash, gazetteerHash] = await Promise.all([
		sha256Hex(catalogBuffer),
		sha256Hex(searchIndexBuffer),
		sha256Hex(gazetteerBuffer)
	]);

	if (catalogHash !== manifest.artifacts.catalog.sha256) {
		throw new Error(
			`Catalog SHA-256 mismatch (expected ${manifest.artifacts.catalog.sha256.slice(0, 12)}, got ${catalogHash.slice(0, 12)})`
		);
	}
	if (searchIndexHash !== manifest.artifacts.searchIndex.sha256) {
		throw new Error(
			`Search index SHA-256 mismatch (expected ${manifest.artifacts.searchIndex.sha256.slice(0, 12)}, got ${searchIndexHash.slice(0, 12)})`
		);
	}
	if (gazetteerHash !== manifest.artifacts.gazetteer.sha256) {
		throw new Error(
			`Gazetteer SHA-256 mismatch (expected ${manifest.artifacts.gazetteer.sha256.slice(0, 12)}, got ${gazetteerHash.slice(0, 12)})`
		);
	}

	const catalogText = decodeUtf8(catalogBuffer);
	const searchIndexJson = decodeUtf8(searchIndexBuffer);
	const gazetteerText = decodeUtf8(gazetteerBuffer);

	const catalog = CompiledCatalogSchema.parse(JSON.parse(catalogText) as unknown);
	const gazetteer = GazetteerSchema.parse(JSON.parse(gazetteerText) as unknown);

	if (catalog.buildMeta.datasetVersion !== manifest.datasetVersion) {
		throw new Error(
			`Catalog datasetVersion (${catalog.buildMeta.datasetVersion}) does not match manifest (${manifest.datasetVersion})`
		);
	}
	if (gazetteer.datasetVersion !== manifest.datasetVersion) {
		throw new Error(
			`Gazetteer datasetVersion (${gazetteer.datasetVersion}) does not match manifest (${manifest.datasetVersion})`
		);
	}

	// Deserialize the prebuilt MiniSearch index and verify compatibility with the catalog
	// BEFORE committing or deleting any previously active offline dataset.
	let loadedIndex: MiniSearch<SearchIndexDocument>;
	try {
		loadedIndex = MiniSearch.loadJSON<SearchIndexDocument>(searchIndexJson, SEARCH_INDEX_OPTIONS);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(`Invalid MiniSearch index payload: ${msg}`);
	}

	const expectedDocCount = catalog.categories.length + catalog.merchants.length;
	if (loadedIndex.documentCount !== expectedDocCount) {
		throw new Error(
			`Search index document count (${loadedIndex.documentCount}) does not match catalog (${expectedDocCount})`
		);
	}

	for (const cat of catalog.categories) {
		if (!loadedIndex.has(`cat:${cat.id}`)) {
			throw new Error(`Search index missing catalog category document "cat:${cat.id}"`);
		}
	}
	for (const merchant of catalog.merchants) {
		if (!loadedIndex.has(`mer:${merchant.id}`)) {
			throw new Error(`Search index missing catalog merchant document "mer:${merchant.id}"`);
		}
	}

	// Smoke-test a real query on the deserialized index
	const sampleCategory = catalog.categories[0];
	if (sampleCategory) {
		loadedIndex.search(sampleCategory.name);
	}

	return {
		manifest,
		catalog,
		searchIndexJson,
		gazetteer
	};
}

function getSafeCacheStorage(): CacheStorage | null {
	try {
		if (typeof globalThis === 'undefined' || !('caches' in globalThis)) return null;
		return globalThis.caches ?? null;
	} catch {
		return null;
	}
}

export async function readActiveCachedManifest(): Promise<DatasetManifest | null> {
	const cacheStorage = getSafeCacheStorage();
	if (!cacheStorage) return null;
	try {
		const metaCache = await cacheStorage.open(DATASET_META_CACHE);
		const res = await metaCache.match(ACTIVE_MANIFEST_CACHE_URL);
		if (!res) return null;
		const parsed = DatasetManifestSchema.safeParse((await res.json()) as unknown);
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

export async function loadActiveCachedTriad(basePath: string): Promise<LoadedDatasetTriad | null> {
	const cacheStorage = getSafeCacheStorage();
	if (!cacheStorage) return null;
	const base = normalizeBasePath(basePath);
	const manifest = await readActiveCachedManifest();
	if (!manifest) return null;

	try {
		const cache = await cacheStorage.open(datasetCacheName(manifest.datasetVersion));
		const [catRes, idxRes, gazRes] = await Promise.all([
			cache.match(`${base}/data/${manifest.artifacts.catalog.file}`),
			cache.match(`${base}/data/${manifest.artifacts.searchIndex.file}`),
			cache.match(`${base}/data/${manifest.artifacts.gazetteer.file}`)
		]);
		if (!catRes || !idxRes || !gazRes) return null;

		const [catBuf, idxBuf, gazBuf] = await Promise.all([
			catRes.arrayBuffer(),
			idxRes.arrayBuffer(),
			gazRes.arrayBuffer()
		]);
		return await verifyAndParseTriad(manifest, catBuf, idxBuf, gazBuf);
	} catch {
		return null;
	}
}

async function fetchBufferStrict(url: string, label: string): Promise<ArrayBuffer> {
	const res = await fetch(url, { cache: 'no-store' });
	if (!res.ok) {
		throw new Error(`Failed to fetch ${label} (HTTP ${res.status})`);
	}
	return await res.arrayBuffer();
}

function jsonResponse(buffer: ArrayBuffer): Response {
	return new Response(buffer, {
		status: 200,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': 'immutable, max-age=31536000'
		}
	});
}

/**
 * Atomically fetches, verifies (HTTP 200 + SHA-256 + Zod schema compatibility across
 * catalog, search-index, and gazetteer), stages, and commits a new dataset triad.
 *
 * If ANY artifact fails, the staging cache is deleted and the previous active dataset
 * remains 100% intact and functional offline.
 */
export async function fetchAndCommitAtomicDataset(
	basePath: string,
	options?: { force?: boolean; currentVersion?: string }
): Promise<AtomicUpdateResult> {
	const base = normalizeBasePath(basePath);
	const activeManifest = await readActiveCachedManifest();
	const preservedVersion = activeManifest?.datasetVersion ?? options?.currentVersion;

	let stagingName: string | null = null;

	try {
		const manifestRes = await fetch(`${base}/data/manifest.json`, { cache: 'no-store' });
		if (!manifestRes.ok) {
			throw new Error(`Failed to fetch manifest.json (HTTP ${manifestRes.status})`);
		}
		const manifestText = await manifestRes.text();
		const manifest = DatasetManifestSchema.parse(JSON.parse(manifestText) as unknown);

		// Short-circuit if this version is already actively cached and intact
		if (!options?.force && activeManifest?.datasetVersion === manifest.datasetVersion) {
			const existing = await loadActiveCachedTriad(base);
			if (existing) {
				return {
					status: 'up_to_date',
					version: manifest.datasetVersion,
					triad: existing
				};
			}
		}

		const catalogUrl = `${base}/data/${manifest.artifacts.catalog.file}`;
		const searchIndexUrl = `${base}/data/${manifest.artifacts.searchIndex.file}`;
		const gazetteerUrl = `${base}/data/${manifest.artifacts.gazetteer.file}`;

		const cacheStorage = getSafeCacheStorage();
		if (cacheStorage) {
			stagingName = stagingCacheName(manifest.datasetVersion);
			await cacheStorage.delete(stagingName);
		}

		// Download all three files concurrently; any non-200 or network error aborts atomically
		const [catalogBuf, searchIndexBuf, gazetteerBuf] = await Promise.all([
			fetchBufferStrict(catalogUrl, manifest.artifacts.catalog.file),
			fetchBufferStrict(searchIndexUrl, manifest.artifacts.searchIndex.file),
			fetchBufferStrict(gazetteerUrl, manifest.artifacts.gazetteer.file)
		]);

		// Stage into staging cache before verification if CacheStorage is available
		if (cacheStorage && stagingName) {
			const stagingCache = await cacheStorage.open(stagingName);
			await Promise.all([
				stagingCache.put(catalogUrl, jsonResponse(catalogBuf.slice(0))),
				stagingCache.put(searchIndexUrl, jsonResponse(searchIndexBuf.slice(0))),
				stagingCache.put(gazetteerUrl, jsonResponse(gazetteerBuf.slice(0)))
			]);
		}

		// Verify SHA-256 digests and Zod schemas across all three artifacts
		const triad = await verifyAndParseTriad(manifest, catalogBuf, searchIndexBuf, gazetteerBuf);

		if (cacheStorage) {
			const targetCacheName = datasetCacheName(manifest.datasetVersion);
			const targetCache = await cacheStorage.open(targetCacheName);
			await Promise.all([
				targetCache.put(catalogUrl, jsonResponse(catalogBuf)),
				targetCache.put(searchIndexUrl, jsonResponse(searchIndexBuf)),
				targetCache.put(gazetteerUrl, jsonResponse(gazetteerBuf)),
				targetCache.put(
					`${base}/data/manifest.json`,
					new Response(manifestText, {
						status: 200,
						headers: { 'content-type': 'application/json; charset=utf-8' }
					})
				)
			]);

			// Atomically swap active pointer ONLY after all 3 verified files are written
			const metaCache = await cacheStorage.open(DATASET_META_CACHE);
			await metaCache.put(
				ACTIVE_MANIFEST_CACHE_URL,
				new Response(manifestText, {
					status: 200,
					headers: { 'content-type': 'application/json; charset=utf-8' }
				})
			);

			// Clean up staging cache and superseded dataset caches
			if (stagingName) {
				await cacheStorage.delete(stagingName);
				stagingName = null;
			}
			const allKeys = await cacheStorage.keys();
			await Promise.all(
				allKeys
					.filter(
						(key) =>
							key.startsWith(DATASET_CACHE_PREFIX) &&
							!key.startsWith(DATASET_STAGING_PREFIX) &&
							key !== DATASET_META_CACHE &&
							key !== targetCacheName
					)
					.map((key) => cacheStorage.delete(key))
			);
		}

		return {
			status: 'updated',
			version: manifest.datasetVersion,
			triad
		};
	} catch (err) {
		const cacheStorage = getSafeCacheStorage();
		if (stagingName && cacheStorage) {
			try {
				await cacheStorage.delete(stagingName);
			} catch {
				// Best-effort staging cleanup
			}
		}
		return {
			status: 'failed',
			error: err instanceof Error ? err.message : String(err),
			...(preservedVersion ? { preservedVersion } : {})
		};
	}
}
