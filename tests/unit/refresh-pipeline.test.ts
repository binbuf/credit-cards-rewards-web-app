import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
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

const DATA_DIR = resolve(process.cwd(), 'data');

describe('Phase 4 automated reward refresh pipeline & freshness governance', () => {
	const loaded = loadRawCatalog(DATA_DIR);
	if (!loaded.data) {
		throw new Error('Failed to load raw catalog for refresh pipeline tests');
	}
	const catalog = loaded.data;

	describe('corrected schedule guard & due-source planner', () => {
		it('runs on routine Mondays and skips early-month Thursdays when upcoming rotations are already confirmed', () => {
			// Monday Dec 7, 2026 -> routine weekly check
			const monday = shouldRunScheduledRefresh({
				now: new Date('2026-12-07T06:00:00Z'),
				eventName: 'schedule',
				forceCheck: false,
				rotations: catalog.rotations
			});
			expect(monday.shouldRun).toBe(true);

			// Thursday Dec 3, 2026 (day < 14, and Q1 2027 is already confirmed on both schedules) -> SKIP!
			const earlyThu = shouldRunScheduledRefresh({
				now: new Date('2026-12-03T06:00:00Z'),
				eventName: 'schedule',
				forceCheck: false,
				rotations: catalog.rotations
			});
			expect(earlyThu.shouldRun).toBe(false);

			// Thursday Mar 18, 2027 (day >= 14, Discover Q2 2027 is pending_announcement within 30d lead window) -> RUN!
			const announcementThu = shouldRunScheduledRefresh({
				now: new Date('2027-03-18T06:00:00Z'),
				eventName: 'schedule',
				forceCheck: false,
				rotations: catalog.rotations
			});
			expect(announcementThu.shouldRun).toBe(true);

			// force_check overrides schedule guard
			const forced = shouldRunScheduledRefresh({
				now: new Date('2026-12-03T06:00:00Z'),
				eventName: 'schedule',
				forceCheck: true,
				rotations: catalog.rotations
			});
			expect(forced.shouldRun).toBe(true);
		});

		it('respects nextCheckAfter and switches to windowCheckIntervalDays when entering a pending announcement window', () => {
			const now = new Date('2027-03-10T06:00:00Z');
			const state = createEmptyRefreshState(now);
			// Discover checked 4 days ago, routine nextCheckAfter still 26 days out —
			// BUT Discover Q2 2027 is pending_announcement within 30-day lead window (windowCheckIntervalDays = 3)!
			state.sources['discover-cashback-calendar'] = {
				lastCheckedAt: '2027-03-06T06:00:00.000Z',
				nextCheckAfter: '2027-04-05T06:00:00.000Z',
				consecutiveFailures: 0
			};
			// Chase checked 4 days ago, Q2 2027 already announced_upcoming -> NOT in pending window -> skip!
			state.sources['chase-freedom-calendar'] = {
				lastCheckedAt: '2027-03-06T06:00:00.000Z',
				nextCheckAfter: '2027-04-05T06:00:00.000Z',
				consecutiveFailures: 0
			};

			const plans = planDueSources({
				sources: catalog.sources,
				rotations: catalog.rotations,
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
			const source = catalog.sources.find((s) => s.id === 'chase-freedom-calendar')!;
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

			// HTTP 200 with identical content hash -> unchanged_hash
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
			const source = catalog.sources.find((s) => s.id === 'discover-cashback-calendar')!;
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
			// On 2027-04-01: Chase Q2 2027 (announced_upcoming + verifiedAt + categories) promotes to confirmed;
			// Discover Q2 2027 (pending_announcement, empty categories) remains pending_announcement!
			const april1 = reconcileRotationLifecycle(catalog.rotations, '2027-04-01');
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

			// On 2027-06-15 (16d before Q3 2027): adds pending_announcement placeholders for 2027-Q3 without verifiedAt
			const june15 = reconcileRotationLifecycle(april1.updatedRotations, '2027-06-15');
			const chaseQ3 = june15.updatedRotations
				.find((s) => s.id === 'chase-freedom-flex-quarterly')!
				.periods.find((p) => p.id === '2027-Q3');
			expect(chaseQ3?.status).toBe('pending_announcement');
			expect(chaseQ3?.categories).toEqual([]);
			expect(chaseQ3?.verifiedAt).toBeUndefined();
		});

		it('flags stale cards and pending/missing active rotations in freshness audit', () => {
			const findings = auditCatalogFreshness({
				cards: catalog.cards,
				rotations: catalog.rotations,
				referenceDate: '2027-04-05',
				staleCardWarningDays: 90
			});
			// Discover Q2 2027 is pending_announcement on 2027-04-05 -> action_required
			expect(
				findings.some(
					(f) => f.severity === 'action_required' && f.scope === 'rotation:discover-it-quarterly:2027-Q2'
				)
			).toBe(true);
			// Cards verified 2026-12-24 are 102 days old (> 90d threshold) -> warning
			expect(findings.some((f) => f.severity === 'warning' && f.scope.startsWith('card:'))).toBe(true);
		});

		it('keeps secondary community JSON feed strictly advisory and never mutates catalog data', () => {
			const communitySource = catalog.sources.find((s) => s.id === 'community-card-bonuses-signal')!;
			const fakeFeed = JSON.stringify([
				{ name: 'The Platinum Card from American Express', annualFee: 995 },
				{ name: 'Chase Sapphire Preferred', annualFee: 95 }
			]);
			const signals = analyzeChangedSource({
				source: communitySource,
				body: fakeFeed,
				cards: catalog.cards,
				rotations: catalog.rotations,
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

	describe('end-to-end runDataRefresh orchestrator', () => {
		it('persists volatile ETag state on 304 runs with zero data/ diffs and generates validated PR & maintenance reports when due', async () => {
			const tempRoot = mkdtempSync(join(tmpdir(), 'cardwise-refresh-test-'));
			try {
				const tempData = join(tempRoot, 'data');
				cpSync(DATA_DIR, tempData, { recursive: true });
				const stateFile = join(tempRoot, '.cache', 'refresh-state.json');
				const reportFile = join(tempRoot, '.cache', 'refresh-report.json');
				const prBodyFile = join(tempRoot, '.cache', 'pr-body.md');
				const issueBodyFile = join(tempRoot, '.cache', 'maintenance-issue.md');

				// Run 1 on 2026-12-28 (Monday): all 304 -> zero data changes, state cached
				const schedulesBefore = readFileSync(join(tempData, 'rotations', 'schedules.json'), 'utf-8');
				const sourcesBefore = readFileSync(join(tempData, 'meta', 'sources.json'), 'utf-8');

				const run1 = await runDataRefresh({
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

				expect(run1.skipped).toBe(false);
				expect(run1.notModifiedCount).toBe(catalog.sources.length);
				expect(run1.hasDataChanges).toBe(false);
				expect(run1.needsMaintenanceIssue).toBe(false);
				expect(existsSync(stateFile)).toBe(true);
				expect(existsSync(prBodyFile)).toBe(false);
				expect(existsSync(issueBodyFile)).toBe(false);
				expect(readFileSync(join(tempData, 'rotations', 'schedules.json'), 'utf-8')).toBe(
					schedulesBefore
				);
				expect(readFileSync(join(tempData, 'meta', 'sources.json'), 'utf-8')).toBe(sourcesBefore);

				const persistedState = loadRefreshState(stateFile);
				expect(persistedState.sources['chase-freedom-calendar']?.etag).toBe('"etag-1"');

				// Run 2 on 2027-04-01: Chase Q2 2027 promotes to confirmed -> valid data/ diff + PR body;
				// Discover Q2 2027 is pending_announcement -> maintenance issue body emitted!
				const run2 = await runDataRefresh({
					dataDir: tempData,
					stateFilePath: stateFile,
					reportFilePath: reportFile,
					prBodyFilePath: prBodyFile,
					issueBodyFilePath: issueBodyFile,
					now: new Date('2027-04-01T06:00:00Z'),
					eventName: 'workflow_dispatch',
					forceCheck: true,
					politeDelayMs: 0,
					fetchFn: async (input) => {
						const url = String(input);
						if (url.includes('discover.com')) {
							return new Response('Service Unavailable', { status: 503 });
						}
						return new Response(null, { status: 304 });
					}
				});

				expect(run2.hasDataChanges).toBe(true);
				expect(run2.needsMaintenanceIssue).toBe(true);
				expect(existsSync(prBodyFile)).toBe(true);
				expect(existsSync(issueBodyFile)).toBe(true);
				expect(readFileSync(prBodyFile, 'utf-8')).toContain('chase-freedom-flex-quarterly (2027-Q2)');
				expect(readFileSync(issueBodyFile, 'utf-8')).toContain('discover-cashback-calendar');

				// Confirm mutated data/ directory still passes strict Zod + referential validation
				const revalidated = loadRawCatalog(tempData);
				expect(revalidated.issues.filter((i) => i.severity === 'error')).toEqual([]);
			} finally {
				rmSync(tempRoot, { recursive: true, force: true });
			}
		});
	});
});
