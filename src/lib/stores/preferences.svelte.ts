import { browser } from '$app/environment';
import {
	DEFAULT_LOCAL_PREFERENCES,
	getCalendarQuarterId,
	LocalUserPreferencesSchema,
	makeQuarterlySelectionKey,
	parseQuarterlySelectionKey,
	QuarterlySelectionKeySchema,
	RotationActivationKeySchema,
	SavedMerchantMappingSchema,
	SlugSchema,
	type CreditCard,
	type LocalUserPreferences,
	type SavedMerchantMapping
} from '$lib/schemas/index.js';
import {
	ACTIVATION_KEY_PREFIX,
	CHOICE_KEY_PREFIX,
	CHOICE_PERIOD_KEY_PREFIX,
	CUSTOM_CPP_KEY_PREFIX,
	getSafeLocalStorage,
	PREFS_STORAGE_KEY,
	SAVED_MERCHANT_KEY_PREFIX,
	THEME_STORAGE_KEY,
	VALUATION_MODE_STORAGE_KEY,
	WALLET_CARD_KEY_PREFIX,
	WALLET_ONLY_STORAGE_KEY
} from '$lib/offline/clear-local-data.js';
import { normalizeSearchText } from '$lib/search/keyword-classifier.js';
import { getLocalIsoDate } from '$lib/utils/format.js';

export interface PreviousQuarterChoices {
	quarterId: string;
	tokens: string[];
}

export type StorageOpResult<T extends object = object> =
	| ({ ok: true } & T)
	| { ok: false; error: string };

const VALID_THEMES = new Set<LocalUserPreferences['theme']>(['system', 'light', 'dark']);
const VALID_VALUATIONS = new Set<LocalUserPreferences['valuationMode']>(['cash', 'travel']);
const BLOCKED_STORAGE_NOTICE =
	'Browser storage is blocked. Changes apply in memory for this session only and will not persist after reload.';

function cloneDefaults(): LocalUserPreferences {
	return {
		schemaVersion: 1,
		walletCardIds: [],
		walletOnlyDefault: false,
		valuationMode: 'cash',
		customCppByCurrency: {},
		chosenCategoriesByCard: {},
		chosenCategoriesByCardPeriod: {},
		rotationActivationByPeriod: {},
		savedMerchantCategories: {},
		theme: 'system'
	};
}

function formatStorageError(action: string, err: unknown): string {
	const name = err instanceof Error ? err.name : '';
	if (name === 'QuotaExceededError') {
		return `Could not ${action}: browser storage quota is full.`;
	}
	return `Could not ${action}: browser storage is unavailable or blocked.`;
}

function readLegacyBlob(ls: Storage): LocalUserPreferences | null {
	try {
		const raw = ls.getItem(PREFS_STORAGE_KEY);
		if (!raw) return null;
		const parsed = LocalUserPreferencesSchema.safeParse(JSON.parse(raw) as unknown);
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

/**
 * Safely migrates legacy monolithic `cardwise:v1:prefs` entries to isolated per-domain /
 * per-entity keys. Verifies every written key via read-back BEFORE removing the legacy key.
 * If any write or verification fails, `cardwise:v1:prefs` is preserved untouched so existing
 * users never lose saved merchants, theme, wallet cards, or other preferences.
 */
function migrateLegacyPrefsIfPresent(ls: Storage): { migrated: boolean; error?: string } {
	const legacy = readLegacyBlob(ls);
	if (!legacy) return { migrated: false };

	const expectedWrites: Array<[string, string]> = [];
	const queueIfMissing = (key: string, value: string) => {
		if (ls.getItem(key) === null) {
			expectedWrites.push([key, value]);
		}
	};

	if (legacy.theme !== 'system') {
		queueIfMissing(THEME_STORAGE_KEY, legacy.theme);
	}
	if (legacy.valuationMode !== 'cash') {
		queueIfMissing(VALUATION_MODE_STORAGE_KEY, legacy.valuationMode);
	}
	if (legacy.walletOnlyDefault) {
		queueIfMissing(WALLET_ONLY_STORAGE_KEY, 'true');
	}
	for (const cardId of legacy.walletCardIds) {
		queueIfMissing(`${WALLET_CARD_KEY_PREFIX}${cardId}`, '1');
	}
	for (const [currencyId, cpp] of Object.entries(legacy.customCppByCurrency)) {
		queueIfMissing(`${CUSTOM_CPP_KEY_PREFIX}${currencyId}`, String(cpp));
	}
	for (const [cardId, list] of Object.entries(legacy.chosenCategoriesByCard)) {
		if (list.length > 0) {
			queueIfMissing(`${CHOICE_KEY_PREFIX}${cardId}`, JSON.stringify(list));
		}
	}
	for (const [periodKey, list] of Object.entries(legacy.chosenCategoriesByCardPeriod)) {
		if (list.length > 0) {
			queueIfMissing(`${CHOICE_PERIOD_KEY_PREFIX}${periodKey}`, JSON.stringify(list));
		}
	}
	for (const [actKey, state] of Object.entries(legacy.rotationActivationByPeriod)) {
		queueIfMissing(`${ACTIVATION_KEY_PREFIX}${actKey}`, state);
	}
	for (const [merchantKey, mapping] of Object.entries(legacy.savedMerchantCategories)) {
		queueIfMissing(`${SAVED_MERCHANT_KEY_PREFIX}${merchantKey}`, JSON.stringify(mapping));
	}

	try {
		// 1. Write all missing new keys
		for (const [key, value] of expectedWrites) {
			ls.setItem(key, value);
		}
		// 2. Verify every single written key persisted intact before touching legacy blob
		for (const [key, value] of expectedWrites) {
			if (ls.getItem(key) !== value) {
				return { migrated: false, error: `Verification failed for migrated key "${key}"` };
			}
		}
		// 3. All new keys verified -> safe to remove legacy monolithic blob
		ls.removeItem(PREFS_STORAGE_KEY);
		return { migrated: true };
	} catch (err) {
		// Leave legacy blob completely untouched so zero user preferences are lost
		return {
			migrated: false,
			error: formatStorageError('migrate legacy preferences', err)
		};
	}
}

/**
 * Composes canonical preferences from isolated per-domain / per-entity `cardwise:v1:*` keys,
 * layering any unmigrated legacy `cardwise:v1:prefs` values underneath so existing users
 * keep every preference even if migration could not run (e.g., full quota).
 */
function readAllPreferencesFromStorage(ls: Storage): LocalUserPreferences {
	const base = readLegacyBlob(ls) ?? cloneDefaults();

	const walletCardsMap: Record<string, true> = {};
	for (const id of base.walletCardIds) {
		walletCardsMap[id] = true;
	}
	const customCppByCurrency: Record<string, number> = { ...base.customCppByCurrency };
	const chosenCategoriesByCard: Record<string, string[]> = { ...base.chosenCategoriesByCard };
	const chosenCategoriesByCardPeriod: Record<string, string[]> = {
		...base.chosenCategoriesByCardPeriod
	};
	const rotationActivationByPeriod: Record<string, 'activated' | 'unactivated'> = {
		...base.rotationActivationByPeriod
	};
	const savedMerchantCategories: Record<string, SavedMerchantMapping> = {
		...base.savedMerchantCategories
	};

	let theme: LocalUserPreferences['theme'] = base.theme;
	let valuationMode: LocalUserPreferences['valuationMode'] = base.valuationMode;
	let walletOnlyDefault: boolean = base.walletOnlyDefault;

	try {
		const rawTheme = ls.getItem(THEME_STORAGE_KEY);
		if (rawTheme && VALID_THEMES.has(rawTheme as LocalUserPreferences['theme'])) {
			theme = rawTheme as LocalUserPreferences['theme'];
		}

		const rawValuation = ls.getItem(VALUATION_MODE_STORAGE_KEY);
		if (rawValuation && VALID_VALUATIONS.has(rawValuation as LocalUserPreferences['valuationMode'])) {
			valuationMode = rawValuation as LocalUserPreferences['valuationMode'];
		}

		const rawWalletOnly = ls.getItem(WALLET_ONLY_STORAGE_KEY);
		if (rawWalletOnly === 'true' || rawWalletOnly === 'false') {
			walletOnlyDefault = rawWalletOnly === 'true';
		}

		for (let i = 0; i < ls.length; i += 1) {
			const storageKey = ls.key(i);
			if (!storageKey || !storageKey.startsWith('cardwise:v1:')) continue;

			if (storageKey.startsWith(WALLET_CARD_KEY_PREFIX)) {
				const cardId = storageKey.slice(WALLET_CARD_KEY_PREFIX.length);
				if (SlugSchema.safeParse(cardId).success && ls.getItem(storageKey) === '1') {
					walletCardsMap[cardId] = true;
				}
			} else if (storageKey.startsWith(CUSTOM_CPP_KEY_PREFIX)) {
				const curId = storageKey.slice(CUSTOM_CPP_KEY_PREFIX.length);
				const val = Number(ls.getItem(storageKey));
				if (SlugSchema.safeParse(curId).success && Number.isFinite(val) && val > 0 && val <= 20) {
					customCppByCurrency[curId] = val;
				}
			} else if (storageKey.startsWith(CHOICE_KEY_PREFIX)) {
				const cardId = storageKey.slice(CHOICE_KEY_PREFIX.length);
				const raw = ls.getItem(storageKey);
				if (raw && SlugSchema.safeParse(cardId).success) {
					try {
						const arr = JSON.parse(raw) as unknown;
						if (Array.isArray(arr) && arr.every((v) => typeof v === 'string')) {
							chosenCategoriesByCard[cardId] = arr;
						}
					} catch {
						// Ignore malformed entry
					}
				}
			} else if (storageKey.startsWith(CHOICE_PERIOD_KEY_PREFIX)) {
				const periodKey = storageKey.slice(CHOICE_PERIOD_KEY_PREFIX.length);
				const raw = ls.getItem(storageKey);
				if (raw && QuarterlySelectionKeySchema.safeParse(periodKey).success) {
					try {
						const arr = JSON.parse(raw) as unknown;
						if (Array.isArray(arr) && arr.every((v) => typeof v === 'string')) {
							chosenCategoriesByCardPeriod[periodKey] = arr;
						}
					} catch {
						// Ignore malformed entry
					}
				}
			} else if (storageKey.startsWith(ACTIVATION_KEY_PREFIX)) {
				const actKey = storageKey.slice(ACTIVATION_KEY_PREFIX.length);
				const val = ls.getItem(storageKey);
				if (
					RotationActivationKeySchema.safeParse(actKey).success &&
					(val === 'activated' || val === 'unactivated')
				) {
					rotationActivationByPeriod[actKey] = val;
				}
			} else if (storageKey.startsWith(SAVED_MERCHANT_KEY_PREFIX)) {
				const merchantKey = storageKey.slice(SAVED_MERCHANT_KEY_PREFIX.length);
				const raw = ls.getItem(storageKey);
				if (merchantKey && raw) {
					try {
						const parsed = SavedMerchantMappingSchema.safeParse(JSON.parse(raw) as unknown);
						if (parsed.success) {
							savedMerchantCategories[merchantKey] = parsed.data;
						}
					} catch {
						// Ignore malformed entry
					}
				}
			}
		}
	} catch {
		// Ignore restricted iteration; return best-effort snapshot
	}

	return {
		schemaVersion: 1,
		walletCardIds: Object.keys(walletCardsMap).sort(),
		walletOnlyDefault,
		valuationMode,
		customCppByCurrency,
		chosenCategoriesByCard,
		chosenCategoriesByCardPeriod,
		rotationActivationByPeriod,
		savedMerchantCategories,
		theme
	};
}

export function applyThemeToDocument(theme: LocalUserPreferences['theme']): void {
	if (!browser || typeof document === 'undefined') return;
	const root = document.documentElement;
	const prefersDark =
		typeof window !== 'undefined' &&
		typeof window.matchMedia === 'function' &&
		window.matchMedia('(prefers-color-scheme: dark)').matches;
	const isDark = theme === 'dark' || (theme === 'system' && prefersDark);
	root.classList.toggle('dark', isDark);
	root.dataset.theme = theme;
}

class PreferencesStore {
	value = $state<LocalUserPreferences>(cloneDefaults());
	hydrated = $state(false);
	storageBlocked = $state(false);
	lastStorageError = $state<string | null>(null);
	private listenersAttached = false;

	init(): void {
		if (!browser) return;
		if (!this.hydrated) {
			this.hydrated = true;
			const probe = getSafeLocalStorage();
			if (probe.blocked) {
				this.storageBlocked = true;
				this.lastStorageError = BLOCKED_STORAGE_NOTICE;
				this.value = cloneDefaults();
				applyThemeToDocument(this.value.theme);
			} else if (probe.storage) {
				this.storageBlocked = false;
				migrateLegacyPrefsIfPresent(probe.storage);
				this.value = readAllPreferencesFromStorage(probe.storage);
				applyThemeToDocument(this.value.theme);
			}
		}
		if (!this.listenersAttached && typeof window !== 'undefined') {
			this.listenersAttached = true;
			window.addEventListener('storage', (event: StorageEvent) => {
				if (event.key === null || event.key.startsWith('cardwise:')) {
					this.syncFromStorage();
				}
			});
			window.addEventListener('focus', () => this.syncFromStorage());
			if (typeof document !== 'undefined') {
				document.addEventListener('visibilitychange', () => {
					if (document.visibilityState === 'visible') {
						this.syncFromStorage();
					}
				});
			}
		}
	}

	clearStorageError(): void {
		if (!this.storageBlocked) {
			this.lastStorageError = null;
		}
	}

	/**
	 * Re-reads canonical state across all isolated `cardwise:v1:*` keys.
	 * Preserves usable in-memory state when browser storage is blocked.
	 */
	syncFromStorage(): void {
		if (!browser) return;
		const probe = getSafeLocalStorage();
		if (probe.blocked) {
			this.storageBlocked = true;
			if (!this.lastStorageError) {
				this.lastStorageError = BLOCKED_STORAGE_NOTICE;
			}
			return;
		}
		this.storageBlocked = false;
		if (!probe.storage) return;
		migrateLegacyPrefsIfPresent(probe.storage);
		const latest = readAllPreferencesFromStorage(probe.storage);
		this.value = latest;
		applyThemeToDocument(latest.theme);
	}

	/**
	 * Helper to execute an isolated single-key persistence write (or in-memory fallback when storage is blocked).
	 * On QuotaExceededError / write error when storage IS available, re-syncs from actual storage
	 * so UI never falsely claims persistence succeeded.
	 */
	private writeIsolatedKey(params: {
		key: string;
		value: string | null;
		actionLabel: string;
		applyInMemoryWhenBlocked?: (current: LocalUserPreferences) => LocalUserPreferences;
		legacyCleanup?: (legacy: LocalUserPreferences) => LocalUserPreferences;
	}): StorageOpResult {
		const { key, value, actionLabel, applyInMemoryWhenBlocked, legacyCleanup } = params;

		if (!browser) {
			if (applyInMemoryWhenBlocked) {
				this.value = applyInMemoryWhenBlocked(this.value);
			}
			return { ok: true };
		}

		const probe = getSafeLocalStorage();
		if (probe.blocked || !probe.storage) {
			this.storageBlocked = probe.blocked;
			this.lastStorageError = BLOCKED_STORAGE_NOTICE;
			if (applyInMemoryWhenBlocked) {
				this.value = applyInMemoryWhenBlocked(this.value);
			}
			return { ok: false, error: BLOCKED_STORAGE_NOTICE };
		}

		const ls = probe.storage;
		// Migrate any legacy blob cleanly before mutating so no legacy field is ever lost
		migrateLegacyPrefsIfPresent(ls);

		try {
			if (value === null) {
				ls.removeItem(key);
				// If a legacy blob still existed (e.g. partial migration earlier), clean only this field
				if (legacyCleanup) {
					const remainingLegacy = readLegacyBlob(ls);
					if (remainingLegacy) {
						ls.setItem(PREFS_STORAGE_KEY, JSON.stringify(legacyCleanup(remainingLegacy)));
					}
				}
				if (ls.getItem(key) !== null) {
					throw new Error('Deleted key still present in storage');
				}
			} else {
				ls.setItem(key, value);
				if (ls.getItem(key) !== value) {
					throw new Error('Written key did not persist');
				}
			}
		} catch (err) {
			const message = formatStorageError(actionLabel, err);
			this.lastStorageError = message;
			this.syncFromStorage();
			return { ok: false, error: message };
		}

		this.storageBlocked = false;
		this.lastStorageError = null;
		const latest = readAllPreferencesFromStorage(ls);
		this.value = latest;
		applyThemeToDocument(latest.theme);
		return { ok: true };
	}

	get walletSet(): Set<string> {
		return new Set(this.value.walletCardIds);
	}

	hasCardInWallet(cardId: string): boolean {
		return this.value.walletCardIds.includes(cardId);
	}

	toggleWalletCard(cardId: string): StorageOpResult {
		const probe = browser ? getSafeLocalStorage() : { storage: null, blocked: false };
		const latestWallet =
			probe.storage && !probe.blocked
				? readAllPreferencesFromStorage(probe.storage).walletCardIds
				: this.value.walletCardIds;
		const exists = latestWallet.includes(cardId);

		return this.writeIsolatedKey({
			key: `${WALLET_CARD_KEY_PREFIX}${cardId}`,
			value: exists ? null : '1',
			actionLabel: exists ? 'remove card from wallet' : 'add card to wallet',
			applyInMemoryWhenBlocked: (cur) => ({
				...cur,
				walletCardIds: cur.walletCardIds.includes(cardId)
					? cur.walletCardIds.filter((id) => id !== cardId)
					: [...cur.walletCardIds, cardId]
			}),
			legacyCleanup: (legacy) => ({
				...legacy,
				walletCardIds: legacy.walletCardIds.filter((id) => id !== cardId)
			})
		});
	}

	setWalletOnlyDefault(enabled: boolean): StorageOpResult {
		return this.writeIsolatedKey({
			key: WALLET_ONLY_STORAGE_KEY,
			value: enabled ? 'true' : 'false',
			actionLabel: 'update wallet default',
			applyInMemoryWhenBlocked: (cur) => ({
				...cur,
				walletOnlyDefault: enabled
			})
		});
	}

	setValuationMode(mode: 'cash' | 'travel'): StorageOpResult {
		return this.writeIsolatedKey({
			key: VALUATION_MODE_STORAGE_KEY,
			value: mode,
			actionLabel: 'update valuation preset',
			applyInMemoryWhenBlocked: (cur) => ({
				...cur,
				valuationMode: mode
			})
		});
	}

	setCustomCpp(currencyId: string, cpp: number | null): StorageOpResult {
		const isRemoval = cpp === null || !Number.isFinite(cpp) || cpp <= 0;
		const normalizedCpp = isRemoval ? null : Math.min(20, Math.round(cpp * 100) / 100);

		return this.writeIsolatedKey({
			key: `${CUSTOM_CPP_KEY_PREFIX}${currencyId}`,
			value: normalizedCpp === null ? null : String(normalizedCpp),
			actionLabel: 'save custom valuation',
			applyInMemoryWhenBlocked: (cur) => {
				const next = { ...cur.customCppByCurrency };
				if (normalizedCpp === null) delete next[currencyId];
				else next[currencyId] = normalizedCpp;
				return { ...cur, customCppByCurrency: next };
			},
			legacyCleanup: (legacy) => {
				const next = { ...legacy.customCppByCurrency };
				delete next[currencyId];
				return { ...legacy, customCppByCurrency: next };
			}
		});
	}

	resetAllCustomCpp(): StorageOpResult {
		if (!browser) {
			this.value = { ...this.value, customCppByCurrency: {} };
			return { ok: true };
		}
		const probe = getSafeLocalStorage();
		if (probe.blocked || !probe.storage) {
			this.storageBlocked = probe.blocked;
			this.lastStorageError = BLOCKED_STORAGE_NOTICE;
			this.value = { ...this.value, customCppByCurrency: {} };
			return { ok: false, error: BLOCKED_STORAGE_NOTICE };
		}
		const ls = probe.storage;
		migrateLegacyPrefsIfPresent(ls);
		try {
			const keysToRemove: string[] = [];
			for (let i = 0; i < ls.length; i += 1) {
				const k = ls.key(i);
				if (k && k.startsWith(CUSTOM_CPP_KEY_PREFIX)) keysToRemove.push(k);
			}
			for (const k of keysToRemove) ls.removeItem(k);
			const remainingLegacy = readLegacyBlob(ls);
			if (remainingLegacy && Object.keys(remainingLegacy.customCppByCurrency).length > 0) {
				ls.setItem(
					PREFS_STORAGE_KEY,
					JSON.stringify({ ...remainingLegacy, customCppByCurrency: {} })
				);
			}
		} catch (err) {
			const message = formatStorageError('reset custom valuations', err);
			this.lastStorageError = message;
			this.syncFromStorage();
			return { ok: false, error: message };
		}
		this.lastStorageError = null;
		this.syncFromStorage();
		return { ok: true };
	}

	getChosenTokensForCard(card: CreditCard, referenceDate: string = getLocalIsoDate()): string[] {
		const groups = card.selectionGroups ?? [];
		const hasQuarterly = groups.some((g) => g.cadence === 'quarterly');
		const hasPersistent =
			groups.length === 0 || groups.some((g) => g.cadence !== 'quarterly');

		const tokens: string[] = [];
		if (hasPersistent) {
			tokens.push(...(this.value.chosenCategoriesByCard[card.id] ?? []));
		}
		if (hasQuarterly) {
			const quarterId = getCalendarQuarterId(referenceDate);
			const key = makeQuarterlySelectionKey(card.id, quarterId);
			tokens.push(...(this.value.chosenCategoriesByCardPeriod[key] ?? []));
		}
		return tokens;
	}

	getPreviousQuarterChoices(
		card: CreditCard,
		referenceDate: string = getLocalIsoDate()
	): PreviousQuarterChoices | null {
		const hasQuarterly = (card.selectionGroups ?? []).some((g) => g.cadence === 'quarterly');
		if (!hasQuarterly) return null;

		const currentQuarter = getCalendarQuarterId(referenceDate);
		const currentKey = makeQuarterlySelectionKey(card.id, currentQuarter);
		if ((this.value.chosenCategoriesByCardPeriod[currentKey]?.length ?? 0) > 0) {
			return null;
		}

		const priorEntries: PreviousQuarterChoices[] = [];
		for (const [key, list] of Object.entries(this.value.chosenCategoriesByCardPeriod)) {
			if (!list || list.length === 0) continue;
			const parsed = parseQuarterlySelectionKey(key);
			if (parsed && parsed.cardId === card.id && parsed.quarterId !== currentQuarter) {
				priorEntries.push({ quarterId: parsed.quarterId, tokens: [...list] });
			}
		}
		priorEntries.sort((a, b) => a.quarterId.localeCompare(b.quarterId));
		return priorEntries[priorEntries.length - 1] ?? null;
	}

	reconfirmPreviousQuarterChoices(
		card: CreditCard,
		referenceDate: string = getLocalIsoDate()
	): boolean {
		if (browser) this.syncFromStorage();
		const prev = this.getPreviousQuarterChoices(card, referenceDate);
		if (!prev || prev.tokens.length === 0) return false;
		const currentQuarter = getCalendarQuarterId(referenceDate);
		const currentKey = makeQuarterlySelectionKey(card.id, currentQuarter);
		const res = this.writeIsolatedKey({
			key: `${CHOICE_PERIOD_KEY_PREFIX}${currentKey}`,
			value: JSON.stringify(prev.tokens),
			actionLabel: 'reconfirm quarterly choices',
			applyInMemoryWhenBlocked: (cur) => ({
				...cur,
				chosenCategoriesByCardPeriod: {
					...cur.chosenCategoriesByCardPeriod,
					[currentKey]: [...prev.tokens]
				}
			})
		});
		return res.ok || this.storageBlocked;
	}

	toggleChoiceRule(
		card: CreditCard,
		ruleId: string,
		referenceDate: string = getLocalIsoDate()
	): { changed: boolean; reason?: string } {
		const rule = card.rules.find(
			(r) => r.id === ruleId && r.eligibility === 'requires_user_selection'
		);
		if (!rule) return { changed: false };

		const group = rule.selectionGroupId
			? (card.selectionGroups ?? []).find((g) => g.id === rule.selectionGroupId)
			: undefined;
		const isQuarterly = group?.cadence === 'quarterly';
		const mapKey = isQuarterly
			? makeQuarterlySelectionKey(card.id, getCalendarQuarterId(referenceDate))
			: card.id;
		const fullStorageKey = isQuarterly
			? `${CHOICE_PERIOD_KEY_PREFIX}${mapKey}`
			: `${CHOICE_KEY_PREFIX}${mapKey}`;

		const probe = browser ? getSafeLocalStorage() : { storage: null, blocked: false };
		const latest =
			probe.storage && !probe.blocked
				? readAllPreferencesFromStorage(probe.storage)
				: this.value;
		const sourceMap = isQuarterly
			? latest.chosenCategoriesByCardPeriod
			: latest.chosenCategoriesByCard;
		const current = [...(sourceMap[mapKey] ?? [])];
		const matchingTokens = new Set<string>([
			rule.id,
			...(rule.selectionAliases ?? []),
			...(rule.match.categoryIds ?? [])
		]);

		const writeBack = (nextList: string[]): { changed: boolean; reason?: string } => {
			const res = this.writeIsolatedKey({
				key: fullStorageKey,
				value: nextList.length === 0 ? null : JSON.stringify(nextList),
				actionLabel: 'save choice category',
				applyInMemoryWhenBlocked: (cur) => {
					const freshMap = isQuarterly
						? { ...cur.chosenCategoriesByCardPeriod }
						: { ...cur.chosenCategoriesByCard };
					if (nextList.length === 0) delete freshMap[mapKey];
					else freshMap[mapKey] = nextList;
					return isQuarterly
						? { ...cur, chosenCategoriesByCardPeriod: freshMap }
						: { ...cur, chosenCategoriesByCard: freshMap };
				},
				legacyCleanup: (legacy) => {
					const freshMap = isQuarterly
						? { ...legacy.chosenCategoriesByCardPeriod }
						: { ...legacy.chosenCategoriesByCard };
					delete freshMap[mapKey];
					return isQuarterly
						? { ...legacy, chosenCategoriesByCardPeriod: freshMap }
						: { ...legacy, chosenCategoriesByCard: freshMap };
				}
			});
			if (res.ok || this.storageBlocked) {
				return { changed: true };
			}
			return { changed: false, reason: res.error };
		};

		if (current.includes(rule.id)) {
			return writeBack(current.filter((tok) => tok !== rule.id));
		}

		let nextList = current.filter((tok) => !matchingTokens.has(tok) || tok !== rule.id);

		if (group) {
			const groupRuleIds = new Set(
				card.rules.filter((r) => r.selectionGroupId === group.id).map((r) => r.id)
			);
			const activeInGroup = nextList.filter((tok) => groupRuleIds.has(tok));
			if (activeInGroup.length >= group.maxSelections) {
				if (group.maxSelections === 1) {
					nextList = nextList.filter((tok) => !groupRuleIds.has(tok));
				} else {
					return {
						changed: false,
						reason: `Maximum ${group.maxSelections} selections reached for ${group.label}. Unselect one first.`
					};
				}
			}
		}

		nextList = [...nextList, rule.id];
		return writeBack(nextList);
	}

	setRotationActivation(
		cardId: string,
		scheduleId: string,
		periodId: string,
		state: 'unknown' | 'activated' | 'unactivated'
	): StorageOpResult {
		const actKey = `${cardId}:${scheduleId}:${periodId}`;
		return this.writeIsolatedKey({
			key: `${ACTIVATION_KEY_PREFIX}${actKey}`,
			value: state === 'unknown' ? null : state,
			actionLabel: 'save activation status',
			applyInMemoryWhenBlocked: (cur) => {
				const next = { ...cur.rotationActivationByPeriod };
				if (state === 'unknown') delete next[actKey];
				else next[actKey] = state;
				return { ...cur, rotationActivationByPeriod: next };
			},
			legacyCleanup: (legacy) => {
				const next = { ...legacy.rotationActivationByPeriod };
				delete next[actKey];
				return { ...legacy, rotationActivationByPeriod: next };
			}
		});
	}

	getRotationActivation(
		cardId: string,
		scheduleId: string,
		periodId: string
	): 'unknown' | 'activated' | 'unactivated' {
		const key = `${cardId}:${scheduleId}:${periodId}`;
		return this.value.rotationActivationByPeriod[key] ?? 'unknown';
	}

	/**
	 * Explicitly saves a local-only merchant-to-category mapping under its OWN dedicated
	 * localStorage key (`cardwise:v1:saved-merchant:<normalizedKey>`).
	 * Fails explicitly on QuotaExceededError or blocked storage without falsely claiming saved.
	 */
	saveMerchantCategory(
		label: string,
		categoryId: string,
		referenceDate: string = getLocalIsoDate()
	): StorageOpResult<{ key: string }> {
		const cleanLabel = label.trim().slice(0, 120);
		const key = normalizeSearchText(cleanLabel);
		if (!key) {
			return { ok: false, error: 'Merchant name cannot be empty.' };
		}

		const mapping: SavedMerchantMapping = {
			label: cleanLabel,
			categoryId,
			savedAt: referenceDate
		};
		const parsed = SavedMerchantMappingSchema.safeParse(mapping);
		if (!parsed.success) {
			return { ok: false, error: 'Invalid merchant category mapping.' };
		}

		const res = this.writeIsolatedKey({
			key: `${SAVED_MERCHANT_KEY_PREFIX}${key}`,
			value: JSON.stringify(parsed.data),
			actionLabel: `save "${cleanLabel}"`
			// Intentionally NO applyInMemoryWhenBlocked: never display "Saved on Device" when persistence is blocked!
		});

		return res.ok ? { ok: true, key } : res;
	}

	removeSavedMerchantCategory(normalizedKey: string): StorageOpResult {
		return this.writeIsolatedKey({
			key: `${SAVED_MERCHANT_KEY_PREFIX}${normalizedKey}`,
			value: null,
			actionLabel: 'delete saved merchant',
			legacyCleanup: (legacy) => {
				const next = { ...legacy.savedMerchantCategories };
				delete next[normalizedKey];
				return { ...legacy, savedMerchantCategories: next };
			}
		});
	}

	setTheme(theme: LocalUserPreferences['theme']): StorageOpResult {
		const res = this.writeIsolatedKey({
			key: THEME_STORAGE_KEY,
			value: theme,
			actionLabel: 'save theme preference',
			applyInMemoryWhenBlocked: (cur) => ({
				...cur,
				theme
			})
		});
		if (!res.ok && this.storageBlocked) {
			applyThemeToDocument(theme);
		}
		return res;
	}

	resetAll(): StorageOpResult {
		this.value = { ...DEFAULT_LOCAL_PREFERENCES, ...cloneDefaults() };
		applyThemeToDocument('system');

		if (!browser) return { ok: true };

		const probe = getSafeLocalStorage();
		if (probe.blocked || !probe.storage) {
			this.storageBlocked = probe.blocked;
			this.lastStorageError = BLOCKED_STORAGE_NOTICE;
			return {
				ok: false,
				error: 'In-memory state cleared, but browser storage is blocked and could not be purged.'
			};
		}

		const ls = probe.storage;
		try {
			const keysToRemove: string[] = [];
			for (let i = 0; i < ls.length; i += 1) {
				const k = ls.key(i);
				if (k && (k === PREFS_STORAGE_KEY || k.startsWith('cardwise:'))) {
					keysToRemove.push(k);
				}
			}
			for (const k of keysToRemove) {
				ls.removeItem(k);
			}
		} catch (err) {
			const message = formatStorageError('clear local preferences', err);
			this.lastStorageError = message;
			this.syncFromStorage();
			return { ok: false, error: message };
		}

		this.storageBlocked = false;
		this.lastStorageError = null;
		return { ok: true };
	}
}

export const preferencesStore = new PreferencesStore();
