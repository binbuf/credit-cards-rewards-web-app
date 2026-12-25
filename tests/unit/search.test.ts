import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildStaticCatalog } from '../../scripts/build-catalog.js';
import {
	buildCatalogIndexes,
	createDefaultEvaluationContext,
	evaluateCatalog,
	type CatalogIndexes
} from '../../src/lib/engine/index.js';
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
let catalogIndexes: CatalogIndexes;

beforeAll(() => {
	tempOutDir = mkdtempSync(join(tmpdir(), 'cardwise-search-test-'));
	const manifest = buildStaticCatalog({ outDir: tempOutDir });
	const catalog = CompiledCatalogSchema.parse(
		JSON.parse(readFileSync(join(tempOutDir, manifest.artifacts.catalog.file), 'utf-8'))
	);
	catalogIndexes = buildCatalogIndexes(catalog);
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
		it('offers every category by name and resolves merchant codes to the right spending type', () => {
			for (const category of catalogIndexes.categoryById.values()) {
				const ids = searchEngine.search(category.name, { limit: 8 }).results.map((r) => r.id);
				expect(ids, category.name).toContain('cat:' + category.id);
			}
			for (const q of ['7832', 'movies', 'cinema', 'AMC', 'Regal Cinemas']) {
				expect(searchEngine.search(q).primaryResult?.categoryId, q).toBe('entertainment.movies');
			}
			for (const q of ['7933', 'bowling', 'Joe’s Bowling Alley', 'billiards']) {
				expect(searchEngine.search(q).primaryResult?.categoryId, q).toBe('entertainment.bowling');
			}
			for (const q of ['7996', 'Disneyland', 'Universal Studios', 'theme park']) {
				expect(searchEngine.search(q).primaryResult?.categoryId, q).toBe('entertainment.parks');
			}
			for (const q of ['7991', 'museum', 'zoo']) {
				expect(searchEngine.search(q).primaryResult?.categoryId, q).toBe('entertainment.attractions');
			}
			for (const q of ['arcade', 'mini golf', 'Topgolf']) {
				expect(searchEngine.search(q).primaryResult?.categoryId, q).toBe('entertainment.recreation');
			}
			for (const q of ['5712', 'furniture', 'IKEA', 'Ashley Furniture']) {
				expect(searchEngine.search(q).primaryResult?.categoryId, q).toBe('shopping.furniture');
			}
		});

		it('puts both dining formats before brands only for generic searches', () => {
			const sit = 'cat:dining.restaurants';
			const quick = 'cat:dining.fast_food';
			for (const q of ['pizza', 'pizza place', 'pizza Austin TX', 'sandwich shop', 'sandwich', 'burger', 'to-go restaurant']) {
				const expected = q.startsWith('pizza') ? [sit, quick] : [quick, sit];
				const response = searchEngine.search(q, { limit: 8 });
				const ids = response.results.map((r) => r.id);
				expect(ids.slice(0, 2), q).toEqual(expected);
				expect(response.primaryResult?.id).toBe(expected[0]);
				expect(response.suggestedSubcategories?.map((r) => r.id)).toEqual(expected);
				expect(new Set(ids).size).toBe(ids.length);
				expect(searchEngine.search(q, { limit: 1 }).results).toHaveLength(1);
			}
			expect(searchEngine.search('pizza').results.some((r) => r.id === 'mer:pizza-hut')).toBe(true);
			expect(searchEngine.search('Pizza Hut').primaryResult?.id).toBe('mer:pizza-hut');
			expect(searchEngine.search("Joe's Pizza").primaryResult?.kind).toBe('inferred');
			expect(searchEngine.search('frozen pizza').primaryResult?.kind).toBe('unknown');
		});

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

		it('handles combined city/state/ZIP, preserves brand names & exact aliases, and surfaces subcategories for broad queries', () => {
			// 1. "Costco Seattle WA 98101" -> curated Costco + WA location hint + Visa-only in-store ranking
			const costcoSeattle = searchEngine.search('Costco Seattle WA 98101');
			expect(costcoSeattle.primaryResult?.confidence).toBe('curated');
			expect(costcoSeattle.primaryResult?.merchant?.id).toBe('costco');
			expect(costcoSeattle.locationHint?.stateCode).toBe('WA');
			expect(costcoSeattle.locationHint?.matchedToken).toBe('Seattle, WA 98101');

			const costcoEval = evaluateCatalog(
				catalogIndexes,
				createDefaultEvaluationContext({
					categoryId: costcoSeattle.primaryResult!.categoryId,
					merchant: costcoSeattle.primaryResult!.merchant,
					channel: 'in_store',
					referenceDate: '2026-12-24'
				})
			);
			expect(costcoEval.bestPick?.card.network).toBe('visa');
			expect(
				costcoEval.evaluations.find((e) => e.card.id === 'citi-double-cash')?.eligible
			).toBe(false);

			// 2. "Alaska Airlines Seattle" -> Alaska Airlines (NOT Hawaiian Airlines!) + WA hint
			const alaskaSeattle = searchEngine.search('Alaska Airlines Seattle');
			expect(alaskaSeattle.primaryResult?.confidence).toBe('curated');
			expect(alaskaSeattle.primaryResult?.merchant?.id).toBe('alaska-airlines');
			expect(alaskaSeattle.locationHint?.stateCode).toBe('WA');

			// 3. Specific bill aliases resolve directly and NEVER misroute to Home Utilities
			const mobilePlan = searchEngine.search('mobile plan');
			expect(mobilePlan.primaryResult?.confidence).toBe('curated');
			expect(mobilePlan.primaryResult?.categoryId).toBe('bills.telecom.phone');
			expect(mobilePlan.locationHint).toBeUndefined();

			const phoneBill = searchEngine.search('phone bill');
			expect(phoneBill.primaryResult?.confidence).toBe('curated');
			expect(phoneBill.primaryResult?.categoryId).toBe('bills.telecom.phone');

			const internetBill = searchEngine.search('internet bill');
			expect(internetBill.primaryResult?.confidence).toBe('curated');
			expect(internetBill.primaryResult?.categoryId).toBe('bills.telecom.internet');

			const insurance = searchEngine.search('insurance');
			expect(insurance.primaryResult?.confidence).toBe('curated');
			expect(insurance.primaryResult?.categoryId).toBe('other.general');

			// Ensure Cash+ with Utilities selected does NOT earn 5% on insurance, phone bill, or internet bill
			for (const q of ['insurance', 'phone bill', 'internet bill']) {
				const res = searchEngine.search(q);
				const evalRes = evaluateCatalog(
					catalogIndexes,
					createDefaultEvaluationContext({
						categoryId: res.primaryResult!.categoryId,
						chosenCategoriesByCard: { 'us-bank-cash-plus': ['bills.utilities'] },
						referenceDate: '2026-12-24'
					})
				);
				const cashPlusEval = evalRes.evaluations.find((e) => e.card.id === 'us-bank-cash-plus');
				expect(cashPlusEval?.effectiveReturnPct).toBe(1);
			}

			// Genuinely broad "bills" query stays broad (does NOT auto-promote Home Utilities) and offers specific subcategories
			const billsBroad = searchEngine.search('bills');
			expect(billsBroad.primaryResult?.categoryId).toBe('bills');
			const billSubIds = (billsBroad.suggestedSubcategories ?? []).map((s) => s.categoryId);
			expect(billSubIds).toEqual(
				expect.arrayContaining([
					'bills.utilities',
					'bills.telecom.phone',
					'bills.telecom.internet',
					'bills.rent'
				])
			);

			// 4. "groceries" -> resolves to groceries.supermarkets (6% BCP best pick) + offers specific subcategories
			const groceries = searchEngine.search('groceries');
			expect(groceries.primaryResult?.confidence).toBe('curated');
			expect(groceries.primaryResult?.categoryId).toBe('groceries.supermarkets');
			const grocerySubIds = (groceries.suggestedSubcategories ?? []).map((s) => s.categoryId);
			expect(grocerySubIds).toContain('groceries.supermarkets');
			expect(grocerySubIds).toContain('groceries.online');
			expect(grocerySubIds).toContain('groceries.warehouse_clubs');

			const groceriesEval = evaluateCatalog(
				catalogIndexes,
				createDefaultEvaluationContext({
					categoryId: groceries.primaryResult!.categoryId,
					valuationMode: 'cash',
					referenceDate: '2026-12-24'
				})
			);
			expect(groceriesEval.bestPick?.card.id).toBe('amex-blue-cash-preferred');
			expect(groceriesEval.bestPick?.effectiveReturnPct).toBe(6);

			// 5. Broad parent searches like "entertainment" and "travel" keep broad primary while offering specific subcategories
			const entertainment = searchEngine.search('entertainment');
			expect(entertainment.primaryResult?.categoryId).toBe('entertainment');
			const entSubIds = (entertainment.suggestedSubcategories ?? []).map((s) => s.categoryId);
			expect(entSubIds).toEqual(
				expect.arrayContaining(['entertainment.live', 'entertainment.streaming', 'entertainment.fitness'])
			);

			const movies = searchEngine.search('movies');
			expect(movies.primaryResult?.categoryId).toBe('entertainment.movies');

			const travel = searchEngine.search('travel');
			const travelSubIds = (travel.suggestedSubcategories ?? []).map((s) => s.categoryId);
			expect(travelSubIds).toEqual(
				expect.arrayContaining(['travel.flights', 'travel.hotels', 'travel.car_rental'])
			);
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

	describe('Phase 5: Regional US chains, expanded Layer 2 inference & opt-in local saved merchants', () => {
		it('resolves regional chains like Smith’s, Woodman’s, Kwik Trip, FasTrak, and US Mobile as curated', () => {
			const smiths = searchEngine.search("Smith's");
			expect(smiths.primaryResult?.confidence).toBe('curated');
			expect(smiths.primaryResult?.merchant?.id).toBe('smiths-food-and-drug');
			expect(smiths.primaryResult?.categoryId).toBe('groceries.supermarkets');

			const woodmans = searchEngine.search("Woodman's");
			expect(woodmans.primaryResult?.merchant?.id).toBe('woodmans-markets');
			expect(woodmans.primaryResult?.merchant?.acceptedNetworks.in_store).toEqual(['discover']);

			const winco = searchEngine.search('WinCo');
			expect(winco.primaryResult?.merchant?.id).toBe('winco-foods');
			expect(winco.primaryResult?.merchant?.acceptedNetworks.in_store).toEqual([]);

			const kwikTrip = searchEngine.search('Kwik Trip');
			expect(kwikTrip.primaryResult?.merchant?.id).toBe('kwik-trip');
			expect(kwikTrip.primaryResult?.categoryId).toBe('gas.stations');

			const fastrak = searchEngine.search('FasTrak');
			expect(fastrak.primaryResult?.merchant?.id).toBe('fastrak');
			expect(fastrak.primaryResult?.categoryId).toBe('travel.transit');

			const usMobile = searchEngine.search('US Mobile');
			expect(usMobile.primaryResult?.merchant?.id).toBe('us-mobile');
			expect(usMobile.primaryResult?.categoryId).toBe('bills.telecom.phone');
		});

		it('infers expanded local business categories cleanly and separates specialty food shops from US Supermarkets', () => {
			// Specialty food shops, natural food stores & small corner stores/bodegas must classify as groceries.specialty, NOT groceries.supermarkets!
			for (const query of [
				"Joe's Cheese Shop",
				"Joe's Bodega",
				"Joe's Natural Foods",
				'Valley Health Food Store',
				'La Carniceria Austin',
				'Pike Place Fish Market'
			]) {
				const res = searchEngine.search(query);
				expect(res.primaryResult?.confidence).toBe('inferred');
				expect(res.primaryResult?.categoryId).toBe('groceries.specialty');
			}

			// True standalone grocery/supermarket terms still map to groceries.supermarkets
			const neighborhoodGrocery = searchEngine.search('Oak St Neighborhood Grocery');
			expect(neighborhoodGrocery.primaryResult?.confidence).toBe('inferred');
			expect(neighborhoodGrocery.primaryResult?.categoryId).toBe('groceries.supermarkets');

			const bakehouse = searchEngine.search('Blue Star Bakehouse');
			expect(bakehouse.primaryResult?.confidence).toBe('inferred');
			expect(bakehouse.primaryResult?.categoryId).toBe('dining.cafes');

			const bouldering = searchEngine.search('Summit Bouldering');
			expect(bouldering.primaryResult?.confidence).toBe('inferred');
			expect(bouldering.primaryResult?.categoryId).toBe('entertainment.fitness');
		});

		it('enforces exact search precedence after location extraction: exact curated -> exact saved -> partial -> inference -> unknown', () => {
			// Before saving: opaque local name is unknown
			const before = searchEngine.search('The Copper Kettle');
			expect(before.primaryResult?.confidence).toBe('unknown');

			const savedMerchantCategories = {
				'the copper kettle': {
					label: 'The Copper Kettle',
					categoryId: 'dining.restaurants',
					savedAt: '2026-12-24'
				},
				'green door coffee': {
					label: 'Green Door Coffee',
					categoryId: 'dining.bars',
					savedAt: '2026-12-24'
				},
				'winco bakery': {
					label: 'WinCo Bakery',
					categoryId: 'dining.cafes',
					savedAt: '2026-12-24'
				}
			};

			// Regression: saved "WinCo Bakery" must NOT override recognized curated chain "WinCo" when searching "WinCo Austin TX"!
			const wincoAustin = searchEngine.search('WinCo Austin TX', { savedMerchantCategories });
			expect(wincoAustin.primaryResult?.kind).toBe('merchant');
			expect(wincoAustin.primaryResult?.merchant?.id).toBe('winco-foods');
			expect(wincoAustin.primaryResult?.merchant?.acceptedNetworks.in_store).toEqual([]);
			expect(wincoAustin.locationHint?.stateCode).toBe('TX');

			// Exact saved merchant "WinCo Bakery" DOES resolve when searched directly (with or without city/state)
			const wincoBakeryExact = searchEngine.search('WinCo Bakery Austin TX', {
				savedMerchantCategories
			});
			expect(wincoBakeryExact.primaryResult?.kind).toBe('saved_merchant');
			expect(wincoBakeryExact.primaryResult?.label).toBe('WinCo Bakery');
			expect(wincoBakeryExact.primaryResult?.categoryId).toBe('dining.cafes');

			// Partial saved merchant suggestion still works when no exact curated/saved match exists
			const wincoBakePartial = searchEngine.search('WinCo Bake', { savedMerchantCategories });
			expect(wincoBakePartial.results.some((r) => r.kind === 'saved_merchant' && r.label === 'WinCo Bakery')).toBe(
				true
			);

			// Exact match
			const afterExact = searchEngine.search('The Copper Kettle', { savedMerchantCategories });
			expect(afterExact.primaryResult?.kind).toBe('saved_merchant');
			expect(afterExact.primaryResult?.confidence).toBe('curated');
			expect(afterExact.primaryResult?.categoryId).toBe('dining.restaurants');
			expect(afterExact.primaryResult?.savedMerchantKey).toBe('the copper kettle');

			// With trailing US city/state suffix
			const afterWithCity = searchEngine.search('The Copper Kettle Austin TX', {
				savedMerchantCategories
			});
			expect(afterWithCity.primaryResult?.kind).toBe('saved_merchant');
			expect(afterWithCity.primaryResult?.categoryId).toBe('dining.restaurants');
			expect(afterWithCity.locationHint?.stateCode).toBe('TX');

			// Overrides Layer 2 keyword guess when local merchant codes differently
			const overrideKeyword = searchEngine.search('Green Door Coffee', {
				savedMerchantCategories
			});
			expect(overrideKeyword.primaryResult?.kind).toBe('saved_merchant');
			expect(overrideKeyword.primaryResult?.categoryId).toBe('dining.bars');
		});
	});
});
