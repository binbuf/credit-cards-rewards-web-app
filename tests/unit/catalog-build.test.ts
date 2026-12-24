import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import MiniSearch from 'minisearch';
import { describe, expect, it } from 'vitest';
import { loadRawCatalog } from '../../scripts/lib/load-raw-data.js';
import {
	buildStaticCatalog,
	SEARCH_INDEX_OPTIONS,
	type SearchIndexDocument
} from '../../scripts/build-catalog.js';
import {
	CompiledCatalogSchema,
	DatasetManifestSchema,
	GazetteerSchema
} from '../../src/lib/schemas/index.js';

describe('Seeded US catalog & atomic build compiler', () => {
	const dataDir = resolve(process.cwd(), 'data');

	it('passes strict Zod validation and referential integrity with zero errors', () => {
		const { data, issues } = loadRawCatalog(dataDir);
		const errors = issues.filter((i) => i.severity === 'error');
		expect(errors).toEqual([]);
		expect(data).not.toBeNull();
		expect(data!.cards.length).toBeGreaterThanOrEqual(25);
		expect(data!.categories.length).toBeGreaterThanOrEqual(40);
		expect(data!.merchants.length).toBeGreaterThanOrEqual(300);
		expect(data!.gazetteerStates.length).toBeGreaterThanOrEqual(51);
	});

	it('includes key real-world merchant quirks (Costco Visa-only, Walmart/Target overrides)', () => {
		const { data } = loadRawCatalog(dataDir);
		const costco = data!.merchants.find((m) => m.id === 'costco');
		expect(costco?.acceptedNetworks.in_store).toEqual(['visa']);
		expect(costco?.acceptedNetworks.online).toContain('mastercard');

		const target = data!.merchants.find((m) => m.id === 'target');
		expect(target?.issuerCategoryOverrides?.some((o) => o.issuerId === 'amex')).toBe(true);
	});

	it('compiles an atomic versioned dataset triad with verified SHA-256 digests and working MiniSearch index', () => {
		const tempOut = mkdtempSync(join(tmpdir(), 'cardwise-catalog-test-'));
		try {
			const manifest = buildStaticCatalog({
				dataDir,
				outDir: tempOut,
				generatedAt: '2026-12-23T19:00:00.000Z'
			});

			// Validate written manifest.json matches return value
			const writtenManifest = DatasetManifestSchema.parse(
				JSON.parse(readFileSync(join(tempOut, 'manifest.json'), 'utf-8'))
			);
			expect(writtenManifest.datasetVersion).toBe(manifest.datasetVersion);

			// Verify SHA-256 digests for all three atomic artifacts
			for (const ref of Object.values(writtenManifest.artifacts)) {
				const raw = readFileSync(join(tempOut, ref.file), 'utf-8');
				const actualHash = createHash('sha256').update(raw, 'utf-8').digest('hex');
				expect(actualHash).toBe(ref.sha256);
				expect(Buffer.byteLength(raw, 'utf-8')).toBe(ref.bytes);
				expect(ref.file).toContain(writtenManifest.datasetVersion);
			}

			// Verify compiled catalog & gazetteer parse cleanly
			const catalog = CompiledCatalogSchema.parse(
				JSON.parse(readFileSync(join(tempOut, writtenManifest.artifacts.catalog.file), 'utf-8'))
			);
			expect(catalog.buildMeta.datasetVersion).toBe(writtenManifest.datasetVersion);

			const gazetteer = GazetteerSchema.parse(
				JSON.parse(readFileSync(join(tempOut, writtenManifest.artifacts.gazetteer.file), 'utf-8'))
			);
			expect(gazetteer.datasetVersion).toBe(writtenManifest.datasetVersion);

			// Verify serialized MiniSearch index loads and finds MCCs & merchants
			const indexJson = readFileSync(
				join(tempOut, writtenManifest.artifacts.searchIndex.file),
				'utf-8'
			);
			const miniSearch = MiniSearch.loadJSON<SearchIndexDocument>(indexJson, SEARCH_INDEX_OPTIONS);

			const costcoHits = miniSearch.search('costco');
			expect(costcoHits.some((h) => h.entityId === 'costco')).toBe(true);

			const mccHits = miniSearch.search('5411');
			expect(mccHits.some((h) => h.categoryId === 'groceries.supermarkets')).toBe(true);
		} finally {
			rmSync(tempOut, { recursive: true, force: true });
		}
	});
});
