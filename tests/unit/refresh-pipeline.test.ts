import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildStaticCatalog } from '../../scripts/build-catalog.js';
import { loadRawCatalog } from '../../scripts/lib/load-raw-data.js';
import { analyzeChangedSource } from '../../scripts/lib/refresh-adapters.js';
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

		it('keeps secondary community JSON feed strictly advisory and never mutates catalog data', () => {
			const { cards, rotations, sources } = createSyntheticFixtures();
			const communitySource = sources.find((s) => s.id === 'community-card-bonuses-signal')!;
			const fakeFeed = JSON.stringify([
				{ name: 'The Platinum Card from American Express', annualFee: 995 }
			]);
			const signals = analyzeChangedSource({
				source: communitySource,
				body: fakeFeed,
				cards,
				rotations,
				referenceDate: '2026-12-24'
			});
			expect(signals).toHaveLength(1);
			expect(signals[0]?.authoritative).toBe(false);
			expect(signals[0]?.severity).toBe('advisory');
			expect(signals[0]?.details.some((d) => /Platinum.*\$895 vs advisory feed \$995/i.test(d))).toBe(
				true
			);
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

				// Case A: ONLY a secondary annual-fee discrepancy (zero data/ diffs)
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
								JSON.stringify([{ name: 'The Platinum Card from American Express', annualFee: 995 }]),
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
				const feeIssueBody = readFileSync(issueBodyFile, 'utf-8');
				expect(feeIssueBody).toContain('Advisory Signals & Secondary Discrepancies');
				expect(feeIssueBody).toContain('$895 vs advisory feed $995');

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
