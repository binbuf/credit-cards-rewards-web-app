import type { Options } from 'minisearch';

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

export const SEARCH_INDEX_OPTIONS: Options<SearchIndexDocument> = {
	fields: ['name', 'shortName', 'aliases', 'mccCodes'],
	storeFields: ['kind', 'entityId', 'name', 'shortName', 'categoryId'],
	searchOptions: {
		boost: { name: 3, shortName: 2.5, mccCodes: 4, aliases: 2 },
		fuzzy: 0.2,
		prefix: true
	}
};
