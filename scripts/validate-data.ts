import { resolve } from 'node:path';
import { loadRawCatalog } from './lib/load-raw-data.js';

const dataDir = resolve(process.cwd(), 'data');
const { data, issues } = loadRawCatalog(dataDir);

const errors = issues.filter((i) => i.severity === 'error');
const warnings = issues.filter((i) => i.severity === 'warning');

for (const w of warnings) {
	console.warn(`[WARN] (${w.scope}) ${w.message}`);
}
for (const e of errors) {
	console.error(`[ERROR] (${e.scope}) ${e.message}`);
}

if (errors.length > 0 || !data) {
	console.error(`\nData validation failed with ${errors.length} error(s).`);
	process.exit(1);
}

console.log(
	`Data validation passed: ${data.cards.length} cards, ${data.categories.length} categories, ` +
		`${data.merchants.length} merchants, ${data.currencies.length} currencies, ` +
		`${data.rotations.length} rotation schedules, ${data.keywordRules.length} keyword rules, ` +
		`${data.gazetteerStates.length} US gazetteer regions.`
);
