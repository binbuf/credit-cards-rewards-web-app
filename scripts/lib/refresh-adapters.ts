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

function normalizeCardNameForMatch(name: string): string {
	return name
		.toLowerCase()
		.replace(/[®™©]/g, '')
		.replace(/\b(the|card|credit|visa|signature|infinite|mastercard|world|elite|from|by)\b/g, ' ')
		.replace(/[^a-z0-9]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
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

	const byNormalizedName = new Map<string, { name: string; annualFee?: number }>();
	for (const item of parsed) {
		if (!item || typeof item !== 'object') continue;
		const rec = item as Record<string, unknown>;
		const rawName = typeof rec.name === 'string' ? rec.name : null;
		if (!rawName) continue;
		const annualFee =
			typeof rec.annualFee === 'number' && Number.isFinite(rec.annualFee)
				? rec.annualFee
				: undefined;
		byNormalizedName.set(normalizeCardNameForMatch(rawName), { name: rawName, annualFee });
	}

	const feeDiffs: string[] = [];
	for (const card of cards) {
		if (card.provenance.status === 'discontinued') continue;
		const key = normalizeCardNameForMatch(card.name);
		const external = byNormalizedName.get(key);
		if (
			external &&
			external.annualFee !== undefined &&
			Math.abs(external.annualFee - card.annualFeeUsd) >= 1
		) {
			feeDiffs.push(
				`${card.name} (${card.id}): catalog $${card.annualFeeUsd} vs advisory feed $${external.annualFee} — verify at ${card.provenance.authoritativeTermsUrl}`
			);
		}
	}

	if (feeDiffs.length === 0) {
		return [];
	}

	return [
		{
			sourceId: source.id,
			authoritative: false,
			targetFile: source.targetFile,
			severity: 'advisory',
			summary: `Secondary advisory feed flagged ${feeDiffs.length} potential annual-fee difference(s) (never auto-applied).`,
			details: feeDiffs,
			referenceUrl: source.url
		}
	];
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
