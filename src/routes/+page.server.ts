import { readCompiledCatalog } from '$lib/server/catalog.js';
import type { PageServerLoad } from './$types.js';

export const load: PageServerLoad = () => {
	const catalog = readCompiledCatalog();
	return {
		buildMeta: catalog.buildMeta,
		cards: catalog.cards,
		featuredCategories: catalog.categories.filter((c) => c.featuredOnHome)
	};
};
