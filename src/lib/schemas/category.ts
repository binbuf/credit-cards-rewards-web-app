import { z } from 'zod';
import { CategoryIdSchema, MccCodeSchema, SlugSchema } from './common.js';

export const CategorySchema = z.object({
	id: CategoryIdSchema,
	parentId: CategoryIdSchema.nullable(),
	name: z.string().min(2),
	shortName: z.string().min(2),
	icon: z.string().min(2),
	aliases: z.array(z.string().min(1)).default([]),
	mccCodes: z.array(MccCodeSchema).default([]),
	featuredOnHome: z.boolean().default(false),
	description: z.string().min(4)
});
export type Category = z.infer<typeof CategorySchema>;

export const CategoriesFileSchema = z.object({
	categories: z.array(CategorySchema).min(1)
});

export const KeywordInferenceRuleSchema = z.object({
	id: SlugSchema,
	categoryId: CategoryIdSchema,
	patterns: z.array(z.string().min(2)).min(1),
	excludePatterns: z.array(z.string().min(2)).optional(),
	priority: z.number().int().min(1).max(100)
});
export type KeywordInferenceRule = z.infer<typeof KeywordInferenceRuleSchema>;

export const KeywordRulesFileSchema = z.object({
	rules: z.array(KeywordInferenceRuleSchema).min(1)
});
