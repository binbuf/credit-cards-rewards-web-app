import type {
	Category,
	CompiledCatalog,
	CreditCard,
	PaymentMethod,
	PaymentNetwork,
	RewardCurrency,
	RewardRule
} from '$lib/schemas/index.js';
import type { CatalogIndexes, EvaluationContext } from './types.js';

const NETWORK_DISPLAY: Record<PaymentNetwork, string> = {
	visa: 'Visa',
	mastercard: 'Mastercard',
	amex: 'American Express',
	discover: 'Discover'
};

const PAYMENT_METHOD_DISPLAY: Record<PaymentMethod, string> = {
	physical_card: 'Physical Card',
	apple_pay: 'Apple Pay',
	google_pay: 'Google Pay',
	paypal: 'PayPal',
	any: 'Any Payment Method'
};

const MONTH_NAMES = [
	'Jan',
	'Feb',
	'Mar',
	'Apr',
	'May',
	'Jun',
	'Jul',
	'Aug',
	'Sep',
	'Oct',
	'Nov',
	'Dec'
];

export function roundTo(value: number, decimals: number): number {
	const factor = 10 ** decimals;
	return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function formatNetworkList(networks: PaymentNetwork[]): string {
	const labels = networks.map((n) => NETWORK_DISPLAY[n]);
	if (labels.length <= 1) return labels[0] ?? '';
	if (labels.length === 2) return `${labels[0]} or ${labels[1]}`;
	return `${labels.slice(0, -1).join(', ')}, or ${labels[labels.length - 1]}`;
}

export function formatPaymentMethodList(methods: PaymentMethod[]): string {
	const labels = methods.map((m) => PAYMENT_METHOD_DISPLAY[m]);
	if (labels.length <= 1) return labels[0] ?? '';
	if (labels.length === 2) return `${labels[0]} or ${labels[1]}`;
	return `${labels.slice(0, -1).join(', ')}, or ${labels[labels.length - 1]}`;
}

export function formatShortIsoDate(isoDate: string): string {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
	if (!match) return isoDate;
	const monthIdx = Number(match[2]) - 1;
	const day = Number(match[3]);
	const monthName = MONTH_NAMES[monthIdx];
	return monthName ? `${monthName} ${day}` : isoDate;
}

export function formatPctCompact(pct: number): string {
	const rounded = roundTo(pct, 2);
	return `${Number.isInteger(rounded) ? rounded.toFixed(0) : Number(rounded.toFixed(2))}%`;
}

export function formatUsdCompact(amount: number): string {
	return `$${amount.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function getCategoryAncestors(
	categoryId: string,
	categoryById: Map<string, Category>
): Set<string> {
	const ancestors = new Set<string>();
	let currentId: string | null | undefined = categoryId;
	while (currentId && !ancestors.has(currentId)) {
		ancestors.add(currentId);
		const cat = categoryById.get(currentId);
		currentId = cat?.parentId ?? null;
	}
	return ancestors;
}

export function buildCatalogIndexes(catalog: CompiledCatalog): CatalogIndexes {
	const categoryById = new Map(catalog.categories.map((c) => [c.id, c]));
	const categoryAncestorsById = new Map<string, Set<string>>();
	for (const cat of catalog.categories) {
		categoryAncestorsById.set(cat.id, getCategoryAncestors(cat.id, categoryById));
	}
	return {
		catalog,
		categoryById,
		categoryAncestorsById,
		currencyById: new Map(catalog.currencies.map((c) => [c.id, c])),
		merchantById: new Map(catalog.merchants.map((m) => [m.id, m])),
		cardById: new Map(catalog.cards.map((c) => [c.id, c])),
		rotationById: new Map(catalog.rotations.map((r) => [r.id, r]))
	};
}

export function resolveCardCpp(
	card: CreditCard,
	currency: RewardCurrency | undefined,
	context: EvaluationContext
): number {
	const custom = context.customCppByCurrency[card.currencyId];
	if (typeof custom === 'number' && Number.isFinite(custom) && custom > 0) {
		return custom;
	}
	if (!currency) return 1.0;
	if (context.valuationMode === 'travel') {
		return card.cardPortalValuationOverrideCpp ?? currency.valuations.travelValueCpp;
	}
	return currency.valuations.cashValueCpp;
}

/**
 * Checks whether the user has explicitly selected a "requires_user_selection" rule
 * in `chosenCategoriesByCard[cardId]`.
 *
 * Accepts:
 * - Exact rule ID (e.g., "bofa-ccr-choice-online", "cp-utilities")
 * - Any matching category ID in `rule.match.categoryIds` (including ancestor/descendant matches)
 * - "shopping.online" or "online_shopping" for channel-only online choice rules (e.g. BofA Customized Cash)
 */
export function isRuleUserSelected(
	cardId: string,
	rule: RewardRule,
	chosenCategoriesByCard: Record<string, string[]>,
	categoryById: Map<string, Category>
): boolean {
	const chosen = chosenCategoriesByCard[cardId];
	if (!chosen || chosen.length === 0) return false;

	const chosenSet = new Set(chosen);
	if (chosenSet.has(rule.id)) return true;

	// Channel-only online choice rule (e.g. BofA Customized Cash Online Shopping)
	if (
		!rule.match.categoryIds?.length &&
		rule.match.channels?.some((ch) => ch === 'online' || ch === 'in_app')
	) {
		if (chosenSet.has('shopping.online') || chosenSet.has('online_shopping')) {
			return true;
		}
	}

	if (rule.match.categoryIds?.length) {
		for (const selectedId of chosen) {
			if (rule.match.categoryIds.includes(selectedId)) return true;
			// If user selected a child category whose ancestor is in rule.match.categoryIds
			const selectedAncestors = getCategoryAncestors(selectedId, categoryById);
			if (rule.match.categoryIds.some((target) => selectedAncestors.has(target))) {
				return true;
			}
			// If user selected a parent category that covers a rule target
			for (const target of rule.match.categoryIds) {
				const targetAncestors = getCategoryAncestors(target, categoryById);
				if (targetAncestors.has(selectedId)) return true;
			}
		}
	}

	return false;
}

export function dedupeStrings(items: string[]): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const item of items) {
		const trimmed = item.trim();
		if (trimmed && !seen.has(trimmed)) {
			seen.add(trimmed);
			result.push(trimmed);
		}
	}
	return result;
}
