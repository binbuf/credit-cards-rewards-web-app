import { z } from 'zod';
import { CategoryIdSchema, RotationActivationKeySchema, SlugSchema } from './common.js';

export const LocalUserPreferencesSchema = z.object({
	schemaVersion: z.literal(1),
	walletCardIds: z.array(SlugSchema).default([]),
	walletOnlyDefault: z.boolean().default(false),
	valuationMode: z.enum(['cash', 'travel']).default('cash'),
	customCppByCurrency: z.record(SlugSchema, z.number().positive().max(20)).default({}),
	chosenCategoriesByCard: z.record(SlugSchema, z.array(z.union([CategoryIdSchema, SlugSchema]))).default({}),
	// Optional local-only confirmation per "<cardId>:<scheduleId>:<periodId>"; omitted = "unknown"
	rotationActivationByPeriod: z
		.record(RotationActivationKeySchema, z.enum(['activated', 'unactivated']))
		.default({}),
	theme: z.enum(['system', 'light', 'dark']).default('system')
});
export type LocalUserPreferences = z.infer<typeof LocalUserPreferencesSchema>;

export const DEFAULT_LOCAL_PREFERENCES: LocalUserPreferences = {
	schemaVersion: 1,
	walletCardIds: [],
	walletOnlyDefault: false,
	valuationMode: 'cash',
	customCppByCurrency: {},
	chosenCategoriesByCard: {},
	rotationActivationByPeriod: {},
	theme: 'system'
};
