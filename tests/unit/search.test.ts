import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildStaticCatalog } from '../../scripts/build-catalog.js';
import {
	createOfflineSearchEngine,
	type OfflineSearchEngine
} from '../../src/lib/search/index.js';
import {
	CompiledCatalogSchema,
	GazetteerSchema
} from '../../src/lib/schemas/index.js';

let tempOutDir = '';
let searchEngine: OfflineSearchEngine;

beforeAll(() => {
	tempOutDir = mkdtempSync(join(tmpdir(), 'cardwise-search-test-'));
	const manifest = buildStaticCatalog({ outDir: tempOutDir });
	const catalog = CompiledCatalogSchema.parse(
		JSON.parse(readFileSync(join(tempOutDir, manifest.artifacts.catalog.file), 'utf-8'))
	);
	const searchIndexJson = readFileSync(
		join(tempOutDir, manifest.artifacts.searchIndex.file),
		'utf-8'
	);
	const gazetteer = GazetteerSchema.parse(
		JSON.parse(readFileSync(join(tempOutDir, manifest.artifacts.gazetteer.file), 'utf-8'))
	);

	searchEngine = createOfflineSearchEngine({
		catalog,
		searchIndexJson,
		gazetteer
	});
});

afterAll(() => {
	if (tempOutDir) {
		rmSync(tempOutDir, { recursive: true, force: true });
	}
});

describe('Layers 1–2 Offline Search Engine', () => {
	describe('Layer 1: Bundled categories, MCCs & curated merchants', () => {
		it('resolves direct categories and aliases with curated confidence', () => {
			const groceries = searchEngine.search('supermarket');
			expect(groceries.hasCuratedMatch).toBe(true);
			expect(groceries.primaryResult?.confidence).toBe('curated');
			expect(groceries.primaryResult?.categoryId).toBe('groceries.supermarkets');

			const ev = searchEngine.search('ev charging');
			expect(ev.primaryResult?.confidence).toBe('curated');
			expect(ev.primaryResult?.categoryId).toBe('gas.ev_charging');
		});

		it('resolves exact 4-digit MCC codes directly to curated categories', () => {
			const mccGrocery = searchEngine.search('5411');
			expect(mccGrocery.primaryResult?.confidence).toBe('curated');
			expect(mccGrocery.primaryResult?.matchedMcc).toBe('5411');
			expect(mccGrocery.primaryResult?.categoryId).toMatch(/^groceries/);

			const mccWarehouse = searchEngine.search('5300');
			expect(mccWarehouse.primaryResult?.confidence).toBe('curated');
			expect(mccWarehouse.primaryResult?.categoryId).toBe('groceries.warehouse_clubs');
			expect(mccWarehouse.locationHint).toBeUndefined();
		});

		it('resolves curated US chains including fuzzy typos', () => {
			const tj = searchEngine.search("Trader Joe's");
			expect(tj.primaryResult?.confidence).toBe('curated');
			expect(tj.primaryResult?.kind).toBe('merchant');
			expect(tj.primaryResult?.merchant?.id).toBe('trader-joes');
			expect(tj.primaryResult?.categoryId).toBe('groceries.supermarkets');

			const typo = searchEngine.search('Chiplote');
			expect(typo.primaryResult?.confidence).toBe('curated');
			expect(typo.primaryResult?.merchant?.id).toBe('chipotle');
		});

		it('preserves curated brands whose names include US states or cities', () => {
			const alaska = searchEngine.search('Alaska Airlines');
			expect(alaska.primaryResult?.confidence).toBe('curated');
			expect(alaska.primaryResult?.merchant?.id).toBe('alaska-airlines');
			expect(alaska.locationHint).toBeUndefined();

			const texasRoadhouse = searchEngine.search('Texas Roadhouse');
			expect(texasRoadhouse.primaryResult?.confidence).toBe('curated');
			expect(texasRoadhouse.primaryResult?.merchant?.id).toBe('texas-roadhouse');
			expect(texasRoadhouse.locationHint).toBeUndefined();
		});

		it('combines curated merchant lookup with local US gazetteer location hints', () => {
			const costcoAustin = searchEngine.search('Costco Austin TX');
			expect(costcoAustin.primaryResult?.confidence).toBe('curated');
			expect(costcoAustin.primaryResult?.merchant?.id).toBe('costco');
			expect(costcoAustin.locationHint?.stateCode).toBe('TX');
			expect(costcoAustin.locationHint?.stateName).toBe('Texas');

			const costcoGas = searchEngine.search('Costco Gas');
			expect(costcoGas.primaryResult?.confidence).toBe('curated');
			expect(costcoGas.primaryResult?.merchant?.id).toBe('costco-gas');
			expect(costcoGas.primaryResult?.categoryId).toBe('gas.stations');

			const coffeeInAustin = searchEngine.search('Local Coffee Shop in Austin TX');
			expect(coffeeInAustin.primaryResult?.confidence).toBe('inferred');
			expect(coffeeInAustin.primaryResult?.categoryId).toBe('dining.cafes');
			expect(coffeeInAustin.primaryResult?.label).toBe('Local Coffee Shop');
			expect(coffeeInAustin.locationHint?.stateCode).toBe('TX');
		});
	});

	describe('Layer 2: Local keyword inference & US gazetteer', () => {
		it('classifies unlisted local businesses as inferred with location hint without false curated hits', () => {
			const joesPizza = searchEngine.search("Joe's Pizza Austin");
			expect(joesPizza.hasCuratedMatch).toBe(false);
			expect(joesPizza.primaryResult?.confidence).toBe('inferred');
			expect(joesPizza.primaryResult?.categoryId).toBe('dining.restaurants');
			expect(joesPizza.primaryResult?.label).toBe("Joe's Pizza");
			expect(joesPizza.locationHint?.stateCode).toBe('TX');

			const tartine = searchEngine.search('Tartine Bakery San Francisco');
			expect(tartine.primaryResult?.confidence).toBe('inferred');
			expect(tartine.primaryResult?.categoryId).toBe('dining.cafes');
			expect(tartine.primaryResult?.label).toBe('Tartine Bakery');
			expect(tartine.locationHint?.stateCode).toBe('CA');
			expect(tartine.locationHint?.stateName).toBe('California');
		});

		it('recognizes 5-digit US ZIP codes locally and maps them to the right state', () => {
			const sfPharmacy = searchEngine.search('Oak St Pharmacy 94107');
			expect(sfPharmacy.primaryResult?.confidence).toBe('inferred');
			expect(sfPharmacy.primaryResult?.categoryId).toBe('health.drugstores');
			expect(sfPharmacy.locationHint?.stateCode).toBe('CA');
			expect(sfPharmacy.locationHint?.matchType).toBe('zip');

			const cambridgeDental = searchEngine.search('Main St Dental 02138');
			expect(cambridgeDental.primaryResult?.confidence).toBe('inferred');
			expect(cambridgeDental.primaryResult?.categoryId).toBe('health.medical');
			expect(cambridgeDental.locationHint?.stateCode).toBe('MA');
		});

		it('respects keyword exclusion patterns and word boundaries', () => {
			// "Juice Bar" must match dining.cafes (NOT dining.bars)
			const juiceBar = searchEngine.search('Sunset Juice Bar');
			expect(juiceBar.primaryResult?.confidence).toBe('inferred');
			expect(juiceBar.primaryResult?.categoryId).toBe('dining.cafes');

			// "Dinner" must NOT match "inn" (travel.hotels)
			const dinnerSupply = searchEngine.search('Dinnerware Studio LLC');
			expect(dinnerSupply.primaryResult?.confidence).toBe('unknown');
			expect(dinnerSupply.primaryResult?.categoryId).toBe('other.general');
		});

		it('avoids false positives on ambiguous 2-letter words while handling explicit state codes', () => {
			const noOregon = searchEngine.search('tacos or burritos');
			expect(noOregon.locationHint).toBeUndefined();
			expect(noOregon.primaryResult?.confidence).toBe('inferred');

			const portlandMaine = searchEngine.search('Harbor Bakery Portland, ME');
			expect(portlandMaine.locationHint?.stateCode).toBe('ME');
			expect(portlandMaine.primaryResult?.confidence).toBe('inferred');
			expect(portlandMaine.primaryResult?.categoryId).toBe('dining.cafes');

			const portlandDefault = searchEngine.search('Harbor Bakery Portland');
			expect(portlandDefault.locationHint?.stateCode).toBe('OR');
		});
	});

	describe('Unknown fallback & manual category override', () => {
		it('falls back safely to other.general with unknown confidence for unrecognized queries', () => {
			const unknown = searchEngine.search('Acme Corp');
			expect(unknown.hasCuratedMatch).toBe(false);
			expect(unknown.primaryResult?.confidence).toBe('unknown');
			expect(unknown.primaryResult?.categoryId).toBe('other.general');
			expect(unknown.primaryResult?.label).toBe('Acme Corp');
		});

		it('creates a curated manual override when the user picks a category explicitly', () => {
			const manual = searchEngine.createManualCategorySelection('dining.restaurants', {
				label: 'Acme Corp'
			});
			expect(manual).toBeDefined();
			expect(manual?.confidence).toBe('curated');
			expect(manual?.categoryId).toBe('dining.restaurants');
			expect(manual?.label).toBe('Acme Corp');
		});
	});
});
