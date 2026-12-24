import type { Gazetteer, UsStateGazetteerEntry } from '$lib/schemas/index.js';
import type { LocationHint } from './types.js';

/**
 * Common 2-letter English words that collide with US state postal abbreviations.
 * These are only matched as state codes when preceded by a comma, paired with a
 * city in that state, or written in ALL CAPS at the end of a multi-word query.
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
 * state qualifier is given in the query.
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

	// Sort longest city names first so "San Francisco" / "Washington DC" / "Kansas City" match before shorter substrings
	const cityEntries = [...cityMap.values()].sort(
		(a, b) => b.cityLower.length - a.cityLower.length
	);

	return {
		stateByCode,
		stateByNameLower,
		cityEntries,
		states: gazetteer.states
	};
}

function escapeRegex(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findStateByZip3(zip3: number, states: UsStateGazetteerEntry[]): UsStateGazetteerEntry | undefined {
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
	explicitState?: UsStateGazetteerEntry
): UsStateGazetteerEntry | undefined {
	if (explicitState && entry.states.some((s) => s.code === explicitState.code)) {
		return explicitState;
	}
	const preferredCode = AMBIGUOUS_CITY_PREFERRED_STATE[entry.cityLower];
	if (preferredCode) {
		const found = entry.states.find((s) => s.code === preferredCode);
		if (found) return found;
	}
	return entry.states[0];
}

export function extractLocationHint(
	rawQuery: string,
	index: GazetteerIndex
): { locationHint?: LocationHint; strippedQuery: string } {
	const trimmed = rawQuery.trim();
	if (!trimmed) {
		return { strippedQuery: '' };
	}

	// 1. Check 5-digit US ZIP code (or explicit "zip NNN")
	const zip5Match = /(?:^|[\s,])(\d{5})(?:-\d{4})?(?=$|[\s,])/.exec(trimmed);
	const zip5 = zip5Match?.[1];
	if (zip5Match && zip5) {
		const zip3 = Number(zip5.slice(0, 3));
		const state = findStateByZip3(zip3, index.states);
		if (state) {
			const stripped = cleanStrippedQuery(
				trimmed.slice(0, zip5Match.index) + ' ' + trimmed.slice(zip5Match.index + zip5Match[0].length)
			);
			return {
				locationHint: {
					stateCode: state.code,
					stateName: state.name,
					matchedToken: zip5,
					matchType: 'zip'
				},
				strippedQuery: stripped
			};
		}
	}

	const zip3Explicit = /\bzip\s+(\d{3})\b/i.exec(trimmed);
	const zip3Token = zip3Explicit?.[1];
	if (zip3Explicit && zip3Token) {
		const zip3 = Number(zip3Token);
		const state = findStateByZip3(zip3, index.states);
		if (state) {
			const stripped = cleanStrippedQuery(
				trimmed.slice(0, zip3Explicit.index) +
					' ' +
					trimmed.slice(zip3Explicit.index + zip3Explicit[0].length)
			);
			return {
				locationHint: {
					stateCode: state.code,
					stateName: state.name,
					matchedToken: zip3Token,
					matchType: 'zip'
				},
				strippedQuery: stripped
			};
		}
	}

	// 2. Check trailing or comma-delimited state code or full state name
	let explicitState: UsStateGazetteerEntry | undefined;
	let stateMatchText = '';
	let workingQuery = trimmed;

	// Check full state names (longest first)
	const sortedStateNames = [...index.stateByNameLower.entries()].sort(
		(a, b) => b[0].length - a[0].length
	);
	for (const [stateLower, st] of sortedStateNames) {
		const rx = new RegExp(`(?:^|[\\s,])(${escapeRegex(stateLower)})(?=$|[\\s,])`, 'i');
		const m = rx.exec(workingQuery);
		const matchedStateText = m?.[1];
		if (m && matchedStateText) {
			explicitState = st;
			stateMatchText = matchedStateText;
			workingQuery = cleanStrippedQuery(
				workingQuery.slice(0, m.index) + ' ' + workingQuery.slice(m.index + m[0].length)
			);
			break;
		}
	}

	// Check 2-letter state code at end or after comma (only if no full state name matched yet)
	if (!explicitState) {
		const commaCodeMatch = /,\s*([A-Za-z]{2})\s*$/.exec(workingQuery);
		const commaCode = commaCodeMatch?.[1];
		if (commaCodeMatch && commaCode) {
			const codeUpper = commaCode.toUpperCase();
			const st = index.stateByCode.get(codeUpper);
			if (st) {
				explicitState = st;
				stateMatchText = codeUpper;
				workingQuery = cleanStrippedQuery(workingQuery.slice(0, commaCodeMatch.index));
			}
		} else {
			// Trailing 2-letter code without comma, e.g. "Joe's Pizza Austin TX" or "Bakery CA"
			const trailingCodeMatch = /\s+([A-Za-z]{2})$/.exec(workingQuery);
			const rawCode = trailingCodeMatch?.[1];
			if (trailingCodeMatch && rawCode) {
				const codeUpper = rawCode.toUpperCase();
				const st = index.stateByCode.get(codeUpper);
				if (st) {
					const beforeCode = workingQuery.slice(0, trailingCodeMatch.index).trim();
					const beforeLower = beforeCode.toLowerCase();
					const precededByMatchingCity = st.majorCities.some((city) =>
						beforeLower.endsWith(city.toLowerCase())
					);
					const isAllCaps = rawCode === codeUpper;
					const isNonAmbiguous = !AMBIGUOUS_STATE_CODES.has(codeUpper);
					if (precededByMatchingCity || isNonAmbiguous || isAllCaps) {
						explicitState = st;
						stateMatchText = codeUpper;
						workingQuery = cleanStrippedQuery(beforeCode);
					}
				}
			}
		}
	}

	// 3. Check major US cities against remaining workingQuery
	for (const entry of index.cityEntries) {
		const rx = new RegExp(`(?:^|[\\s,])(${escapeRegex(entry.cityLower)})(?=$|[\\s,])`, 'i');
		const m = rx.exec(workingQuery);
		if (m) {
			const resolvedState = resolveCityState(entry, explicitState);
			if (!resolvedState) continue;
			const matchedToken = stateMatchText
				? `${entry.cityDisplay}, ${resolvedState.code}`
				: entry.cityDisplay;
			const stripped = cleanStrippedQuery(
				workingQuery.slice(0, m.index) + ' ' + workingQuery.slice(m.index + m[0].length)
			);
			return {
				locationHint: {
					stateCode: resolvedState.code,
					stateName: resolvedState.name,
					matchedToken,
					matchType: 'city'
				},
				strippedQuery: stripped
			};
		}
	}

	// 4. If only state matched (no major city found), return state hint
	if (explicitState) {
		return {
			locationHint: {
				stateCode: explicitState.code,
				stateName: explicitState.name,
				matchedToken: stateMatchText,
				matchType: stateMatchText.length === 2 ? 'state_code' : 'state_name'
			},
			strippedQuery: workingQuery
		};
	}

	return { strippedQuery: trimmed };
}
