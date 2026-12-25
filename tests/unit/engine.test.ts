import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildStaticCatalog } from '../../scripts/build-catalog.js';
import {
	buildCatalogIndexes,
	createDefaultEvaluationContext,
	evaluateCard,
	evaluateCatalog,
	type CatalogIndexes
} from '../../src/lib/engine/index.js';
import {
	CompiledCatalogSchema,
	getCapPeriodKey,
	makeCapOverrideKey,
	makeRotationActivationKey,
	makeScopedCapOverrideKey,
	pruneExpiredCapOverrides,
	type CompiledCatalog
} from '../../src/lib/schemas/index.js';

let tempOutDir = '';
let catalog: CompiledCatalog;
let indexes: CatalogIndexes;

beforeAll(() => {
	tempOutDir = mkdtempSync(join(tmpdir(), 'cardwise-engine-test-'));
	const manifest = buildStaticCatalog({ outDir: tempOutDir });
	const raw = readFileSync(join(tempOutDir, manifest.artifacts.catalog.file), 'utf-8');
	catalog = CompiledCatalogSchema.parse(JSON.parse(raw));
	indexes = buildCatalogIndexes(catalog);
});

afterAll(() => {
	if (tempOutDir) {
		rmSync(tempOutDir, { recursive: true, force: true });
	}
});

function getCard(id: string) {
	const card = indexes.cardById.get(id);
	if (!card) throw new Error(`Missing test card: ${id}`);
	return card;
}

function getMerchant(id: string) {
	const merchant = indexes.merchantById.get(id);
	if (!merchant) throw new Error(`Missing test merchant: ${id}`);
	return merchant;
}

describe('Deterministic Scoring Engine', () => {
	describe('Discontinued card exclusion', () => {
		it('excludes discontinued cards (bilt-mastercard) from evaluateCatalog recommendations', () => {
			const ctx = createDefaultEvaluationContext({
				categoryId: 'bills.rent',
				referenceDate: '2026-12-24'
			});
			const result = evaluateCatalog(indexes, ctx);
			expect(result.evaluations.some((e) => e.card.id === 'bilt-mastercard')).toBe(false);
		});

		it('marks a discontinued card as ineligible/excluded if evaluated directly', () => {
			const ctx = createDefaultEvaluationContext({
				categoryId: 'dining.restaurants',
				referenceDate: '2026-12-24'
			});
			const ev = evaluateCard(getCard('bilt-mastercard'), ctx, indexes);
			expect(ev.eligible).toBe(false);
			expect(ev.tier).toBe('excluded');
			expect(ev.ineligibleReason).toMatch(/discontinued/i);
		});
	});

	describe('Quarter boundaries & rotation schedules', () => {
		it('transitions cleanly across Q4 2026 -> Q1 2027 -> Q2 2027 boundaries', () => {
			const cff = getCard('chase-freedom-flex');
			const discover = getCard('discover-it-cash-back');

			// Q4 2026 last day (2026-12-31): Dining matches Chase Q4 & Discover Q4
			const q4Dining = evaluateCard(
				discover,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					referenceDate: '2026-12-31',
					rotationActivationByPeriod: {
						[makeRotationActivationKey('discover-it-cash-back', 'discover-it-quarterly', '2026-Q4')]:
							'activated'
					}
				}),
				indexes
			);
			expect(q4Dining.effectiveRate).toBe(5);

			// Q1 2027 first day (2027-01-01): Dining no longer rotating on Discover or Chase;
			// Streaming matches Chase Q1; Home Improvement matches Discover Q1
			const q1DiningDiscover = evaluateCard(
				discover,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					referenceDate: '2027-01-01',
					rotationActivationByPeriod: {
						[makeRotationActivationKey('discover-it-cash-back', 'discover-it-quarterly', '2027-Q1')]:
							'activated'
					}
				}),
				indexes
			);
			expect(q1DiningDiscover.effectiveRate).toBe(1);

			const q1StreamingCff = evaluateCard(
				cff,
				createDefaultEvaluationContext({
					categoryId: 'entertainment.streaming',
					referenceDate: '2027-01-01',
					rotationActivationByPeriod: {
						[makeRotationActivationKey(
							'chase-freedom-flex',
							'chase-freedom-flex-quarterly',
							'2027-Q1'
						)]: 'activated'
					}
				}),
				indexes
			);
			expect(q1StreamingCff.effectiveRate).toBe(5);

			// Q2 2027 (2027-04-01): Chase Q2 announced_upcoming covers Gas/EV/Transit/Live Entertainment;
			// Discover Q2 is pending_announcement -> never applies stale Q1 categories & warns user
			const q2GasCff = evaluateCard(
				cff,
				createDefaultEvaluationContext({
					categoryId: 'gas.stations',
					referenceDate: '2027-04-01',
					rotationActivationByPeriod: {
						[makeRotationActivationKey(
							'chase-freedom-flex',
							'chase-freedom-flex-quarterly',
							'2027-Q2'
						)]: 'activated'
					}
				}),
				indexes
			);
			expect(q2GasCff.effectiveRate).toBe(5);

			// Synthetic pending_announcement period (isolated from live Discover Q2 status)
			// must never apply stale prior-quarter categories and must warn the user
			const clonedCatalog = structuredClone(catalog);
			const clonedDiscoverSched = clonedCatalog.rotations.find(
				(r) => r.id === 'discover-it-quarterly'
			)!;
			clonedDiscoverSched.periods.push({
				id: '2028-Q1',
				label: 'Q1 2028 (Jan – Mar)',
				startDate: '2028-01-01',
				endDate: '2028-03-31',
				rate: 5,
				additiveBonusDelta: 4,
				stackableWithStaticRules: false,
				capGroup: {
					id: 'disc-2028-q1-cap-fixture',
					label: 'Q1 2028 combined $1,500 quarterly cap',
					amountUsd: 1500,
					period: 'quarterly',
					postCapRate: 1,
					assumptionDisclosure: 'Assumes $1,500 Q1 quarterly rotating cap available'
				},
				status: 'pending_announcement',
				categories: [],
				authoritativeSourceUrl: 'https://www.discover.com/credit-cards/cash-back/cashback-calendar.html'
			});
			const clonedIndexes = buildCatalogIndexes(clonedCatalog);
			const pendingDiscover = evaluateCard(
				discover,
				createDefaultEvaluationContext({
					categoryId: 'groceries.supermarkets',
					referenceDate: '2028-01-15',
					includeConditionalBonuses: true
				}),
				clonedIndexes
			);
			expect(pendingDiscover.effectiveRate).toBe(1);
			expect(pendingDiscover.conditionalPotential).toBeUndefined();
			expect(pendingDiscover.warnings.some((w) => /pending verification/i.test(w))).toBe(true);
		});

		it('Discover Q4 2026 includes live entertainment but excludes streaming (Netflix) and gyms', () => {
			const discover = getCard('discover-it-cash-back');
			const q4Activated = {
				[makeRotationActivationKey('discover-it-cash-back', 'discover-it-quarterly', '2026-Q4')]:
					'activated' as const
			};

			const amc = evaluateCard(
				discover,
				createDefaultEvaluationContext({
					categoryId: 'entertainment.movies',
					merchant: getMerchant('amc-theatres'),
					referenceDate: '2026-11-15',
					rotationActivationByPeriod: q4Activated
				}),
				indexes
			);
			expect(amc.effectiveRate).toBe(5);

			const netflix = evaluateCard(
				discover,
				createDefaultEvaluationContext({
					categoryId: 'entertainment.streaming',
					merchant: getMerchant('netflix'),
					referenceDate: '2026-11-15',
					rotationActivationByPeriod: q4Activated
				}),
				indexes
			);
			expect(netflix.effectiveRate).toBe(1);

			const gym = evaluateCard(
				discover,
				createDefaultEvaluationContext({
					categoryId: 'entertainment.fitness',
					referenceDate: '2026-11-15',
					rotationActivationByPeriod: q4Activated
				}),
				indexes
			);
			expect(gym.effectiveRate).toBe(1);
		});
	});

	describe('Three-state activation deadline logic & unconditional-first ranking', () => {
		it('keeps unactivated/unknown conditional bonuses out of default ranking before deadline', () => {
			const ctx = createDefaultEvaluationContext({
				categoryId: 'dining.restaurants',
				referenceDate: '2026-11-10', // before Dec 14 deadline
				valuationMode: 'cash'
			});
			const result = evaluateCatalog(indexes, ctx);
			const cffEval = result.evaluations.find((e) => e.card.id === 'chase-freedom-flex')!;
			const altGoEval = result.evaluations.find((e) => e.card.id === 'us-bank-altitude-go')!;

			// Unconditional 4% Altitude Go must outrank unconfirmed Freedom Flex (3% guaranteed, 7% conditional)
			expect(altGoEval.effectiveReturnPct).toBe(4);
			expect(cffEval.effectiveReturnPct).toBe(3);
			expect(cffEval.hasConditionalBonus).toBe(false);
			expect(cffEval.conditionalPotential).toBeDefined();
			expect(cffEval.conditionalPotential?.potentialReturnPct).toBe(7);
			expect(cffEval.conditionalPotential?.requirements[0]?.activationState).toBe('unknown');
			expect(cffEval.conditionalPotential?.requirements[0]?.postDeadlineCaveat).toBeUndefined();
			expect(result.evaluations.indexOf(altGoEval)).toBeLessThan(result.evaluations.indexOf(cffEval));
		});

		it('distinguishes activated, unactivated (missed), and unknown (post-deadline caveat) after Dec 14 deadline', () => {
			const cff = getCard('chase-freedom-flex');
			const activationKey = makeRotationActivationKey(
				'chase-freedom-flex',
				'chase-freedom-flex-quarterly',
				'2026-Q4'
			);

			// 1. Confirmed activated before deadline -> STILL eligible through Dec 31!
			const activatedPostDeadline = evaluateCard(
				cff,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					itemCostUsd: 2000,
					referenceDate: '2026-12-20', // after Dec 14 deadline, before Dec 31 end
					rotationActivationByPeriod: { [activationKey]: 'activated' }
				}),
				indexes
			);
			expect(activatedPostDeadline.isStacked).toBe(true);
			expect(activatedPostDeadline.nominalRate).toBe(7);
			expect(activatedPostDeadline.effectiveRate).toBe(6);
			expect(activatedPostDeadline.effectiveReturnPct).toBe(6);
			expect(activatedPostDeadline.netRewardUsd).toBe(120);
			expect(activatedPostDeadline.missedActivationNotices).toHaveLength(0);

			// 2. Confirmed unactivated after deadline -> missed activation, excluded even when includeConditionalBonuses = true
			const missedPostDeadline = evaluateCard(
				cff,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					itemCostUsd: 2000,
					referenceDate: '2026-12-20',
					includeConditionalBonuses: true,
					rotationActivationByPeriod: { [activationKey]: 'unactivated' }
				}),
				indexes
			);
			expect(missedPostDeadline.isStacked).toBe(false);
			expect(missedPostDeadline.effectiveRate).toBe(3);
			expect(missedPostDeadline.netRewardUsd).toBe(60);
			expect(missedPostDeadline.conditionalPotential).toBeUndefined();
			expect(missedPostDeadline.missedActivationNotices.length).toBe(1);
			expect(missedPostDeadline.missedActivationNotices[0]).toMatch(/Dec 14/i);

			// 3. Unknown after deadline -> guaranteed 3% active + conditionalPotential with postDeadlineCaveat: true
			const unknownPostDeadline = evaluateCard(
				cff,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					itemCostUsd: 2000,
					referenceDate: '2026-12-20'
				}),
				indexes
			);
			expect(unknownPostDeadline.effectiveRate).toBe(3);
			expect(unknownPostDeadline.netRewardUsd).toBe(60);
			expect(unknownPostDeadline.conditionalPotential?.potentialReturnPct).toBe(6);
			expect(unknownPostDeadline.conditionalPotential?.potentialNetRewardUsd).toBe(120);
			expect(unknownPostDeadline.conditionalPotential?.requirements[0]?.postDeadlineCaveat).toBe(
				true
			);
		});
	});

	describe('Card-scoped activation & cap override isolation', () => {
		it('isolates activation state and cap overrides between Freedom Flex and Legacy Freedom', () => {
			const cff = getCard('chase-freedom-flex');
			const legacy = getCard('chase-freedom-legacy');

			const cffActivationKey = makeRotationActivationKey(
				'chase-freedom-flex',
				'chase-freedom-flex-quarterly',
				'2026-Q4'
			);
			const legacyActivationKey = makeRotationActivationKey(
				'chase-freedom-legacy',
				'chase-freedom-flex-quarterly',
				'2026-Q4'
			);
			const cffCapKey = makeCapOverrideKey('chase-freedom-flex', 'cff-2026-q4-cap');

			// Activate ONLY Freedom Flex -> Legacy Freedom remains unknown (1% active, 5% conditional)
			const ctxOnlyCff = createDefaultEvaluationContext({
				categoryId: 'groceries.supermarkets',
				referenceDate: '2026-11-10',
				rotationActivationByPeriod: { [cffActivationKey]: 'activated' }
			});
			expect(evaluateCard(cff, ctxOnlyCff, indexes).effectiveRate).toBe(5);
			const legacyEval = evaluateCard(legacy, ctxOnlyCff, indexes);
			expect(legacyEval.effectiveRate).toBe(1);
			expect(legacyEval.conditionalPotential?.potentialReturnPct).toBe(5);

			// Activate BOTH, exhaust ONLY Freedom Flex's cap -> Legacy Freedom still has full $1,500 cap!
			const ctxBothActivatedCffExhausted = createDefaultEvaluationContext({
				categoryId: 'groceries.supermarkets',
				itemCostUsd: 500,
				referenceDate: '2026-11-10',
				rotationActivationByPeriod: {
					[cffActivationKey]: 'activated',
					[legacyActivationKey]: 'activated'
				},
				ephemeralCapUsedByGroup: {
					[cffCapKey]: 1500
				}
			});
			expect(evaluateCard(cff, ctxBothActivatedCffExhausted, indexes).effectiveRate).toBe(1);
			expect(evaluateCard(legacy, ctxBothActivatedCffExhausted, indexes).effectiveRate).toBe(5);
		});

		it('preserves shared cap groups across multiple rules within the same card', () => {
			const costcoCard = getCard('citi-costco-anywhere');
			const sharedGasCapKey = makeCapOverrideKey('citi-costco-anywhere', 'costco-gas-annual');

			// Full cap available: 5% at Costco Gas, 4% at other gas stations
			const costcoGasFull = evaluateCard(
				costcoCard,
				createDefaultEvaluationContext({
					categoryId: 'gas.stations',
					merchant: getMerchant('costco-gas'),
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(costcoGasFull.effectiveRate).toBe(5);

			// Exhaust shared $7,000 cap -> BOTH 5% Costco Gas and 4% Shell drop to 1%
			const exhaustedOverrides = { [sharedGasCapKey]: 7000 };
			const costcoGasExhausted = evaluateCard(
				costcoCard,
				createDefaultEvaluationContext({
					categoryId: 'gas.stations',
					merchant: getMerchant('costco-gas'),
					referenceDate: '2026-12-24',
					ephemeralCapUsedByGroup: exhaustedOverrides
				}),
				indexes
			);
			expect(costcoGasExhausted.effectiveRate).toBe(1);

			const otherGasExhausted = evaluateCard(
				costcoCard,
				createDefaultEvaluationContext({
					categoryId: 'gas.stations',
					referenceDate: '2026-12-24',
					ephemeralCapUsedByGroup: exhaustedOverrides
				}),
				indexes
			);
			expect(otherGasExhausted.effectiveRate).toBe(1);
		});
	});

	describe('Cap straddling, billing-cycle caps & minimal-input mode', () => {
		it('omits dollar fields in minimal-input mode and computes exact straddling when itemCostUsd is set', () => {
			const ccc = getCard('citi-custom-cash');

			// Minimal input mode (no itemCostUsd), conditional bonuses OFF
			const minimal = evaluateCard(
				ccc,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(minimal.effectiveRate).toBe(1);
			expect(minimal.pointsEarned).toBeUndefined();
			expect(minimal.netRewardUsd).toBeUndefined();
			expect(minimal.conditionalPotential?.potentialReturnPct).toBe(5);
			expect(minimal.conditionalPotential?.potentialNetRewardUsd).toBeUndefined();

			// Exact straddling on $800 over $500 billing-cycle cap when conditional bonuses ON
			const straddled = evaluateCard(
				ccc,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					itemCostUsd: 800,
					includeConditionalBonuses: true,
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			// ($500 * 5 + $300 * 1) / 800 = 2800 / 800 = 3.5% ($28.00)
			expect(straddled.nominalRate).toBe(5);
			expect(straddled.effectiveRate).toBe(3.5);
			expect(straddled.pointsEarned).toBe(2800);
			expect(straddled.netRewardUsd).toBe(28);
			expect(straddled.hasConditionalBonus).toBe(true);
		});
	});

	describe('Independent channel x paymentMethod, wildcards & merchant rules', () => {
		it('handles Target online via Apple Pay with omitted-dimension wildcard rules and BofA choice toggle', () => {
			const target = getMerchant('target');

			// Without BofA Online Shopping chosen
			const ctxUnselected = createDefaultEvaluationContext({
				categoryId: target.primaryCategoryId,
				merchant: target,
				channel: 'online',
				paymentMethod: 'apple_pay',
				referenceDate: '2026-12-24'
			});

			const uar = evaluateCard(getCard('us-bank-altitude-reserve'), ctxUnselected, indexes);
			const apple = evaluateCard(getCard('apple-card'), ctxUnselected, indexes);
			const bofaUnselected = evaluateCard(getCard('bofa-customized-cash'), ctxUnselected, indexes);
			const bcp = evaluateCard(getCard('amex-blue-cash-preferred'), ctxUnselected, indexes);

			expect(uar.effectiveReturnPct).toBe(3); // paymentMethods wildcard matches without categoryIds/channels
			expect(apple.effectiveReturnPct).toBe(2);
			expect(bofaUnselected.effectiveReturnPct).toBe(1);
			expect(bofaUnselected.conditionalPotential?.potentialReturnPct).toBe(3);
			expect(bcp.effectiveReturnPct).toBe(1);
			expect(bcp.warnings.some((w) => /excludes Target/i.test(w))).toBe(true);

			// With BofA Online Shopping explicitly chosen in wallet prefs
			const bofaSelected = evaluateCard(
				getCard('bofa-customized-cash'),
				{
					...ctxUnselected,
					chosenCategoriesByCard: { 'bofa-customized-cash': ['shopping.online'] }
				},
				indexes
			);
			expect(bofaSelected.effectiveReturnPct).toBe(3);
			expect(bofaSelected.conditionalPotential).toBeUndefined();
		});

		it('enforces Costco Visa-only in-store vs Visa/Mastercard-only online network acceptance', () => {
			const costco = getMerchant('costco');
			const inStore = evaluateCatalog(
				indexes,
				createDefaultEvaluationContext({
					categoryId: costco.primaryCategoryId,
					merchant: costco,
					channel: 'in_store',
					referenceDate: '2026-12-24'
				})
			);

			const doubleCashInStore = inStore.evaluations.find((e) => e.card.id === 'citi-double-cash')!;
			const fidelityInStore = inStore.evaluations.find((e) => e.card.id === 'fidelity-rewards-visa')!;
			expect(doubleCashInStore.eligible).toBe(false);
			expect(doubleCashInStore.tier).toBe('excluded');
			expect(doubleCashInStore.ineligibleReason).toMatch(/only accepts Visa/i);
			expect(fidelityInStore.eligible).toBe(true);
			expect(fidelityInStore.effectiveReturnPct).toBe(2);

			const online = evaluateCatalog(
				indexes,
				createDefaultEvaluationContext({
					categoryId: costco.primaryCategoryId,
					merchant: costco,
					channel: 'online',
					referenceDate: '2026-12-24'
				})
			);
			const doubleCashOnline = online.evaluations.find((e) => e.card.id === 'citi-double-cash')!;
			const amexOnline = online.evaluations.find((e) => e.card.id === 'amex-gold')!;
			const discoverOnline = online.evaluations.find((e) => e.card.id === 'discover-it-cash-back')!;
			expect(doubleCashOnline.eligible).toBe(true);
			expect(amexOnline.eligible).toBe(false);
			expect(discoverOnline.eligible).toBe(false);
			expect(discoverOnline.ineligibleReason).toMatch(/only accepts Visa or Mastercard/i);
		});

		it('evaluates Apple Card direct Apple, Apple Pay partners, conditional Booking.com link, and methodTip', () => {
			const appleCard = getCard('apple-card');

			// Direct Apple Store earns 3% even with physical card
			const appleDirect = evaluateCard(
				appleCard,
				createDefaultEvaluationContext({
					categoryId: 'shopping.electronics',
					merchant: getMerchant('apple-store'),
					paymentMethod: 'physical_card',
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(appleDirect.effectiveReturnPct).toBe(3);

			// Nike earns 3% with Apple Pay, 1% with physical card, and gets a 3% methodTip on 'any'
			const nikeApplePay = evaluateCard(
				appleCard,
				createDefaultEvaluationContext({
					categoryId: 'shopping.apparel',
					merchant: getMerchant('nike'),
					paymentMethod: 'apple_pay',
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(nikeApplePay.effectiveReturnPct).toBe(3);

			const nikeAny = evaluateCard(
				appleCard,
				createDefaultEvaluationContext({
					categoryId: 'shopping.apparel',
					merchant: getMerchant('nike'),
					paymentMethod: 'any',
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(nikeAny.effectiveReturnPct).toBe(1);
			expect(nikeAny.methodTip).toMatch(/Apple Pay.*1%.*3%/i);

			// Booking.com via Apple Pay earns 2% unconditionally, with 3% conditionalPotential (requires_merchant_condition)
			const bookingDefault = evaluateCard(
				appleCard,
				createDefaultEvaluationContext({
					categoryId: 'travel.hotels',
					merchant: getMerchant('booking-com'),
					channel: 'online',
					paymentMethod: 'apple_pay',
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(bookingDefault.effectiveReturnPct).toBe(2);
			expect(bookingDefault.conditionalPotential?.potentialReturnPct).toBe(3);
			expect(bookingDefault.conditionalPotential?.requirements[0]?.eligibility).toBe(
				'requires_merchant_condition'
			);

			// Booking.com with paymentMethod === 'any':
			// - With conditional bonuses OFF -> tip only quotes guaranteed 2% Apple Pay boost
			const bookingTipDefault = evaluateCard(
				appleCard,
				createDefaultEvaluationContext({
					categoryId: 'travel.hotels',
					merchant: getMerchant('booking-com'),
					channel: 'online',
					paymentMethod: 'any',
					includeConditionalBonuses: false,
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(bookingTipDefault.methodTip).toBe(
				'Use Apple Pay to boost this card from 1% to 2%'
			);

			// - With conditional bonuses ON -> tip MUST preserve the designated Booking.com link & prepayment condition
			const bookingTipConditional = evaluateCard(
				appleCard,
				createDefaultEvaluationContext({
					categoryId: 'travel.hotels',
					merchant: getMerchant('booking-com'),
					channel: 'online',
					paymentMethod: 'any',
					includeConditionalBonuses: true,
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(bookingTipConditional.methodTip).toMatch(/1% to 2%, or up to 3%/i);
			expect(bookingTipConditional.methodTip).toMatch(/prepaid/i);
			expect(bookingTipConditional.methodTip).toMatch(/designated Apple Card Booking\.com link/i);
		});

		it.each([
			['citi-strata-premier', 10, 1],
			['citi-double-cash', 5, 2]
		] as const)('restricts %s attraction bonuses to qualifying Citi Travel bookings', (cardId, portal, base) => {
			const card = getCard(cardId);
			const rate = (categoryId: string, channel: 'online' | 'travel_portal') =>
				evaluateCard(card, createDefaultEvaluationContext({
					categoryId, channel, itemCostUsd: 100, referenceDate: '2026-12-24'
				}), indexes).effectiveRate;
			for (const category of ['entertainment.attractions', 'entertainment.parks']) {
				expect(rate(category, 'travel_portal'), category).toBe(portal);
				expect(rate(category, 'online'), category).toBe(base);
			}
			for (const category of ['entertainment.live', 'entertainment.movies', 'entertainment.bowling']) {
				expect(rate(category, 'travel_portal'), category).toBe(base);
			}
			expect(rate('travel.hotels', 'travel_portal')).toBe(portal);
			expect(rate('travel.car_rental', 'travel_portal')).toBe(portal);
			expect(rate('travel.flights', 'travel_portal')).toBe(cardId === 'citi-strata-premier' ? 3 : base);
		});
	});

	describe('Foreign transactions, usOnly rules, valuations & tie-breaking', () => {
		it('deducts foreign transaction fees and disables usOnly rules on international spend', () => {
			const bcp = getCard('amex-blue-cash-preferred');
			const cff = getCard('chase-freedom-flex');
			const cfu = getCard('chase-freedom-unlimited');

			const intlGrocery = createDefaultEvaluationContext({
				categoryId: 'groceries.supermarkets',
				isForeignTransaction: true,
				itemCostUsd: 100,
				referenceDate: '2026-12-24'
			});

			// BCP: US Supermarkets rule is usOnly: true -> drops to 1% base - 2.7% FTF = -1.7%
			const bcpEval = evaluateCard(bcp, intlGrocery, indexes);
			expect(bcpEval.effectiveRate).toBe(1);
			expect(bcpEval.foreignFeePct).toBe(2.7);
			expect(bcpEval.effectiveReturnPct).toBe(-1.7);
			expect(bcpEval.netRewardUsd).toBe(-1.7);

			// Freedom Flex has 0% FTF, Freedom Unlimited has 3% FTF
			const intlDining = createDefaultEvaluationContext({
				categoryId: 'dining.restaurants',
				isForeignTransaction: true,
				referenceDate: '2026-12-24'
			});
			expect(evaluateCard(cff, intlDining, indexes).foreignFeePct).toBe(0);
			expect(evaluateCard(cff, intlDining, indexes).effectiveReturnPct).toBe(3);
			expect(evaluateCard(cfu, intlDining, indexes).foreignFeePct).toBe(3);
			expect(evaluateCard(cfu, intlDining, indexes).effectiveReturnPct).toBe(0);
		});

		it('supports Cash Value vs Travel Value and custom cpp overrides', () => {
			const amexGold = getCard('amex-gold');

			const cash = evaluateCard(
				amexGold,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					valuationMode: 'cash',
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			// Amex MR cashValueCpp = 0.6 -> 4 * 0.6 = 2.4%
			expect(cash.cppUsed).toBe(0.6);
			expect(cash.effectiveReturnPct).toBe(2.4);

			const travel = evaluateCard(
				amexGold,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					valuationMode: 'travel',
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			// Amex MR travelValueCpp = 2.0 -> 4 * 2.0 = 8.0%
			expect(travel.cppUsed).toBe(2.0);
			expect(travel.effectiveReturnPct).toBe(8);

			const custom = evaluateCard(
				amexGold,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					valuationMode: 'cash',
					customCppByCurrency: { 'amex-mr': 1.5 },
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(custom.cppUsed).toBe(1.5);
			expect(custom.effectiveReturnPct).toBe(6);
		});

		it('breaks exact and near ties (within 0.05%) in favor of lower annual fee', () => {
			// On general spend (Cash mode): Fidelity Visa ($0 AF, 2%), Citi Double Cash ($0 AF, 2%),
			// WF Active Cash ($0 AF, 2%) should outrank Capital One Venture X ($395 AF, 1% cash) and
			// in Travel mode, check $0 AF vs $95 AF tie on dining (3% Savor $0 AF vs 3% CSP $95 AF in cash mode)
			const diningCash = evaluateCatalog(
				indexes,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					valuationMode: 'cash',
					referenceDate: '2026-12-24'
				})
			);
			const savorIdx = diningCash.evaluations.findIndex((e) => e.card.id === 'capital-one-savor');
			const cspIdx = diningCash.evaluations.findIndex((e) => e.card.id === 'chase-sapphire-preferred');
			expect(savorIdx).toBeGreaterThan(-1);
			expect(cspIdx).toBeGreaterThan(-1);
			// Both earn 3% in cash mode, Savor has $0 AF vs CSP $95 AF
			expect(savorIdx).toBeLessThan(cspIdx);
		});

		it('handles partial ephemeral cap overrides during additive stacking and merchant-specific Q4 rotations', () => {
			const cff = getCard('chase-freedom-flex');
			const q4Key = makeRotationActivationKey(
				'chase-freedom-flex',
				'chase-freedom-flex-quarterly',
				'2026-Q4'
			);
			const q4CapKey = makeCapOverrideKey('chase-freedom-flex', 'cff-2026-q4-cap');

			// $1,000 already used of $1,500 Q4 cap -> $500 remaining on $2,000 dining purchase:
			// 1% * 2000 + 2% * 2000 + 4% * 500 = 8,000 pts -> 4.0% ($80.00)
			const partial = evaluateCard(
				cff,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					itemCostUsd: 2000,
					referenceDate: '2026-11-10',
					rotationActivationByPeriod: { [q4Key]: 'activated' },
					ephemeralCapUsedByGroup: { [q4CapKey]: 1000 }
				}),
				indexes
			);
			expect(partial.isStacked).toBe(true);
			expect(partial.effectiveRate).toBe(4);
			expect(partial.netRewardUsd).toBe(80);

			// Merchant-specific Q4 2026 rotation: American Red Cross earns 5% when activated
			const redCross = evaluateCard(
				cff,
				createDefaultEvaluationContext({
					categoryId: 'other.general',
					merchant: getMerchant('american-red-cross'),
					referenceDate: '2026-11-10',
					rotationActivationByPeriod: { [q4Key]: 'activated' }
				}),
				indexes
			);
			expect(redCross.effectiveRate).toBe(5);
			expect(redCross.isStacked).toBe(false);
		});

		it('enforces issuer-specific merchant overrides (Walmart Neighborhood Market) and Cash+ chosen categories', () => {
			const wnm = getMerchant('walmart-neighborhood-market');
			const ctxWnm = createDefaultEvaluationContext({
				categoryId: wnm.primaryCategoryId,
				merchant: wnm,
				referenceDate: '2026-12-24'
			});

			// Amex excludes Walmart Neighborhood Market from US Supermarkets via issuer override
			const bcp = evaluateCard(getCard('amex-blue-cash-preferred'), ctxWnm, indexes);
			expect(bcp.effectiveRate).toBe(1);
			expect(bcp.warnings.some((w) => /Walmart Neighborhood Market/i.test(w))).toBe(true);

			// Capital One Savor earns 3% (no override or exclusion on Walmart Neighborhood Market)
			const savor = evaluateCard(getCard('capital-one-savor'), ctxWnm, indexes);
			expect(savor.effectiveRate).toBe(3);

			// U.S. Bank Cash+ chosen utilities active 5% when scoped to Q4 2026, unchosen fast food stays conditional
			const cashPlus = getCard('us-bank-cash-plus');
			const chosenUtilities = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'bills.utilities',
					chosenCategoriesByCardPeriod: {
						'us-bank-cash-plus:2026-Q4': ['bills.utilities', 'bills.telecom.phone']
					},
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(chosenUtilities.effectiveReturnPct).toBe(5);
			expect(chosenUtilities.conditionalPotential).toBeUndefined();

			const unchosenFastFood = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'dining.fast_food',
					chosenCategoriesByCardPeriod: {
						'us-bank-cash-plus:2026-Q4': ['bills.utilities', 'bills.telecom.phone']
					},
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(unchosenFastFood.effectiveReturnPct).toBe(1);
			expect(unchosenFastFood.conditionalPotential?.potentialReturnPct).toBe(5);
		});

		it('keeps movie and furniture choices distinct from other events and hardware stores', () => {
			const cashPlus = getCard('us-bank-cash-plus');
			const choices = cashPlus.rules.filter((r) => r.selectionGroupId === 'cash-plus-5pct-choice');
			expect(choices).toHaveLength(12);
			for (const id of ['amc-theatres', 'ikea', 'ticketmaster', 'home-depot', 'target']) {
				const merchant = getMerchant(id);
				const context = createDefaultEvaluationContext({
					categoryId: merchant.primaryCategoryId,
					merchant,
					chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['cp-movies', 'cp-furniture'] },
					referenceDate: '2026-12-24'
				});
				const rate = evaluateCard(cashPlus, context, indexes).effectiveReturnPct;
				expect(rate, id).toBe(['amc-theatres', 'ikea'].includes(id) ? 5 : 1);
			}
			const movies = createDefaultEvaluationContext({
				categoryId: 'entertainment.movies',
				referenceDate: '2026-12-24'
			});
			expect(evaluateCard(getCard('capital-one-savor'), movies, indexes).effectiveReturnPct).toBe(3);
			expect(evaluateCard(getCard('citi-custom-cash'), movies, indexes).conditionalPotential).toBeUndefined();
		});

		it('only offers the Citi Custom Cash live bonus for eligible entertainment types', () => {
			const card = getCard('citi-custom-cash');
			for (const categoryId of ['entertainment.live', 'entertainment.parks', 'entertainment.attractions', 'entertainment.bowling', 'entertainment.recreation']) {
				const context = createDefaultEvaluationContext({ categoryId, referenceDate: '2026-12-24' });
				const potential = evaluateCard(card, context, indexes).conditionalPotential;
				expect(potential?.potentialReturnPct, categoryId).toBe(['entertainment.live', 'entertainment.parks'].includes(categoryId) ? 5 : undefined);
			}
		});

		it('scopes Cash+ quarterly selections strictly to the active quarter and requires reconfirmation on quarter rollover', () => {
			const cashPlus = getCard('us-bank-cash-plus');
			const bofaCcr = getCard('bofa-customized-cash');

			// 1. Unscoped chosenCategoriesByCard must NOT activate quarterly Cash+ selections
			const unscopedCashPlus = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'bills.utilities',
					chosenCategoriesByCard: { 'us-bank-cash-plus': ['bills.utilities'] },
					referenceDate: '2026-12-31'
				}),
				indexes
			);
			expect(unscopedCashPlus.effectiveReturnPct).toBe(1);
			expect(unscopedCashPlus.conditionalPotential?.potentialReturnPct).toBe(5);
			expect(unscopedCashPlus.warnings.some((w) => /requires quarterly category enrollment/i.test(w))).toBe(true);

			// 2. Q4 2026 scoped selection is active on 2026-12-31
			const q4Selection = { 'us-bank-cash-plus:2026-Q4': ['cp-utilities'] };
			const onDec31 = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'bills.utilities',
					chosenCategoriesByCardPeriod: q4Selection,
					referenceDate: '2026-12-31'
				}),
				indexes
			);
			expect(onDec31.effectiveReturnPct).toBe(5);
			expect(onDec31.conditionalPotential).toBeUndefined();

			// 3. On 2027-01-01 (Q1 2027), Q4 2026 selection automatically expires and requires reconfirmation
			const onJan1Expired = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'bills.utilities',
					chosenCategoriesByCardPeriod: q4Selection,
					referenceDate: '2027-01-01'
				}),
				indexes
			);
			expect(onJan1Expired.effectiveReturnPct).toBe(1);
			expect(onJan1Expired.conditionalPotential?.potentialReturnPct).toBe(5);
			expect(onJan1Expired.warnings.some((w) => /Q4 2026 category selections expired/i.test(w))).toBe(true);

			// 4. Reconfirming for Q1 2027 immediately restores 5%
			const onJan1Reconfirmed = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'bills.utilities',
					chosenCategoriesByCardPeriod: {
						...q4Selection,
						'us-bank-cash-plus:2027-Q1': ['cp-utilities']
					},
					referenceDate: '2027-01-01'
				}),
				indexes
			);
			expect(onJan1Reconfirmed.effectiveReturnPct).toBe(5);
			expect(onJan1Reconfirmed.conditionalPotential).toBeUndefined();

			// 5. Persistent choice cards (BofA Customized Cash) continue across quarter rollover
			const bofaOnJan1 = evaluateCard(
				bofaCcr,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					chosenCategoriesByCard: { 'bofa-customized-cash': ['bofa-ccr-choice-dining'] },
					referenceDate: '2027-01-01'
				}),
				indexes
			);
			expect(bofaOnJan1.effectiveReturnPct).toBe(3);
		});

		it('expires temporary calendar-bound cap overrides when their period rolls over while preserving still-active periods', () => {
			const cashPlus = getCard('us-bank-cash-plus');
			const bcp = getCard('amex-blue-cash-preferred');
			const ccc = getCard('citi-custom-cash');
			const uar = getCard('us-bank-altitude-reserve');

			const cashPlusQ4Cap = makeScopedCapOverrideKey(
				cashPlus.id,
				'cash-plus-5pct-qtr',
				getCapPeriodKey('quarterly', '2026-12-31')
			);
			const cashPlusQ1Cap = makeScopedCapOverrideKey(
				cashPlus.id,
				'cash-plus-5pct-qtr',
				getCapPeriodKey('quarterly', '2027-03-31')
			);
			const uarMarCap = makeScopedCapOverrideKey(
				uar.id,
				'uar-mobile-wallet-monthly',
				getCapPeriodKey('monthly', '2027-03-31')
			);
			const bcp2026Cap = makeScopedCapOverrideKey(
				bcp.id,
				'amex-bcp-grocery-annual',
				getCapPeriodKey('annual', '2026-12-31')
			);
			const bcp2027Cap = makeScopedCapOverrideKey(
				bcp.id,
				'amex-bcp-grocery-annual',
				getCapPeriodKey('annual', '2027-03-31')
			);
			const cccCycleCap = makeScopedCapOverrideKey(
				ccc.id,
				'ccc-top-category-cycle',
				getCapPeriodKey('billing_cycle', '2026-12-31')
			);

			// 1. Year-end rollover (2026-12-31 -> 2027-01-01):
			//    Quarterly (2026-Q4) and annual (2026) expire; billing_cycle is preserved.
			const yearEndOverrides = {
				[cashPlusQ4Cap]: 2000,
				[bcp2026Cap]: 6000,
				[cccCycleCap]: 500
			};

			// On 2026-12-31, Cash+ Q4 cap is exhausted -> 1%
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: 'bills.utilities',
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['cp-utilities'] },
						ephemeralCapUsedByGroup: yearEndOverrides,
						referenceDate: '2026-12-31'
					}),
					indexes
				).effectiveReturnPct
			).toBe(1);

			// On 2027-01-01, Cash+ Q4 cap override has expired -> full 5% once Q1 2027 is confirmed
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: 'bills.utilities',
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2027-Q1': ['cp-utilities'] },
						ephemeralCapUsedByGroup: yearEndOverrides,
						referenceDate: '2027-01-01'
					}),
					indexes
				).effectiveReturnPct
			).toBe(5);

			// On 2027-01-01, BCP 2026 annual cap has expired -> full 6%, while Citi Custom Cash billing_cycle stays exhausted
			expect(
				evaluateCard(
					bcp,
					createDefaultEvaluationContext({
						categoryId: 'groceries.supermarkets',
						ephemeralCapUsedByGroup: yearEndOverrides,
						referenceDate: '2027-01-01'
					}),
					indexes
				).effectiveReturnPct
			).toBe(6);

			const cccOnJan1 = evaluateCard(
				ccc,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					includeConditionalBonuses: true,
					ephemeralCapUsedByGroup: yearEndOverrides,
					referenceDate: '2027-01-01'
				}),
				indexes
			);
			expect(cccOnJan1.effectiveReturnPct).toBe(1);

			const prunedJan1 = pruneExpiredCapOverrides(yearEndOverrides, '2027-01-01');
			expect(prunedJan1).toEqual({ [cccCycleCap]: 500 });

			// 2. Mid-year quarter rollover (2027-03-31 -> 2027-04-01):
			//    Quarterly (2027-Q1) and monthly (2027-03) expire; annual (2027) and billing_cycle stay preserved!
			const midYearOverrides = {
				[cashPlusQ1Cap]: 2000,
				[uarMarCap]: 5000,
				[bcp2027Cap]: 6000,
				[cccCycleCap]: 500
			};
			const prunedApr1 = pruneExpiredCapOverrides(midYearOverrides, '2027-04-01');
			expect(prunedApr1).toEqual({
				[bcp2027Cap]: 6000,
				[cccCycleCap]: 500
			});

			// Verify BCP annual cap remains exhausted on 2027-04-01 while UAR monthly cap resets to 3%
			expect(
				evaluateCard(
					bcp,
					createDefaultEvaluationContext({
						categoryId: 'groceries.supermarkets',
						ephemeralCapUsedByGroup: midYearOverrides,
						referenceDate: '2027-04-01'
					}),
					indexes
				).effectiveReturnPct
			).toBe(1);
			expect(
				evaluateCard(
					uar,
					createDefaultEvaluationContext({
						categoryId: 'other.general',
						paymentMethod: 'apple_pay',
						ephemeralCapUsedByGroup: midYearOverrides,
						referenceDate: '2027-04-01'
					}),
					indexes
				).effectiveReturnPct
			).toBe(3);
		});

		it('prevents Cash+ selection leakage across sibling categories and enforces issuer choice limits', () => {
			const cashPlus = getCard('us-bank-cash-plus');

			// 1. Selecting groceries must NOT activate 2% on gas or restaurants
			const groceryOnlyChoice = { 'us-bank-cash-plus:2026-Q4': ['groceries.supermarkets'] };
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: 'groceries.supermarkets',
						chosenCategoriesByCardPeriod: groceryOnlyChoice,
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(2);

			const gasNotLeaked = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'gas.stations',
					chosenCategoriesByCardPeriod: groceryOnlyChoice,
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(gasNotLeaked.effectiveReturnPct).toBe(1);
			expect(gasNotLeaked.conditionalPotential?.potentialReturnPct).toBe(2);

			const diningNotLeaked = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					chosenCategoriesByCardPeriod: groceryOnlyChoice,
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(diningNotLeaked.effectiveReturnPct).toBe(1);
			expect(diningNotLeaked.conditionalPotential?.potentialReturnPct).toBe(2);

			// 2. Selecting department stores must NOT activate 5% on electronics
			const deptOnlyChoice = { 'us-bank-cash-plus:2026-Q4': ['shopping.department'] };
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: 'shopping.department',
						chosenCategoriesByCardPeriod: deptOnlyChoice,
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(5);

			const electronicsNotLeaked = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'shopping.electronics',
					chosenCategoriesByCardPeriod: deptOnlyChoice,
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(electronicsNotLeaked.effectiveReturnPct).toBe(1);
			expect(electronicsNotLeaked.conditionalPotential?.potentialReturnPct).toBe(5);

			// 3. Enforce maxSelections: Cash+ allows at most two 5% choices and one 2% choice
			const excessChoices = {
				'us-bank-cash-plus:2026-Q4': [
					'bills.utilities',
					'shopping.department',
					'dining.fast_food', // 3rd 5% choice -> exceeds limit of 2!
					'groceries.supermarkets',
					'gas' // 2nd 2% choice -> exceeds limit of 1!
				]
			};
			const thirdFivePct = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'dining.fast_food',
					chosenCategoriesByCardPeriod: excessChoices,
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(thirdFivePct.effectiveReturnPct).toBe(1);
			expect(thirdFivePct.conditionalPotential?.potentialReturnPct).toBe(5);
			expect(thirdFivePct.warnings.some((w) => /allows up to 2 selections/i.test(w))).toBe(true);

			const secondTwoPct = evaluateCard(
				cashPlus,
				createDefaultEvaluationContext({
					categoryId: 'gas.stations',
					chosenCategoriesByCardPeriod: excessChoices,
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(secondTwoPct.effectiveReturnPct).toBe(1);
			expect(secondTwoPct.warnings.some((w) => /allows up to 1 selection/i.test(w))).toBe(true);

			// 4. BofA Customized Cash enforces maxSelections: 1 for 3% choice group
			const bofaExcess = evaluateCard(
				getCard('bofa-customized-cash'),
				createDefaultEvaluationContext({
					categoryId: 'dining.restaurants',
					chosenCategoriesByCard: { 'bofa-customized-cash': ['shopping.online', 'dining'] },
					referenceDate: '2026-12-24'
				}),
				indexes
			);
			expect(bofaExcess.effectiveReturnPct).toBe(1);
			expect(bofaExcess.conditionalPotential?.potentialReturnPct).toBe(3);
			expect(bofaExcess.warnings.some((w) => /allows up to 1 selection/i.test(w))).toBe(true);
		});

		it('enforces Cash+ internet vs cellular split, Select Clothing allowlist, fast food exclusion from 2% restaurants, and Instacart 2% grocery delivery', () => {
			const cashPlus = getCard('us-bank-cash-plus');
			const xfinity = getMerchant('xfinity');
			const verizon = getMerchant('verizon-wireless');
			const mcdonalds = getMerchant('mcdonalds');
			const nike = getMerchant('nike');
			const oldNavy = getMerchant('old-navy');
			const instacart = getMerchant('instacart');

			// 1. Xfinity internet + Cell Phone selected -> 1%
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: xfinity.primaryCategoryId,
						merchant: xfinity,
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['bills.telecom.phone'] },
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(1);

			// 2. Xfinity internet + TV/Internet/Streaming selected -> 5%
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: xfinity.primaryCategoryId,
						merchant: xfinity,
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['entertainment.streaming'] },
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(5);

			// 2b. Verizon Wireless + Cell Phone selected -> 5%; + TV/Internet/Streaming -> 1%
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: verizon.primaryCategoryId,
						merchant: verizon,
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['bills.telecom.phone'] },
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(5);
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: verizon.primaryCategoryId,
						merchant: verizon,
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['entertainment.streaming'] },
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(1);

			// 2c. Chase Ink Business Cash still earns 5% on BOTH Xfinity and Verizon via bills.telecom parent
			const cic = getCard('chase-ink-business-cash');
			expect(
				evaluateCard(
					cic,
					createDefaultEvaluationContext({
						categoryId: xfinity.primaryCategoryId,
						merchant: xfinity,
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(5);
			expect(
				evaluateCard(
					cic,
					createDefaultEvaluationContext({
						categoryId: verizon.primaryCategoryId,
						merchant: verizon,
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(5);

			// 3. McDonald's (fast food) + Restaurants (2%) selected -> 1%; sit-down restaurant -> 2%; Fast Food (5%) -> 5%
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: mcdonalds.primaryCategoryId,
						merchant: mcdonalds,
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['cp-2pct-restaurants'] },
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(1);
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: 'dining.restaurants',
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['cp-2pct-restaurants'] },
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(2);
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: mcdonalds.primaryCategoryId,
						merchant: mcdonalds,
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['dining.fast_food'] },
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(5);

			// 4. Nike + Select Clothing (5%) selected -> 1% (not on allowlist); Old Navy -> 5%
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: nike.primaryCategoryId,
						merchant: nike,
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['shopping.apparel'] },
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(1);
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: oldNavy.primaryCategoryId,
						merchant: oldNavy,
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['shopping.apparel'] },
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(5);

			// 5. Instacart (grocery delivery) + Groceries (2%) selected -> 2%
			expect(
				evaluateCard(
					cashPlus,
					createDefaultEvaluationContext({
						categoryId: instacart.primaryCategoryId,
						merchant: instacart,
						chosenCategoriesByCardPeriod: { 'us-bank-cash-plus:2026-Q4': ['groceries.supermarkets'] },
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveReturnPct
			).toBe(2);
		});

		it('populates walletEvaluations and uses wallet membership on exact ties', () => {
			const res = evaluateCatalog(
				indexes,
				createDefaultEvaluationContext({
					categoryId: 'other.general',
					valuationMode: 'cash',
					walletCardIds: new Set(['wells-fargo-active-cash']),
					referenceDate: '2026-12-24'
				})
			);
			expect(res.walletEvaluations).toHaveLength(1);
			expect(res.walletEvaluations[0]?.card.id).toBe('wells-fargo-active-cash');
			// All $0 AF 2% flat cards tie on active return & fee; wallet card should rank ahead of non-wallet 2% peers
			const wfIdx = res.evaluations.findIndex((e) => e.card.id === 'wells-fargo-active-cash');
			const fidelityIdx = res.evaluations.findIndex((e) => e.card.id === 'fidelity-rewards-visa');
			expect(wfIdx).toBeLessThan(fidelityIdx);
		});

		it('enforces Phase 5 merchant-specific exceptions: WinCo debit-only, Woodman’s Discover-only, Meijer/Fred Meyer & club/grocery gas Amex exclusions', () => {
			// 1. WinCo Foods: debit/cash only -> zero eligible credit cards
			const winco = getMerchant('winco-foods');
			const wincoEval = evaluateCatalog(
				indexes,
				createDefaultEvaluationContext({
					categoryId: winco.primaryCategoryId,
					merchant: winco,
					channel: 'in_store',
					referenceDate: '2026-12-24'
				})
			);
			expect(wincoEval.bestPick).toBeUndefined();
			expect(wincoEval.evaluations.every((e) => !e.eligible)).toBe(true);
			expect(wincoEval.evaluations[0]?.ineligibleReason).toMatch(/does not accept credit cards/i);

			// 2. Woodman's Markets: Discover credit cards only in-store
			const woodmans = getMerchant('woodmans-markets');
			const woodmansEval = evaluateCatalog(
				indexes,
				createDefaultEvaluationContext({
					categoryId: woodmans.primaryCategoryId,
					merchant: woodmans,
					channel: 'in_store',
					referenceDate: '2026-12-24'
				})
			);
			const eligibleAtWoodmans = woodmansEval.evaluations.filter((e) => e.eligible);
			expect(eligibleAtWoodmans.length).toBeGreaterThan(0);
			expect(eligibleAtWoodmans.every((e) => e.card.network === 'discover')).toBe(true);

			// 3. Meijer & Fred Meyer: excluded from Amex US Supermarkets (1%), eligible on Capital One Savor (3%)
			for (const merchantId of ['meijer', 'fred-meyer']) {
				const merchant = getMerchant(merchantId);
				const ctx = createDefaultEvaluationContext({
					categoryId: merchant.primaryCategoryId,
					merchant,
					referenceDate: '2026-12-24'
				});
				const bcp = evaluateCard(getCard('amex-blue-cash-preferred'), ctx, indexes);
				expect(bcp.effectiveRate).toBe(1);
				expect(bcp.warnings.some((w) => /American Express excludes/i.test(w))).toBe(true);
				const savor = evaluateCard(getCard('capital-one-savor'), ctx, indexes);
				expect(savor.effectiveRate).toBe(3);
			}

			// 4. Sam's Club Fuel, BJ's Gas, Kroger Fuel, Safeway Fuel, Meijer Gas:
			//    excluded from BOTH Amex US Gas Stations (1%) AND Citi Costco Anywhere Visa 4% gas (1%)!
			for (const fuelId of [
				'sams-club-fuel',
				'bjs-gas',
				'kroger-fuel',
				'safeway-fuel',
				'meijer-gas'
			]) {
				const fuelMerchant = getMerchant(fuelId);
				const ctx = createDefaultEvaluationContext({
					categoryId: fuelMerchant.primaryCategoryId,
					merchant: fuelMerchant,
					referenceDate: '2026-12-24'
				});
				const bcp = evaluateCard(getCard('amex-blue-cash-preferred'), ctx, indexes);
				expect(bcp.effectiveRate).toBe(1);
				expect(bcp.warnings.some((w) => /American Express excludes/i.test(w))).toBe(true);

				const costcoVisa = evaluateCard(getCard('citi-costco-anywhere'), ctx, indexes);
				expect(costcoVisa.effectiveRate).toBe(1);
				expect(costcoVisa.warnings.some((w) => /Citi excludes/i.test(w))).toBe(true);
			}

			// Preserve Costco Gas 5% and qualifying standalone station (Shell) 4% on Citi Costco Anywhere Visa
			const costcoGas = getMerchant('costco-gas');
			expect(
				evaluateCard(
					getCard('citi-costco-anywhere'),
					createDefaultEvaluationContext({
						categoryId: costcoGas.primaryCategoryId,
						merchant: costcoGas,
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveRate
			).toBe(5);

			const shell = getMerchant('shell');
			expect(
				evaluateCard(
					getCard('citi-costco-anywhere'),
					createDefaultEvaluationContext({
						categoryId: shell.primaryCategoryId,
						merchant: shell,
						referenceDate: '2026-12-24'
					}),
					indexes
				).effectiveRate
			).toBe(4);

			// 5. Specialty food stores & small corner stores (groceries.specialty) do NOT earn Amex 6%/4x supermarket bonuses
			const specialtyCtx = createDefaultEvaluationContext({
				categoryId: 'groceries.specialty',
				searchConfidence: 'inferred',
				referenceDate: '2026-12-24'
			});
			expect(evaluateCard(getCard('amex-blue-cash-preferred'), specialtyCtx, indexes).effectiveRate).toBe(
				1
			);
			expect(evaluateCard(getCard('amex-gold'), specialtyCtx, indexes).effectiveRate).toBe(1);
			const specialtyRanking = evaluateCatalog(indexes, specialtyCtx);
			expect(specialtyRanking.bestPick?.effectiveReturnPct).toBe(2);
		});
	});
});
