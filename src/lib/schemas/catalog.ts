import { z } from 'zod';
import { IsoDateSchema, IsoDateTimeSchema, RegionCodeSchema, SlugSchema } from './common.js';
import { RewardCurrencySchema } from './currency.js';
import { CategorySchema, KeywordInferenceRuleSchema } from './category.js';
import { MerchantSchema } from './merchant.js';
import { CreditCardSchema } from './card.js';
import { RotationalScheduleSchema } from './rotation.js';

export const AttributionSourceSchema = z.object({
	name: z.string().min(2),
	license: z.string().min(2),
	url: z.string().url(),
	datasetScope: z.string().optional()
});
export type AttributionSource = z.infer<typeof AttributionSourceSchema>;

export const StatePoiPackSchema = z.object({
	schemaVersion: z.literal(1),
	stateCode: z.string().regex(/^[A-Z]{2}$/),
	stateName: z.string().min(2),
	packVersion: z.string().min(4),
	generatedAt: IsoDateTimeSchema,
	attribution: z.object({
		sources: z.array(AttributionSourceSchema).min(1)
	}),
	categoryDict: z.array(z.string().min(2)),
	cityDict: z.array(z.string().min(1)),
	records: z.array(
		z.tuple([z.string().min(1), z.number().int().nonnegative(), z.number().int().nonnegative()]).or(
			z.tuple([
				z.string().min(1),
				z.number().int().nonnegative(),
				z.number().int().nonnegative(),
				SlugSchema
			])
		)
	)
});
export type StatePoiPack = z.infer<typeof StatePoiPackSchema>;

export const SourceConfigSchema = z.object({
	id: SlugSchema,
	kind: z.enum(['rotation', 'cards', 'secondary_signal']),
	name: z.string().min(2),
	authoritative: z.boolean(),
	targetFile: z.string().min(3),
	scheduleId: SlugSchema.optional(),
	adapter: SlugSchema,
	url: z.string().url(),
	checkIntervalDays: z.number().int().min(1).max(365),
	windowCheckIntervalDays: z.number().int().min(1).max(30).optional(),
	announcementLeadDays: z.number().int().min(1).max(120).optional()
});
export type SourceConfig = z.infer<typeof SourceConfigSchema>;

export const SourcesFileSchema = z.object({
	sources: z.array(SourceConfigSchema).min(1),
	attribution: z.array(AttributionSourceSchema).default([])
});

export const UsStateGazetteerEntrySchema = z.object({
	code: z.string().regex(/^[A-Z]{2}$/),
	name: z.string().min(2),
	majorCities: z.array(z.string().min(2)).min(1),
	zip3Ranges: z.array(z.tuple([z.number().int().min(0).max(999), z.number().int().min(0).max(999)])).min(1)
});
export type UsStateGazetteerEntry = z.infer<typeof UsStateGazetteerEntrySchema>;

export const GazetteerSchema = z.object({
	schemaVersion: z.literal(1),
	datasetVersion: z.string().min(8),
	region: RegionCodeSchema,
	states: z.array(UsStateGazetteerEntrySchema).min(50)
});
export type Gazetteer = z.infer<typeof GazetteerSchema>;

export const CompiledCatalogSchema = z.object({
	schemaVersion: z.literal(1),
	buildMeta: z.object({
		datasetVersion: z.string().min(8),
		compilerVersion: z.string().min(1),
		latestVerifiedAt: IsoDateSchema,
		region: RegionCodeSchema,
		counts: z.object({
			cards: z.number().int().positive(),
			categories: z.number().int().positive(),
			merchants: z.number().int().positive(),
			currencies: z.number().int().positive(),
			rotations: z.number().int().nonnegative(),
			keywordRules: z.number().int().positive()
		}),
		attribution: z.array(AttributionSourceSchema)
	}),
	currencies: z.array(RewardCurrencySchema).min(1),
	categories: z.array(CategorySchema).min(1),
	keywordRules: z.array(KeywordInferenceRuleSchema).min(1),
	merchants: z.array(MerchantSchema).min(1),
	cards: z.array(CreditCardSchema).min(1),
	rotations: z.array(RotationalScheduleSchema)
});
export type CompiledCatalog = z.infer<typeof CompiledCatalogSchema>;

export const DatasetArtifactRefSchema = z.object({
	file: z.string().min(4),
	sha256: z.string().regex(/^[a-f0-9]{64}$/),
	bytes: z.number().int().positive()
});

export const DatasetManifestSchema = z.object({
	schemaVersion: z.literal(1),
	datasetVersion: z.string().min(8),
	compilerVersion: z.string().min(1),
	latestVerifiedAt: IsoDateSchema,
	artifacts: z.object({
		catalog: DatasetArtifactRefSchema,
		searchIndex: DatasetArtifactRefSchema,
		gazetteer: DatasetArtifactRefSchema
	})
});
export type DatasetManifest = z.infer<typeof DatasetManifestSchema>;
