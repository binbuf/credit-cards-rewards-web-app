import { browser } from '$app/environment';
import {
	DEFAULT_LOCAL_PREFERENCES,
	getCalendarQuarterId,
	LocalUserPreferencesSchema,
	makeQuarterlySelectionKey,
	parseQuarterlySelectionKey,
	type CreditCard,
	type LocalUserPreferences
} from '$lib/schemas/index.js';
import { PREFS_STORAGE_KEY } from '$lib/offline/clear-local-data.js';
import { normalizeSearchText } from '$lib/search/keyword-classifier.js';
import { getLocalIsoDate } from '$lib/utils/format.js';

export interface PreviousQuarterChoices {
	quarterId: string;
	tokens: string[];
}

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

function readPreferencesFromStorage(): LocalUserPreferences {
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
	private listenersAttached = false;

	init(): void {
		if (!browser) return;
		if (!this.hydrated) {
			this.value = readPreferencesFromStorage();
			this.hydrated = true;
			applyThemeToDocument(this.value.theme);
		}
		if (!this.listenersAttached && typeof window !== 'undefined') {
			this.listenersAttached = true;
			window.addEventListener('storage', (event: StorageEvent) => {
				if (event.key === null || event.key === PREFS_STORAGE_KEY) {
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

	/**
	 * Re-reads canonical state from localStorage so cross-tab deletes or
	 * "Clear All Local Data" resets propagate immediately and never leave stale memory.
	 */
	syncFromStorage(): void {
		if (!browser) return;
		const latest = readPreferencesFromStorage();
		this.value = latest;
		applyThemeToDocument(latest.theme);
	}

	/**
	 * Performs an atomic read-modify-write against the latest localStorage snapshot.
	 * Prevents a background or second tab with stale in-memory state from resurrecting
	 * deleted saved merchants, wallet cards, or preferences after a reset/delete in another tab.
	 */
	private mutateFromLatest(
		updater: (latest: LocalUserPreferences) => LocalUserPreferences
	): LocalUserPreferences {
		const baseState = browser ? readPreferencesFromStorage() : this.value;
		const next = updater(baseState);
		this.value = next;
		this.persist();
		return next;
	}

	private persist(): void {
		if (!browser) return;
		try {
			const validated = LocalUserPreferencesSchema.parse(this.value);
			localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(validated));
		} catch {
			// Ignore storage quota or serialization errors cleanly
		}
	}

	get walletSet(): Set<string> {
		return new Set(this.value.walletCardIds);
	}

	hasCardInWallet(cardId: string): boolean {
		return this.value.walletCardIds.includes(cardId);
	}

	toggleWalletCard(cardId: string): void {
		this.mutateFromLatest((latest) => {
			const exists = latest.walletCardIds.includes(cardId);
			return {
				...latest,
				walletCardIds: exists
					? latest.walletCardIds.filter((id) => id !== cardId)
					: [...latest.walletCardIds, cardId]
			};
		});
	}

	setWalletOnlyDefault(enabled: boolean): void {
		this.mutateFromLatest((latest) => ({
			...latest,
			walletOnlyDefault: enabled
		}));
	}

	setValuationMode(mode: 'cash' | 'travel'): void {
		this.mutateFromLatest((latest) => ({
			...latest,
			valuationMode: mode
		}));
	}

	setCustomCpp(currencyId: string, cpp: number | null): void {
		this.mutateFromLatest((latest) => {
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
		});
	}

	resetAllCustomCpp(): void {
		this.mutateFromLatest((latest) => ({
			...latest,
			customCppByCurrency: {}
		}));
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
		this.mutateFromLatest((latest) => ({
			...latest,
			chosenCategoriesByCardPeriod: {
				...latest.chosenCategoriesByCardPeriod,
				[currentKey]: [...prev.tokens]
			}
		}));
		return true;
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

		const latest = browser ? readPreferencesFromStorage() : this.value;
		const sourceMap = isQuarterly
			? latest.chosenCategoriesByCardPeriod
			: latest.chosenCategoriesByCard;
		const current = [...(sourceMap[storageKey] ?? [])];
		const matchingTokens = new Set<string>([
			rule.id,
			...(rule.selectionAliases ?? []),
			...(rule.match.categoryIds ?? [])
		]);

		const writeBack = (nextList: string[]) => {
			this.mutateFromLatest((fresh) => {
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
			});
		};

		// Remove if currently selected
		if (current.includes(rule.id)) {
			writeBack(current.filter((tok) => tok !== rule.id));
			return { changed: true };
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
		writeBack(nextList);
		return { changed: true };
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
	): void {
		const key = `${cardId}:${scheduleId}:${periodId}`;
		this.mutateFromLatest((latest) => {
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
	 * Explicitly saves a local-only merchant-to-category mapping on this device (strictly opt-in).
	 * Returns the normalized storage key, or null if the label is empty.
	 */
	saveMerchantCategory(
		label: string,
		categoryId: string,
		referenceDate: string = getLocalIsoDate()
	): string | null {
		const cleanLabel = label.trim().slice(0, 120);
		const key = normalizeSearchText(cleanLabel);
		if (!key) return null;
		this.mutateFromLatest((latest) => ({
			...latest,
			savedMerchantCategories: {
				...latest.savedMerchantCategories,
				[key]: {
					label: cleanLabel,
					categoryId,
					savedAt: referenceDate
				}
			}
		}));
		return key;
	}

	removeSavedMerchantCategory(normalizedKey: string): void {
		this.mutateFromLatest((latest) => {
			if (!latest.savedMerchantCategories[normalizedKey]) {
				return latest;
			}
			const next = { ...latest.savedMerchantCategories };
			delete next[normalizedKey];
			return {
				...latest,
				savedMerchantCategories: next
			};
		});
	}

	setTheme(theme: LocalUserPreferences['theme']): void {
		this.mutateFromLatest((latest) => ({
			...latest,
			theme
		}));
		applyThemeToDocument(theme);
	}

	resetAll(): void {
		this.value = { ...DEFAULT_LOCAL_PREFERENCES, ...cloneDefaults() };
		applyThemeToDocument('system');
		if (browser) {
			try {
				localStorage.removeItem(PREFS_STORAGE_KEY);
			} catch {
				// Ignore
			}
		}
	}
}

export const preferencesStore = new PreferencesStore();
