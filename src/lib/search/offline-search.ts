import MiniSearch from 'minisearch';
import type {
	Category,
	CompiledCatalog,
	Gazetteer,
	Merchant,
	SavedMerchantMapping
} from '$lib/schemas/index.js';
import { buildGazetteerIndex, extractLocationHint, type GazetteerIndex } from './gazetteer.js';
import { SEARCH_INDEX_OPTIONS, type SearchIndexDocument } from './index-config.js';
import { classifyByKeywords, normalizeSearchText } from './keyword-classifier.js';
import type { LocationHint, SearchResponse, SearchResultItem } from './types.js';

const STOP_WORDS = new Set(['the', 'of', 'and', 'at', 'in', 'on', 'for', 'to', 'a', 'an']);
const FALLBACK_CATEGORY_ID = 'other.general';

/**
 * Preferred default specific subcategory ONLY for genuinely broad everyday queries
 * where the default leaf inherits all parent rules plus unlocks the main everyday
 * bonus rules (e.g. "groceries" -> US Supermarkets, "gas" -> Gas Stations).
 *
 * Intentionally excludes ambiguous parents like "bills", "health", and "entertainment"
 * so searching e.g. "bills", "insurance", "phone bill", or "internet bill" never
 * silently promotes Home Utilities.
 */
const PREFERRED_LEAF_BY_BROAD_CATEGORY: Record<string, string> = {
	groceries: 'groceries.supermarkets',
	gas: 'gas.stations'
};

/**
 * Additional related subcategories to suggest alongside children when searching a
 * broad category (e.g. Wholesale Clubs sits at top level so supermarket rules don't
 * inherit it, yet users searching "groceries" benefit from seeing it as an option).
 */
const EXTRA_RELATED_SUBCATEGORIES: Record<string, string[]> = {
	groceries: ['groceries.warehouse_clubs'],
	'groceries.supermarkets': ['groceries.online', 'groceries.warehouse_clubs']
};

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
	let bestCoverage = 0;
	for (const str of targetStrings) {
		const candidateTokens = tokenizeSignificant(str);
		if (candidateTokens.length === 0) continue;
		let matched = 0;
		for (const qt of queryTokens) {
			for (const ct of candidateTokens) {
				if (tokenMatchesCandidate(qt, ct)) {
					matched += 1;
					break;
				}
			}
		}
		const cov = matched / queryTokens.length;
		if (cov > bestCoverage) bestCoverage = cov;
		if (bestCoverage === 1) return 1;
	}
	return bestCoverage;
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

interface InternalLayer1Item {
	item: SearchResultItem;
	exactMatch: boolean;
}

export interface OfflineSearchOptions {
	limit?: number;
	/** Optional opt-in local merchant-to-category overrides from localStorage. */
	savedMerchantCategories?: Record<string, SavedMerchantMapping>;
}

export interface OfflineSearchEngine {
	search(rawQuery: string, options?: OfflineSearchOptions): SearchResponse;
	getCategory(categoryId: string): Category | undefined;
	getMerchant(merchantId: string): Merchant | undefined;
	createManualCategorySelection(
		categoryId: string,
		options?: { label?: string; merchant?: Merchant; savedMerchantKey?: string }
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
	const childrenByParentId = new Map<string, Category[]>();

	for (const cat of catalog.categories) {
		for (const mcc of cat.mccCodes) {
			const list = categoriesByMcc.get(mcc) ?? [];
			list.push(cat);
			categoriesByMcc.set(mcc, list);
		}
		if (cat.parentId) {
			const children = childrenByParentId.get(cat.parentId) ?? [];
			children.push(cat);
			childrenByParentId.set(cat.parentId, children);
		}
	}

	// Track which categories have direct reward rules so unbonused container parents
	// (e.g., "groceries", "entertainment", "health", "bills") automatically promote
	// their primary specific subcategory while offering all subcategories.
	const directCategoryIdsWithRules = new Set<string>();
	for (const card of catalog.cards) {
		if (card.provenance.status === 'discontinued') continue;
		for (const rule of card.rules) {
			for (const cid of rule.match.categoryIds ?? []) {
				directCategoryIdsWithRules.add(cid);
			}
		}
	}
	for (const sched of catalog.rotations) {
		for (const period of sched.periods) {
			if (period.status === 'pending_announcement') continue;
			for (const rc of period.categories) {
				for (const cid of rc.categoryIds ?? []) {
					directCategoryIdsWithRules.add(cid);
				}
			}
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

	// Only expand whole food phrases. A substring test would turn "Joe's Pizza"
	// into a generic category and lose the option to remember the local business.
	const fullService = 'dining.restaurants';
	const quickService = 'dining.fast_food';
	const diningTerms = new Map<string, string>();
	for (const rule of catalog.keywordRules) {
		if (rule.categoryId !== fullService && rule.categoryId !== quickService) continue;
		for (const pattern of rule.patterns) diningTerms.set(normalizeSearchText(pattern), rule.categoryId);
	}
	for (const term of ['sandwiches', 'sub shop', 'taco', 'to go', 'take out', 'takeout', 'fast food', 'counter service']) {
		diningTerms.set(term, quickService);
	}

	function diningOptions(normalized: string): SearchResultItem[] {
		const term = normalized.replace(/ (?:shops?|places?|joints?|restaurants?|parlors?)$/, '');
		const preferred = diningTerms.get(normalized) ?? diningTerms.get(term);
		if (!preferred) return [];
		const ids = preferred === fullService ? [fullService, quickService] : [quickService, fullService];
		return ids.flatMap((id, index) => {
			const category = categoryById.get(id);
			if (!category) return [];
			return [{
				...makeCategoryResultItem(category, 200 - index),
				subtitle: id === fullService ? 'Table service · dine in or takeout' : 'Counter service · to go or dine in'
			}];
		});
	}

	function makeCategoryResultItem(category: Category, score: number): SearchResultItem {
		return {
			id: `cat:${category.id}`,
			kind: 'category',
			confidence: 'curated',
			label: category.name,
			subtitle: `Category · ${category.shortName}`,
			categoryId: category.id,
			category,
			score
		};
	}

	function queryLayer1(queryText: string, limit: number): InternalLayer1Item[] {
		const trimmed = queryText.trim();
		if (!trimmed) return [];

		const queryTokens = tokenizeSignificant(trimmed);
		if (queryTokens.length === 0) return [];
		const normalizedQuery = normalizeSearchText(trimmed);

		const rawHits = miniSearch.search(trimmed);
		const results: InternalLayer1Item[] = [];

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
					exactMatch: exactHit,
					item: {
						id: `mer:${merchant.id}`,
						kind: 'merchant',
						confidence: 'curated',
						label: merchant.name,
						subtitle: `Curated · ${category.shortName}`,
						categoryId: category.id,
						category,
						merchant,
						score: hit.score + boost
					}
				});
			} else if (kind === 'category') {
				const category = categoryById.get(entityId);
				if (!category) continue;
				const targetStrings = [category.name, category.shortName, ...category.aliases];
				const coverage = computeTokenCoverage(queryTokens, targetStrings);
				const exactHit = targetStrings.some((s) => normalizeSearchText(s) === normalizedQuery);

				const minCoverage = queryTokens.length <= 2 ? 1.0 : 0.75;
				if (!exactHit && coverage < minCoverage) continue;

				// Prefer specific leaf/child categories over broad parent containers on ties
				const hasChildren = (childrenByParentId.get(category.id)?.length ?? 0) > 0;
				const specificityBonus = hasChildren ? 0 : 12;
				const directRuleBonus = directCategoryIdsWithRules.has(category.id) ? 6 : 0;
				const boost = (exactHit ? 105 : 0) + specificityBonus + directRuleBonus;
				results.push({
					exactMatch: exactHit,
					item: makeCategoryResultItem(category, hit.score + boost)
				});
			}
		}

		results.sort((a, b) => b.item.score - a.item.score || a.item.label.localeCompare(b.item.label));
		if (!results.some((entry) => entry.exactMatch && entry.item.kind === 'merchant')) {
			const choices = diningOptions(normalizedQuery);
			if (choices.length) {
				const rest = results.filter((entry) => !choices.some((c) => c.id === entry.item.id));
				return [
					...choices.map((item) => ({
						item,
						exactMatch: results.some((entry) => entry.item.id === item.id && entry.exactMatch)
					})),
					...rest
				].slice(0, limit);
			}
		}
		return results.slice(0, limit);
	}

	function collectLeafSubcategories(parentId: string, out: Category[], seen: Set<string>): void {
		const children = childrenByParentId.get(parentId) ?? [];
		for (const child of children) {
			const grandChildren = childrenByParentId.get(child.id) ?? [];
			if (grandChildren.length > 0) {
				collectLeafSubcategories(child.id, out, seen);
			} else if (!seen.has(child.id)) {
				seen.add(child.id);
				out.push(child);
			}
		}
	}

	/**
	 * When a search resolves to a broad category (or a primary leaf of a broad group),
	 * surface specific subcategories so users can refine in one tap. Only automatically
	 * promotes a default leaf for explicitly broad queries on groceries/gas.
	 */
	function expandBroadCategoryResults(
		items: SearchResultItem[],
		normalizedQuery: string,
		limit: number
	): { results: SearchResultItem[]; suggestedSubcategories?: SearchResultItem[] } {
		const top = items[0];
		if (!top || top.kind !== 'category') {
			return { results: items.slice(0, limit) };
		}

		const topCat = top.category;
		if (topCat.id === fullService || topCat.id === quickService) {
			const choices = diningOptions(normalizedQuery);
			if (choices.length > 1) return { results: items.slice(0, limit), suggestedSubcategories: choices };
		}
		const directChildren = childrenByParentId.get(topCat.id) ?? [];
		const extraIds = EXTRA_RELATED_SUBCATEGORIES[topCat.id] ?? [];
		const extraCats = extraIds
			.map((id) => categoryById.get(id))
			.filter((c): c is Category => Boolean(c));

		const hasSubcategories = directChildren.length > 0 || extraCats.length > 0;
		if (!hasSubcategories) {
			return { results: items.slice(0, limit) };
		}

		const subCatList: Category[] = [];
		const seenSubIds = new Set<string>();
		const pushSub = (cat: Category | undefined) => {
			if (!cat || seenSubIds.has(cat.id)) return;
			seenSubIds.add(cat.id);
			subCatList.push(cat);
		};

		if (topCat.parentId !== null) {
			pushSub(topCat);
		}
		collectLeafSubcategories(topCat.id, subCatList, seenSubIds);
		for (const extra of extraCats) pushSub(extra);

		const suggestedSubcategories = subCatList.map((cat, idx) =>
			makeCategoryResultItem(cat, Math.max(1, top.score - 1 - idx * 0.5))
		);

		// Only auto-promote a default leaf when the query directly named a broad category
		// in PREFERRED_LEAF_BY_BROAD_CATEGORY (groceries -> supermarkets, gas -> gas.stations).
		const preferredLeafId = PREFERRED_LEAF_BY_BROAD_CATEGORY[topCat.id];
		const isDirectBroadQuery = [topCat.name, topCat.shortName, ...topCat.aliases].some(
			(label) => normalizeSearchText(label) === normalizedQuery
		);
		const shouldPromoteLeaf = Boolean(preferredLeafId && isDirectBroadQuery);

		const merged: SearchResultItem[] = [];
		const seenIds = new Set<string>();
		const addResult = (item: SearchResultItem) => {
			if (seenIds.has(item.id)) return;
			seenIds.add(item.id);
			merged.push(item);
		};

		if (shouldPromoteLeaf && preferredLeafId) {
			const preferredCat = categoryById.get(preferredLeafId);
			if (preferredCat) {
				addResult(makeCategoryResultItem(preferredCat, top.score + 5));
			}
			for (const subItem of suggestedSubcategories) {
				addResult(subItem);
			}
		} else {
			addResult(top);
			for (const subItem of suggestedSubcategories) {
				addResult(subItem);
			}
		}

		for (const item of items) {
			addResult(item);
		}

		return {
			results: merged.slice(0, Math.max(limit, suggestedSubcategories.length + 1)),
			suggestedSubcategories
		};
	}

	function querySavedMerchants(
		queryText: string,
		savedMap: Record<string, SavedMerchantMapping> | undefined,
		limit: number
	): Array<{ item: SearchResultItem; exactMatch: boolean }> {
		if (!savedMap) return [];
		const entries = Object.entries(savedMap);
		if (entries.length === 0) return [];
		const normQuery = normalizeSearchText(queryText);
		const queryTokens = tokenizeSignificant(queryText);
		if (!normQuery || queryTokens.length === 0) return [];

		const matches: Array<{ item: SearchResultItem; exactMatch: boolean }> = [];
		for (const [savedKey, mapping] of entries) {
			const category = categoryById.get(mapping.categoryId);
			if (!category) continue;
			const normSaved = normalizeSearchText(savedKey);
			if (!normSaved) continue;

			const exact = normSaved === normQuery;
			const prefix = !exact && normSaved.startsWith(normQuery) && normQuery.length >= 2;
			const coverage = exact || prefix ? 1 : computeTokenCoverage(queryTokens, [mapping.label, savedKey]);
			const minCoverage = queryTokens.length <= 2 ? 1.0 : 0.75;
			if (!exact && !prefix && coverage < minCoverage) continue;

			const score = exact ? 950 : prefix ? 40 : Math.round(25 + coverage * 15);
			matches.push({
				exactMatch: exact,
				item: {
					id: `saved:${savedKey}`,
					kind: 'saved_merchant',
					confidence: 'curated',
					label: mapping.label,
					subtitle: `Saved on device · ${category.name}`,
					categoryId: category.id,
					category,
					savedMerchantKey: savedKey,
					score
				}
			});
		}

		matches.sort(
			(a, b) =>
				Number(b.exactMatch) - Number(a.exactMatch) ||
				b.item.score - a.item.score ||
				a.item.label.localeCompare(b.item.label)
		);
		return matches.slice(0, limit);
	}

	function search(rawQuery: string, options?: OfflineSearchOptions): SearchResponse {
		const query = rawQuery.trim();
		const limit = options?.limit ?? 8;
		const savedMerchantCategories = options?.savedMerchantCategories;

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

		// 2. Check full raw query BEFORE location extraction so exact curated chains/categories
		//    (e.g. "mobile plan", "groceries", "Alaska Airlines", "Texas Roadhouse") and exact
		//    saved merchant names are preserved verbatim!
		//    Strict precedence: 1) Exact curated -> 2) Exact saved -> 3) Strong curated merchant
		const directLayer1 = queryLayer1(query, limit);
		const directSaved = querySavedMerchants(query, savedMerchantCategories, limit);

		const hasDirectExactCurated = directLayer1.some((entry) => entry.exactMatch);
		const hasDirectExactSaved = directSaved.some((entry) => entry.exactMatch);
		const hasDirectStrongMerchant = directLayer1.some(
			(entry) => entry.item.kind === 'merchant' && entry.item.score >= 50
		);

		if (hasDirectExactCurated) {
			const expanded = expandBroadCategoryResults(
				directLayer1.map((e) => e.item),
				normalizeSearchText(query),
				limit
			);
			return {
				query,
				cleanedQuery: query,
				results: expanded.results,
				primaryResult: expanded.results[0],
				...(expanded.suggestedSubcategories
					? { suggestedSubcategories: expanded.suggestedSubcategories }
					: {}),
				hasCuratedMatch: true
			};
		}

		if (hasDirectExactSaved) {
			const exactSavedItems = directSaved.map((e) => e.item);
			return {
				query,
				cleanedQuery: query,
				results: exactSavedItems,
				primaryResult: exactSavedItems[0],
				hasCuratedMatch: true
			};
		}

		if (hasDirectStrongMerchant) {
			const expanded = expandBroadCategoryResults(
				directLayer1.map((e) => e.item),
				normalizeSearchText(query),
				limit
			);
			return {
				query,
				cleanedQuery: query,
				results: expanded.results,
				primaryResult: expanded.results[0],
				...(expanded.suggestedSubcategories
					? { suggestedSubcategories: expanded.suggestedSubcategories }
					: {}),
				hasCuratedMatch: true
			};
		}

		// 3. Local US Gazetteer trailing location extraction (100% on-device; never downloads packs)
		let locationHint: LocationHint | undefined;
		let cleanedQuery = query;
		if (gazetteerIndex) {
			const extracted = extractLocationHint(query, gazetteerIndex);
			locationHint = extracted.locationHint;
			cleanedQuery = extracted.strippedQuery;
		}

		// 4. Enforce strict post-location precedence:
		//    Tier 1: Exact curated merchant or category
		//    Tier 2: Exact saved merchant
		//    Tier 3: Partial suggestions (curated + saved, with curated prioritized)
		const targetQuery = cleanedQuery || query;
		const layer1Entries =
			cleanedQuery === query
				? directLayer1
				: cleanedQuery.length > 0
					? queryLayer1(cleanedQuery, limit)
					: [];
		const savedEntries =
			targetQuery === query
				? directSaved
				: querySavedMerchants(targetQuery, savedMerchantCategories, limit);

		const hasExactCurated = layer1Entries.some((entry) => entry.exactMatch);
		const hasExactSaved = savedEntries.some((entry) => entry.exactMatch);

		// Tier 1: Exact curated merchant or category (NEVER overridden by saved merchant prefixes)
		if (hasExactCurated) {
			const expanded = expandBroadCategoryResults(
				layer1Entries.map((e) => e.item),
				normalizeSearchText(targetQuery),
				limit
			);
			const secondarySaved = savedEntries
				.map((e) => e.item)
				.filter((s) => !expanded.results.some((r) => r.id === s.id));
			const combined = [...expanded.results, ...secondarySaved].slice(
				0,
				Math.max(limit, expanded.results.length)
			);
			return {
				query,
				cleanedQuery: targetQuery,
				results: combined,
				primaryResult: expanded.results[0],
				...(expanded.suggestedSubcategories
					? { suggestedSubcategories: expanded.suggestedSubcategories }
					: {}),
				...(locationHint ? { locationHint } : {}),
				hasCuratedMatch: true
			};
		}

		// Tier 2: Exact saved merchant
		if (hasExactSaved) {
			const exactSaved = savedEntries.filter((e) => e.exactMatch).map((e) => e.item);
			const otherItems = [
				...savedEntries.filter((e) => !e.exactMatch).map((e) => e.item),
				...layer1Entries.map((e) => e.item)
			];
			const combined = [...exactSaved, ...otherItems].slice(0, limit);
			return {
				query,
				cleanedQuery: targetQuery,
				results: combined,
				primaryResult: exactSaved[0],
				...(locationHint ? { locationHint } : {}),
				hasCuratedMatch: true
			};
		}

		// Tier 3: Partial suggestions (curated matches first, then partial saved merchants)
		if (layer1Entries.length > 0 || savedEntries.length > 0) {
			const expandedLayer1 =
				layer1Entries.length > 0
					? expandBroadCategoryResults(
							layer1Entries.map((e) => e.item),
							normalizeSearchText(targetQuery),
							limit
						)
					: { results: [] as SearchResultItem[], suggestedSubcategories: undefined };
			const partialSaved = savedEntries.map((e) => e.item);
			const combined = [...expandedLayer1.results, ...partialSaved].slice(
				0,
				Math.max(limit, expandedLayer1.results.length)
			);
			return {
				query,
				cleanedQuery: targetQuery,
				results: combined,
				primaryResult: combined[0],
				...(expandedLayer1.suggestedSubcategories
					? { suggestedSubcategories: expandedLayer1.suggestedSubcategories }
					: {}),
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
		options?: { label?: string; merchant?: Merchant; savedMerchantKey?: string }
	): SearchResultItem | undefined {
		const category = categoryById.get(categoryId);
		if (!category) return undefined;
		const label = options?.label?.trim() || category.name;
		const isCustomLocalLabel = Boolean(options?.label && !options?.merchant && label !== category.name);
		return {
			id: options?.savedMerchantKey ? `saved:${options.savedMerchantKey}` : `manual:${category.id}`,
			kind: options?.savedMerchantKey ? 'saved_merchant' : isCustomLocalLabel ? 'inferred' : 'category',
			confidence: 'curated',
			label,
			subtitle: options?.savedMerchantKey
				? `Saved on device · ${category.name}`
				: `Selected category · ${category.name}`,
			categoryId: category.id,
			category,
			...(options?.merchant ? { merchant: options.merchant } : {}),
			...(options?.savedMerchantKey ? { savedMerchantKey: options.savedMerchantKey } : {}),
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
