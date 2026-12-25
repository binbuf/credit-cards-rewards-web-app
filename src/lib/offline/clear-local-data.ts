import { DYNAMIC_PACKS_CACHE_PREFIX } from './atomic-dataset.js';

/** Legacy monolithic key — read & migrated cleanly on startup, never written by new code. */
export const PREFS_STORAGE_KEY = 'cardwise:v1:prefs';

/** Isolated per-domain / per-entity localStorage keys (eliminates cross-domain write clobbering). */
export const THEME_STORAGE_KEY = 'cardwise:v1:theme';
export const VALUATION_MODE_STORAGE_KEY = 'cardwise:v1:valuation-mode';
export const WALLET_ONLY_STORAGE_KEY = 'cardwise:v1:wallet-only';
export const WALLET_CARD_KEY_PREFIX = 'cardwise:v1:wallet-card:';
export const CUSTOM_CPP_KEY_PREFIX = 'cardwise:v1:custom-cpp:';
export const CHOICE_KEY_PREFIX = 'cardwise:v1:choice:';
export const CHOICE_PERIOD_KEY_PREFIX = 'cardwise:v1:choice-period:';
export const ACTIVATION_KEY_PREFIX = 'cardwise:v1:activation:';
export const SAVED_MERCHANT_KEY_PREFIX = 'cardwise:v1:saved-merchant:';

const KNOWN_IDB_NAMES = ['cardwise-state-packs', 'cardwise-packs'];

export interface SafeStorageProbe {
	storage: Storage | null;
	blocked: boolean;
	error?: string;
}

/**
 * Safely accesses `window.localStorage` without ever throwing an uncaught `SecurityError`
 * when browser privacy restrictions block storage getters or iteration.
 */
export function getSafeLocalStorage(): SafeStorageProbe {
	if (typeof window === 'undefined') {
		return { storage: null, blocked: false };
	}
	try {
		const ls = window.localStorage;
		if (!ls) return { storage: null, blocked: false };
		void ls.length;
		return { storage: ls, blocked: false };
	} catch (err) {
		return {
			storage: null,
			blocked: true,
			error: err instanceof Error ? err.message : 'Browser storage access is blocked.'
		};
	}
}

export interface ClearLocalDataReport {
	ok: boolean;
	errors: string[];
	clearedLocalStorageKeys: number;
	deletedIndexedDbs: string[];
	deletedPackCaches: string[];
}

function deleteIndexedDb(idb: IDBFactory, name: string): Promise<boolean> {
	return new Promise((resolve) => {
		try {
			const req = idb.deleteDatabase(name);
			req.onsuccess = () => resolve(true);
			req.onerror = () => resolve(false);
			req.onblocked = () => resolve(false);
		} catch {
			resolve(false);
		}
	});
}

/**
 * Single privacy reset action ("Clear All Local Data").
 * Safely guards blocked storage APIs so it never throws uncaught errors and reports
 * explicit purge errors whenever browser storage could not be cleared.
 */
export async function purgeBrowserLocalData(): Promise<ClearLocalDataReport> {
	let clearedLocalStorageKeys = 0;
	const deletedIndexedDbs: string[] = [];
	const deletedPackCaches: string[] = [];
	const errors: string[] = [];

	// 1. Wipe all CardWise localStorage keys (guarded against SecurityError / QuotaExceededError)
	const storageProbe = getSafeLocalStorage();
	if (storageProbe.blocked) {
		errors.push('Browser localStorage is blocked and could not be purged.');
	} else if (storageProbe.storage) {
		const ls = storageProbe.storage;
		try {
			const keysToRemove: string[] = [];
			for (let i = 0; i < ls.length; i += 1) {
				const key = ls.key(i);
				if (key && (key === PREFS_STORAGE_KEY || key.startsWith('cardwise:'))) {
					keysToRemove.push(key);
				}
			}
			for (const key of keysToRemove) {
				ls.removeItem(key);
				clearedLocalStorageKeys += 1;
			}
		} catch (err) {
			errors.push(
				`Failed to clear localStorage: ${err instanceof Error ? err.message : 'storage error'}`
			);
		}
	}

	// 2. Wipe CardWise IndexedDB databases (guarded against restricted indexedDB getter)
	let idb: IDBFactory | null = null;
	if (typeof window !== 'undefined') {
		try {
			idb = window.indexedDB ?? null;
		} catch {
			errors.push('Browser IndexedDB access is blocked.');
		}
	}
	if (idb) {
		const dbNames = new Set<string>(KNOWN_IDB_NAMES);
		if (typeof idb.databases === 'function') {
			try {
				const dbs = await idb.databases();
				for (const db of dbs) {
					if (db.name && db.name.toLowerCase().startsWith('cardwise')) {
						dbNames.add(db.name);
					}
				}
			} catch {
				// Fallback to KNOWN_IDB_NAMES
			}
		}
		for (const name of dbNames) {
			const ok = await deleteIndexedDb(idb, name);
			if (ok) deletedIndexedDbs.push(name);
		}
	}

	// 3. Wipe dynamic state-pack caches (preserving core app shell & verified core catalog)
	let cacheStorage: CacheStorage | null = null;
	if (typeof window !== 'undefined') {
		try {
			cacheStorage = window.caches ?? null;
		} catch {
			// Ignore CacheStorage getter block in restricted contexts
		}
	}
	if (cacheStorage) {
		try {
			const keys = await cacheStorage.keys();
			for (const key of keys) {
				if (key.startsWith(DYNAMIC_PACKS_CACHE_PREFIX)) {
					await cacheStorage.delete(key);
					deletedPackCaches.push(key);
				}
			}
		} catch {
			// Ignore CacheStorage errors in restricted environments
		}
	}

	return {
		ok: errors.length === 0,
		errors,
		clearedLocalStorageKeys,
		deletedIndexedDbs,
		deletedPackCaches
	};
}
