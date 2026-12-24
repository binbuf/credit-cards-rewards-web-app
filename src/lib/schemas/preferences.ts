import { z } from 'zod';
import {
	CategoryIdSchema,
	QuarterlySelectionKeySchema,
	RotationActivationKeySchema,
	SlugSchema
} from './common.js';

export const LocalUserPreferencesSchema = z.object({
	schemaVersion: z.literal(1),
	walletCardIds: z.array(SlugSchema).default([]),
	walletOnlyDefault: z.boolean().default(false),
	valuationMode: z.enum(['cash', 'travel']).default('cash'),
	customCppByCurrency: z.record(SlugSchema, z.number().positive().max(20)).default({}),
	// Persistent user-selectable categories keyed by cardId (e.g., BofA Customized Cash)
	chosenCategoriesByCard: z.record(SlugSchema, z.array(z.union([CategoryIdSchema, SlugSchema]))).default({}),
	// Quarterly user-selectable categories scoped by "<cardId>:<YYYY-Q[1-4]>" (e.g., U.S. Bank Cash+)
	chosenCategoriesByCardPeriod: z
		.record(QuarterlySelectionKeySchema, z.array(z.union([CategoryIdSchema, SlugSchema])))
		.default({}),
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
	chosenCategoriesByCardPeriod: {},
	rotationActivationByPeriod: {},
	theme: 'system'
};
