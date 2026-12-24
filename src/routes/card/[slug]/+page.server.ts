import { error } from '@sveltejs/kit';
import { readCompiledCatalog, readCompiledManifest } from '$lib/server/catalog.js';
import type { EntryGenerator, PageServerLoad } from './$types.js';

export const entries: EntryGenerator = () => {
	const catalog = readCompiledCatalog();
	return catalog.cards.map((card) => ({ slug: card.id }));
};

export const load: PageServerLoad = ({ params }) => {
	const manifest = readCompiledManifest();
	const catalog = readCompiledCatalog();
	const card = catalog.cards.find((c) => c.id === params.slug);
	if (!card) {
		throw error(404, `Card not found: ${params.slug}`);
	}
	const currency = catalog.currencies.find((cur) => cur.id === card.currencyId);
	const rotation = card.rotationalScheduleId
		? catalog.rotations.find((r) => r.id === card.rotationalScheduleId)
		: undefined;

	return {
		card,
		currency,
		rotation,
		manifest
	};
};
