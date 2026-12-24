import MiniSearch from 'minisearch';
import type { Category, CompiledCatalog, Gazetteer, Merchant } from '$lib/schemas/index.js';
import { buildGazetteerIndex, extractLocationHint, type GazetteerIndex } from './gazetteer.js';
import { SEARCH_INDEX_OPTIONS, type SearchIndexDocument } from './index-config.js';
import { classifyByKeywords, normalizeSearchText } from './keyword-classifier.js';
import type { LocationHint, SearchResponse, SearchResultItem } from './types.js';

const STOP_WORDS = new Set(['the', 'of', 'and', 'at', 'in', 'on', 'for', 'to', 'a', 'an']);
const FALLBACK_CATEGORY_ID = 'other.general';

function tokenizeSignificant(input: string): string[] {
	return normalizeSearchText(input)
		.split(' ')
		.filter((t) => t.length > 0 && !STOP_WORDS.has(t));
}

function editDistance(a: string, b: string): number {
	if (a === b) return 0;
	if (a.length === 0) return b.length;
	if (b.length === 0) return a.length;
	const prev = new Array<number>(b.length + 1);
	const curr = new Array<number>(b.length + 1);
	for (let j = 0; j <= b.length; j++) prev[j] = j;
	for (let i = 1; i <= a.length; i++) {
		curr[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			curr[j] = Math.min(
				(prev[j] ?? i) + 1,
				(curr[j - 1] ?? j) + 1,
				(prev[j - 1] ?? i + j) + cost
			);
		}
		for (let j = 0; j <= b.length; j++) prev[j] = curr[j] ?? 0;
	}
	return prev[b.length] ?? Math.max(a.length, b.length);
}

function tokenMatchesCandidate(queryToken: string, candidateToken: string): boolean {
	if (queryToken === candidateToken) return true;
	if (queryToken.length >= 2 && candidateToken.startsWith(queryToken)) return true;
	if (candidateToken.length >= 3 && queryToken.startsWith(candidateToken)) return true;
	const maxDist = queryToken.length >= 5 ? 2 : queryToken.length >= 4 ? 1 : 0;
	if (maxDist > 0 && Math.abs(queryToken.length - candidateToken.length) <= maxDist) {
		return editDistance(queryToken, candidateToken) <= maxDist;
	}
	return false;
}

/**
 * Checks whether the user's query genuinely matches a curated merchant or category
 * (as opposed to an unlisted local business like "Joe's Pizza" colliding on a single
 * generic word like "pizza" with Domino's Pizza or dining.restaurants).
 */
function computeTokenCoverage(queryTokens: string[], targetStrings: string[]): number {
	if (queryTokens.length === 0) return 0;
	const candidateTokens = new Set<string>();
	for (const str of targetStrings) {
		for (const tok of tokenizeSignificant(str)) {
			candidateTokens.add(tok);
		}
	}
	if (candidateTokens.size === 0) return 0;

	let matched = 0;
	for (const qt of queryTokens) {
		for (const ct of candidateTokens) {
			if (tokenMatchesCandidate(qt, ct)) {
				matched += 1;
				break;
			}
		}
	}
	return matched / queryTokens.length;
}

function buildMiniSearchFromCatalog(catalog: CompiledCatalog): MiniSearch<SearchIndexDocument> {
	const categoryById = new Map(catalog.categories.map((c) => [c.id, c]));
	const docs: SearchIndexDocument[] = [];
	for (const cat of catalog.categories) {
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
	for (const merchant of catalog.merchants) {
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
	const ms = new MiniSearch<SearchIndexDocument>(SEARCH_INDEX_OPTIONS);
	ms.addAll(docs);
	return ms;
}

export interface OfflineSearchEngine {
	search(rawQuery: string, options?: { limit?: number }): SearchResponse;
	getCategory(categoryId: string): Category | undefined;
	getMerchant(merchantId: string): Merchant | undefined;
	createManualCategorySelection(
		categoryId: string,
		options?: { label?: string; merchant?: Merchant }
	): SearchResultItem | undefined;
}

export function createOfflineSearchEngine(params: {
	catalog: CompiledCatalog;
	searchIndexJson?: string;
	gazetteer?: Gazetteer;
}): OfflineSearchEngine {
	const { catalog, searchIndexJson, gazetteer } = params;

	const miniSearch = searchIndexJson
		? MiniSearch.loadJSON<SearchIndexDocument>(searchIndexJson, SEARCH_INDEX_OPTIONS)
		: buildMiniSearchFromCatalog(catalog);

	const categoryById = new Map(catalog.categories.map((c) => [c.id, c]));
	const merchantById = new Map(catalog.merchants.map((m) => [m.id, m]));
	const categoriesByMcc = new Map<string, Category[]>();
	for (const cat of catalog.categories) {
		for (const mcc of cat.mccCodes) {
			const list = categoriesByMcc.get(mcc) ?? [];
			list.push(cat);
			categoriesByMcc.set(mcc, list);
		}
	}

	const gazetteerIndex: GazetteerIndex | undefined = gazetteer
		? buildGazetteerIndex(gazetteer)
		: undefined;

	const rawFallbackCategory =
		categoryById.get(FALLBACK_CATEGORY_ID) ?? catalog.categories[catalog.categories.length - 1];
	if (!rawFallbackCategory) {
		throw new Error('Catalog must contain at least one category');
	}
	const fallbackCategory: Category = rawFallbackCategory;

	function queryLayer1(queryText: string, limit: number): SearchResultItem[] {
		const trimmed = queryText.trim();
		if (!trimmed) return [];

		const queryTokens = tokenizeSignificant(trimmed);
		if (queryTokens.length === 0) return [];
		const normalizedQuery = normalizeSearchText(trimmed);

		const rawHits = miniSearch.search(trimmed);
		const results: SearchResultItem[] = [];

		for (const hit of rawHits) {
			const kind = hit.kind as 'category' | 'merchant';
			const entityId = hit.entityId as string;

			if (kind === 'merchant') {
				const merchant = merchantById.get(entityId);
				if (!merchant) continue;
				const category = categoryById.get(merchant.primaryCategoryId) ?? fallbackCategory;
				const targetStrings = [merchant.name, ...merchant.aliases, ...(merchant.brandKeys ?? [])];
				const coverage = computeTokenCoverage(queryTokens, targetStrings);
				const exactHit = targetStrings.some((s) => normalizeSearchText(s) === normalizedQuery);

				// Require full token coverage for 1-2 word queries, or >= 75% for 3+ word queries
				const minCoverage = queryTokens.length <= 2 ? 1.0 : 0.75;
				if (!exactHit && coverage < minCoverage) continue;

				const boost = exactHit ? 100 : 0;
				results.push({
					id: `mer:${merchant.id}`,
					kind: 'merchant',
					confidence: 'curated',
					label: merchant.name,
					subtitle: `Curated · ${category.shortName}`,
					categoryId: category.id,
					category,
					merchant,
					score: hit.score + boost
				});
			} else if (kind === 'category') {
				const category = categoryById.get(entityId);
				if (!category) continue;
				const targetStrings = [category.name, category.shortName, ...category.aliases];
				const coverage = computeTokenCoverage(queryTokens, targetStrings);
				const exactHit = targetStrings.some((s) => normalizeSearchText(s) === normalizedQuery);

				const minCoverage = queryTokens.length <= 2 ? 1.0 : 0.75;
				if (!exactHit && coverage < minCoverage) continue;

				const boost = exactHit ? 95 : 0;
				results.push({
					id: `cat:${category.id}`,
					kind: 'category',
					confidence: 'curated',
					label: category.name,
					subtitle: `Category · ${category.shortName}`,
					categoryId: category.id,
					category,
					score: hit.score + boost
				});
			}
		}

		results.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
		return results.slice(0, limit);
	}

	function search(rawQuery: string, options?: { limit?: number }): SearchResponse {
		const query = rawQuery.trim();
		const limit = options?.limit ?? 8;

		if (!query) {
			return {
				query: '',
				cleanedQuery: '',
				results: [],
				hasCuratedMatch: false
			};
		}

		// 1. Exact 4-digit MCC lookup (Layer 1)
		if (/^\d{4}$/.test(query)) {
			const mccMatches = categoriesByMcc.get(query) ?? [];
			if (mccMatches.length > 0) {
				// Prefer more specific child categories before parent categories
				const ordered = [...mccMatches].sort((a, b) => {
					const aSpecific = a.parentId ? 1 : 0;
					const bSpecific = b.parentId ? 1 : 0;
					return bSpecific - aSpecific || a.name.localeCompare(b.name);
				});
				const results: SearchResultItem[] = ordered.slice(0, limit).map((cat, idx) => ({
					id: `mcc:${query}:${cat.id}`,
					kind: 'category',
					confidence: 'curated',
					label: cat.name,
					subtitle: `MCC ${query} · ${cat.shortName}`,
					categoryId: cat.id,
					category: cat,
					matchedMcc: query,
					score: 1000 - idx
				}));
				return {
					query,
					cleanedQuery: query,
					results,
					primaryResult: results[0],
					hasCuratedMatch: true
				};
			}
		}

		// 2. Check full raw query against Layer 1 first so curated brands containing state/city names
		//    (e.g., "Alaska Airlines", "Texas Roadhouse", "Boston Market") match directly without
		//    falsely stripping part of their brand name as a location!
		const directLayer1 = queryLayer1(query, limit);
		const hasDirectExactOrStrongBrand = directLayer1.some(
			(item) => item.kind === 'merchant' && item.score >= 50
		);
		if (hasDirectExactOrStrongBrand) {
			return {
				query,
				cleanedQuery: query,
				results: directLayer1,
				primaryResult: directLayer1[0],
				hasCuratedMatch: true
			};
		}

		// 3. Local US Gazetteer extraction (100% on-device; never downloads packs)
		let locationHint: LocationHint | undefined;
		let cleanedQuery = query;
		if (gazetteerIndex) {
			const extracted = extractLocationHint(query, gazetteerIndex);
			locationHint = extracted.locationHint;
			cleanedQuery = extracted.strippedQuery;
		}

		// 4. Layer 1 search on cleanedQuery (or reuse directLayer1 when query unchanged)
		const layer1Results =
			cleanedQuery === query
				? directLayer1
				: cleanedQuery.length > 0
					? queryLayer1(cleanedQuery, limit)
					: [];

		if (layer1Results.length > 0) {
			return {
				query,
				cleanedQuery: cleanedQuery || query,
				results: layer1Results,
				primaryResult: layer1Results[0],
				...(locationHint ? { locationHint } : {}),
				hasCuratedMatch: true
			};
		}

		// 5. Layer 2: Local keyword-to-category inference
		const inferenceTarget = cleanedQuery || query;
		const keywordMatch = classifyByKeywords(inferenceTarget, catalog.keywordRules, categoryById);
		if (keywordMatch) {
			const inferredItem: SearchResultItem = {
				id: `inf:${keywordMatch.rule.id}:${normalizeSearchText(inferenceTarget)}`,
				kind: 'inferred',
				confidence: 'inferred',
				label: inferenceTarget,
				subtitle: `Inferred · ${keywordMatch.category.name}`,
				categoryId: keywordMatch.category.id,
				category: keywordMatch.category,
				matchedKeywordRuleId: keywordMatch.rule.id,
				matchedKeywordPattern: keywordMatch.matchedPattern,
				score: keywordMatch.score
			};
			return {
				query,
				cleanedQuery: inferenceTarget,
				results: [inferredItem],
				primaryResult: inferredItem,
				...(locationHint ? { locationHint } : {}),
				hasCuratedMatch: false
			};
		}

		// 6. Unknown classification fallback -> other.general + prompt for manual category
		const unknownLabel = cleanedQuery || query;
		const unknownItem: SearchResultItem = {
			id: `unk:${normalizeSearchText(unknownLabel) || 'query'}`,
			kind: 'unknown',
			confidence: 'unknown',
			label: unknownLabel,
			subtitle: `Category unknown · ${fallbackCategory.shortName}`,
			categoryId: fallbackCategory.id,
			category: fallbackCategory,
			score: 0
		};

		return {
			query,
			cleanedQuery: unknownLabel,
			results: [unknownItem],
			primaryResult: unknownItem,
			...(locationHint ? { locationHint } : {}),
			hasCuratedMatch: false
		};
	}

	function createManualCategorySelection(
		categoryId: string,
		options?: { label?: string; merchant?: Merchant }
	): SearchResultItem | undefined {
		const category = categoryById.get(categoryId);
		if (!category) return undefined;
		const label = options?.label?.trim() || category.name;
		return {
			id: `manual:${category.id}`,
			kind: 'category',
			confidence: 'curated',
			label,
			subtitle: `Selected category · ${category.name}`,
			categoryId: category.id,
			category,
			...(options?.merchant ? { merchant: options.merchant } : {}),
			score: 1000
		};
	}

	return {
		search,
		getCategory: (categoryId: string) => categoryById.get(categoryId),
		getMerchant: (merchantId: string) => merchantById.get(merchantId),
		createManualCategorySelection
	};
}
