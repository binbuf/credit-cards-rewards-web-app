import type { Gazetteer, UsStateGazetteerEntry } from '$lib/schemas/index.js';
import type { LocationHint } from './types.js';

/**
 * Common 2-letter English words that collide with US state postal abbreviations.
 * These are only matched as state codes when preceded by a comma, paired with a
 * city in that state, paired with a ZIP in that state, or written in ALL CAPS
 * at the end of a multi-word query.
 */
const AMBIGUOUS_STATE_CODES = new Set([
	'AL',
	'CO',
	'DE',
	'HI',
	'ID',
	'IN',
	'LA',
	'MA',
	'MD',
	'ME',
	'MO',
	'MT',
	'NE',
	'OH',
	'OK',
	'OR',
	'PA'
]);

/**
 * Preferred default state for cities that appear in multiple states when no
 * state/ZIP qualifier is given in the query.
 */
const AMBIGUOUS_CITY_PREFERRED_STATE: Record<string, string> = {
	portland: 'OR',
	'kansas city': 'MO',
	springfield: 'IL',
	columbia: 'SC',
	arlington: 'TX',
	newark: 'NJ',
	charleston: 'SC',
	augusta: 'GA',
	jackson: 'MS',
	bloomington: 'IN',
	rochester: 'NY',
	aurora: 'CO',
	vancouver: 'WA'
};

interface CityEntry {
	cityLower: string;
	cityDisplay: string;
	states: UsStateGazetteerEntry[];
}

export interface GazetteerIndex {
	stateByCode: Map<string, UsStateGazetteerEntry>;
	stateByNameLower: Map<string, UsStateGazetteerEntry>;
	sortedStateNames: Array<[string, UsStateGazetteerEntry]>;
	cityEntries: CityEntry[];
	states: UsStateGazetteerEntry[];
}

export function buildGazetteerIndex(gazetteer: Gazetteer): GazetteerIndex {
	const stateByCode = new Map<string, UsStateGazetteerEntry>();
	const stateByNameLower = new Map<string, UsStateGazetteerEntry>();
	const cityMap = new Map<string, CityEntry>();

	for (const st of gazetteer.states) {
		stateByCode.set(st.code.toUpperCase(), st);
		stateByNameLower.set(st.name.toLowerCase(), st);
		for (const city of st.majorCities) {
			const lower = city.toLowerCase();
			const existing = cityMap.get(lower);
			if (existing) {
				if (!existing.states.some((s) => s.code === st.code)) {
					existing.states.push(st);
				}
			} else {
				cityMap.set(lower, { cityLower: lower, cityDisplay: city, states: [st] });
			}
		}
	}

	// Sort longest first so multi-word names ("San Francisco", "North Carolina") match before shorter substrings
	const cityEntries = [...cityMap.values()].sort(
		(a, b) => b.cityLower.length - a.cityLower.length
	);
	const sortedStateNames = [...stateByNameLower.entries()].sort(
		(a, b) => b[0].length - a[0].length
	);

	return {
		stateByCode,
		stateByNameLower,
		sortedStateNames,
		cityEntries,
		states: gazetteer.states
	};
}

function escapeRegex(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findStateByZip3(
	zip3: number,
	states: UsStateGazetteerEntry[]
): UsStateGazetteerEntry | undefined {
	for (const st of states) {
		for (const [min, max] of st.zip3Ranges) {
			if (zip3 >= min && zip3 <= max) {
				return st;
			}
		}
	}
	return undefined;
}

function cleanStrippedQuery(raw: string): string {
	return raw
		.replace(/(?:\s+(?:in|near|at)|,)\s*$/i, '')
		.replace(/^\s*(?:,|in\s+|near\s+|at\s+)/i, '')
		.replace(/\s*,\s*,/g, ',')
		.replace(/\s+/g, ' ')
		.replace(/^[\s,-]+|[\s,-]+$/g, '')
		.trim();
}

function resolveCityState(
	entry: CityEntry,
	qualifierState?: UsStateGazetteerEntry
): UsStateGazetteerEntry | undefined {
	if (qualifierState && entry.states.some((s) => s.code === qualifierState.code)) {
		return qualifierState;
	}
	const preferredCode = AMBIGUOUS_CITY_PREFERRED_STATE[entry.cityLower];
	if (preferredCode) {
		const found = entry.states.find((s) => s.code === preferredCode);
		if (found) return found;
	}
	return entry.states[0];
}

/**
 * Extracts US location tokens (ZIP, state name/code, major city) strictly from the
 * trailing end of the query cumulatively (right-to-left).
 *
 * This handles combined inputs like "Costco Seattle WA 98101" cleanly while never
 * stripping leading brand/category tokens like "Alaska" in "Alaska Airlines Seattle"
 * or "Mobile" in "mobile plan".
 */
export function extractLocationHint(
	rawQuery: string,
	index: GazetteerIndex
): { locationHint?: LocationHint; strippedQuery: string } {
	const trimmed = rawQuery.trim();
	if (!trimmed) {
		return { strippedQuery: '' };
	}

	let working = trimmed;
	let zipToken: string | undefined;
	let zipState: UsStateGazetteerEntry | undefined;
	let explicitState: UsStateGazetteerEntry | undefined;
	let stateMatchText: string | undefined;
	let stateMatchKind: 'state_name' | 'state_code' | undefined;
	let cityEntry: CityEntry | undefined;

	// Step 1: Strip trailing 5-digit ZIP code (or trailing "zip NNN")
	const trailingZip5 = /(?:^|[\s,])(\d{5})(?:-\d{4})?\s*$/.exec(working);
	const zip5Val = trailingZip5?.[1];
	if (trailingZip5 && zip5Val) {
		const st = findStateByZip3(Number(zip5Val.slice(0, 3)), index.states);
		if (st) {
			zipToken = zip5Val;
			zipState = st;
			working = cleanStrippedQuery(working.slice(0, trailingZip5.index));
		}
	} else {
		const trailingZip3 = /(?:^|[\s,])zip\s+(\d{3})\s*$/i.exec(working);
		const zip3Val = trailingZip3?.[1];
		if (trailingZip3 && zip3Val) {
			const st = findStateByZip3(Number(zip3Val), index.states);
			if (st) {
				zipToken = zip3Val;
				zipState = st;
				working = cleanStrippedQuery(working.slice(0, trailingZip3.index));
			}
		}
	}

	// Step 2: Strip trailing full state name or 2-letter state code
	if (working) {
		for (const [stateLower, st] of index.sortedStateNames) {
			const rx = new RegExp(`(?:^|[\\s,])(${escapeRegex(stateLower)})\\s*$`, 'i');
			const m = rx.exec(working);
			const matchedText = m?.[1];
			if (m && matchedText) {
				explicitState = st;
				stateMatchText = matchedText;
				stateMatchKind = 'state_name';
				working = cleanStrippedQuery(working.slice(0, m.index));
				break;
			}
		}
	}

	if (!explicitState && working) {
		const commaCodeMatch = /,\s*([A-Za-z]{2})\s*$/.exec(working);
		const commaCode = commaCodeMatch?.[1];
		if (commaCodeMatch && commaCode) {
			const codeUpper = commaCode.toUpperCase();
			const st = index.stateByCode.get(codeUpper);
			if (st) {
				explicitState = st;
				stateMatchText = codeUpper;
				stateMatchKind = 'state_code';
				working = cleanStrippedQuery(working.slice(0, commaCodeMatch.index));
			}
		} else {
			const trailingCodeMatch = /(?:^|\s)([A-Za-z]{2})\s*$/.exec(working);
			const rawCode = trailingCodeMatch?.[1];
			if (trailingCodeMatch && rawCode) {
				const codeUpper = rawCode.toUpperCase();
				const st = index.stateByCode.get(codeUpper);
				if (st) {
					const beforeCode = working.slice(0, trailingCodeMatch.index).trim();
					const beforeLower = beforeCode.toLowerCase();
					const precededByMatchingCity = st.majorCities.some((city) =>
						beforeLower.endsWith(city.toLowerCase())
					);
					const matchesZipState = zipState?.code === st.code;
					const isAllCaps = rawCode === codeUpper;
					const isNonAmbiguous = !AMBIGUOUS_STATE_CODES.has(codeUpper);
					const hasPriorTokens = beforeCode.length > 0;
					if (
						precededByMatchingCity ||
						matchesZipState ||
						(hasPriorTokens && (isNonAmbiguous || isAllCaps))
					) {
						explicitState = st;
						stateMatchText = codeUpper;
						stateMatchKind = 'state_code';
						working = cleanStrippedQuery(beforeCode);
					}
				}
			}
		}
	}

	// Step 3: Strip trailing major US city
	if (working) {
		for (const entry of index.cityEntries) {
			const rx = new RegExp(`(?:^|[\\s,])(${escapeRegex(entry.cityLower)})\\s*$`, 'i');
			const m = rx.exec(working);
			if (m) {
				cityEntry = entry;
				working = cleanStrippedQuery(working.slice(0, m.index));
				break;
			}
		}
	}

	// Assemble combined locationHint from whichever components matched
	const qualifierState = explicitState ?? zipState;
	if (cityEntry) {
		const resolvedState = resolveCityState(cityEntry, qualifierState);
		if (resolvedState) {
			const parts: string[] = [cityEntry.cityDisplay];
			if (stateMatchText) {
				parts.push(resolvedState.code);
			}
			let matchedToken = parts.join(', ');
			if (zipToken) {
				matchedToken = `${matchedToken} ${zipToken}`;
			}
			return {
				locationHint: {
					stateCode: resolvedState.code,
					stateName: resolvedState.name,
					matchedToken,
					matchType: 'city'
				},
				strippedQuery: working
			};
		}
	}

	if (explicitState && stateMatchText) {
		const matchedToken = zipToken ? `${stateMatchText} ${zipToken}` : stateMatchText;
		return {
			locationHint: {
				stateCode: explicitState.code,
				stateName: explicitState.name,
				matchedToken,
				matchType: stateMatchKind ?? 'state_name'
			},
			strippedQuery: working
		};
	}

	if (zipState && zipToken) {
		return {
			locationHint: {
				stateCode: zipState.code,
				stateName: zipState.name,
				matchedToken: zipToken,
				matchType: 'zip'
			},
			strippedQuery: working
		};
	}

	return { strippedQuery: trimmed };
}
