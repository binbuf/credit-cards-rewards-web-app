import { DYNAMIC_PACKS_CACHE_PREFIX } from './atomic-dataset.js';

export const PREFS_STORAGE_KEY = 'cardwise:v1:prefs';
export const THEME_STORAGE_KEY = 'cardwise:v1:theme';
export const SAVED_MERCHANT_KEY_PREFIX = 'cardwise:v1:saved-merchant:';
const KNOWN_IDB_NAMES = ['cardwise-state-packs', 'cardwise-packs'];

export interface ClearLocalDataReport {
	clearedLocalStorageKeys: number;
	deletedIndexedDbs: string[];
	deletedPackCaches: string[];
}

function deleteIndexedDb(name: string): Promise<boolean> {
	return new Promise((resolve) => {
		try {
			const req = indexedDB.deleteDatabase(name);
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
 * Atomically wipes:
 *  1. localStorage preferences (wallet IDs, custom cpp, choice categories, activation states, theme)
 *  2. Any CardWise IndexedDB databases (Layer 3 downloaded state packs)
 *  3. Any dynamic state-pack entries in CacheStorage (preserving the core offline app shell)
 */
export async function purgeBrowserLocalData(): Promise<ClearLocalDataReport> {
	let clearedLocalStorageKeys = 0;
	const deletedIndexedDbs: string[] = [];
	const deletedPackCaches: string[] = [];

	// 1. Wipe CardWise localStorage entries
	if (typeof localStorage !== 'undefined') {
		const keysToRemove: string[] = [];
		for (let i = 0; i < localStorage.length; i += 1) {
			const key = localStorage.key(i);
			if (key && (key === PREFS_STORAGE_KEY || key.startsWith('cardwise:'))) {
				keysToRemove.push(key);
			}
		}
		for (const key of keysToRemove) {
			localStorage.removeItem(key);
			clearedLocalStorageKeys += 1;
		}
	}

	// 2. Wipe CardWise IndexedDB databases
	if (typeof indexedDB !== 'undefined') {
		const dbNames = new Set<string>(KNOWN_IDB_NAMES);
		if (typeof indexedDB.databases === 'function') {
			try {
				const dbs = await indexedDB.databases();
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
			const ok = await deleteIndexedDb(name);
			if (ok) deletedIndexedDbs.push(name);
		}
	}

	// 3. Wipe dynamic state-pack caches (preserving core app shell & verified core catalog)
	if (typeof caches !== 'undefined') {
		try {
			const keys = await caches.keys();
			for (const key of keys) {
				if (key.startsWith(DYNAMIC_PACKS_CACHE_PREFIX)) {
					await caches.delete(key);
					deletedPackCaches.push(key);
				}
			}
		} catch {
			// Ignore CacheStorage errors in restricted environments
		}
	}

	return {
		clearedLocalStorageKeys,
		deletedIndexedDbs,
		deletedPackCaches
	};
}
