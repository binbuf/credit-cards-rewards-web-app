import { z } from 'zod';
import {
	CategoryIdSchema,
	IsoDateSchema,
	PaymentMethodSchema,
	PurchaseChannelSchema,
	SlugSchema
} from './common.js';
import { CapGroupSchema } from './card.js';

export const RotationCategorySchema = z
	.object({
		label: z.string().min(2),
		categoryIds: z.array(CategoryIdSchema).min(1).optional(),
		merchantIds: z.array(SlugSchema).min(1).optional(),
		channels: z.array(PurchaseChannelSchema).min(1).optional(),
		paymentMethods: z.array(PaymentMethodSchema).min(1).optional(),
		excludeMerchantIds: z.array(SlugSchema).min(1).optional(),
		excludeCategoryIds: z.array(CategoryIdSchema).min(1).optional()
	})
	.refine(
		(c) =>
			Boolean(
				c.categoryIds?.length ||
					c.merchantIds?.length ||
					c.channels?.length ||
					c.paymentMethods?.length
			),
		{
			message:
				'RotationCategory must specify at least one positive dimension (categoryIds, merchantIds, channels, or paymentMethods)'
		}
	);
export type RotationCategory = z.infer<typeof RotationCategorySchema>;

export const RotationPeriodSchema = z
	.object({
		id: z.string().regex(/^\d{4}-(Q[1-4]|M(0[1-9]|1[0-2]))$/, 'Must be YYYY-Q[1-4] or YYYY-M[01-12]'),
		label: z.string().min(3),
		startDate: IsoDateSchema,
		endDate: IsoDateSchema,
		activationDeadline: IsoDateSchema.optional(),
		rate: z.number().min(0).max(25),
		additiveBonusDelta: z.number().min(0).max(25),
		stackableWithStaticRules: z.boolean(),
		capGroup: CapGroupSchema,
		status: z.enum(['confirmed', 'announced_upcoming', 'pending_announcement']),
		categories: z.array(RotationCategorySchema),
		authoritativeSourceUrl: z.string().url(),
		verifiedAt: IsoDateSchema.optional()
	})
	.refine((p) => p.startDate <= p.endDate, {
		message: 'RotationPeriod.startDate must be <= endDate'
	})
	.refine((p) => !p.activationDeadline || p.activationDeadline <= p.endDate, {
		message: 'RotationPeriod.activationDeadline must be <= endDate'
	})
	.refine((p) => p.status === 'pending_announcement' || p.categories.length > 0, {
		message: 'Confirmed or announced_upcoming RotationPeriod must have at least one category'
	})
	.refine((p) => p.status === 'pending_announcement' || Boolean(p.verifiedAt), {
		message: 'Confirmed or announced_upcoming RotationPeriod must specify verifiedAt'
	});
export type RotationPeriod = z.infer<typeof RotationPeriodSchema>;

export const RotationalScheduleSchema = z.object({
	id: SlugSchema,
	cardIds: z.array(SlugSchema).min(1),
	cadence: z.enum(['quarterly', 'monthly']),
	announcementLeadDays: z.number().int().min(1).max(120),
	eligibility: z.enum(['requires_activation', 'unconditional']),
	activationUrl: z.string().url().optional(),
	periods: z.array(RotationPeriodSchema).min(1)
});
export type RotationalSchedule = z.infer<typeof RotationalScheduleSchema>;

export const RotationsFileSchema = z.object({
	schedules: z.array(RotationalScheduleSchema).min(1)
});
