import type { Category, Merchant, SearchConfidence } from '$lib/schemas/index.js';

export interface LocationHint {
	stateCode: string;
	stateName: string;
	matchedToken: string;
	matchType: 'city' | 'state_name' | 'state_code' | 'zip';
}

export interface SearchResultItem {
	id: string;
	kind: 'category' | 'merchant' | 'inferred' | 'unknown';
	confidence: SearchConfidence;
	label: string;
	subtitle: string;
	categoryId: string;
	category: Category;
	merchant?: Merchant;
	matchedMcc?: string;
	matchedKeywordRuleId?: string;
	matchedKeywordPattern?: string;
	score: number;
}

export interface SearchResponse {
	query: string;
	cleanedQuery: string;
	results: SearchResultItem[];
	primaryResult?: SearchResultItem;
	/** Specific subcategories offered when the user searches a broad category (e.g., "groceries", "entertainment", "travel"). */
	suggestedSubcategories?: SearchResultItem[];
	locationHint?: LocationHint;
	hasCuratedMatch: boolean;
}
