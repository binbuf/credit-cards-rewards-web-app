import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import MiniSearch from 'minisearch';
import { describe, expect, it } from 'vitest';
import { canApplyDatasetSource, verifyAndParseTriad } from '$lib/offline/atomic-dataset.js';
import { DatasetManifestSchema } from '$lib/schemas/index.js';
import { SEARCH_INDEX_OPTIONS, type SearchIndexDocument } from '$lib/search/index-config.js';

function sha256OfBuffer(buf: ArrayBuffer): string {
	return createHash('sha256').update(Buffer.from(buf)).digest('hex');
}

function loadDiskTriad() {
	const dataDir = resolve(process.cwd(), 'static', 'data');
	const manifest = DatasetManifestSchema.parse(
		JSON.parse(readFileSync(join(dataDir, 'manifest.json'), 'utf-8')) as unknown
	);
	const toArrayBuffer = (buf: Buffer): ArrayBuffer =>
		buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;

	const catalogBuf = toArrayBuffer(readFileSync(join(dataDir, manifest.artifacts.catalog.file)));
	const searchIndexBuf = toArrayBuffer(
		readFileSync(join(dataDir, manifest.artifacts.searchIndex.file))
	);
	const gazetteerBuf = toArrayBuffer(
		readFileSync(join(dataDir, manifest.artifacts.gazetteer.file))
	);
	return { manifest, catalogBuf, searchIndexBuf, gazetteerBuf };
}

describe('atomic dataset triad verification & source precedence', () => {
	it('accepts a valid SHA-256 and schema-compatible compiled triad', async () => {
		const { manifest, catalogBuf, searchIndexBuf, gazetteerBuf } = loadDiskTriad();
		const triad = await verifyAndParseTriad(manifest, catalogBuf, searchIndexBuf, gazetteerBuf);
		expect(triad.manifest.datasetVersion).toBe(manifest.datasetVersion);
		expect(triad.catalog.cards.length).toBeGreaterThanOrEqual(30);
		expect(triad.gazetteer.states.length).toBeGreaterThanOrEqual(50);
	});

	it('rejects a corrupted search index (SHA-256 mismatch)', async () => {
		const { manifest, catalogBuf, gazetteerBuf } = loadDiskTriad();
		const tampered = new TextEncoder().encode('{"tampered":true}').buffer;
		await expect(
			verifyAndParseTriad(manifest, catalogBuf, tampered, gazetteerBuf)
		).rejects.toThrow(/Search index SHA-256 mismatch/);
	});

	it('rejects "{}" search index even when its SHA-256 matches the manifest', async () => {
		const { manifest, catalogBuf, gazetteerBuf } = loadDiskTriad();
		const emptyObjBuf = new TextEncoder().encode('{}').buffer;
		const manifestWithMatchingSha = {
			...manifest,
			artifacts: {
				...manifest.artifacts,
				searchIndex: {
					...manifest.artifacts.searchIndex,
					sha256: sha256OfBuffer(emptyObjBuf),
					bytes: emptyObjBuf.byteLength
				}
			}
		};
		await expect(
			verifyAndParseTriad(manifestWithMatchingSha, catalogBuf, emptyObjBuf, gazetteerBuf)
		).rejects.toThrow(/Invalid MiniSearch index payload|document count/i);
	});

	it('rejects an empty MiniSearch index whose document count does not match the catalog even with matching SHA-256', async () => {
		const { manifest, catalogBuf, gazetteerBuf } = loadDiskTriad();
		const emptyMiniSearch = new MiniSearch<SearchIndexDocument>(SEARCH_INDEX_OPTIONS);
		const emptyIndexBuf = new TextEncoder().encode(JSON.stringify(emptyMiniSearch.toJSON())).buffer;
		const manifestWithMatchingSha = {
			...manifest,
			artifacts: {
				...manifest.artifacts,
				searchIndex: {
					...manifest.artifacts.searchIndex,
					sha256: sha256OfBuffer(emptyIndexBuf),
					bytes: emptyIndexBuf.byteLength
				}
			}
		};
		await expect(
			verifyAndParseTriad(manifestWithMatchingSha, catalogBuf, emptyIndexBuf, gazetteerBuf)
		).rejects.toThrow(/Search index document count/i);
	});

	it('rejects a corrupted catalog (SHA-256 mismatch)', async () => {
		const { manifest, searchIndexBuf, gazetteerBuf } = loadDiskTriad();
		const tampered = new TextEncoder().encode('{}').buffer;
		await expect(
			verifyAndParseTriad(manifest, tampered, searchIndexBuf, gazetteerBuf)
		).rejects.toThrow(/Catalog SHA-256 mismatch/);
	});

	it('rejects a mismatched datasetVersion between manifest and catalog', async () => {
		const { manifest, catalogBuf, searchIndexBuf, gazetteerBuf } = loadDiskTriad();
		const alteredManifest = {
			...manifest,
			datasetVersion: '000000000000'
		};
		await expect(
			verifyAndParseTriad(alteredManifest, catalogBuf, searchIndexBuf, gazetteerBuf)
		).rejects.toThrow(/does not match manifest/);
	});

	it('enforces monotonic dataset source precedence so prerendered data never overwrites verified datasets', () => {
		expect(canApplyDatasetSource('none', 'prerendered')).toBe(true);
		expect(canApplyDatasetSource('prerendered', 'prerendered')).toBe(false);
		expect(canApplyDatasetSource('prerendered', 'verified_cache')).toBe(true);
		expect(canApplyDatasetSource('verified_cache', 'prerendered')).toBe(false);
		expect(canApplyDatasetSource('verified_cache', 'verified_network')).toBe(true);
		expect(canApplyDatasetSource('verified_network', 'prerendered')).toBe(false);
		expect(canApplyDatasetSource('verified_network', 'verified_cache')).toBe(false);
		expect(canApplyDatasetSource('verified_network', 'verified_network')).toBe(true);
	});
});
