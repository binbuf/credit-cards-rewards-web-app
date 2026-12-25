import {
	getCapPeriodKey,
	makeScopedCapOverrideKey,
	pruneExpiredCapOverrides,
	type CapGroup,
	type PaymentMethod,
	type PurchaseChannel
} from '$lib/schemas/index.js';
import type { LocationHint, SearchResultItem } from '$lib/search/index.js';
import { getLocalIsoDate } from '$lib/utils/format.js';

/**
 * Strictly ephemeral in-memory session state.
 * NEVER persisted to localStorage, IndexedDB, or URL query parameters.
 */
class SessionStore {
	query = $state('');
	activeSelection = $state<SearchResultItem | null>(null);
	activeLocationHint = $state<LocationHint | null>(null);
	suggestedSubcategories = $state<SearchResultItem[]>([]);

	walletOnly = $state(false);
	amountInput = $state('');

	get itemCostUsd(): number | undefined {
		const text = this.amountInput.trim().replace(/^\$\s*/, '');
		if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?$|^\.\d{1,2}$/.test(text)) return undefined;
		const value = Number(text.replaceAll(',', ''));
		return value > 0 && value <= 1_000_000 ? value : undefined;
	}
	channel = $state<PurchaseChannel>('in_store');
	paymentMethod = $state<PaymentMethod>('any');
	isForeignTransaction = $state(false);
	/** Default OFF: unconditional-first ranking. */
	includeConditionalBonuses = $state(false);

	/**
	 * Ephemeral per-card cap overrides keyed by `<cardId>:<capGroupId>:<periodKey>`
	 * for calendar-bound caps (monthly/quarterly/annual) or `<cardId>:<capGroupId>`
	 * for billing_cycle/none caps. Expired calendar-period overrides are pruned
	 * automatically when `referenceDate` changes; resets when the tab closes.
	 */
	ephemeralCapUsedByGroup = $state<Record<string, number>>({});

	/** Unfiltered Home Gallery filters */
	issuerFilter = $state<string>('all');
	networkFilter = $state<string>('all');
	showLegacyCards = $state(false);

	/** Local calendar ISO date (YYYY-MM-DD). Refreshed when a suspended tab resumes. */
	referenceDate = $state<string>(getLocalIsoDate());

	refreshReferenceDate(now?: Date): boolean {
		const next = getLocalIsoDate(now);
		if (next !== this.referenceDate) {
			this.referenceDate = next;
			this.ephemeralCapUsedByGroup = pruneExpiredCapOverrides(this.ephemeralCapUsedByGroup, next);
			return true;
		}
		return false;
	}

	get activeRefinementCount(): number {
		let count = 0;
		if (typeof this.itemCostUsd === 'number' && this.itemCostUsd > 0) count += 1;
		if (this.channel !== 'in_store') count += 1;
		if (this.paymentMethod !== 'any') count += 1;
		if (this.isForeignTransaction) count += 1;
		if (this.includeConditionalBonuses) count += 1;
		return count;
	}

	get ephemeralOverrideCount(): number {
		return Object.values(this.ephemeralCapUsedByGroup).filter((v) => v > 0).length;
	}

	setSelection(
		selection: SearchResultItem | null,
		options?: {
			query?: string;
			locationHint?: LocationHint | null;
			suggestedSubcategories?: SearchResultItem[];
		}
	): void {
		this.activeSelection = selection;
		if (options?.query !== undefined) {
			this.query = options.query;
		}
		this.activeLocationHint = options?.locationHint ?? null;
		this.suggestedSubcategories = options?.suggestedSubcategories ?? [];
	}

	clearSearch(): void {
		this.query = '';
		this.activeSelection = null;
		this.activeLocationHint = null;
		this.suggestedSubcategories = [];
	}

	getCapUsed(cardId: string, capGroup: CapGroup): number {
		const periodKey = getCapPeriodKey(capGroup.period, this.referenceDate);
		const key = makeScopedCapOverrideKey(cardId, capGroup.id, periodKey);
		return this.ephemeralCapUsedByGroup[key] ?? 0;
	}

	setCapUsed(cardId: string, capGroup: CapGroup, amountUsd: number): void {
		const periodKey = getCapPeriodKey(capGroup.period, this.referenceDate);
		const key = makeScopedCapOverrideKey(cardId, capGroup.id, periodKey);
		const next = { ...this.ephemeralCapUsedByGroup };
		if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
			delete next[key];
		} else {
			next[key] = Math.round(amountUsd);
		}
		this.ephemeralCapUsedByGroup = next;
	}

	resetRefinements(): void {
		this.amountInput = '';
		this.channel = 'in_store';
		this.paymentMethod = 'any';
		this.isForeignTransaction = false;
		this.includeConditionalBonuses = false;
	}

	clearAllSession(): void {
		this.clearSearch();
		this.walletOnly = false;
		this.resetRefinements();
		this.ephemeralCapUsedByGroup = {};
		this.issuerFilter = 'all';
		this.networkFilter = 'all';
		this.showLegacyCards = false;
		this.referenceDate = getLocalIsoDate();
	}
}

export const sessionStore = new SessionStore();
