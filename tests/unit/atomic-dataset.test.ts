import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyAndParseTriad } from '$lib/offline/atomic-dataset.js';
import { DatasetManifestSchema } from '$lib/schemas/index.js';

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

describe('atomic dataset triad verification', () => {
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
});
