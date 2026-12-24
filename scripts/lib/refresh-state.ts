import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { IsoDateTimeSchema, SlugSchema } from '../../src/lib/schemas/index.js';

export const SourceFetchStateSchema = z.object({
	etag: z.string().min(1).optional(),
	lastModified: z.string().min(1).optional(),
	lastCheckedAt: IsoDateTimeSchema.optional(),
	nextCheckAfter: IsoDateTimeSchema.optional(),
	lastContentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
	lastHttpStatus: z.number().int().min(100).max(599).optional(),
	consecutiveFailures: z.number().int().min(0).default(0),
	lastError: z.string().min(1).optional()
});
export type SourceFetchState = z.infer<typeof SourceFetchStateSchema>;

export const RefreshStateFileSchema = z.object({
	schemaVersion: z.literal(1),
	updatedAt: IsoDateTimeSchema,
	sources: z.record(SlugSchema, SourceFetchStateSchema).default({})
});
export type RefreshStateFile = z.infer<typeof RefreshStateFileSchema>;

export function createEmptyRefreshState(now: Date = new Date()): RefreshStateFile {
	return {
		schemaVersion: 1,
		updatedAt: now.toISOString(),
		sources: {}
	};
}

export function loadRefreshState(filePath: string, now: Date = new Date()): RefreshStateFile {
	if (!existsSync(filePath)) {
		return createEmptyRefreshState(now);
	}
	try {
		const raw = JSON.parse(readFileSync(filePath, 'utf-8')) as unknown;
		const parsed = RefreshStateFileSchema.safeParse(raw);
		return parsed.success ? parsed.data : createEmptyRefreshState(now);
	} catch {
		return createEmptyRefreshState(now);
	}
}

export function saveRefreshState(filePath: string, state: RefreshStateFile): void {
	const validated = RefreshStateFileSchema.parse(state);
	mkdirSync(dirname(filePath), { recursive: true });
	writeFileSync(filePath, `${JSON.stringify(validated, null, 2)}\n`, 'utf-8');
}
