import { z } from 'zod';

export const SlugSchema = z
	.string()
	.min(2)
	.max(80)
	.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Must be a lowercase URL-safe slug');

export const CategoryIdSchema = z
	.string()
	.min(2)
	.max(64)
	.regex(/^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/, 'Must be dot-separated lowercase category segments');

export function isValidCalendarDate(value: string): boolean {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return false;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return false;
	const date = new Date(Date.UTC(year, month - 1, day));
	return (
		date.getUTCFullYear() === year &&
		date.getUTCMonth() + 1 === month &&
		date.getUTCDate() === day
	);
}

export const IsoDateSchema = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be an ISO-8601 calendar date (YYYY-MM-DD)')
	.refine(isValidCalendarDate, 'Must be a valid Gregorian calendar date');

export const RotationActivationKeySchema = z
	.string()
	.regex(
		/^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*:\d{4}-(Q[1-4]|M(0[1-9]|1[0-2]))$/,
		'Must follow <cardId>:<scheduleId>:<periodId> format'
	);

export function makeRotationActivationKey(
	cardId: string,
	scheduleId: string,
	periodId: string
): string {
	return `${cardId}:${scheduleId}:${periodId}`;
}

export const CapOverrideKeySchema = z
	.string()
	.regex(
		/^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*$/,
		'Must follow <cardId>:<capGroupId> format'
	);

export function makeCapOverrideKey(cardId: string, capGroupId: string): string {
	return `${cardId}:${capGroupId}`;
}

export const IsoDateTimeSchema = z.string().datetime({ offset: true });

export const RegionCodeSchema = z
	.string()
	.regex(/^[A-Z]{2}$/, 'Must be an ISO-3166-1 alpha-2 uppercase country code');

export const MccCodeSchema = z
	.string()
	.regex(/^\d{4}$/, 'MCC must be a 4-digit numeric string');

export const PaymentNetworkSchema = z.enum(['visa', 'mastercard', 'amex', 'discover']);
export type PaymentNetwork = z.infer<typeof PaymentNetworkSchema>;

export const PurchaseChannelSchema = z.enum(['in_store', 'online', 'in_app', 'travel_portal']);
export type PurchaseChannel = z.infer<typeof PurchaseChannelSchema>;

export const PaymentMethodSchema = z.enum([
	'physical_card',
	'apple_pay',
	'google_pay',
	'paypal',
	'any'
]);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

export const CapPeriodSchema = z.enum(['billing_cycle', 'monthly', 'quarterly', 'annual', 'none']);
export type CapPeriod = z.infer<typeof CapPeriodSchema>;

export const BonusEligibilitySchema = z.enum([
	'unconditional',
	'requires_activation',
	'requires_user_selection',
	'auto_highest_category',
	'requires_issuer_portal',
	'requires_merchant_condition'
]);
export type BonusEligibility = z.infer<typeof BonusEligibilitySchema>;

export const StackingModeSchema = z.enum(['highest_only', 'additive_over_base']);
export type StackingMode = z.infer<typeof StackingModeSchema>;

export const ActivationConfirmationSchema = z.enum(['activated', 'unactivated', 'unknown']);
export type ActivationConfirmation = z.infer<typeof ActivationConfirmationSchema>;

export const SearchConfidenceSchema = z.enum(['curated', 'inferred', 'unknown']);
export type SearchConfidence = z.infer<typeof SearchConfidenceSchema>;
