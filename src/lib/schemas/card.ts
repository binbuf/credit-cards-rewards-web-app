import { z } from 'zod';
import {
	BonusEligibilitySchema,
	CapPeriodSchema,
	CategoryIdSchema,
	IsoDateSchema,
	PaymentMethodSchema,
	PaymentNetworkSchema,
	PurchaseChannelSchema,
	RegionCodeSchema,
	SelectionCadenceSchema,
	SlugSchema,
	StackingModeSchema
} from './common.js';

export const CapGroupSchema = z.object({
	id: SlugSchema,
	label: z.string().min(3),
	amountUsd: z.number().positive(),
	period: CapPeriodSchema,
	postCapRate: z.number().min(0).max(20),
	assumptionDisclosure: z.string().min(5)
});
export type CapGroup = z.infer<typeof CapGroupSchema>;

export const SelectionGroupSchema = z.object({
	id: SlugSchema,
	label: z.string().min(3),
	maxSelections: z.number().int().min(1).max(10),
	cadence: SelectionCadenceSchema.default('persistent')
});
export type SelectionGroup = z.infer<typeof SelectionGroupSchema>;

export const RuleMatchSchema = z
	.object({
		categoryIds: z.array(CategoryIdSchema).min(1).optional(),
		merchantIds: z.array(SlugSchema).min(1).optional(),
		excludeMerchantIds: z.array(SlugSchema).min(1).optional(),
		excludeCategoryIds: z.array(CategoryIdSchema).min(1).optional(),
		channels: z.array(PurchaseChannelSchema).min(1).optional(),
		paymentMethods: z.array(PaymentMethodSchema).min(1).optional(),
		usOnly: z.boolean().optional()
	})
	.refine(
		(m) =>
			Boolean(
				m.categoryIds?.length ||
					m.merchantIds?.length ||
					m.channels?.length ||
					m.paymentMethods?.length
			),
		{
			message:
				'RewardRule.match must specify at least one positive dimension (categoryIds, merchantIds, channels, or paymentMethods)'
		}
	);
export type RuleMatch = z.infer<typeof RuleMatchSchema>;

export const RewardRuleSchema = z.object({
	id: SlugSchema,
	label: z.string().min(2),
	rate: z.number().min(0).max(25),
	additiveBonusDelta: z.number().min(0).max(25).optional(),
	stackableWithIds: z.array(z.string().min(1)).optional(),
	eligibility: BonusEligibilitySchema,
	eligibilityNote: z.string().optional(),
	selectionGroupId: SlugSchema.optional(),
	selectionAliases: z.array(z.union([CategoryIdSchema, SlugSchema])).min(1).optional(),
	capGroupId: SlugSchema.optional(),
	match: RuleMatchSchema,
	priority: z.number().int().min(0).max(100).optional(),
	caveats: z.array(z.string().min(3)).optional()
});
export type RewardRule = z.infer<typeof RewardRuleSchema>;

export const CardArtworkSchema = z.enum([
	'generic',
	'amex-classic',
	'amex-blue-cash',
	'apple-titanium',
	'bilt-obsidian',
	'fidelity-emerald',
	'bofa-flag',
	'capone-venture',
	'capone-savor',
	'capone-quicksilver',
	'chase-sapphire',
	'chase-freedom',
	'chase-prime',
	'chase-ink',
	'citi-custom-cash',
	'citi-double-cash',
	'citi-strata',
	'citi-costco',
	'discover-it',
	'usbank-cash-plus',
	'usbank-altitude',
	'wf-autograph',
	'wf-active-cash'
]);
export type CardArtwork = z.infer<typeof CardArtworkSchema>;

export const CardVisualThemeSchema = z.object({
	surface: z.enum(['metallic', 'matte', 'glossy', 'gradient', 'minimal']),
	backgroundCss: z.string().min(4),
	accentColor: z.string().min(4),
	textColor: z.enum(['light', 'dark']),
	pattern: z.enum(['none', 'geometric', 'waves', 'brushed', 'mesh']).optional(),
	chipStyle: z.enum(['gold', 'silver']),
	artwork: CardArtworkSchema.optional(),
	faceTitle: z.string().min(1).max(32).optional(),
	faceSubtitle: z.string().min(1).max(28).optional(),
	tierLabel: z.string().min(1).max(24).optional()
});
export type CardVisualTheme = z.infer<typeof CardVisualThemeSchema>;

export const ExternalCardIdsSchema = z.object({
	creditCardBonusesApi: z.string().min(4).optional()
});
export type ExternalCardIds = z.infer<typeof ExternalCardIdsSchema>;

export const ProvenanceMetadataSchema = z.object({
	authoritativeTermsUrl: z.string().url(),
	secondarySourceIds: z.array(SlugSchema).optional(),
	externalIds: ExternalCardIdsSchema.optional(),
	lastVerifiedAt: IsoDateSchema,
	verifiedBy: z.enum(['manual', 'automated_pr_reviewed']),
	status: z.enum(['active', 'legacy_no_new_apps', 'discontinued']),
	notes: z.string().optional()
});
export type ProvenanceMetadata = z.infer<typeof ProvenanceMetadataSchema>;

export const CreditCardSchema = z.object({
	id: SlugSchema,
	name: z.string().min(2),
	issuerId: SlugSchema,
	issuerName: z.string().min(2),
	network: PaymentNetworkSchema,
	region: RegionCodeSchema,
	currencyId: SlugSchema,
	cardPortalValuationOverrideCpp: z.number().positive().max(20).optional(),
	annualFeeUsd: z.number().min(0).max(2500),
	foreignTransactionFeePct: z.number().min(0).max(10),
	baseRate: z.number().min(0).max(10),
	stackingMode: StackingModeSchema,
	capGroups: z.array(CapGroupSchema).default([]),
	selectionGroups: z.array(SelectionGroupSchema).default([]),
	rules: z.array(RewardRuleSchema),
	rotationalScheduleId: SlugSchema.optional(),
	cardType: z.enum(['personal', 'business']),
	highlights: z.array(z.string().min(2)).min(1).max(4),
	keyPerks: z.array(z.string().min(3)).optional(),
	visual: CardVisualThemeSchema,
	provenance: ProvenanceMetadataSchema
});
export type CreditCard = z.infer<typeof CreditCardSchema>;

export const CardsFileSchema = z.object({
	cards: z.array(CreditCardSchema).min(1)
});
