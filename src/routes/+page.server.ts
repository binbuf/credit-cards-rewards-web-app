import {
	readCompiledCatalog,
	readCompiledGazetteer,
	readCompiledManifest
} from '$lib/server/catalog.js';
import type { PageServerLoad } from './$types.js';

export const load: PageServerLoad = () => {
	const manifest = readCompiledManifest();
	const catalog = readCompiledCatalog();
	const gazetteer = readCompiledGazetteer();
	return {
		manifest,
		catalog,
		gazetteer
	};
};
