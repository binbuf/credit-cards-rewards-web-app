import type {
	ActivationConfirmation,
	BonusEligibility,
	CapPeriod,
	Category,
	CompiledCatalog,
	CreditCard,
	Merchant,
	PaymentMethod,
	PurchaseChannel,
	RewardCurrency,
	RotationalSchedule,
	SearchConfidence
} from '$lib/schemas/index.js';

export interface EvaluationContext {
	categoryId: string;
	searchConfidence: SearchConfidence;
	merchant?: Merchant;
	queryLabel?: string;
	/** Optional purchase amount in USD. When omitted, cards rank by effectiveReturnPct without cap truncation. */
	itemCostUsd?: number;
	/** Independent of paymentMethod. */
	channel: PurchaseChannel;
	/** Independent of channel. */
	paymentMethod: PaymentMethod;
	isForeignTransaction: boolean;
	valuationMode: 'cash' | 'travel';
	customCppByCurrency: Record<string, number>;
	walletCardIds: Set<string>;
	/** Persistent user-selectable categories keyed by cardId (e.g., BofA Customized Cash). */
	chosenCategoriesByCard: Record<string, string[]>;
	/** Quarterly user-selectable categories scoped by "<cardId>:<YYYY-Q[1-4]>" (e.g., U.S. Bank Cash+). */
	chosenCategoriesByCardPeriod?: Record<string, string[]>;
	/**
	 * Optional local-only activation state per "<cardId>:<scheduleId>:<periodId>"; omitted = "unknown".
	 * Card-scoped so cards sharing a schedule track activation independently.
	 */
	rotationActivationByPeriod: Record<string, 'activated' | 'unactivated'>;
	/**
	 * Strictly ephemeral (in-memory only), keyed by "<cardId>:<capGroupId>:<periodKey>"
	 * for calendar-bound caps (monthly/quarterly/annual) or "<cardId>:<capGroupId>" for
	 * billing_cycle/none caps. Card-scoped so cards sharing a rotation schedule never leak
	 * cap usage between cards while preserving shared caps across rules within each card.
	 */
	ephemeralCapUsedByGroup: Record<string, number>;
	/**
	 * Defaults to false: rank strictly by guaranteed unconditional earnings (plus explicitly
	 * selected choice categories and locally confirmed "activated" periods).
	 */
	includeConditionalBonuses: boolean;
	/** Local ISO-8601 calendar date "YYYY-MM-DD". */
	referenceDate: string;
}

export interface AppliedRuleComponent {
	source: 'base' | 'static_rule' | 'rotating_rule';
	ruleId: string;
	label: string;
	/** Rate contribution (e.g., 4 for standalone 4x, or +1 base / +2 dining / +4 Q4 when stacked). */
	rateContribution: number;
	eligibility: BonusEligibility;
	capGroupId?: string;
	capGroupLabel?: string;
	capPeriod?: CapPeriod;
	capLimitUsd?: number;
	capUsedUsd?: number;
	bonusedSpendUsd?: number;
	overflowSpendUsd?: number;
}

export interface ConditionalRequirement {
	eligibility: BonusEligibility;
	activationState?: ActivationConfirmation;
	/** True when activationState is "unknown" and referenceDate > activationDeadline. */
	postDeadlineCaveat?: boolean;
	label: string;
	activationDeadline?: string;
	scheduleId?: string;
	periodId?: string;
	activationUrl?: string;
	ruleId?: string;
}

export interface ConditionalPotentialSummary {
	potentialEffectiveRate: number;
	potentialReturnPct: number;
	potentialNetRewardUsd?: number;
	components: AppliedRuleComponent[];
	requirements: ConditionalRequirement[];
}

export type EvaluationTier = 'best' | 'strong' | 'baseline' | 'excluded';

export interface CardEvaluation {
	card: CreditCard;
	eligible: boolean;
	ineligibleReason?: string;
	/** True if the active ranked return includes at least one conditional bonus (when includeConditionalBonuses is ON). */
	hasConditionalBonus: boolean;
	eligibilityBadges: BonusEligibility[];
	/** True when additive stacking combined two or more bonus rules on top of base rate. */
	isStacked: boolean;
	/** Full auditable breakdown of the active ranked return. */
	components: AppliedRuleComponent[];
	/** Headline active rate while under cap. */
	nominalRate: number;
	/** Blended active multiplier after cap straddling (equals nominalRate when itemCostUsd is omitted). */
	effectiveRate: number;
	/** Present when itemCostUsd is provided. */
	pointsEarned?: number;
	cppUsed: number;
	/** Present when itemCostUsd is provided. */
	grossRewardUsd?: number;
	foreignFeePct: number;
	/** Present when itemCostUsd is provided. */
	foreignFeeUsd?: number;
	/** Present when itemCostUsd is provided. */
	netRewardUsd?: number;
	/** Active ranked return: (effectiveRate * cppUsed) - foreignFeePct. */
	effectiveReturnPct: number;
	/** Populated when conditional bonuses would yield a strictly higher return than active guaranteed return. */
	conditionalPotential?: ConditionalPotentialSummary;
	/** Populated when user marked "unactivated" and referenceDate > activationDeadline. */
	missedActivationNotices: string[];
	isInWallet: boolean;
	assumptions: string[];
	methodTip?: string;
	warnings: string[];
	tier: EvaluationTier;
}

export interface CatalogIndexes {
	catalog: CompiledCatalog;
	categoryById: Map<string, Category>;
	categoryAncestorsById: Map<string, Set<string>>;
	currencyById: Map<string, RewardCurrency>;
	merchantById: Map<string, Merchant>;
	cardById: Map<string, CreditCard>;
	rotationById: Map<string, RotationalSchedule>;
}

export interface EvaluationResult {
	evaluations: CardEvaluation[];
	walletEvaluations: CardEvaluation[];
	bestPick?: CardEvaluation;
	activeCategory?: Category;
	effectiveCategoryId: string;
}
