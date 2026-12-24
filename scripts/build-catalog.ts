import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import MiniSearch from 'minisearch';
import {
	CompiledCatalogSchema,
	DatasetManifestSchema,
	GazetteerSchema,
	type CompiledCatalog,
	type DatasetManifest,
	type Gazetteer
} from '../src/lib/schemas/index.js';
import { loadRawCatalog } from './lib/load-raw-data.js';

export const CATALOG_COMPILER_VERSION = '1.0.0';

export interface SearchIndexDocument {
	id: string;
	kind: 'category' | 'merchant';
	entityId: string;
	name: string;
	shortName: string;
	aliases: string;
	mccCodes: string;
	categoryId: string;
}

export const SEARCH_INDEX_OPTIONS = {
	fields: ['name', 'shortName', 'aliases', 'mccCodes'],
	storeFields: ['kind', 'entityId', 'name', 'shortName', 'categoryId'],
	searchOptions: {
		boost: { name: 3, shortName: 2.5, mccCodes: 4, aliases: 2 },
		fuzzy: 0.2,
		prefix: true
	}
};

function sha256Hex(content: string): string {
	return createHash('sha256').update(content, 'utf-8').digest('hex');
}

function computeLatestVerifiedAt(dates: string[]): string {
	const sorted = [...dates].sort();
	const latest = sorted[sorted.length - 1];
	if (!latest) {
		throw new Error('Cannot determine latestVerifiedAt from empty dataset');
	}
	return latest;
}

export function buildStaticCatalog(options?: {
	dataDir?: string;
	outDir?: string;
	compilerVersion?: string;
}): DatasetManifest {
	const dataDir = options?.dataDir ?? resolve(process.cwd(), 'data');
	const outDir = options?.outDir ?? resolve(process.cwd(), 'static', 'data');
	const compilerVersion = options?.compilerVersion ?? CATALOG_COMPILER_VERSION;

	const { data, issues } = loadRawCatalog(dataDir);
	const errors = issues.filter((i) => i.severity === 'error');
	if (errors.length > 0 || !data) {
		const summary = errors.map((e) => `(${e.scope}) ${e.message}`).join('\n');
		throw new Error(`Cannot build catalog — validation failed:\n${summary}`);
	}

	const verifiedDates: string[] = [
		...data.cards.map((c) => c.provenance.lastVerifiedAt),
		...data.rotations.flatMap((s) =>
			s.periods.flatMap((p) => (p.verifiedAt ? [p.verifiedAt] : []))
		)
	];
	const latestVerifiedAt = computeLatestVerifiedAt(verifiedDates);

	// Deterministic datasetVersion derived from ALL canonical data inputs, attribution,
	// schema version, search index options, and compilerVersion (zero wall-clock inputs).
	const canonicalPayload = JSON.stringify({
		schemaVersion: 1,
		compilerVersion,
		searchIndexOptions: SEARCH_INDEX_OPTIONS,
		latestVerifiedAt,
		attribution: data.attribution,
		currencies: data.currencies,
		categories: data.categories,
		keywordRules: data.keywordRules,
		merchants: data.merchants,
		cards: data.cards,
		rotations: data.rotations,
		gazetteerStates: data.gazetteerStates
	});
	const datasetVersion = sha256Hex(canonicalPayload).slice(0, 12);

	const compiledCatalog: CompiledCatalog = CompiledCatalogSchema.parse({
		schemaVersion: 1,
		buildMeta: {
			datasetVersion,
			compilerVersion,
			latestVerifiedAt,
			region: 'US',
			counts: {
				cards: data.cards.length,
				categories: data.categories.length,
				merchants: data.merchants.length,
				currencies: data.currencies.length,
				rotations: data.rotations.length,
				keywordRules: data.keywordRules.length
			},
			attribution: data.attribution
		},
		currencies: data.currencies,
		categories: data.categories,
		keywordRules: data.keywordRules,
		merchants: data.merchants,
		cards: data.cards,
		rotations: data.rotations
	});

	// Build Layer 1 MiniSearch index deterministically
	const categoryById = new Map(data.categories.map((c) => [c.id, c]));
	const docs: SearchIndexDocument[] = [];
	for (const cat of data.categories) {
		docs.push({
			id: `cat:${cat.id}`,
			kind: 'category',
			entityId: cat.id,
			name: cat.name,
			shortName: cat.shortName,
			aliases: cat.aliases.join(' '),
			mccCodes: cat.mccCodes.join(' '),
			categoryId: cat.id
		});
	}
	for (const merchant of data.merchants) {
		const primaryCat = categoryById.get(merchant.primaryCategoryId);
		const mccs = merchant.mccByChannel ? Object.values(merchant.mccByChannel).join(' ') : '';
		docs.push({
			id: `mer:${merchant.id}`,
			kind: 'merchant',
			entityId: merchant.id,
			name: merchant.name,
			shortName: merchant.name,
			aliases: [...merchant.aliases, ...(merchant.brandKeys ?? []), primaryCat?.shortName ?? ''].join(
				' '
			),
			mccCodes: mccs,
			categoryId: merchant.primaryCategoryId
		});
	}

	const miniSearch = new MiniSearch<SearchIndexDocument>(SEARCH_INDEX_OPTIONS);
	miniSearch.addAll(docs);

	const gazetteer: Gazetteer = GazetteerSchema.parse({
		schemaVersion: 1,
		datasetVersion,
		region: 'US',
		states: data.gazetteerStates
	});

	const catalogFile = `catalog.${datasetVersion}.json`;
	const searchIndexFile = `search-index.${datasetVersion}.json`;
	const gazetteerFile = `gazetteer-us.${datasetVersion}.json`;

	const catalogJson = JSON.stringify(compiledCatalog);
	const searchIndexJson = JSON.stringify(miniSearch.toJSON());
	const gazetteerJson = JSON.stringify(gazetteer);

	const manifest: DatasetManifest = DatasetManifestSchema.parse({
		schemaVersion: 1,
		datasetVersion,
		compilerVersion,
		latestVerifiedAt,
		artifacts: {
			catalog: {
				file: catalogFile,
				sha256: sha256Hex(catalogJson),
				bytes: Buffer.byteLength(catalogJson, 'utf-8')
			},
			searchIndex: {
				file: searchIndexFile,
				sha256: sha256Hex(searchIndexJson),
				bytes: Buffer.byteLength(searchIndexJson, 'utf-8')
			},
			gazetteer: {
				file: gazetteerFile,
				sha256: sha256Hex(gazetteerJson),
				bytes: Buffer.byteLength(gazetteerJson, 'utf-8')
			}
		}
	});

	mkdirSync(outDir, { recursive: true });
	// Clean stale hashed artifacts before writing the new atomic triad
	for (const entry of readdirSync(outDir)) {
		if (entry.endsWith('.json')) {
			rmSync(join(outDir, entry));
		}
	}

	writeFileSync(join(outDir, catalogFile), catalogJson, 'utf-8');
	writeFileSync(join(outDir, searchIndexFile), searchIndexJson, 'utf-8');
	writeFileSync(join(outDir, gazetteerFile), gazetteerJson, 'utf-8');
	writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');

	return manifest;
}

// Run when invoked directly via tsx
if (process.argv[1] && resolve(process.argv[1]).endsWith('build-catalog.ts')) {
	const manifest = buildStaticCatalog();
	console.log(
		`Built atomic dataset v${manifest.datasetVersion} (compiler ${manifest.compilerVersion}, verified ${manifest.latestVerifiedAt}):\n` +
			`  - ${manifest.artifacts.catalog.file} (${(manifest.artifacts.catalog.bytes / 1024).toFixed(1)} KB)\n` +
			`  - ${manifest.artifacts.searchIndex.file} (${(manifest.artifacts.searchIndex.bytes / 1024).toFixed(1)} KB)\n` +
			`  - ${manifest.artifacts.gazetteer.file} (${(manifest.artifacts.gazetteer.bytes / 1024).toFixed(1)} KB)`
	);
}
