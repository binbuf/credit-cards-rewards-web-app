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

function doesSelectionTokenMatchRule(
	selectedId: string,
	rule: RewardRule,
	categoryById: Map<string, Category>
): number {
	// Return specificity rank (0 = no match, higher = more specific match)
	if (selectedId === rule.id) return 100;

	if (rule.selectionAliases?.includes(selectedId)) return 90;

	// Channel-only online choice rule fallback (e.g. BofA Customized Cash Online Shopping)
	if (
		!rule.match.categoryIds?.length &&
		rule.match.channels?.some((ch) => ch === 'online' || ch === 'in_app')
	) {
		if (selectedId === 'shopping.online' || selectedId === 'online_shopping') {
			return 90;
		}
		return 0;
	}

	if (!rule.match.categoryIds?.length) return 0;

	if (rule.match.categoryIds.includes(selectedId)) return 80;

	// Selected child category whose ancestor is targeted by the rule (e.g. selected "dining.restaurants" -> rule targets "dining")
	const selectedAncestors = getCategoryAncestors(selectedId, categoryById);
	if (rule.match.categoryIds.some((target) => selectedAncestors.has(target))) {
		return 60;
	}

	// Selected parent category that covers a rule target (e.g. selected "groceries" -> rule targets "groceries.supermarkets")
	for (const target of rule.match.categoryIds) {
		const targetAncestors = getCategoryAncestors(target, categoryById);
		if (targetAncestors.has(selectedId)) return 40;
	}

	return 0;
}

/**
 * Resolves which `requires_user_selection` rules are actively enabled for `card`
 * based on `chosenCategoriesByCard[card.id]`, strictly enforcing each
 * `card.selectionGroups[].maxSelections` limit in user selection order.
 */
export function resolveActiveUserSelections(
	card: CreditCard,
	chosenCategoriesByCard: Record<string, string[]>,
	categoryById: Map<string, Category>
): { activeRuleIds: Set<string>; warnings: string[] } {
	const activeRuleIds = new Set<string>();
	const warnings: string[] = [];

	const chosen = chosenCategoriesByCard[card.id];
	if (!chosen || chosen.length === 0) {
		return { activeRuleIds, warnings };
	}

	const choiceRules = card.rules.filter((r) => r.eligibility === 'requires_user_selection');
	if (choiceRules.length === 0) {
		return { activeRuleIds, warnings };
	}

	const groupById = new Map((card.selectionGroups ?? []).map((g) => [g.id, g]));
	const countByGroup = new Map<string, number>();

	for (const token of chosen) {
		// Pick the single best-matching choice rule for this token so broad parent tokens
		// don't accidentally fan out across multiple distinct choice slots
		let bestRule: RewardRule | undefined;
		let bestScore = 0;

		for (const rule of choiceRules) {
			const score = doesSelectionTokenMatchRule(token, rule, categoryById);
			if (score > bestScore) {
				bestScore = score;
				bestRule = rule;
			}
		}

		if (!bestRule || activeRuleIds.has(bestRule.id)) continue;

		if (bestRule.selectionGroupId) {
			const group = groupById.get(bestRule.selectionGroupId);
			const currentCount = countByGroup.get(bestRule.selectionGroupId) ?? 0;
			if (group && currentCount >= group.maxSelections) {
				warnings.push(
					`${card.name} allows up to ${group.maxSelections} selection${group.maxSelections === 1 ? '' : 's'} in ${group.label}; "${bestRule.label}" was not activated.`
				);
				continue;
			}
			countByGroup.set(bestRule.selectionGroupId, currentCount + 1);
		}

		activeRuleIds.add(bestRule.id);
	}

	return { activeRuleIds, warnings };
}

/**
 * Checks whether a specific `requires_user_selection` rule is active for `card`
 * after enforcing issuer selection-group limits.
 */
export function isRuleUserSelected(
	card: CreditCard,
	rule: RewardRule,
	chosenCategoriesByCard: Record<string, string[]>,
	categoryById: Map<string, Category>
): boolean {
	const { activeRuleIds } = resolveActiveUserSelections(card, chosenCategoriesByCard, categoryById);
	return activeRuleIds.has(rule.id);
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
