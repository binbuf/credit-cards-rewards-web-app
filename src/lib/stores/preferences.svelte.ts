import { browser } from '$app/environment';
import {
	DEFAULT_LOCAL_PREFERENCES,
	getCalendarQuarterId,
	LocalUserPreferencesSchema,
	makeQuarterlySelectionKey,
	parseQuarterlySelectionKey,
	SavedMerchantMappingSchema,
	type CreditCard,
	type LocalUserPreferences,
	type SavedMerchantMapping
} from '$lib/schemas/index.js';
import {
	PREFS_STORAGE_KEY,
	SAVED_MERCHANT_KEY_PREFIX,
	THEME_STORAGE_KEY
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

function readCorePrefsBlob(): LocalUserPreferences {
	if (typeof localStorage === 'undefined') return cloneDefaults();
	try {
		const raw = localStorage.getItem(PREFS_STORAGE_KEY);
		if (!raw) return cloneDefaults();
		const parsed = LocalUserPreferencesSchema.safeParse(JSON.parse(raw) as unknown);
		return parsed.success ? parsed.data : cloneDefaults();
	} catch {
		return cloneDefaults();
	}
}

function readThemeFromStorage(fallbackTheme: LocalUserPreferences['theme']): LocalUserPreferences['theme'] {
	if (typeof localStorage === 'undefined') return fallbackTheme;
	try {
		const raw = localStorage.getItem(THEME_STORAGE_KEY);
		if (raw && VALID_THEMES.has(raw as LocalUserPreferences['theme'])) {
			return raw as LocalUserPreferences['theme'];
		}
		return fallbackTheme;
	} catch {
		return fallbackTheme;
	}
}

function readSavedMerchantsFromStorage(
	legacyMap: Record<string, SavedMerchantMapping>
): Record<string, SavedMerchantMapping> {
	const merged: Record<string, SavedMerchantMapping> = { ...legacyMap };
	if (typeof localStorage === 'undefined') return merged;
	try {
		for (let i = 0; i < localStorage.length; i += 1) {
			const storageKey = localStorage.key(i);
			if (!storageKey || !storageKey.startsWith(SAVED_MERCHANT_KEY_PREFIX)) continue;
			const merchantKey = storageKey.slice(SAVED_MERCHANT_KEY_PREFIX.length);
			if (!merchantKey) continue;
			const raw = localStorage.getItem(storageKey);
			if (!raw) continue;
			try {
				const parsed = SavedMerchantMappingSchema.safeParse(JSON.parse(raw) as unknown);
				if (parsed.success) {
					merged[merchantKey] = parsed.data;
				}
			} catch {
				// Ignore malformed entry
			}
		}
	} catch {
		// Ignore restricted storage iteration
	}
	return merged;
}

/**
 * Composes canonical preferences from isolated storage keys:
 * - `cardwise:v1:prefs`: core card wallet, valuations, choice categories, rotation activations
 * - `cardwise:v1:theme`: independent theme key (never touches saved merchants or wallet)
 * - `cardwise:v1:saved-merchant:<key>`: one independent key per saved merchant (concurrent-safe; delete uses removeItem)
 */
function readAllPreferencesFromStorage(): LocalUserPreferences {
	const core = readCorePrefsBlob();
	const theme = readThemeFromStorage(core.theme);
	const savedMerchantCategories = readSavedMerchantsFromStorage(core.savedMerchantCategories);
	return {
		...core,
		theme,
		savedMerchantCategories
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
	lastStorageError = $state<string | null>(null);
	private listenersAttached = false;

	init(): void {
		if (!browser) return;
		if (!this.hydrated) {
			this.value = readAllPreferencesFromStorage();
			this.hydrated = true;
			applyThemeToDocument(this.value.theme);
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
		this.lastStorageError = null;
	}

	/**
	 * Re-reads canonical state across all `cardwise:*` keys so cross-tab deletes,
	 * resets, or failed writes keep the UI strictly aligned with actual localStorage state.
	 */
	syncFromStorage(): void {
		if (!browser) return;
		const latest = readAllPreferencesFromStorage();
		this.value = latest;
		applyThemeToDocument(latest.theme);
	}

	/**
	 * Persists ONLY core card preferences to `cardwise:v1:prefs` (intentionally omitting
	 * `theme` and `savedMerchantCategories` so core writes can NEVER overwrite or resurrect
	 * independent theme or saved-merchant keys during concurrent cross-tab operations).
	 */
	private mutateCorePrefs(
		updater: (latestCore: LocalUserPreferences) => LocalUserPreferences,
		actionLabel: string
	): StorageOpResult {
		const latestCore = browser ? readCorePrefsBlob() : this.value;
		const updatedCore = updater(latestCore);
		const corePayload: LocalUserPreferences = {
			...updatedCore,
			theme: 'system',
			savedMerchantCategories: {}
		};

		if (browser) {
			try {
				const validated = LocalUserPreferencesSchema.parse(corePayload);
				localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(validated));
			} catch (err) {
				const message = formatStorageError(actionLabel, err);
				this.lastStorageError = message;
				this.syncFromStorage();
				return { ok: false, error: message };
			}
		}

		this.lastStorageError = null;
		this.value = browser
			? readAllPreferencesFromStorage()
			: {
					...updatedCore,
					theme: this.value.theme,
					savedMerchantCategories: this.value.savedMerchantCategories
				};
		return { ok: true };
	}

	get walletSet(): Set<string> {
		return new Set(this.value.walletCardIds);
	}

	hasCardInWallet(cardId: string): boolean {
		return this.value.walletCardIds.includes(cardId);
	}

	toggleWalletCard(cardId: string): StorageOpResult {
		return this.mutateCorePrefs((latest) => {
			const exists = latest.walletCardIds.includes(cardId);
			return {
				...latest,
				walletCardIds: exists
					? latest.walletCardIds.filter((id) => id !== cardId)
					: [...latest.walletCardIds, cardId]
			};
		}, 'update wallet');
	}

	setWalletOnlyDefault(enabled: boolean): StorageOpResult {
		return this.mutateCorePrefs(
			(latest) => ({
				...latest,
				walletOnlyDefault: enabled
			}),
			'update wallet default'
		);
	}

	setValuationMode(mode: 'cash' | 'travel'): StorageOpResult {
		return this.mutateCorePrefs(
			(latest) => ({
				...latest,
				valuationMode: mode
			}),
			'update valuation preset'
		);
	}

	setCustomCpp(currencyId: string, cpp: number | null): StorageOpResult {
		return this.mutateCorePrefs((latest) => {
			const next = { ...latest.customCppByCurrency };
			if (cpp === null || !Number.isFinite(cpp) || cpp <= 0) {
				delete next[currencyId];
			} else {
				next[currencyId] = Math.min(20, Math.round(cpp * 100) / 100);
			}
			return {
				...latest,
				customCppByCurrency: next
			};
		}, 'save custom valuation');
	}

	resetAllCustomCpp(): StorageOpResult {
		return this.mutateCorePrefs(
			(latest) => ({
				...latest,
				customCppByCurrency: {}
			}),
			'reset custom valuations'
		);
	}

	/**
	 * Returns currently active choice tokens for `card` on `referenceDate`, combining
	 * persistent selections with only the active quarter's scoped selections for quarterly groups.
	 */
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

	/**
	 * When a quarterly-enrollment card has no confirmed choices for the active quarter yet,
	 * returns the most recent prior quarter's saved choices so the UI can prompt reconfirmation.
	 */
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

	/**
	 * Explicitly reconfirms the most recent prior quarter's choices for the active quarter.
	 */
	reconfirmPreviousQuarterChoices(
		card: CreditCard,
		referenceDate: string = getLocalIsoDate()
	): boolean {
		if (browser) this.syncFromStorage();
		const prev = this.getPreviousQuarterChoices(card, referenceDate);
		if (!prev || prev.tokens.length === 0) return false;
		const currentQuarter = getCalendarQuarterId(referenceDate);
		const currentKey = makeQuarterlySelectionKey(card.id, currentQuarter);
		const res = this.mutateCorePrefs(
			(latest) => ({
				...latest,
				chosenCategoriesByCardPeriod: {
					...latest.chosenCategoriesByCardPeriod,
					[currentKey]: [...prev.tokens]
				}
			}),
			'reconfirm quarterly choices'
		);
		return res.ok;
	}

	/**
	 * Toggles a `requires_user_selection` rule for a card while honoring
	 * `card.selectionGroups[].maxSelections` and quarterly vs. persistent cadence.
	 */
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
		const storageKey = isQuarterly
			? makeQuarterlySelectionKey(card.id, getCalendarQuarterId(referenceDate))
			: card.id;

		const latest = browser ? readCorePrefsBlob() : this.value;
		const sourceMap = isQuarterly
			? latest.chosenCategoriesByCardPeriod
			: latest.chosenCategoriesByCard;
		const current = [...(sourceMap[storageKey] ?? [])];
		const matchingTokens = new Set<string>([
			rule.id,
			...(rule.selectionAliases ?? []),
			...(rule.match.categoryIds ?? [])
		]);

		const writeBack = (nextList: string[]): { changed: boolean; reason?: string } => {
			const res = this.mutateCorePrefs((fresh) => {
				const freshMap = isQuarterly
					? { ...fresh.chosenCategoriesByCardPeriod }
					: { ...fresh.chosenCategoriesByCard };
				if (nextList.length === 0) {
					delete freshMap[storageKey];
				} else {
					freshMap[storageKey] = nextList;
				}
				return isQuarterly
					? { ...fresh, chosenCategoriesByCardPeriod: freshMap }
					: { ...fresh, chosenCategoriesByCard: freshMap };
			}, 'save choice category');
			return res.ok ? { changed: true } : { changed: false, reason: res.error };
		};

		// Remove if currently selected
		if (current.includes(rule.id)) {
			return writeBack(current.filter((tok) => tok !== rule.id));
		}

		// Normalize any alias tokens for this specific rule before inserting rule.id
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

	/**
	 * Sets local-only card-scoped activation confirmation keyed by
	 * `<cardId>:<scheduleId>:<periodId>`. Setting `'unknown'` deletes the key.
	 */
	setRotationActivation(
		cardId: string,
		scheduleId: string,
		periodId: string,
		state: 'unknown' | 'activated' | 'unactivated'
	): StorageOpResult {
		const key = `${cardId}:${scheduleId}:${periodId}`;
		return this.mutateCorePrefs((latest) => {
			const next = { ...latest.rotationActivationByPeriod };
			if (state === 'unknown') {
				delete next[key];
			} else {
				next[key] = state;
			}
			return {
				...latest,
				rotationActivationByPeriod: next
			};
		}, 'save activation status');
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
	 * Fails explicitly on QuotaExceededError or blocked storage without mutating UI state.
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

		if (browser) {
			const storageKey = `${SAVED_MERCHANT_KEY_PREFIX}${key}`;
			try {
				localStorage.setItem(storageKey, JSON.stringify(parsed.data));
				if (localStorage.getItem(storageKey) === null) {
					throw new Error('Write did not persist');
				}
			} catch (err) {
				const message = formatStorageError(`save "${cleanLabel}"`, err);
				this.lastStorageError = message;
				this.syncFromStorage();
				return { ok: false, error: message };
			}
			this.lastStorageError = null;
			this.syncFromStorage();
			return { ok: true, key };
		}

		this.lastStorageError = null;
		this.value = {
			...this.value,
			savedMerchantCategories: {
				...this.value.savedMerchantCategories,
				[key]: parsed.data
			}
		};
		return { ok: true, key };
	}

	/**
	 * Deletes a single saved merchant mapping using `removeItem` on its dedicated key
	 * (plus cleans any legacy entry in `cardwise:v1:prefs`). Verifies actual storage
	 * state afterward and reports an explicit error if deletion fails.
	 */
	removeSavedMerchantCategory(normalizedKey: string): StorageOpResult {
		if (browser) {
			const storageKey = `${SAVED_MERCHANT_KEY_PREFIX}${normalizedKey}`;
			try {
				localStorage.removeItem(storageKey);

				// Also clean legacy savedMerchantCategories inside cardwise:v1:prefs if present
				const legacyCore = readCorePrefsBlob();
				if (legacyCore.savedMerchantCategories[normalizedKey]) {
					const cleanedLegacy: LocalUserPreferences = {
						...legacyCore,
						savedMerchantCategories: Object.fromEntries(
							Object.entries(legacyCore.savedMerchantCategories).filter(
								([k]) => k !== normalizedKey
							)
						)
					};
					localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(cleanedLegacy));
				}

				// Verify the entry is genuinely gone from storage
				const verified = readAllPreferencesFromStorage();
				if (verified.savedMerchantCategories[normalizedKey]) {
					throw new Error('Entry still present in storage');
				}
				this.lastStorageError = null;
				this.value = verified;
				return { ok: true };
			} catch (err) {
				const message = formatStorageError('delete saved merchant', err);
				this.lastStorageError = message;
				this.syncFromStorage();
				return { ok: false, error: message };
			}
		}

		if (!this.value.savedMerchantCategories[normalizedKey]) {
			return { ok: true };
		}
		const next = { ...this.value.savedMerchantCategories };
		delete next[normalizedKey];
		this.value = {
			...this.value,
			savedMerchantCategories: next
		};
		return { ok: true };
	}

	/**
	 * Persists ONLY `cardwise:v1:theme` — completely isolated from wallet and saved merchants
	 * so a paused or concurrent theme update can NEVER resurrect deleted private data.
	 */
	setTheme(theme: LocalUserPreferences['theme']): StorageOpResult {
		if (browser) {
			try {
				localStorage.setItem(THEME_STORAGE_KEY, theme);
			} catch (err) {
				const message = formatStorageError('save theme preference', err);
				this.lastStorageError = message;
				this.syncFromStorage();
				return { ok: false, error: message };
			}
			this.lastStorageError = null;
			this.syncFromStorage();
			return { ok: true };
		}

		this.value = {
			...this.value,
			theme
		};
		applyThemeToDocument(theme);
		return { ok: true };
	}

	resetAll(): StorageOpResult {
		if (browser) {
			try {
				const keysToRemove: string[] = [];
				for (let i = 0; i < localStorage.length; i += 1) {
					const k = localStorage.key(i);
					if (k && (k === PREFS_STORAGE_KEY || k.startsWith('cardwise:'))) {
						keysToRemove.push(k);
					}
				}
				for (const k of keysToRemove) {
					localStorage.removeItem(k);
				}
			} catch (err) {
				const message = formatStorageError('clear local preferences', err);
				this.lastStorageError = message;
				this.syncFromStorage();
				return { ok: false, error: message };
			}
		}
		this.lastStorageError = null;
		this.value = { ...DEFAULT_LOCAL_PREFERENCES, ...cloneDefaults() };
		applyThemeToDocument('system');
		return { ok: true };
	}
}

export const preferencesStore = new PreferencesStore();
