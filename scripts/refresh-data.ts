import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadRawCatalog } from './lib/load-raw-data.js';
import { analyzeChangedSource, type AdvisorySignal } from './lib/refresh-adapters.js';
import {
	conditionalFetchSource,
	type ConditionalFetchResult,
	type FetchLike
} from './lib/refresh-fetcher.js';
import {
	auditCatalogFreshness,
	formatIsoDateUtc,
	planDueSources,
	reconcileRotationLifecycle,
	shouldRunScheduledRefresh,
	type FreshnessFinding,
	type RotationReconcileChange
} from './lib/refresh-planner.js';
import {
	loadRefreshState,
	saveRefreshState,
	type RefreshStateFile
} from './lib/refresh-state.js';

export interface DataRefreshOptions {
	dataDir?: string;
	stateFilePath?: string;
	reportFilePath?: string;
	prBodyFilePath?: string;
	issueBodyFilePath?: string;
	now?: Date;
	eventName?: string;
	forceCheck?: boolean;
	dryRun?: boolean;
	offline?: boolean;
	politeDelayMs?: number;
	staleCardWarningDays?: number;
	fetchFn?: FetchLike;
}

export interface DataRefreshSummary {
	ranAt: string;
	referenceDate: string;
	skipped: boolean;
	skipReason?: string;
	plannedCount: number;
	dueCount: number;
	checkedCount: number;
	notModifiedCount: number;
	unchangedHashCount: number;
	changedCount: number;
	errorCount: number;
	rotationChanges: RotationReconcileChange[];
	hasDataChanges: boolean;
	fetchResults: Array<{
		sourceId: string;
		outcome: ConditionalFetchResult['outcome'];
		httpStatus?: number;
		error?: string;
		requiresMaintenanceAlert: boolean;
	}>;
	advisorySignals: AdvisorySignal[];
	freshnessFindings: FreshnessFinding[];
	needsMaintenanceIssue: boolean;
}

function sleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function writeTextFile(filePath: string, content: string): void {
	mkdirSync(dirname(filePath), { recursive: true });
	writeFileSync(filePath, content, 'utf-8');
}

export function buildPrBodyMarkdown(summary: DataRefreshSummary): string {
	const lines: string[] = [
		'## Automated Catalog Refresh Proposal',
		'',
		`Generated on \`${summary.referenceDate}\` by \`scripts/refresh-data.ts\`.`,
		'',
		'> [!IMPORTANT]',
		'> Review every change against official issuer terms before merging. Automated workflows never auto-approve or push directly to the default branch.',
		''
	];

	if (summary.rotationChanges.length > 0) {
		lines.push('### Deterministic Rotation Lifecycle Updates');
		for (const change of summary.rotationChanges) {
			lines.push(`- **${change.scheduleId} (${change.periodId}):** ${change.summary}`);
		}
		lines.push('');
	}

	if (summary.advisorySignals.length > 0) {
		lines.push('### Source Change & Advisory Signals (Human Verification Required)');
		for (const sig of summary.advisorySignals) {
			lines.push(
				`- **[${sig.severity}] ${sig.sourceId}** (\`${sig.targetFile}\`): ${sig.summary} ([Source](${sig.referenceUrl}))`
			);
			for (const detail of sig.details) {
				lines.push(`  - ${detail}`);
			}
		}
		lines.push('');
	}

	if (summary.freshnessFindings.length > 0) {
		lines.push('### Catalog Freshness Audit');
		for (const finding of summary.freshnessFindings) {
			const link = finding.authoritativeUrl ? ` ([Official Terms](${finding.authoritativeUrl}))` : '';
			lines.push(`- **[${finding.severity}] ${finding.scope}:** ${finding.message}${link}`);
		}
		lines.push('');
	}

	lines.push('### Source Check Summary');
	lines.push(`- Checked: ${summary.checkedCount} / ${summary.plannedCount} sources`);
	lines.push(
		`- Outcomes: ${summary.notModifiedCount} HTTP 304, ${summary.unchangedHashCount} unchanged hash, ${summary.changedCount} changed, ${summary.errorCount} errors`
	);
	lines.push('');
	lines.push('### Verification Gate');
	lines.push('- `npm run validate:data`, `npm run build:catalog`, `npm run check`, `npm run lint`, `npm run test`, and `npm run build` executed inside `data-refresh.yml` before opening/updating this PR.');
	lines.push('- When opened using the default `GITHUB_TOKEN`, click **"Approve workflows to run"** in the PR merge box to run `ci.yml`.');
	lines.push('');

	return `${lines.join('\n')}\n`;
}

export function buildMaintenanceIssueMarkdown(summary: DataRefreshSummary): string {
	const lines: string[] = [
		'## Automated Data Maintenance Alert',
		'',
		`Last updated: \`${summary.ranAt}\` (reference date \`${summary.referenceDate}\`).`,
		'',
		'Existing catalog data in `data/` was **not** overwritten by failed fetches or unverified parses. Please review the items below against official issuer terms:',
		''
	];

	const failingFetches = summary.fetchResults.filter(
		(r) => r.outcome === 'error' && r.requiresMaintenanceAlert
	);
	if (failingFetches.length > 0) {
		lines.push('### Source Fetch Failures');
		for (const fail of failingFetches) {
			lines.push(
				`- **${fail.sourceId}:** ${fail.error ?? 'Unknown fetch error'}${fail.httpStatus ? ` (HTTP ${fail.httpStatus})` : ''}`
			);
		}
		lines.push('');
	}

	const urgentSignals = summary.advisorySignals.filter(
		(s) => s.severity === 'action_required' || (s.authoritative && s.severity === 'parse_warning')
	);
	if (urgentSignals.length > 0) {
		lines.push('### Authoritative Source Changes / Parse Warnings');
		for (const sig of urgentSignals) {
			lines.push(
				`- **${sig.sourceId}** (\`${sig.targetFile}\`): ${sig.summary} ([Official Source](${sig.referenceUrl}))`
			);
			for (const d of sig.details) {
				lines.push(`  - ${d}`);
			}
		}
		lines.push('');
	}

	const otherAdvisorySignals = summary.advisorySignals.filter(
		(s) => !urgentSignals.includes(s)
	);
	if (otherAdvisorySignals.length > 0) {
		lines.push('### Advisory Signals & Secondary Discrepancies');
		for (const sig of otherAdvisorySignals) {
			lines.push(
				`- **[${sig.severity}] ${sig.sourceId}** (\`${sig.targetFile}\`): ${sig.summary} ([Source](${sig.referenceUrl}))`
			);
			for (const d of sig.details) {
				lines.push(`  - ${d}`);
			}
		}
		lines.push('');
	}

	const actionFindings = summary.freshnessFindings.filter((f) => f.severity === 'action_required');
	if (actionFindings.length > 0) {
		lines.push('### Pending or Missing Rotation Periods');
		for (const finding of actionFindings) {
			const link = finding.authoritativeUrl ? ` ([Official Source](${finding.authoritativeUrl}))` : '';
			lines.push(`- **${finding.scope}:** ${finding.message}${link}`);
		}
		lines.push('');
	}

	const staleWarnings = summary.freshnessFindings.filter((f) => f.severity === 'warning');
	if (staleWarnings.length > 0) {
		lines.push('### Stale Card Verification Warnings');
		for (const finding of staleWarnings.slice(0, 15)) {
			const link = finding.authoritativeUrl ? ` ([Official Terms](${finding.authoritativeUrl}))` : '';
			lines.push(`- **${finding.scope}:** ${finding.message}${link}`);
		}
		if (staleWarnings.length > 15) {
			lines.push(`- ...and ${staleWarnings.length - 15} more stale card verification warning(s).`);
		}
		lines.push('');
	}

	return `${lines.join('\n')}\n`;
}

export async function runDataRefresh(options: DataRefreshOptions = {}): Promise<DataRefreshSummary> {
	const dataDir = options.dataDir ?? resolve(process.cwd(), 'data');
	const cacheDir = resolve(process.cwd(), '.cache');
	const stateFilePath = options.stateFilePath ?? join(cacheDir, 'refresh-state.json');
	const reportFilePath = options.reportFilePath ?? join(cacheDir, 'refresh-report.json');
	const prBodyFilePath = options.prBodyFilePath ?? join(cacheDir, 'pr-body.md');
	const issueBodyFilePath = options.issueBodyFilePath ?? join(cacheDir, 'maintenance-issue.md');
	const now = options.now ?? new Date();
	const referenceDate = formatIsoDateUtc(now);
	const eventName = options.eventName ?? process.env.GITHUB_EVENT_NAME ?? 'manual';
	const forceCheck = options.forceCheck ?? false;
	const dryRun = options.dryRun ?? false;
	const offline = options.offline ?? false;
	const politeDelayMs = options.politeDelayMs ?? 1200;

	const loaded = loadRawCatalog(dataDir);
	const loadErrors = loaded.issues.filter((i) => i.severity === 'error');
	if (loadErrors.length > 0 || !loaded.data) {
		const msg = loadErrors.map((e) => `(${e.scope}) ${e.message}`).join('; ');
		throw new Error(`Refusing to refresh invalid catalog data: ${msg}`);
	}

	const catalog = loaded.data;
	const state: RefreshStateFile = loadRefreshState(stateFilePath, now);

	// 1. Apply TypeScript Thursday calendar-window guard (avoids POSIX DOM+DOW OR pitfalls)
	const guard = shouldRunScheduledRefresh({
		now,
		eventName,
		forceCheck,
		rotations: catalog.rotations
	});

	if (!guard.shouldRun) {
		const skippedSummary: DataRefreshSummary = {
			ranAt: now.toISOString(),
			referenceDate,
			skipped: true,
			skipReason: guard.reason,
			plannedCount: catalog.sources.length,
			dueCount: 0,
			checkedCount: 0,
			notModifiedCount: 0,
			unchangedHashCount: 0,
			changedCount: 0,
			errorCount: 0,
			rotationChanges: [],
			hasDataChanges: false,
			fetchResults: [],
			advisorySignals: [],
			freshnessFindings: [],
			needsMaintenanceIssue: false
		};
		if (!dryRun) {
			writeTextFile(reportFilePath, `${JSON.stringify(skippedSummary, null, 2)}\n`);
		}
		return skippedSummary;
	}

	// 2. Reconcile deterministic rotation lifecycle (only verified announced_upcoming -> confirmed & pending placeholders)
	const { updatedRotations, changes: rotationChanges } = reconcileRotationLifecycle(
		catalog.rotations,
		referenceDate
	);
	const hasDataChanges = rotationChanges.length > 0;

	if (hasDataChanges && !dryRun) {
		const schedulesPath = join(dataDir, 'rotations', 'schedules.json');
		writeFileSync(
			schedulesPath,
			`${JSON.stringify({ schedules: updatedRotations }, null, 2)}\n`,
			'utf-8'
		);
		// Re-validate immediately after writing to guarantee zero schema or referential regressions
		const recheck = loadRawCatalog(dataDir);
		const recheckErrors = recheck.issues.filter((i) => i.severity === 'error');
		if (recheckErrors.length > 0) {
			throw new Error(
				`Post-reconcile validation failed: ${recheckErrors.map((e) => e.message).join('; ')}`
			);
		}
	}

	// 3. Plan due sources using persisted ETag/nextCheckAfter metadata
	const plans = planDueSources({
		sources: catalog.sources,
		rotations: updatedRotations,
		state,
		now,
		forceCheck
	});
	const duePlans = plans.filter((p) => p.due);

	const fetchResults: ConditionalFetchResult[] = [];
	const advisorySignals: AdvisorySignal[] = [];

	if (!offline) {
		for (let i = 0; i < duePlans.length; i += 1) {
			const plan = duePlans[i]!;
			if (i > 0 && politeDelayMs > 0) {
				await sleep(politeDelayMs);
			}
			const result = await conditionalFetchSource(plan, {
				now,
				fetchFn: options.fetchFn
			});
			fetchResults.push(result);
			state.sources[plan.source.id] = result.nextState;

			if (result.outcome === 'changed' && result.body !== undefined) {
				const signals = analyzeChangedSource({
					source: plan.source,
					body: result.body,
					cards: catalog.cards,
					rotations: updatedRotations,
					referenceDate
				});
				advisorySignals.push(...signals);
			}
		}
		state.updatedAt = now.toISOString();
	}

	// 4. Audit catalog freshness (missing/pending rotations + stale card verifications)
	const freshnessFindings = auditCatalogFreshness({
		cards: catalog.cards,
		rotations: updatedRotations,
		referenceDate,
		staleCardWarningDays: options.staleCardWarningDays
	});

	const hasFetchAlert = fetchResults.some(
		(r) => r.outcome === 'error' && r.requiresMaintenanceAlert
	);
	const hasAnyAdvisorySignal = advisorySignals.length > 0;
	const hasAnyFreshnessFinding = freshnessFindings.length > 0;
	// Surface ALL actionable human-review findings (fetch alerts, advisory/annual-fee discrepancies,
	// pending rotations, and stale-card verification warnings) even when no data/ diff PR is opened.
	const needsMaintenanceIssue = hasFetchAlert || hasAnyAdvisorySignal || hasAnyFreshnessFinding;

	const summary: DataRefreshSummary = {
		ranAt: now.toISOString(),
		referenceDate,
		skipped: false,
		plannedCount: plans.length,
		dueCount: duePlans.length,
		checkedCount: fetchResults.length,
		notModifiedCount: fetchResults.filter((r) => r.outcome === 'not_modified').length,
		unchangedHashCount: fetchResults.filter((r) => r.outcome === 'unchanged_hash').length,
		changedCount: fetchResults.filter((r) => r.outcome === 'changed').length,
		errorCount: fetchResults.filter((r) => r.outcome === 'error').length,
		rotationChanges,
		hasDataChanges,
		fetchResults: fetchResults.map((r) => ({
			sourceId: r.sourceId,
			outcome: r.outcome,
			...(r.httpStatus !== undefined ? { httpStatus: r.httpStatus } : {}),
			...(r.error ? { error: r.error } : {}),
			requiresMaintenanceAlert: r.requiresMaintenanceAlert
		})),
		advisorySignals,
		freshnessFindings,
		needsMaintenanceIssue
	};

	if (!dryRun) {
		saveRefreshState(stateFilePath, state);
		writeTextFile(reportFilePath, `${JSON.stringify(summary, null, 2)}\n`);
		if (hasDataChanges) {
			writeTextFile(prBodyFilePath, buildPrBodyMarkdown(summary));
		}
		if (needsMaintenanceIssue) {
			writeTextFile(issueBodyFilePath, buildMaintenanceIssueMarkdown(summary));
		}
	}

	return summary;
}

function writeGitHubOutputs(summary: DataRefreshSummary): void {
	const outputPath = process.env.GITHUB_OUTPUT;
	if (!outputPath) return;
	const lines = [
		`skipped=${summary.skipped}`,
		`has_data_changes=${summary.hasDataChanges}`,
		`needs_maintenance_issue=${summary.needsMaintenanceIssue}`,
		`checked_count=${summary.checkedCount}`,
		`changed_count=${summary.changedCount}`,
		`error_count=${summary.errorCount}`
	];
	appendFileSync(outputPath, `${lines.join('\n')}\n`, 'utf-8');
}

function parseCliArgs(argv: string[]): DataRefreshOptions {
	const opts: DataRefreshOptions = {};
	for (const arg of argv) {
		if (arg === '--force') opts.forceCheck = true;
		else if (arg === '--dry-run') opts.dryRun = true;
		else if (arg === '--offline') opts.offline = true;
		else if (arg.startsWith('--date=')) {
			const iso = arg.slice('--date='.length);
			opts.now = new Date(`${iso}T06:00:00Z`);
		} else if (arg.startsWith('--state-file=')) {
			opts.stateFilePath = resolve(arg.slice('--state-file='.length));
		} else if (arg.startsWith('--report-file=')) {
			opts.reportFilePath = resolve(arg.slice('--report-file='.length));
		} else if (arg.startsWith('--pr-body-file=')) {
			opts.prBodyFilePath = resolve(arg.slice('--pr-body-file='.length));
		} else if (arg.startsWith('--issue-body-file=')) {
			opts.issueBodyFilePath = resolve(arg.slice('--issue-body-file='.length));
		}
	}
	return opts;
}

if (process.argv[1] && resolve(process.argv[1]).endsWith('refresh-data.ts')) {
	const cliOpts = parseCliArgs(process.argv.slice(2));
	runDataRefresh(cliOpts)
		.then((summary) => {
			writeGitHubOutputs(summary);
			if (summary.skipped) {
				console.log(`[refresh-data] Skipped: ${summary.skipReason}`);
				return;
			}
			console.log(
				`[refresh-data] ${summary.referenceDate}: checked ${summary.checkedCount}/${summary.plannedCount} sources ` +
					`(304=${summary.notModifiedCount}, unchanged=${summary.unchangedHashCount}, changed=${summary.changedCount}, errors=${summary.errorCount}), ` +
					`rotationChanges=${summary.rotationChanges.length}, advisorySignals=${summary.advisorySignals.length}, ` +
					`freshnessFindings=${summary.freshnessFindings.length}, maintenanceAlert=${summary.needsMaintenanceIssue}`
			);
		})
		.catch((err) => {
			console.error('[refresh-data] Fatal error:', err);
			process.exit(1);
		});
}
