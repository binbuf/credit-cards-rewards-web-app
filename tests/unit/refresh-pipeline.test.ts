import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildStaticCatalog } from '../../scripts/build-catalog.js';
import { loadRawCatalog } from '../../scripts/lib/load-raw-data.js';
import {
	analyzeChangedSource,
	matchCommunityFeedCards,
	parseCommunityFeedRecords
} from '../../scripts/lib/refresh-adapters.js';
import { conditionalFetchSource, sha256String } from '../../scripts/lib/refresh-fetcher.js';
import {
	auditCatalogFreshness,
	planDueSources,
	reconcileRotationLifecycle,
	shouldRunScheduledRefresh
} from '../../scripts/lib/refresh-planner.js';
import { createEmptyRefreshState, loadRefreshState } from '../../scripts/lib/refresh-state.js';
import { runDataRefresh } from '../../scripts/refresh-data.js';
import {
	buildCatalogIndexes,
	createDefaultEvaluationContext,
	evaluateCatalog
} from '../../src/lib/engine/index.js';
import {
	CompiledCatalogSchema,
	type CreditCard,
	type RotationalSchedule,
	type SourceConfig
} from '../../src/lib/schemas/index.js';

const DATA_DIR = resolve(process.cwd(), 'data');
const WORKFLOW_PATH = resolve(process.cwd(), '.github', 'workflows', 'data-refresh.yml');

/**
 * Isolated synthetic fixtures so unit tests never break when live `data/rotations/schedules.json`
 * progresses through future quarters or gets updated by automated refresh PRs.
 */
function createSyntheticFixtures(): {
	rotations: RotationalSchedule[];
	sources: SourceConfig[];
	cards: CreditCard[];
} {
	const rotations: RotationalSchedule[] = [
		{
			id: 'chase-freedom-flex-quarterly',
			cardIds: ['chase-freedom-flex'],
			cadence: 'quarterly',
			announcementLeadDays: 18,
			eligibility: 'requires_activation',
			activationUrl: 'https://www.chase.com/personal/credit-cards/freedom/freedomfive',
			periods: [
				{
					id: '2026-Q4',
					label: 'Q4 2026 (Oct – Dec)',
					startDate: '2026-10-01',
					endDate: '2026-12-31',
					activationDeadline: '2026-12-14',
					rate: 5,
					additiveBonusDelta: 4,
					stackableWithStaticRules: true,
					capGroup: {
						id: 'fixture-cff-2026-q4-cap',
						label: 'Q4 2026 cap',
						amountUsd: 1500,
						period: 'quarterly',
						postCapRate: 1,
						assumptionDisclosure: 'Assumes $1,500 cap'
					},
					status: 'confirmed',
					categories: [{ label: 'Dining', categoryIds: ['dining'] }],
					authoritativeSourceUrl: 'https://media.chase.com/news/chase-freedom-2026-q4-categories',
					verifiedAt: '2026-12-24'
				},
				{
					id: '2027-Q1',
					label: 'Q1 2027 (Jan – Mar)',
					startDate: '2027-01-01',
					endDate: '2027-03-31',
					activationDeadline: '2027-03-14',
					rate: 5,
					additiveBonusDelta: 4,
					stackableWithStaticRules: true,
					capGroup: {
						id: 'fixture-cff-2027-q1-cap',
						label: 'Q1 2027 cap',
						amountUsd: 1500,
						period: 'quarterly',
						postCapRate: 1,
						assumptionDisclosure: 'Assumes $1,500 cap'
					},
					status: 'confirmed',
					categories: [{ label: 'Grocery Stores', categoryIds: ['groceries.supermarkets'] }],
					authoritativeSourceUrl: 'https://media.chase.com/news/chase-freedom-2027-q1-categories',
					verifiedAt: '2026-12-24'
				},
				{
					id: '2027-Q2',
					label: 'Q2 2027 (Apr – Jun)',
					startDate: '2027-04-01',
					endDate: '2027-06-30',
					activationDeadline: '2027-06-14',
					rate: 5,
					additiveBonusDelta: 4,
					stackableWithStaticRules: true,
					capGroup: {
						id: 'fixture-cff-2027-q2-cap',
						label: 'Q2 2027 cap',
						amountUsd: 1500,
						period: 'quarterly',
						postCapRate: 1,
						assumptionDisclosure: 'Assumes $1,500 cap'
					},
					status: 'announced_upcoming',
					categories: [{ label: 'Gas Stations', categoryIds: ['gas.stations'] }],
					authoritativeSourceUrl: 'https://media.chase.com/news/chase-freedom-2027-q1-categories',
					verifiedAt: '2026-12-24'
				}
			]
		},
		{
			id: 'discover-it-quarterly',
			cardIds: ['discover-it-cash-back'],
			cadence: 'quarterly',
			announcementLeadDays: 30,
			eligibility: 'requires_activation',
			activationUrl: 'https://www.discover.com/credit-cards/cash-back/cashback-calendar.html',
			periods: [
				{
					id: '2026-Q4',
					label: 'Q4 2026 (Oct – Dec)',
					startDate: '2026-10-01',
					endDate: '2026-12-31',
					activationDeadline: '2026-12-31',
					rate: 5,
					additiveBonusDelta: 4,
					stackableWithStaticRules: false,
					capGroup: {
						id: 'fixture-disc-2026-q4-cap',
						label: 'Q4 2026 cap',
						amountUsd: 1500,
						period: 'quarterly',
						postCapRate: 1,
						assumptionDisclosure: 'Assumes $1,500 cap'
					},
					status: 'confirmed',
					categories: [{ label: 'Restaurants', categoryIds: ['dining'] }],
					authoritativeSourceUrl:
						'https://www.discover.com/credit-cards/cash-back/cashback-calendar.html',
					verifiedAt: '2026-12-24'
				},
				{
					id: '2027-Q1',
					label: 'Q1 2027 (Jan – Mar)',
					startDate: '2027-01-01',
					endDate: '2027-03-31',
					activationDeadline: '2027-03-31',
					rate: 5,
					additiveBonusDelta: 4,
					stackableWithStaticRules: false,
					capGroup: {
						id: 'fixture-disc-2027-q1-cap',
						label: 'Q1 2027 cap',
						amountUsd: 1500,
						period: 'quarterly',
						postCapRate: 1,
						assumptionDisclosure: 'Assumes $1,500 cap'
					},
					status: 'confirmed',
					categories: [{ label: 'Grocery Stores', categoryIds: ['groceries.supermarkets'] }],
					authoritativeSourceUrl:
						'https://www.discover.com/credit-cards/cash-back/cashback-calendar.html',
					verifiedAt: '2026-12-24'
				},
				{
					id: '2027-Q2',
					label: 'Q2 2027 (Apr – Jun)',
					startDate: '2027-04-01',
					endDate: '2027-06-30',
					activationDeadline: '2027-06-30',
					rate: 5,
					additiveBonusDelta: 4,
					stackableWithStaticRules: false,
					capGroup: {
						id: 'fixture-disc-2027-q2-cap',
						label: 'Q2 2027 cap',
						amountUsd: 1500,
						period: 'quarterly',
						postCapRate: 1,
						assumptionDisclosure: 'Assumes $1,500 cap'
					},
					status: 'pending_announcement',
					categories: [],
					authoritativeSourceUrl:
						'https://www.discover.com/credit-cards/cash-back/cashback-calendar.html'
				}
			]
		}
	];

	const sources: SourceConfig[] = [
		{
			id: 'chase-freedom-calendar',
			kind: 'rotation',
			name: 'Chase Freedom 5% Quarterly Calendar',
			authoritative: true,
			targetFile: 'data/rotations/schedules.json',
			scheduleId: 'chase-freedom-flex-quarterly',
			adapter: 'chase-calendar',
			url: 'https://www.chase.com/personal/credit-cards/freedom/freedomfive',
			checkIntervalDays: 30,
			windowCheckIntervalDays: 3,
			announcementLeadDays: 18
		},
		{
			id: 'discover-cashback-calendar',
			kind: 'rotation',
			name: 'Discover it 5% Cashback Calendar',
			authoritative: true,
			targetFile: 'data/rotations/schedules.json',
			scheduleId: 'discover-it-quarterly',
			adapter: 'discover-calendar',
			url: 'https://www.discover.com/credit-cards/cash-back/cashback-calendar.html',
			checkIntervalDays: 30,
			windowCheckIntervalDays: 3,
			announcementLeadDays: 30
		},
		{
			id: 'community-card-bonuses-signal',
			kind: 'secondary_signal',
			name: 'Open Community Credit Card Catalog (Advisory Signal Only)',
			authoritative: false,
			targetFile: 'data/cards/',
			adapter: 'community-json-diff',
			url: 'https://raw.githubusercontent.com/andenacitelli/credit-card-bonuses-api/master/exports/data.json',
			checkIntervalDays: 14
		}
	];

	const cards: CreditCard[] = [
		{
			id: 'amex-platinum',
			name: 'The Platinum Card from American Express',
			issuerId: 'amex',
			issuerName: 'American Express',
			network: 'amex',
			region: 'US',
			currencyId: 'amex-mr',
			annualFeeUsd: 895,
			foreignTransactionFeePct: 0,
			baseRate: 1,
			stackingMode: 'highest_only',
			capGroups: [],
			selectionGroups: [],
			rules: [],
			cardType: 'personal',
			highlights: ['5x Flights'],
			visual: {
				surface: 'metallic',
				backgroundCss: 'linear-gradient(135deg, #cbd5e1, #64748b)',
				accentColor: '#94a3b8',
				textColor: 'dark',
				chipStyle: 'silver'
			},
			provenance: {
				authoritativeTermsUrl: 'https://www.americanexpress.com/us/credit-cards/card/platinum/',
				lastVerifiedAt: '2026-12-24',
				verifiedBy: 'manual',
				status: 'active'
			}
		}
	];

	return { rotations, sources, cards };
}

describe('Phase 4 automated reward refresh pipeline & freshness governance', () => {
	describe('corrected schedule guard & due-source planner (isolated fixtures)', () => {
		it('runs on routine Mondays and skips early-month Thursdays when upcoming rotations are already confirmed', () => {
			const { rotations } = createSyntheticFixtures();

			// Monday Dec 7, 2026 -> routine weekly check
			expect(
				shouldRunScheduledRefresh({
					now: new Date('2026-12-07T06:00:00Z'),
					eventName: 'schedule',
					forceCheck: false,
					rotations
				}).shouldRun
			).toBe(true);

			// Thursday Dec 3, 2026 (day < 14, Q1 2027 confirmed on both schedules) -> SKIP!
			expect(
				shouldRunScheduledRefresh({
					now: new Date('2026-12-03T06:00:00Z'),
					eventName: 'schedule',
					forceCheck: false,
					rotations
				}).shouldRun
			).toBe(false);

			// Thursday Mar 18, 2027 (day >= 14, Discover Q2 2027 pending_announcement within 30d) -> RUN!
			expect(
				shouldRunScheduledRefresh({
					now: new Date('2027-03-18T06:00:00Z'),
					eventName: 'schedule',
					forceCheck: false,
					rotations
				}).shouldRun
			).toBe(true);

			// force_check overrides schedule guard
			expect(
				shouldRunScheduledRefresh({
					now: new Date('2026-12-03T06:00:00Z'),
					eventName: 'schedule',
					forceCheck: true,
					rotations
				}).shouldRun
			).toBe(true);
		});

		it('respects nextCheckAfter and switches to windowCheckIntervalDays when entering a pending announcement window', () => {
			const { rotations, sources } = createSyntheticFixtures();
			const now = new Date('2027-03-10T06:00:00Z');
			const state = createEmptyRefreshState(now);
			state.sources['discover-cashback-calendar'] = {
				lastCheckedAt: '2027-03-06T06:00:00.000Z',
				nextCheckAfter: '2027-04-05T06:00:00.000Z',
				consecutiveFailures: 0
			};
			state.sources['chase-freedom-calendar'] = {
				lastCheckedAt: '2027-03-06T06:00:00.000Z',
				nextCheckAfter: '2027-04-05T06:00:00.000Z',
				consecutiveFailures: 0
			};

			const plans = planDueSources({
				sources,
				rotations,
				state,
				now,
				forceCheck: false
			});

			const discoverPlan = plans.find((p) => p.source.id === 'discover-cashback-calendar')!;
			const chasePlan = plans.find((p) => p.source.id === 'chase-freedom-calendar')!;

			expect(discoverPlan.inAnnouncementWindow).toBe(true);
			expect(discoverPlan.intervalDays).toBe(3);
			expect(discoverPlan.due).toBe(true);

			expect(chasePlan.inAnnouncementWindow).toBe(false);
			expect(chasePlan.intervalDays).toBe(30);
			expect(chasePlan.due).toBe(false);
		});
	});

	describe('conditional HTTP fetcher & resilient error handling', () => {
		it('sends ETag/Last-Modified headers and preserves metadata cleanly on 304 Not Modified and unchanged content hash', async () => {
			const { sources } = createSyntheticFixtures();
			const source = sources.find((s) => s.id === 'chase-freedom-calendar')!;
			const now = new Date('2026-12-24T06:00:00Z');
			let capturedHeaders: Record<string, string> = {};

			const plan = {
				source,
				due: true,
				inAnnouncementWindow: false,
				intervalDays: 30,
				reason: 'due',
				previousState: {
					etag: '"v1-etag"',
					lastModified: 'Mon, 01 Dec 2026 06:00:00 GMT',
					lastContentHash: sha256String('same-body'),
					consecutiveFailures: 1
				}
			};

			const res304 = await conditionalFetchSource(plan, {
				now,
				fetchFn: async (_input, init) => {
					capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
					return new Response(null, { status: 304, headers: { etag: '"v1-etag"' } });
				}
			});

			expect(capturedHeaders['if-none-match']).toBe('"v1-etag"');
			expect(capturedHeaders['if-modified-since']).toBe('Mon, 01 Dec 2026 06:00:00 GMT');
			expect(res304.outcome).toBe('not_modified');
			expect(res304.nextState.consecutiveFailures).toBe(0);
			expect(res304.nextState.etag).toBe('"v1-etag"');
			expect(res304.nextState.lastContentHash).toBe(sha256String('same-body'));
			expect(res304.requiresMaintenanceAlert).toBe(false);

			const resSameHash = await conditionalFetchSource(plan, {
				now,
				fetchFn: async () =>
					new Response('same-body', { status: 200, headers: { etag: '"v2-etag"' } })
			});
			expect(resSameHash.outcome).toBe('unchanged_hash');
			expect(resSameHash.nextState.etag).toBe('"v2-etag"');
			expect(resSameHash.requiresMaintenanceAlert).toBe(false);
		});

		it('alerts on consecutiveFailures >= 2 outside announcement window and immediately (>= 1) inside window', async () => {
			const { sources } = createSyntheticFixtures();
			const source = sources.find((s) => s.id === 'discover-cashback-calendar')!;
			const now = new Date('2027-03-15T06:00:00Z');

			const firstRoutineFail = await conditionalFetchSource(
				{
					source,
					due: true,
					inAnnouncementWindow: false,
					intervalDays: 30,
					reason: 'due',
					previousState: { consecutiveFailures: 0 }
				},
				{
					now,
					fetchFn: async () => new Response('Forbidden', { status: 403, statusText: 'Forbidden' })
				}
			);
			expect(firstRoutineFail.outcome).toBe('error');
			expect(firstRoutineFail.nextState.consecutiveFailures).toBe(1);
			expect(firstRoutineFail.requiresMaintenanceAlert).toBe(false);

			const secondRoutineFail = await conditionalFetchSource(
				{
					source,
					due: true,
					inAnnouncementWindow: false,
					intervalDays: 30,
					reason: 'due',
					previousState: firstRoutineFail.nextState
				},
				{
					now,
					fetchFn: async () => new Response('Too Many Requests', { status: 429 })
				}
			);
			expect(secondRoutineFail.nextState.consecutiveFailures).toBe(2);
			expect(secondRoutineFail.requiresMaintenanceAlert).toBe(true);

			const firstWindowFail = await conditionalFetchSource(
				{
					source,
					due: true,
					inAnnouncementWindow: true,
					intervalDays: 3,
					reason: 'window due',
					previousState: { consecutiveFailures: 0 }
				},
				{
					now,
					fetchFn: async () => {
						throw new Error('Network timeout');
					}
				}
			);
			expect(firstWindowFail.outcome).toBe('error');
			expect(firstWindowFail.requiresMaintenanceAlert).toBe(true);
		});
	});

	describe('rotation lifecycle reconciliation, freshness audit, and provenance-safe adapters', () => {
		it('promotes already-verified announced_upcoming periods when active and adds pending placeholders without fabricating verifiedAt', () => {
			const { rotations } = createSyntheticFixtures();

			const april1 = reconcileRotationLifecycle(rotations, '2027-04-01');
			const chaseQ2 = april1.updatedRotations
				.find((s) => s.id === 'chase-freedom-flex-quarterly')!
				.periods.find((p) => p.id === '2027-Q2')!;
			const discoverQ2 = april1.updatedRotations
				.find((s) => s.id === 'discover-it-quarterly')!
				.periods.find((p) => p.id === '2027-Q2')!;

			expect(chaseQ2.status).toBe('confirmed');
			expect(chaseQ2.verifiedAt).toBe('2026-12-24');
			expect(discoverQ2.status).toBe('pending_announcement');
			expect(april1.changes.some((c) => c.kind === 'promoted_confirmed' && c.periodId === '2027-Q2')).toBe(
				true
			);

			// Re-running on already-promoted data is idempotent (zero duplicate changes)
			const april2 = reconcileRotationLifecycle(april1.updatedRotations, '2027-04-02');
			expect(april2.changes).toEqual([]);

			const june15 = reconcileRotationLifecycle(april1.updatedRotations, '2027-06-15');
			const chaseQ3 = june15.updatedRotations
				.find((s) => s.id === 'chase-freedom-flex-quarterly')!
				.periods.find((p) => p.id === '2027-Q3');
			expect(chaseQ3?.status).toBe('pending_announcement');
			expect(chaseQ3?.categories).toEqual([]);
			expect(chaseQ3?.verifiedAt).toBeUndefined();
		});

		it('flags stale cards and pending/missing active rotations in freshness audit', () => {
			const { cards, rotations } = createSyntheticFixtures();
			const findings = auditCatalogFreshness({
				cards,
				rotations,
				referenceDate: '2027-04-05',
				staleCardWarningDays: 90
			});
			expect(
				findings.some(
					(f) => f.severity === 'action_required' && f.scope === 'rotation:discover-it-quarterly:2027-Q2'
				)
			).toBe(true);
			expect(findings.some((f) => f.severity === 'warning' && f.scope === 'card:amex-platinum')).toBe(
				true
			);
		});

		it('matches realistic issuer-separated community feed records across the catalog, reports unmatched & ambiguous matches, and stays strictly advisory', () => {
			const { data: liveCatalog } = loadRawCatalog(DATA_DIR);
			expect(liveCatalog).not.toBeNull();
			const liveCards = liveCatalog!.cards;
			const communitySource = liveCatalog!.sources.find(
				(s) => s.id === 'community-card-bonuses-signal'
			)!;

			// Realistic fixture modeled directly on andenacitelli/credit-card-bonuses-api/exports/data.json
			// where `issuer` is separated from `name` and personal/business/co-brand siblings coexist.
			const realisticFeed = [
				{ cardId: 'cafe43d37256bec116dff4be6cced2cf', issuer: 'AMERICAN_EXPRESS', name: 'Gold', isBusiness: false, annualFee: 325, discontinued: false },
				{ cardId: '191f603ca5af9306d5db0fb208e9a646', issuer: 'AMERICAN_EXPRESS', name: 'Business Gold', isBusiness: true, annualFee: 375, discontinued: false },
				{ cardId: 'ec1872dfd8a65491a33bae2da4dd487f', issuer: 'AMERICAN_EXPRESS', name: 'Platinum', isBusiness: false, annualFee: 995, discontinued: false },
				{ cardId: '656a6a4296d40de4c62cc3ec888e5018', issuer: 'AMERICAN_EXPRESS', name: 'Business Platinum', isBusiness: true, annualFee: 695, discontinued: false },
				{ cardId: '7eb93f5f9ab64e1c12b82ec8822c25ef', issuer: 'AMERICAN_EXPRESS', name: 'Platinum (Schwab)', isBusiness: false, annualFee: 895, discontinued: false },
				{ cardId: 'ab55a96910ffc7f31fc1605c99430ec5', issuer: 'AMERICAN_EXPRESS', name: 'Platinum (Morgan Stanley)', isBusiness: false, annualFee: 895, discontinued: false },
				{ cardId: '04abf9273e03fbe626fe80a9ffd53523', issuer: 'AMERICAN_EXPRESS', name: 'Blue Cash Preferred', isBusiness: false, annualFee: 95, discontinued: false },
				{ cardId: 'b628058009b9f1a24093028750e18112', issuer: 'AMERICAN_EXPRESS', name: 'Blue Cash Preferred (Morgan Stanley)', isBusiness: false, annualFee: 95, discontinued: false },
				{ cardId: '6980c320c341292b63273e4362601aa8', issuer: 'AMERICAN_EXPRESS', name: 'Blue Cash Everyday', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: 'ad9a96ed5f730a79d0171f1f8ca92d0c', issuer: 'AMERICAN_EXPRESS', name: 'Green', isBusiness: false, annualFee: 150, discontinued: false },
				{ cardId: 'f2461735a56702c428c209486e2f9e55', issuer: 'BANK_OF_AMERICA', name: 'Customized Cash Rewards', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: '98db04658d4deee69293bd67bd2fd341', issuer: 'BANK_OF_AMERICA', name: 'Unlimited Cash Rewards', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: 'fecfaab2c32f3edd5d97eafd8f3f19d6', issuer: 'BANK_OF_AMERICA', name: 'Travel Rewards', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: '9aa036266b8cc7e7512a630efdecae0b', issuer: 'CAPITAL_ONE', name: 'Venture X', isBusiness: false, annualFee: 395, discontinued: false },
				{ cardId: '1d2ff07648fdd4b06d89ef0309f1c4cb', issuer: 'CAPITAL_ONE', name: 'Venture X Business', isBusiness: true, annualFee: 395, discontinued: false },
				{ cardId: '4a7a8036e514f187ca7c41b31925251e', issuer: 'CAPITAL_ONE', name: 'Venture Rewards', isBusiness: false, annualFee: 95, discontinued: false },
				{ cardId: '2d16431e0caee645b420cc3d3255b2ee', issuer: 'CAPITAL_ONE', name: 'Savor', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: '66f7413248c7f2c61ce1e8008685eac2', issuer: 'CAPITAL_ONE', name: 'Quicksilver', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: '57f8a819c3bb4c6aa494016703281f35', issuer: 'CHASE', name: 'Sapphire Preferred', isBusiness: false, annualFee: 95, discontinued: false },
				{ cardId: '77e3ef2fc9c35498ba1a3f46a63235cb', issuer: 'CHASE', name: 'Sapphire Reserve', isBusiness: false, annualFee: 795, discontinued: false },
				{ cardId: '5d8c589d1e7c1294d04fa6e4a2685624', issuer: 'CHASE', name: 'Sapphire Reserve Business', isBusiness: true, annualFee: 795, discontinued: false },
				{ cardId: '6ba7f561f6a4f7f2934bec25bd9a3130', issuer: 'CHASE', name: 'Freedom Flex', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: '3a9ea798ce73485fc8456280fd4b1816', issuer: 'CHASE', name: 'Freedom Unlimited', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: 'f4d8c429f58f9f74944a9108bcae4a22', issuer: 'CHASE', name: 'Amazon Prime', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: '8ec7f405d03afa62eaeea7e197a29e8a', issuer: 'CHASE', name: 'Ink Business Cash', isBusiness: true, annualFee: 0, discontinued: false },
				{ cardId: '49fe6c73c0e823a89346979f50d5b981', issuer: 'CITI', name: 'Custom Cash', isBusiness: false, annualFee: 0, discontinued: true },
				{ cardId: '06b9a384d710e73db7f0ded7613c9c4b', issuer: 'CITI', name: 'Double Cash', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: 'd7e2e5b5e595ca6510c101349c914513', issuer: 'CITI', name: 'Strata Premier', isBusiness: false, annualFee: 95, discontinued: false },
				{ cardId: '5fe8bf9df0f88d3dd13772292303f73e', issuer: 'CITI', name: 'Costco Anywhere Visa', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: 'dae75a5609dea8f39f750f4b225d2c5c', issuer: 'DISCOVER', name: 'Discover It', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: '78726438553c1f6b63383f3bac6df57b', issuer: 'US_BANK', name: 'Cash+', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: 'b523a3cc7d6d355737b1c4dda1eb7a04', issuer: 'US_BANK', name: 'Altitude Go', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: 'f81e751b8d46af2e7c84cc4cf4083dec', issuer: 'US_BANK', name: 'Altitude Reserve', isBusiness: false, annualFee: 400, discontinued: true },
				{ cardId: 'ce08e0bddd774433cb77be87f5d6af76', issuer: 'WELLS_FARGO', name: 'Autograph', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: 'df2960b75b50536daa6e05a33479b198', issuer: 'WELLS_FARGO', name: 'Active Cash', isBusiness: false, annualFee: 0, discontinued: false },
				{ cardId: 'd1fcd95962c94d1b56d691fda30acead', issuer: 'WELLS_FARGO', name: 'Autograph Journey', isBusiness: false, annualFee: 95, discontinued: false }
			];

			const parsedRecords = parseCommunityFeedRecords(realisticFeed);

			// 1. With stable externalIds: 29/33 non-discontinued catalog cards match deterministically
			const reportWithIds = matchCommunityFeedCards(liveCards, parsedRecords);
			expect(reportWithIds.totalActiveCards).toBe(33);
			expect(reportWithIds.matched).toHaveLength(29);
			expect(reportWithIds.matched.every((m) => m.matchMethod === 'external_id')).toBe(true);
			expect(reportWithIds.ambiguous).toEqual([]);
			expect(reportWithIds.unmatched.map((u) => u.card.id).sort()).toEqual([
				'apple-card',
				'chase-freedom-legacy',
				'discover-it-miles',
				'fidelity-rewards-visa'
			]);

			// 2. Without externalIds (issuer-aware fallback only): issuer-separated names like
			//    CHASE / "Freedom Flex" -> "Chase Freedom Flex" and AMERICAN_EXPRESS / "Gold" -> "American Express Gold Card"
			//    match cleanly without colliding with Business or co-brand variants!
			const cardsWithoutExternalIds = liveCards.map((c) => ({
				...c,
				provenance: { ...c.provenance, externalIds: undefined }
			}));
			const fallbackReport = matchCommunityFeedCards(cardsWithoutExternalIds, parsedRecords);
			expect(fallbackReport.matched.length).toBeGreaterThanOrEqual(27);
			expect(fallbackReport.ambiguous).toEqual([]);
			const fallbackById = new Map(fallbackReport.matched.map((m) => [m.card.id, m.record]));
			expect(fallbackById.get('chase-freedom-flex')?.name).toBe('Freedom Flex');
			expect(fallbackById.get('amex-gold')?.name).toBe('Gold');
			expect(fallbackById.get('amex-platinum')?.name).toBe('Platinum');
			expect(fallbackById.get('us-bank-cash-plus')?.name).toBe('Cash+');
			expect(fallbackById.get('chase-ink-business-cash')?.isBusiness).toBe(true);
			// Discover it Miles must NOT falsely match "Discover It"
			expect(fallbackById.has('discover-it-miles')).toBe(false);

			// 3. Full adapter output reports BOTH fee discrepancies and unmatched coverage, strictly advisory-only
			const signals = analyzeChangedSource({
				source: communitySource,
				body: JSON.stringify(realisticFeed),
				cards: liveCards,
				rotations: liveCatalog!.rotations,
				referenceDate: '2026-12-24'
			});
			expect(signals.every((s) => s.authoritative === false)).toBe(true);
			const feeSignal = signals.find((s) => s.summary.includes('annual-fee difference'));
			expect(feeSignal?.severity).toBe('advisory');
			expect(
				feeSignal?.details.some((d) => /Platinum.*\$895 vs advisory feed \$995/i.test(d))
			).toBe(true);
			const unmatchedSignal = signals.find((s) => s.summary.includes('unmatched'));
			expect(unmatchedSignal?.severity).toBe('advisory');
			expect(unmatchedSignal?.details.some((d) => d.includes('apple-card'))).toBe(true);
			expect(unmatchedSignal?.details.some((d) => d.includes('discover-it-miles'))).toBe(true);
		});

		it('detects and reports ambiguous matches (duplicate external cardId and multi-candidate fallback) and stale mapped IDs without guessing', () => {
			const { cards, rotations, sources } = createSyntheticFixtures();
			const communitySource = sources.find((s) => s.id === 'community-card-bonuses-signal')!;

			const baseCard = cards[0]!;
			const testCards: CreditCard[] = [
				{
					...baseCard,
					id: 'chase-freedom-flex',
					name: 'Chase Freedom Flex',
					issuerId: 'chase',
					issuerName: 'Chase',
					annualFeeUsd: 0,
					provenance: { ...baseCard.provenance, externalIds: undefined }
				},
				{
					...baseCard, // amex-platinum (duplicate cardId in feed -> tests externalId ambiguity)
					provenance: {
						...baseCard.provenance,
						externalIds: { creditCardBonusesApi: 'dup-plat-id-0001' }
					}
				},
				{
					...baseCard,
					id: 'chase-freedom-missing',
					name: 'Chase Freedom Missing',
					issuerId: 'chase',
					issuerName: 'Chase',
					annualFeeUsd: 0,
					provenance: {
						...baseCard.provenance,
						externalIds: { creditCardBonusesApi: 'stale-missing-id-9999' }
					}
				}
			];

			const ambiguousFeed = [
				// Duplicate cardId for amex-platinum with conflicting fees
				{ cardId: 'dup-plat-id-0001', issuer: 'AMERICAN_EXPRESS', name: 'Platinum', isBusiness: false, annualFee: 895 },
				{ cardId: 'dup-plat-id-0001', issuer: 'AMERICAN_EXPRESS', name: 'Platinum', isBusiness: false, annualFee: 1295 },
				// Two identical issuer+name fallback entries for chase-freedom-flex
				{ cardId: 'cff-a', issuer: 'CHASE', name: 'Freedom Flex', isBusiness: false, annualFee: 0 },
				{ cardId: 'cff-b', issuer: 'CHASE', name: 'Freedom Flex Card', isBusiness: false, annualFee: 95 }
			];

			const signals = analyzeChangedSource({
				source: communitySource,
				body: JSON.stringify(ambiguousFeed),
				cards: testCards,
				rotations,
				referenceDate: '2026-12-24'
			});

			// Ambiguous cards must NOT emit bogus annual-fee diffs
			expect(signals.some((s) => s.summary.includes('annual-fee difference'))).toBe(false);

			// Ambiguous match signal must surface both cards and the duplicate ID
			const ambSignal = signals.find((s) => s.summary.includes('ambiguous'));
			expect(ambSignal?.severity).toBe('parse_warning');
			expect(ambSignal?.authoritative).toBe(false);
			expect(ambSignal?.details.some((d) => d.includes('dup-plat-id-0001'))).toBe(true);
			expect(ambSignal?.details.some((d) => d.includes('chase-freedom-flex'))).toBe(true);

			// Missing mapped externalId must surface as parse_warning
			const missingSignal = signals.find((s) => s.summary.includes('stale/missing external ID'));
			expect(missingSignal?.severity).toBe('parse_warning');
			expect(missingSignal?.details.some((d) => d.includes('stale-missing-id-9999'))).toBe(true);
		});
	});

	describe('end-to-end runDataRefresh, advisory surfacing & refreshed-catalog verification', () => {
		it('surfaces advisory annual-fee discrepancies and stale-card warnings via maintenance issue even with zero data/ diffs', async () => {
			const tempRoot = mkdtempSync(join(tmpdir(), 'cardwise-advisory-test-'));
			try {
				const tempData = join(tempRoot, 'data');
				cpSync(DATA_DIR, tempData, { recursive: true });
				const stateFile = join(tempRoot, '.cache', 'refresh-state.json');
				const reportFile = join(tempRoot, '.cache', 'refresh-report.json');
				const prBodyFile = join(tempRoot, '.cache', 'pr-body.md');
				const issueBodyFile = join(tempRoot, '.cache', 'maintenance-issue.md');

				// Case A: ONLY a secondary annual-fee discrepancy using realistic issuer-separated feed format (zero data/ diffs)
				const amexBefore = readFileSync(join(tempData, 'cards', 'amex.json'), 'utf-8');
				const chaseBefore = readFileSync(join(tempData, 'cards', 'chase.json'), 'utf-8');
				const feeRun = await runDataRefresh({
					dataDir: tempData,
					stateFilePath: stateFile,
					reportFilePath: reportFile,
					prBodyFilePath: prBodyFile,
					issueBodyFilePath: issueBodyFile,
					now: new Date('2026-12-28T06:00:00Z'),
					eventName: 'workflow_dispatch',
					forceCheck: true,
					politeDelayMs: 0,
					fetchFn: async (input) => {
						const url = String(input);
						if (url.includes('credit-card-bonuses-api')) {
							return new Response(
								JSON.stringify([
									{
										cardId: 'ec1872dfd8a65491a33bae2da4dd487f',
										issuer: 'AMERICAN_EXPRESS',
										name: 'Platinum',
										isBusiness: false,
										annualFee: 995
									},
									{
										cardId: '6ba7f561f6a4f7f2934bec25bd9a3130',
										issuer: 'CHASE',
										name: 'Freedom Flex',
										isBusiness: false,
										annualFee: 49
									}
								]),
								{ status: 200, headers: { 'content-type': 'application/json' } }
							);
						}
						return new Response(null, { status: 304 });
					}
				});

				expect(feeRun.hasDataChanges).toBe(false);
				expect(feeRun.needsMaintenanceIssue).toBe(true);
				expect(existsSync(prBodyFile)).toBe(false);
				expect(existsSync(issueBodyFile)).toBe(true);
				// Strictly advisory-only: cards on disk are completely untouched
				expect(readFileSync(join(tempData, 'cards', 'amex.json'), 'utf-8')).toBe(amexBefore);
				expect(readFileSync(join(tempData, 'cards', 'chase.json'), 'utf-8')).toBe(chaseBefore);
				const feeIssueBody = readFileSync(issueBodyFile, 'utf-8');
				expect(feeIssueBody).toContain('Advisory Signals & Secondary Discrepancies');
				expect(feeIssueBody).toContain('$895 vs advisory feed $995');
				expect(feeIssueBody).toContain('Chase Freedom Flex');
				expect(feeIssueBody).toContain('$0 vs advisory feed $49');

				// Case B: ONLY stale-card warnings (offline audit with 1-day stale threshold, zero data/ diffs)
				const staleIssueFile = join(tempRoot, '.cache', 'stale-issue.md');
				const staleRun = await runDataRefresh({
					dataDir: tempData,
					stateFilePath: stateFile,
					reportFilePath: reportFile,
					prBodyFilePath: prBodyFile,
					issueBodyFilePath: staleIssueFile,
					now: new Date('2026-12-28T06:00:00Z'),
					offline: true,
					staleCardWarningDays: 1
				});
				expect(staleRun.hasDataChanges).toBe(false);
				expect(staleRun.needsMaintenanceIssue).toBe(true);
				expect(existsSync(staleIssueFile)).toBe(true);
				expect(readFileSync(staleIssueFile, 'utf-8')).toContain('Stale Card Verification Warnings');
			} finally {
				rmSync(tempRoot, { recursive: true, force: true });
			}
		});

		it('produces a valid, buildable, evaluable catalog after promoting announced_upcoming periods without self-blocking', async () => {
			const tempRoot = mkdtempSync(join(tmpdir(), 'cardwise-refresh-e2e-'));
			try {
				const tempData = join(tempRoot, 'data');
				const tempOut = join(tempRoot, 'out');
				cpSync(DATA_DIR, tempData, { recursive: true });

				// Seed an explicit announced_upcoming period on temp copy so this test never depends on live status
				const schedPath = join(tempData, 'rotations', 'schedules.json');
				const schedFile = JSON.parse(readFileSync(schedPath, 'utf-8')) as {
					schedules: RotationalSchedule[];
				};
				const chaseSched = schedFile.schedules.find(
					(s) => s.id === 'chase-freedom-flex-quarterly'
				)!;
				const chaseQ2 = chaseSched.periods.find((p) => p.id === '2027-Q2')!;
				chaseQ2.status = 'announced_upcoming';
				writeFileSync(schedPath, `${JSON.stringify(schedFile, null, 2)}\n`, 'utf-8');

				const stateFile = join(tempRoot, '.cache', 'refresh-state.json');
				const reportFile = join(tempRoot, '.cache', 'refresh-report.json');
				const prBodyFile = join(tempRoot, '.cache', 'pr-body.md');
				const issueBodyFile = join(tempRoot, '.cache', 'maintenance-issue.md');

				// Run 1: unchanged 304 on Dec 28 -> persists ETag, zero data changes
				const run304 = await runDataRefresh({
					dataDir: tempData,
					stateFilePath: stateFile,
					reportFilePath: reportFile,
					prBodyFilePath: prBodyFile,
					issueBodyFilePath: issueBodyFile,
					now: new Date('2026-12-28T06:00:00Z'),
					eventName: 'schedule',
					politeDelayMs: 0,
					fetchFn: async () => new Response(null, { status: 304, headers: { etag: '"etag-1"' } })
				});
				expect(run304.hasDataChanges).toBe(false);
				expect(loadRefreshState(stateFile).sources['chase-freedom-calendar']?.etag).toBe('"etag-1"');

				// Run 2: April 1, 2027 promotes Chase Q2 2027 -> confirmed
				const runApril = await runDataRefresh({
					dataDir: tempData,
					stateFilePath: stateFile,
					reportFilePath: reportFile,
					prBodyFilePath: prBodyFile,
					issueBodyFilePath: issueBodyFile,
					now: new Date('2027-04-01T06:00:00Z'),
					eventName: 'workflow_dispatch',
					forceCheck: true,
					politeDelayMs: 0,
					fetchFn: async () => new Response(null, { status: 304 })
				});
				expect(runApril.hasDataChanges).toBe(true);
				expect(existsSync(prBodyFile)).toBe(true);

				// Verify full validation, catalog compilation, and scoring engine succeed on refreshed data/
				const revalidated = loadRawCatalog(tempData);
				expect(revalidated.issues.filter((i) => i.severity === 'error')).toEqual([]);

				const manifest = buildStaticCatalog({ dataDir: tempData, outDir: tempOut });
				const compiled = CompiledCatalogSchema.parse(
					JSON.parse(readFileSync(join(tempOut, manifest.artifacts.catalog.file), 'utf-8'))
				);
				const indexes = buildCatalogIndexes(compiled);
				const evalRes = evaluateCatalog(
					indexes,
					createDefaultEvaluationContext({
						categoryId: 'gas.stations',
						referenceDate: '2027-04-15'
					})
				);
				expect(evalRes.bestPick).toBeDefined();
			} finally {
				rmSync(tempRoot, { recursive: true, force: true });
			}
		});

		it('ensures data-refresh.yml runs maintenance alerting independently of verify/PR failures', () => {
			const yaml = readFileSync(WORKFLOW_PATH, 'utf-8');
			// Clean weekday-only crons (no POSIX DOM+DOW OR)
			expect(yaml).toContain("cron: '0 6 * * 1'");
			expect(yaml).toContain("cron: '0 6 * 3,6,9,12 4'");
			// Volatile fetch state persisted outside Git
			expect(yaml).toContain('actions/cache/restore@v4');
			expect(yaml).toContain('actions/cache/save@v4');
			expect(yaml).toContain('.cache/refresh-state.json');
			// Maintenance issue runs with always() && !cancelled() and monitors refresh/verify/create_pr failures
			expect(yaml).toContain('id: verify');
			expect(yaml).toContain('id: create_pr');
			expect(yaml).toMatch(
				/if:\s*\(always\(\)\s*&&\s*!cancelled\(\)\)\s*&&\s*\(.*steps\.verify\.outcome == 'failure'.*steps\.create_pr\.outcome == 'failure'/
			);
		});
	});
});
