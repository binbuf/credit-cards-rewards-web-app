import type { Category, KeywordInferenceRule } from '$lib/schemas/index.js';

export interface KeywordClassificationMatch {
	rule: KeywordInferenceRule;
	category: Category;
	matchedPattern: string;
	score: number;
}

export function normalizeSearchText(input: string): string {
	return input
		.toLowerCase()
		.replace(/['’]s\b/g, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

function escapeRegex(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildPatternRegex(rawPattern: string): RegExp {
	const normalized = normalizeSearchText(rawPattern);
	const escaped = escapeRegex(normalized);

	// Support simple English plurals on single or final word of length >= 4
	if (normalized.length >= 4 && normalized.endsWith('y') && !/[aeiou]y$/.test(normalized)) {
		const stem = escapeRegex(normalized.slice(0, -1));
		return new RegExp(`(?:^|\\s)(?:${escaped}|${stem}ies)(?:$|\\s)`);
	}
	if (normalized.length >= 4 && !normalized.endsWith('s')) {
		return new RegExp(`(?:^|\\s)${escaped}s?(?:$|\\s)`);
	}
	return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
}

export function classifyByKeywords(
	rawQuery: string,
	keywordRules: KeywordInferenceRule[],
	categoryById: Map<string, Category>
): KeywordClassificationMatch | undefined {
	const normalized = normalizeSearchText(rawQuery);
	if (!normalized) return undefined;

	let best: KeywordClassificationMatch | undefined;

	for (const rule of keywordRules) {
		const category = categoryById.get(rule.categoryId);
		if (!category) continue;

		// Check exclusions first
		if (rule.excludePatterns?.length) {
			const excluded = rule.excludePatterns.some((ex) => buildPatternRegex(ex).test(normalized));
			if (excluded) continue;
		}

		for (const pattern of rule.patterns) {
			const rx = buildPatternRegex(pattern);
			if (!rx.test(normalized)) continue;

			const wordCount = normalizeSearchText(pattern).split(' ').length;
			// Favor multi-word phrases and longer patterns, then rule priority
			const score = wordCount * 100 + pattern.length * 2 + rule.priority;
			if (!best || score > best.score) {
				best = {
					rule,
					category,
					matchedPattern: pattern,
					score
				};
			}
		}
	}

	return best;
}
