import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import MiniSearch from 'minisearch';
import { describe, expect, it } from 'vitest';
import {
	loadRawCatalog,
	validateReferentialIntegrity
} from '../../scripts/lib/load-raw-data.js';
import {
	buildStaticCatalog,
	SEARCH_INDEX_OPTIONS,
	type SearchIndexDocument
} from '../../scripts/build-catalog.js';
import {
	CompiledCatalogSchema,
	DatasetManifestSchema,
	GazetteerSchema
} from '../../src/lib/schemas/index.js';

describe('Seeded US catalog, verified official terms & deterministic compiler', () => {
	const dataDir = resolve(process.cwd(), 'data');

	it('passes strict Zod validation and referential integrity with zero errors', () => {
		const { data, issues } = loadRawCatalog(dataDir);
		const errors = issues.filter((i) => i.severity === 'error');
		expect(errors).toEqual([]);
		expect(data).not.toBeNull();
		expect(data!.cards.length).toBeGreaterThanOrEqual(25);
		expect(data!.categories.length).toBeGreaterThanOrEqual(40);
		expect(data!.merchants.length).toBeGreaterThanOrEqual(300);
		expect(data!.gazetteerStates.length).toBeGreaterThanOrEqual(51);
	});

	it('matches verified 2026 official card terms and rotation schedules', () => {
		const { data } = loadRawCatalog(dataDir);
		const cards = new Map(data!.cards.map((c) => [c.id, c]));
		const rotations = new Map(data!.rotations.map((r) => [r.id, r]));

		// Verified official card updates
		expect(cards.get('amex-platinum')?.annualFeeUsd).toBe(895);
		expect(cards.get('chase-sapphire-reserve')?.annualFeeUsd).toBe(795);
		expect(cards.get('chase-freedom-flex')?.foreignTransactionFeePct).toBe(0);
		expect(cards.get('bilt-mastercard')?.provenance.status).toBe('discontinued');
		expect(cards.get('citi-custom-cash')?.provenance.status).toBe('legacy_no_new_apps');

		const doubleCashTravel = cards
			.get('citi-double-cash')
			?.rules.find((r) => r.id === 'cdc-citi-travel');
		expect(doubleCashTravel?.rate).toBe(5);
		expect(doubleCashTravel?.eligibility).toBe('requires_issuer_portal');

		const appleCard = cards.get('apple-card');
		const appleDirect = appleCard?.rules.find((r) => r.id === 'apple-3pct-direct');
		expect(appleDirect?.match.merchantIds).toEqual(['apple-store']);
		expect(appleDirect?.match.paymentMethods).toBeUndefined();
		const appleBooking = appleCard?.rules.find((r) => r.id === 'apple-3pct-booking-link');
		expect(appleBooking?.eligibility).toBe('requires_merchant_condition');

		const costcoCard = cards.get('citi-costco-anywhere');
		const costcoGasRule = costcoCard?.rules.find((r) => r.id === 'costco-gas-5pct');
		expect(costcoGasRule?.rate).toBe(5);
		expect(costcoGasRule?.match.merchantIds).toContain('costco-gas');

		// Verified Chase Q4 2026, Q1 2027 & Q2 2027
		const chaseQ4 = rotations
			.get('chase-freedom-flex-quarterly')
			?.periods.find((p) => p.id === '2026-Q4');
		expect(chaseQ4?.categories.flatMap((c) => c.categoryIds ?? [])).toEqual(
			expect.arrayContaining(['groceries.supermarkets', 'dining'])
		);
		expect(chaseQ4?.categories.flatMap((c) => c.merchantIds ?? [])).toContain('american-red-cross');

		const chaseQ1 = rotations
			.get('chase-freedom-flex-quarterly')
			?.periods.find((p) => p.id === '2027-Q1');
		expect(chaseQ1?.categories.flatMap((c) => c.categoryIds ?? [])).toEqual(
			expect.arrayContaining(['groceries.supermarkets', 'entertainment.streaming'])
		);

		const chaseQ2 = rotations
			.get('chase-freedom-flex-quarterly')
			?.periods.find((p) => p.id === '2027-Q2');
		expect(['announced_upcoming', 'confirmed']).toContain(chaseQ2?.status);
		expect(chaseQ2?.categories.flatMap((c) => c.categoryIds ?? [])).toEqual(
			expect.arrayContaining([
				'gas.stations',
				'gas.ev_charging',
				'travel.transit',
				'entertainment.live'
			])
		);

		// Verified Discover Q4 2026 (live entertainment only, excluding streaming & gyms) & Q1 2027
		const discQ4 = rotations.get('discover-it-quarterly')?.periods.find((p) => p.id === '2026-Q4');
		const discQ4CategoryIds = discQ4?.categories.flatMap((c) => c.categoryIds ?? []) ?? [];
		expect(discQ4CategoryIds).toEqual(
			expect.arrayContaining(['dining', 'entertainment.live', 'bills.utilities'])
		);
		expect(discQ4CategoryIds).not.toContain('entertainment');
		expect(discQ4CategoryIds).not.toContain('entertainment.streaming');
		expect(discQ4CategoryIds).not.toContain('entertainment.fitness');

		const discQ1 = rotations.get('discover-it-quarterly')?.periods.find((p) => p.id === '2027-Q1');
		expect(discQ1?.categories.flatMap((c) => c.categoryIds ?? [])).toEqual(
			expect.arrayContaining([
				'groceries.supermarkets',
				'shopping.home_improvement',
				'shopping.department'
			])
		);

		// Merchant quirks
		const costco = data!.merchants.find((m) => m.id === 'costco');
		expect(costco?.acceptedNetworks.in_store).toEqual(['visa']);
		expect(costco?.acceptedNetworks.online).toContain('mastercard');
	});

	it('produces deterministic, byte-identical artifacts and SHA-256 digests across repeated builds', () => {
		const out1 = mkdtempSync(join(tmpdir(), 'cardwise-det-1-'));
		const out2 = mkdtempSync(join(tmpdir(), 'cardwise-det-2-'));
		try {
			const m1 = buildStaticCatalog({ dataDir, outDir: out1 });
			const m2 = buildStaticCatalog({ dataDir, outDir: out2 });

			expect(m2).toEqual(m1);
			expect(readFileSync(join(out1, 'manifest.json'), 'utf-8')).toBe(
				readFileSync(join(out2, 'manifest.json'), 'utf-8')
			);

			for (const ref of Object.values(m1.artifacts)) {
				const raw1 = readFileSync(join(out1, ref.file), 'utf-8');
				const raw2 = readFileSync(join(out2, ref.file), 'utf-8');
				expect(raw2).toBe(raw1);
				expect(createHash('sha256').update(raw1, 'utf-8').digest('hex')).toBe(ref.sha256);
				expect(Buffer.byteLength(raw1, 'utf-8')).toBe(ref.bytes);
				expect(ref.file).toContain(m1.datasetVersion);
			}

			// Validate schema & MiniSearch index loading
			const writtenManifest = DatasetManifestSchema.parse(
				JSON.parse(readFileSync(join(out1, 'manifest.json'), 'utf-8'))
			);
			const catalog = CompiledCatalogSchema.parse(
				JSON.parse(readFileSync(join(out1, writtenManifest.artifacts.catalog.file), 'utf-8'))
			);
			expect(catalog.buildMeta.datasetVersion).toBe(m1.datasetVersion);

			const gazetteer = GazetteerSchema.parse(
				JSON.parse(readFileSync(join(out1, writtenManifest.artifacts.gazetteer.file), 'utf-8'))
			);
			expect(gazetteer.datasetVersion).toBe(m1.datasetVersion);

			const indexJson = readFileSync(
				join(out1, writtenManifest.artifacts.searchIndex.file),
				'utf-8'
			);
			const miniSearch = MiniSearch.loadJSON<SearchIndexDocument>(indexJson, SEARCH_INDEX_OPTIONS);
			expect(miniSearch.search('costco').some((h) => h.entityId === 'costco')).toBe(true);
			expect(miniSearch.search('5411').some((h) => h.categoryId === 'groceries.supermarkets')).toBe(
				true
			);
		} finally {
			rmSync(out1, { recursive: true, force: true });
			rmSync(out2, { recursive: true, force: true });
		}
	});

	it('changes datasetVersion when attribution metadata or compilerVersion changes', () => {
		const outBase = mkdtempSync(join(tmpdir(), 'cardwise-ver-base-'));
		const outCompiler = mkdtempSync(join(tmpdir(), 'cardwise-ver-comp-'));
		const tempData = mkdtempSync(join(tmpdir(), 'cardwise-ver-data-'));
		const outAttr = mkdtempSync(join(tmpdir(), 'cardwise-ver-attr-'));
		try {
			const baseManifest = buildStaticCatalog({ dataDir, outDir: outBase });
			const bumpedCompilerManifest = buildStaticCatalog({
				dataDir,
				outDir: outCompiler,
				compilerVersion: '1.0.1'
			});
			expect(bumpedCompilerManifest.datasetVersion).not.toBe(baseManifest.datasetVersion);

			// Mutate attribution in a temporary copy of data/
			cpSync(dataDir, tempData, { recursive: true });
			const sourcesPath = join(tempData, 'meta', 'sources.json');
			const sourcesJson = JSON.parse(readFileSync(sourcesPath, 'utf-8')) as {
				sources: unknown[];
				attribution: Array<Record<string, string>>;
			};
			sourcesJson.attribution.push({
				name: 'Extra Test Attribution',
				license: 'Apache-2.0',
				url: 'https://example.com/license'
			});
			writeFileSync(sourcesPath, JSON.stringify(sourcesJson, null, 2), 'utf-8');

			const attrManifest = buildStaticCatalog({ dataDir: tempData, outDir: outAttr });
			expect(attrManifest.datasetVersion).not.toBe(baseManifest.datasetVersion);
		} finally {
			rmSync(outBase, { recursive: true, force: true });
			rmSync(outCompiler, { recursive: true, force: true });
			rmSync(tempData, { recursive: true, force: true });
			rmSync(outAttr, { recursive: true, force: true });
		}
	});

	it('catches duplicate rotation period IDs and invalid stacking references in referential validation', () => {
		const { data } = loadRawCatalog(dataDir);
		expect(data).not.toBeNull();

		// 1. Duplicate rotation period ID
		const dupPeriodCatalog = structuredClone(data!);
		const firstSched = dupPeriodCatalog.rotations[0]!;
		const dupPeriod = structuredClone(firstSched.periods[0]!);
		dupPeriod.startDate = '2028-01-01';
		dupPeriod.endDate = '2028-03-31';
		dupPeriod.activationDeadline = '2028-03-14';
		dupPeriod.capGroup.id = 'unique-dup-period-cap';
		firstSched.periods.push(dupPeriod); // same period.id ("2026-Q4")!

		const dupIssues = validateReferentialIntegrity(dupPeriodCatalog, '2026-12-24');
		expect(
			dupIssues.some(
				(i) => i.severity === 'error' && i.message.includes(`Duplicate id "${dupPeriod.id}"`)
			)
		).toBe(true);

		// 2. Invalid stacking reference (unknown rule ID + self-reference)
		const badStackCatalog = structuredClone(data!);
		const cff = badStackCatalog.cards.find((c) => c.id === 'chase-freedom-flex')!;
		const diningRule = cff.rules.find((r) => r.id === 'cff-dining')!;
		diningRule.stackableWithIds = ['nonexistent-rule-id', 'cff-dining'];

		const stackIssues = validateReferentialIntegrity(badStackCatalog, '2026-12-24');
		expect(
			stackIssues.some(
				(i) => i.severity === 'error' && i.message.includes('Unknown stackableWithIds target')
			)
		).toBe(true);
		expect(
			stackIssues.some(
				(i) => i.severity === 'error' && i.message.includes('cannot reference itself')
			)
		).toBe(true);

		// 3. Contradictory stacking on highest_only card
		const wrongModeCatalog = structuredClone(data!);
		const csp = wrongModeCatalog.cards.find((c) => c.id === 'chase-sapphire-preferred')!;
		csp.rules[0]!.stackableWithIds = ['*'];

		const wrongModeIssues = validateReferentialIntegrity(wrongModeCatalog, '2026-12-24');
		expect(
			wrongModeIssues.some(
				(i) => i.severity === 'error' && i.message.includes('stackingMode "highest_only"')
			)
		).toBe(true);

		// 4. Duplicate externalIds.creditCardBonusesApi across two cards
		const dupExtCatalog = structuredClone(data!);
		const cardA = dupExtCatalog.cards.find((c) => c.id === 'chase-freedom-flex')!;
		const cardB = dupExtCatalog.cards.find((c) => c.id === 'chase-freedom-unlimited')!;
		cardB.provenance.externalIds = {
			creditCardBonusesApi: cardA.provenance.externalIds!.creditCardBonusesApi
		};

		const dupExtIssues = validateReferentialIntegrity(dupExtCatalog, '2026-12-24');
		expect(
			dupExtIssues.some(
				(i) =>
					i.severity === 'error' &&
					i.message.includes('Duplicate provenance.externalIds.creditCardBonusesApi')
			)
		).toBe(true);
	});
});
