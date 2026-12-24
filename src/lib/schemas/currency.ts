import { z } from 'zod';
import { RegionCodeSchema, SlugSchema } from './common.js';

export const CurrencyKindSchema = z.enum([
	'cash_back',
	'transferable_points',
	'airline_miles',
	'hotel_points',
	'store_rewards'
]);
export type CurrencyKind = z.infer<typeof CurrencyKindSchema>;

export const RewardCurrencySchema = z.object({
	id: SlugSchema,
	name: z.string().min(2),
	shortName: z.string().min(1),
	kind: CurrencyKindSchema,
	region: RegionCodeSchema,
	unitLabel: z.enum(['%', 'pts', 'miles']),
	valuations: z.object({
		cashValueCpp: z.number().positive().max(20),
		travelValueCpp: z.number().positive().max(20)
	}),
	transferPartners: z.array(z.string().min(1)).optional(),
	notes: z.string().optional()
});
export type RewardCurrency = z.infer<typeof RewardCurrencySchema>;

export const CurrenciesFileSchema = z.object({
	currencies: z.array(RewardCurrencySchema).min(1)
});
