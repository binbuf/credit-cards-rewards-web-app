import { browser } from '$app/environment';
import {
	DEFAULT_LOCAL_PREFERENCES,
	LocalUserPreferencesSchema,
	type CreditCard,
	type LocalUserPreferences
} from '$lib/schemas/index.js';
import { PREFS_STORAGE_KEY } from '$lib/offline/clear-local-data.js';

function cloneDefaults(): LocalUserPreferences {
	return {
		schemaVersion: 1,
		walletCardIds: [],
		walletOnlyDefault: false,
		valuationMode: 'cash',
		customCppByCurrency: {},
		chosenCategoriesByCard: {},
		rotationActivationByPeriod: {},
		theme: 'system'
	};
}

function loadInitialPreferences(): LocalUserPreferences {
	if (!browser) return cloneDefaults();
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

	init(): void {
		if (!browser || this.hydrated) return;
		this.value = loadInitialPreferences();
		this.hydrated = true;
		applyThemeToDocument(this.value.theme);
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
		const exists = this.value.walletCardIds.includes(cardId);
		this.value = {
			...this.value,
			walletCardIds: exists
				? this.value.walletCardIds.filter((id) => id !== cardId)
				: [...this.value.walletCardIds, cardId]
		};
		this.persist();
	}

	setWalletOnlyDefault(enabled: boolean): void {
		this.value = {
			...this.value,
			walletOnlyDefault: enabled
		};
		this.persist();
	}

	setValuationMode(mode: 'cash' | 'travel'): void {
		this.value = {
			...this.value,
			valuationMode: mode
		};
		this.persist();
	}

	setCustomCpp(currencyId: string, cpp: number | null): void {
		const next = { ...this.value.customCppByCurrency };
		if (cpp === null || !Number.isFinite(cpp) || cpp <= 0) {
			delete next[currencyId];
		} else {
			next[currencyId] = Math.min(20, Math.round(cpp * 100) / 100);
		}
		this.value = {
			...this.value,
			customCppByCurrency: next
		};
		this.persist();
	}

	resetAllCustomCpp(): void {
		this.value = {
			...this.value,
			customCppByCurrency: {}
		};
		this.persist();
	}

	/**
	 * Toggles a `requires_user_selection` rule for a card while honoring
	 * `card.selectionGroups[].maxSelections`.
	 * - If the rule is already selected (by rule.id or legacy alias), removes it.
	 * - If the group has `maxSelections === 1`, switches smoothly to the new rule.
	 * - If the group has `maxSelections > 1` and is full, does not exceed the cap.
	 */
	toggleChoiceRule(card: CreditCard, ruleId: string): { changed: boolean; reason?: string } {
		const rule = card.rules.find(
			(r) => r.id === ruleId && r.eligibility === 'requires_user_selection'
		);
		if (!rule) return { changed: false };

		const current = [...(this.value.chosenCategoriesByCard[card.id] ?? [])];
		const matchingTokens = new Set<string>([
			rule.id,
			...(rule.selectionAliases ?? []),
			...(rule.match.categoryIds ?? [])
		]);

		// Remove if currently selected
		const alreadySelected = current.includes(rule.id);
		if (alreadySelected) {
			const nextList = current.filter((tok) => tok !== rule.id);
			const nextMap = { ...this.value.chosenCategoriesByCard };
			if (nextList.length === 0) {
				delete nextMap[card.id];
			} else {
				nextMap[card.id] = nextList;
			}
			this.value = {
				...this.value,
				chosenCategoriesByCard: nextMap
			};
			this.persist();
			return { changed: true };
		}

		// Normalize any alias tokens for this specific rule before inserting rule.id
		let nextList = current.filter((tok) => !matchingTokens.has(tok) || tok !== rule.id);

		if (rule.selectionGroupId) {
			const group = (card.selectionGroups ?? []).find((g) => g.id === rule.selectionGroupId);
			if (group) {
				const groupRuleIds = new Set(
					card.rules
						.filter((r) => r.selectionGroupId === group.id)
						.map((r) => r.id)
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
		}

		nextList = [...nextList, rule.id];
		this.value = {
			...this.value,
			chosenCategoriesByCard: {
				...this.value.chosenCategoriesByCard,
				[card.id]: nextList
			}
		};
		this.persist();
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
		const next = { ...this.value.rotationActivationByPeriod };
		if (state === 'unknown') {
			delete next[key];
		} else {
			next[key] = state;
		}
		this.value = {
			...this.value,
			rotationActivationByPeriod: next
		};
		this.persist();
	}

	getRotationActivation(
		cardId: string,
		scheduleId: string,
		periodId: string
	): 'unknown' | 'activated' | 'unactivated' {
		const key = `${cardId}:${scheduleId}:${periodId}`;
		return this.value.rotationActivationByPeriod[key] ?? 'unknown';
	}

	setTheme(theme: LocalUserPreferences['theme']): void {
		this.value = {
			...this.value,
			theme
		};
		applyThemeToDocument(theme);
		this.persist();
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
