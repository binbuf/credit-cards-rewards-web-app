import type { CreditCard, RotationalSchedule, SourceConfig } from '../../src/lib/schemas/index.js';
import { getNextQuarterMetadata } from './refresh-planner.js';

export interface AdvisorySignal {
	sourceId: string;
	authoritative: boolean;
	targetFile: string;
	severity: 'action_required' | 'advisory' | 'parse_warning';
	summary: string;
	details: string[];
	referenceUrl: string;
}

export interface CommunityFeedRecord {
	cardId?: string;
	name: string;
	issuer?: string;
	isBusiness?: boolean;
	annualFee?: number;
	discontinued?: boolean;
}

export interface CommunityFeedMatch {
	card: CreditCard;
	record: CommunityFeedRecord;
	matchMethod: 'external_id' | 'issuer_name_fallback';
	staleExternalId?: string;
}

export interface CommunityFeedAmbiguousMatch {
	card: CreditCard;
	candidates: CommunityFeedRecord[];
	reason: string;
}

export interface CommunityFeedUnmatched {
	card: CreditCard;
	expectedExternalId?: string;
	reason: string;
}

export interface CommunityFeedMatchReport {
	totalActiveCards: number;
	matched: CommunityFeedMatch[];
	ambiguous: CommunityFeedAmbiguousMatch[];
	unmatched: CommunityFeedUnmatched[];
	duplicateFeedIds: string[];
}

export function stripHtmlToText(html: string): string {
	return html
		.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
		.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/gi, ' ')
		.replace(/&amp;/gi, '&')
		.replace(/&quot;/gi, '"')
		.replace(/&#39;|&apos;/gi, "'")
		.replace(/\s+/g, ' ')
		.trim();
}

const CATALOG_TO_FEED_ISSUERS: Record<string, string[]> = {
	amex: ['AMERICAN_EXPRESS'],
	bofa: ['BANK_OF_AMERICA'],
	'capital-one': ['CAPITAL_ONE'],
	chase: ['CHASE'],
	citi: ['CITI'],
	discover: ['DISCOVER'],
	'us-bank': ['US_BANK'],
	'wells-fargo': ['WELLS_FARGO'],
	barclays: ['BARCLAYS'],
	bilt: ['WELLS_FARGO', 'BILT']
};

const ISSUER_PHRASES_BY_ID: Record<string, string[]> = {
	amex: ['american express', 'amex'],
	bofa: ['bank of america', 'bofa'],
	'capital-one': ['capital one'],
	chase: ['chase'],
	citi: ['citi', 'citibank'],
	discover: ['discover'],
	'us-bank': ['u.s. bank', 'u s bank', 'us bank'],
	'wells-fargo': ['wells fargo'],
	barclays: ['barclays'],
	apple: ['apple'],
	fidelity: ['fidelity'],
	bilt: ['bilt']
};

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeIssuerToken(rawIssuer: string): string {
	return rawIssuer
		.trim()
		.toUpperCase()
		.replace(/[^A-Z0-9]+/g, '_');
}

/**
 * Normalizes a card name after removing issuer prefixes/suffixes and generic card/network filler words,
 * while preserving meaningful product qualifiers (e.g., `+` -> `plus`, parenthetical co-brands like
 * `schwab` / `morgan stanley`, `preferred`, `reserve`, `flex`, `unlimited`, `miles`, `journey`).
 */
export function normalizeCardNameForIssuerMatch(
	name: string,
	issuerId?: string,
	options?: { stripRewardsSuffix?: boolean }
): string {
	let cleaned = name
		.toLowerCase()
		.replace(/[®™©]/g, '')
		.replace(/\+/g, ' plus ');

	if (issuerId && ISSUER_PHRASES_BY_ID[issuerId]) {
		for (const phrase of ISSUER_PHRASES_BY_ID[issuerId]!) {
			// Avoid stripping "discover" when the product name starts with "Discover it" (so "it" stays distinct)
			if (issuerId === 'discover') {
				cleaned = cleaned.replace(/\bdiscover\b/g, ' ');
			} else {
				const re = new RegExp(`\\b${escapeRegex(phrase)}\\b`, 'gi');
				cleaned = cleaned.replace(re, ' ');
			}
		}
	}

	// Strip generic card/network/preposition noise and catalog-only "(Legacy ...)" annotations
	cleaned = cleaned
		.replace(/\(\s*legacy[^)]*\)/gi, ' ')
		.replace(
			/\b(the|card|credit|visa|signature|infinite|mastercard|world|elite|from|by)\b/g,
			' '
		);

	if (options?.stripRewardsSuffix) {
		cleaned = cleaned.replace(/\b(cash\s+rewards|rewards)\b/g, ' ');
	}

	return cleaned
		.replace(/[^a-z0-9]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

function issuerMatchesCard(card: CreditCard, rawFeedIssuer?: string): boolean {
	if (!rawFeedIssuer) return false;
	const normalizedFeedIssuer = normalizeIssuerToken(rawFeedIssuer);
	const mapped = CATALOG_TO_FEED_ISSUERS[card.issuerId];
	if (mapped && mapped.includes(normalizedFeedIssuer)) {
		return true;
	}
	return normalizeIssuerToken(card.issuerName) === normalizedFeedIssuer;
}

function cardTypeMatchesRecord(card: CreditCard, record: CommunityFeedRecord): boolean {
	if (record.isBusiness === undefined) return true;
	return record.isBusiness === (card.cardType === 'business');
}

export function parseCommunityFeedRecords(payload: unknown[]): CommunityFeedRecord[] {
	const records: CommunityFeedRecord[] = [];
	for (const item of payload) {
		if (!item || typeof item !== 'object') continue;
		const rec = item as Record<string, unknown>;
		const name = typeof rec.name === 'string' ? rec.name.trim() : '';
		if (!name) continue;
		records.push({
			...(typeof rec.cardId === 'string' && rec.cardId.trim().length > 0
				? { cardId: rec.cardId.trim() }
				: {}),
			name,
			...(typeof rec.issuer === 'string' && rec.issuer.trim().length > 0
				? { issuer: rec.issuer.trim() }
				: {}),
			...(typeof rec.isBusiness === 'boolean' ? { isBusiness: rec.isBusiness } : {}),
			...(typeof rec.annualFee === 'number' && Number.isFinite(rec.annualFee)
				? { annualFee: rec.annualFee }
				: {}),
			...(typeof rec.discontinued === 'boolean' ? { discontinued: rec.discontinued } : {})
		});
	}
	return records;
}

/**
 * Matches non-discontinued catalog cards against an external community card feed using:
 * 1. Explicit stable external card IDs (`card.provenance.externalIds.creditCardBonusesApi`),
 * 2. Explicit issuer-aware + business/personal-aware normalized name fallback.
 *
 * Ambiguous matches (duplicate external IDs or >1 fallback candidate) are NEVER guessed;
 * they are excluded from fee comparison and surfaced explicitly alongside unmatched cards.
 */
export function matchCommunityFeedCards(
	cards: CreditCard[],
	feedRecords: CommunityFeedRecord[]
): CommunityFeedMatchReport {
	const byExternalId = new Map<string, CommunityFeedRecord[]>();
	for (const record of feedRecords) {
		if (!record.cardId) continue;
		const list = byExternalId.get(record.cardId) ?? [];
		list.push(record);
		byExternalId.set(record.cardId, list);
	}

	const duplicateFeedIds = [...byExternalId.entries()]
		.filter(([, list]) => list.length > 1)
		.map(([id]) => id)
		.sort();

	const activeCards = cards.filter((c) => c.provenance.status !== 'discontinued');
	const matched: CommunityFeedMatch[] = [];
	const ambiguous: CommunityFeedAmbiguousMatch[] = [];
	const unmatched: CommunityFeedUnmatched[] = [];

	for (const card of activeCards) {
		const expectedExternalId = card.provenance.externalIds?.creditCardBonusesApi;
		let staleExternalId: string | undefined;

		// 1. Stable external ID match
		if (expectedExternalId) {
			const idHits = byExternalId.get(expectedExternalId) ?? [];
			if (idHits.length === 1) {
				matched.push({
					card,
					record: idHits[0]!,
					matchMethod: 'external_id'
				});
				continue;
			}
			if (idHits.length > 1) {
				ambiguous.push({
					card,
					candidates: idHits,
					reason: `Duplicate external cardId "${expectedExternalId}" appeared ${idHits.length} times in feed`
				});
				continue;
			}
			// Mapped external ID was not present in the feed; attempt issuer-aware fallback and flag stale ID
			staleExternalId = expectedExternalId;
		}

		// 2. Issuer-aware & cardType-aware normalized fallback
		const sameIssuerAndType = feedRecords.filter(
			(rec) => issuerMatchesCard(card, rec.issuer) && cardTypeMatchesRecord(card, rec)
		);

		const strictTarget = normalizeCardNameForIssuerMatch(card.name, card.issuerId);
		const strictMatches =
			strictTarget.length > 0
				? sameIssuerAndType.filter(
						(rec) =>
							normalizeCardNameForIssuerMatch(rec.name, card.issuerId) === strictTarget
					)
				: [];

		if (strictMatches.length === 1) {
			matched.push({
				card,
				record: strictMatches[0]!,
				matchMethod: 'issuer_name_fallback',
				...(staleExternalId ? { staleExternalId } : {})
			});
			continue;
		}
		if (strictMatches.length > 1) {
			ambiguous.push({
				card,
				candidates: strictMatches,
				reason: `Multiple feed entries matched issuer "${card.issuerId}" and normalized name "${strictTarget}"`
			});
			continue;
		}

		// Secondary conservative pass: allow optional "Rewards" / "Cash Rewards" suffix difference
		// (e.g., "Capital One Savor Cash Rewards" vs feed "Savor"), ONLY when strictly unique.
		const relaxedTarget = normalizeCardNameForIssuerMatch(card.name, card.issuerId, {
			stripRewardsSuffix: true
		});
		const relaxedMatches =
			relaxedTarget.length > 0 && relaxedTarget !== strictTarget
				? sameIssuerAndType.filter(
						(rec) =>
							normalizeCardNameForIssuerMatch(rec.name, card.issuerId, {
								stripRewardsSuffix: true
							}) === relaxedTarget
					)
				: [];

		if (relaxedMatches.length === 1) {
			matched.push({
				card,
				record: relaxedMatches[0]!,
				matchMethod: 'issuer_name_fallback',
				...(staleExternalId ? { staleExternalId } : {})
			});
			continue;
		}
		if (relaxedMatches.length > 1) {
			ambiguous.push({
				card,
				candidates: relaxedMatches,
				reason: `Multiple feed entries matched issuer "${card.issuerId}" and relaxed name "${relaxedTarget}"`
			});
			continue;
		}

		unmatched.push({
			card,
			...(expectedExternalId ? { expectedExternalId } : {}),
			reason: expectedExternalId
				? `Mapped external cardId "${expectedExternalId}" not found in feed and no unique issuer-aware fallback matched`
				: `No matching feed entry found for issuer "${card.issuerId}" (${card.cardType})`
		});
	}

	return {
		totalActiveCards: activeCards.length,
		matched,
		ambiguous,
		unmatched,
		duplicateFeedIds
	};
}

const KNOWN_ROTATION_TERMS = [
	'grocery stores',
	'supermarkets',
	'restaurants',
	'dining',
	'gas stations',
	'ev charging',
	'amazon',
	'paypal',
	'target',
	'walmart',
	'wholesale clubs',
	'drugstores',
	'pharmacies',
	'home improvement',
	'department stores',
	'streaming',
	'live entertainment',
	'utilities',
	'public transit',
	'fitness',
	'hotels',
	'airlines',
	'travel',
	'mobile wallets',
	'apple pay',
	'digital wallets'
];

function analyzeRotationCalendarHtml(
	source: SourceConfig,
	body: string,
	rotations: RotationalSchedule[],
	referenceDate: string
): AdvisorySignal[] {
	const plain = stripHtmlToText(body);
	if (plain.length < 80) {
		return [
			{
				sourceId: source.id,
				authoritative: source.authoritative,
				targetFile: source.targetFile,
				severity: 'parse_warning',
				summary: `${source.name} returned unexpectedly short content (${plain.length} chars); possible bot wall or JS-only shell.`,
				details: ['Verify manually against official issuer calendar URL.'],
				referenceUrl: source.url
			}
		];
	}

	const lower = plain.toLowerCase();
	const detectedTerms = KNOWN_ROTATION_TERMS.filter((term) => lower.includes(term));
	const schedule = source.scheduleId
		? rotations.find((s) => s.id === source.scheduleId)
		: undefined;
	const nextQuarter = getNextQuarterMetadata(referenceDate);
	const hasPending = schedule?.periods.some((p) => p.status === 'pending_announcement') ?? false;
	const mentionsNextQuarter =
		lower.includes(nextQuarter.id.toLowerCase()) ||
		lower.includes(nextQuarter.label.split(' (')[0]!.toLowerCase());

	if (hasPending || mentionsNextQuarter || detectedTerms.length > 0) {
		return [
			{
				sourceId: source.id,
				authoritative: source.authoritative,
				targetFile: source.targetFile,
				severity: hasPending ? 'action_required' : 'advisory',
				summary: hasPending
					? `${source.name} content changed while a pending quarter awaits verification.`
					: `${source.name} content changed; review official categories for updates.`,
				details: [
					detectedTerms.length > 0
						? `Detected category keywords on page: ${detectedTerms.slice(0, 10).join(', ')}`
						: 'No standard category keywords matched; inspect page directly.',
					'Curated MCC exclusions and verifiedAt dates are never auto-overwritten without human review.'
				],
				referenceUrl: source.url
			}
		];
	}

	return [];
}

function analyzeUsBankCashPlusHtml(
	source: SourceConfig,
	body: string,
	cards: CreditCard[]
): AdvisorySignal[] {
	const plain = stripHtmlToText(body);
	if (plain.length < 80) {
		return [
			{
				sourceId: source.id,
				authoritative: source.authoritative,
				targetFile: source.targetFile,
				severity: 'parse_warning',
				summary: `${source.name} returned unexpectedly short content (${plain.length} chars).`,
				details: ['Inspect U.S. Bank Cash+ official merchant categories page manually.'],
				referenceUrl: source.url
			}
		];
	}

	const cashPlus = cards.find((c) => c.id === 'us-bank-cash-plus');
	const lower = plain.toLowerCase();
	const expectedKeywords = [
		'home utilities',
		'fast food',
		'cell phone',
		'tv, internet',
		'department stores',
		'furniture stores',
		'movie theaters',
		'electronic stores',
		'sporting goods',
		'select clothing',
		'ground transportation',
		'grocery stores',
		'restaurants',
		'gas stations'
	];
	const missingKeywords = expectedKeywords.filter((kw) => !lower.includes(kw));

	return [
		{
			sourceId: source.id,
			authoritative: source.authoritative,
			targetFile: source.targetFile,
			severity: missingKeywords.length >= 4 ? 'action_required' : 'advisory',
			summary: `${source.name} page changed (${cashPlus?.rules.length ?? 0} curated rules tracked).`,
			details: [
				missingKeywords.length > 0
					? `Expected category phrases not seen in static HTML: ${missingKeywords.join(', ')}`
					: 'All expected Cash+ category headings detected on page.',
				'Review against official U.S. Bank merchant guide before editing curated allowlists/exclusions.'
			],
			referenceUrl: source.url
		}
	];
}

function analyzeCommunityJsonSignal(
	source: SourceConfig,
	body: string,
	cards: CreditCard[]
): AdvisorySignal[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(body) as unknown;
	} catch {
		return [
			{
				sourceId: source.id,
				authoritative: false,
				targetFile: source.targetFile,
				severity: 'parse_warning',
				summary: `${source.name} did not return valid JSON.`,
				details: ['Check secondary feed URL or upstream format change; data/cards/ left untouched.'],
				referenceUrl: source.url
			}
		];
	}

	if (!Array.isArray(parsed)) {
		return [
			{
				sourceId: source.id,
				authoritative: false,
				targetFile: source.targetFile,
				severity: 'parse_warning',
				summary: `${source.name} returned non-array JSON payload.`,
				details: ['Expected an array of card objects; data/cards/ left untouched.'],
				referenceUrl: source.url
			}
		];
	}

	const feedRecords = parseCommunityFeedRecords(parsed);
	const report = matchCommunityFeedCards(cards, feedRecords);
	const byIdCount = report.matched.filter((m) => m.matchMethod === 'external_id').length;
	const byFallbackCount = report.matched.filter(
		(m) => m.matchMethod === 'issuer_name_fallback'
	).length;
	const coverageLine = `Coverage: matched ${report.matched.length}/${report.totalActiveCards} non-discontinued catalog cards (${byIdCount} by external ID, ${byFallbackCount} by issuer-aware fallback), ${report.unmatched.length} unmatched, ${report.ambiguous.length} ambiguous.`;

	const signals: AdvisorySignal[] = [];

	// 1. Annual-fee discrepancies on uniquely matched cards (advisory-only; never auto-applied)
	const feeDiffs: string[] = [];
	const staleIdDetails: string[] = [];
	for (const match of report.matched) {
		if (match.staleExternalId) {
			staleIdDetails.push(
				`${match.card.name} (${match.card.id}): mapped external cardId "${match.staleExternalId}" missing in feed; fell back to "${match.record.name}" (${match.record.cardId ?? 'no-id'})`
			);
		}
		if (
			match.record.annualFee !== undefined &&
			Math.abs(match.record.annualFee - match.card.annualFeeUsd) >= 1
		) {
			const feedDiscNote = match.record.discontinued ? ' [feed marks discontinued]' : '';
			const idRef = match.record.cardId ? ` [feed cardId=${match.record.cardId}]` : '';
			feeDiffs.push(
				`${match.card.name} (${match.card.id}, ${match.matchMethod}${idRef}): catalog $${match.card.annualFeeUsd} vs advisory feed $${match.record.annualFee}${feedDiscNote} — verify at ${match.card.provenance.authoritativeTermsUrl}`
			);
		}
	}

	if (feeDiffs.length > 0) {
		signals.push({
			sourceId: source.id,
			authoritative: false,
			targetFile: source.targetFile,
			severity: 'advisory',
			summary: `Secondary advisory feed flagged ${feeDiffs.length} potential annual-fee difference(s) (never auto-applied).`,
			details: [coverageLine, ...feeDiffs],
			referenceUrl: source.url
		});
	}

	// 2. Ambiguous matches (excluded from fee diffing and surfaced explicitly)
	if (report.ambiguous.length > 0 || report.duplicateFeedIds.length > 0) {
		const ambiguousDetails: string[] = [coverageLine];
		for (const dupId of report.duplicateFeedIds) {
			ambiguousDetails.push(`Duplicate external cardId "${dupId}" appears multiple times in feed.`);
		}
		for (const amb of report.ambiguous) {
			const candidateSummary = amb.candidates
				.map(
					(c) =>
						`"${c.name}" (${c.issuer ?? 'unknown-issuer'}, cardId=${c.cardId ?? 'none'}, isBusiness=${String(c.isBusiness)})`
				)
				.join(', ');
			ambiguousDetails.push(
				`${amb.card.name} (${amb.card.id}): ${amb.reason} — candidates: ${candidateSummary}`
			);
		}
		signals.push({
			sourceId: source.id,
			authoritative: false,
			targetFile: source.targetFile,
			severity: 'parse_warning',
			summary: `Secondary advisory feed had ${report.ambiguous.length} ambiguous card match(es) (excluded from fee diffing; map stable externalIds to disambiguate).`,
			details: ambiguousDetails,
			referenceUrl: source.url
		});
	}

	// 3. Unmatched catalog cards and stale external ID mappings
	if (report.unmatched.length > 0 || staleIdDetails.length > 0) {
		const unmatchedDetails: string[] = [coverageLine, ...staleIdDetails];
		for (const item of report.unmatched) {
			unmatchedDetails.push(`Unmatched: ${item.card.name} (${item.card.id}) — ${item.reason}`);
		}
		const brokenExternalIdCount =
			report.unmatched.filter((u) => Boolean(u.expectedExternalId)).length + staleIdDetails.length;
		signals.push({
			sourceId: source.id,
			authoritative: false,
			targetFile: source.targetFile,
			severity: brokenExternalIdCount > 0 ? 'parse_warning' : 'advisory',
			summary:
				brokenExternalIdCount > 0
					? `Secondary advisory feed had ${report.unmatched.length} unmatched card(s) and ${brokenExternalIdCount} stale/missing external ID mapping(s).`
					: `Secondary advisory feed left ${report.unmatched.length} non-discontinued catalog card(s) unmatched (advisory coverage report).`,
			details: unmatchedDetails,
			referenceUrl: source.url
		});
	}

	return signals;
}

/**
 * Runs the appropriate provenance-safe adapter for a changed source response.
 * Never mutates curated card/MCC rules or fabricates verification metadata.
 */
export function analyzeChangedSource(params: {
	source: SourceConfig;
	body: string;
	cards: CreditCard[];
	rotations: RotationalSchedule[];
	referenceDate: string;
}): AdvisorySignal[] {
	const { source, body, cards, rotations, referenceDate } = params;
	switch (source.adapter) {
		case 'chase-calendar':
		case 'discover-calendar':
			return analyzeRotationCalendarHtml(source, body, rotations, referenceDate);
		case 'usbank-cash-plus':
			return analyzeUsBankCashPlusHtml(source, body, cards);
		case 'community-json-diff':
			return analyzeCommunityJsonSignal(source, body, cards);
		default:
			return [
				{
					sourceId: source.id,
					authoritative: source.authoritative,
					targetFile: source.targetFile,
					severity: 'advisory',
					summary: `Source ${source.name} changed (no specialized parser for adapter "${source.adapter}").`,
					details: ['Review manually against official issuer terms.'],
					referenceUrl: source.url
				}
			];
	}
}
