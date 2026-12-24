import { z } from 'zod';
import {
	CategoryIdSchema,
	MccCodeSchema,
	PaymentNetworkSchema,
	PurchaseChannelSchema,
	RegionCodeSchema,
	SlugSchema
} from './common.js';

export const IssuerCategoryOverrideSchema = z.object({
	issuerId: SlugSchema,
	excludeFromCategories: z.array(CategoryIdSchema).optional(),
	treatAsCategoryId: CategoryIdSchema.optional(),
	note: z.string().min(4)
});
export type IssuerCategoryOverride = z.infer<typeof IssuerCategoryOverrideSchema>;

export const MerchantSchema = z.object({
	id: SlugSchema,
	name: z.string().min(2),
	aliases: z.array(z.string().min(1)).default([]),
	region: RegionCodeSchema,
	primaryCategoryId: CategoryIdSchema,
	secondaryCategoryIds: z.array(CategoryIdSchema).optional(),
	defaultChannel: PurchaseChannelSchema.optional(),
	mccByChannel: z.record(PurchaseChannelSchema, MccCodeSchema).optional(),
	acceptedNetworks: z.object({
		in_store: z.array(PaymentNetworkSchema).min(1),
		online: z.array(PaymentNetworkSchema).min(1)
	}),
	issuerCategoryOverrides: z.array(IssuerCategoryOverrideSchema).optional(),
	brandKeys: z.array(z.string().min(2)).optional(),
	coBrandCardIds: z.array(SlugSchema).optional()
});
export type Merchant = z.infer<typeof MerchantSchema>;

export const MerchantsFileSchema = z.object({
	merchants: z.array(MerchantSchema).min(1)
});
