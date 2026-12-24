import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
	CompiledCatalogSchema,
	DatasetManifestSchema,
	GazetteerSchema,
	type CompiledCatalog,
	type DatasetManifest,
	type Gazetteer
} from '$lib/schemas/index.js';

let cachedManifest: DatasetManifest | null = null;
let cachedCatalog: CompiledCatalog | null = null;
let cachedGazetteer: Gazetteer | null = null;

export function readCompiledManifest(): DatasetManifest {
	if (cachedManifest) return cachedManifest;
	const dataDir = resolve(process.cwd(), 'static', 'data');
	const raw = JSON.parse(readFileSync(join(dataDir, 'manifest.json'), 'utf-8')) as unknown;
	cachedManifest = DatasetManifestSchema.parse(raw);
	return cachedManifest;
}

export function readCompiledCatalog(): CompiledCatalog {
	if (cachedCatalog) return cachedCatalog;
	const dataDir = resolve(process.cwd(), 'static', 'data');
	const manifest = readCompiledManifest();
	const raw = JSON.parse(
		readFileSync(join(dataDir, manifest.artifacts.catalog.file), 'utf-8')
	) as unknown;
	cachedCatalog = CompiledCatalogSchema.parse(raw);
	return cachedCatalog;
}

export function readCompiledGazetteer(): Gazetteer {
	if (cachedGazetteer) return cachedGazetteer;
	const dataDir = resolve(process.cwd(), 'static', 'data');
	const manifest = readCompiledManifest();
	const raw = JSON.parse(
		readFileSync(join(dataDir, manifest.artifacts.gazetteer.file), 'utf-8')
	) as unknown;
	cachedGazetteer = GazetteerSchema.parse(raw);
	return cachedGazetteer;
}
