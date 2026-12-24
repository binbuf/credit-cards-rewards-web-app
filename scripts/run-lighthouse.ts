import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import lighthouse from 'lighthouse';
import { createStaticBuildServer } from './serve-build.js';

const SERVER_HOST = '127.0.0.1';
const SERVER_PORT = Number(process.env.LH_SERVER_PORT ?? '4177');
const DEBUG_PORT = Number(process.env.LH_DEBUG_PORT ?? '9227');
const MIN_SCORE = Number(process.env.LH_MIN_SCORE ?? '95');
const REPORT_OUT = resolve(process.cwd(), '.cache', 'lighthouse-report.json');

interface AuditTarget {
	name: string;
	path: string;
	formFactor: 'mobile' | 'desktop';
}

const TARGETS: AuditTarget[] = [
	{ name: 'Home (Mobile)', path: '/', formFactor: 'mobile' },
	{ name: 'Home (Desktop)', path: '/', formFactor: 'desktop' },
	{ name: 'Card Detail (Mobile)', path: '/card/chase-freedom-flex', formFactor: 'mobile' }
];

async function waitForUrl(url: string, timeoutMs = 15_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(url);
			if (res.ok) return;
		} catch {
			// Server still starting
		}
		await new Promise((r) => setTimeout(r, 150));
	}
	throw new Error(`Timed out waiting for ${url}`);
}

async function runAudit(): Promise<void> {
	const server = createStaticBuildServer();
	await new Promise<void>((resolveListen, rejectListen) => {
		server.once('error', rejectListen);
		server.listen(SERVER_PORT, SERVER_HOST, () => resolveListen());
	});

	const browser = await chromium.launch({
		headless: true,
		args: [
			`--remote-debugging-port=${DEBUG_PORT}`,
			'--no-sandbox',
			'--disable-gpu',
			'--disable-dev-shm-usage'
		]
	});

	try {
		await waitForUrl(`http://${SERVER_HOST}:${SERVER_PORT}/`);
		await waitForUrl(`http://${SERVER_HOST}:${DEBUG_PORT}/json/version`);

		const results: Array<{
			name: string;
			url: string;
			formFactor: 'mobile' | 'desktop';
			scores: Record<string, number>;
			failingAudits: Array<{
				id: string;
				title: string;
				score: number | null;
				displayValue?: string;
			}>;
		}> = [];

		let allPassed = true;

		for (const target of TARGETS) {
			const url = `http://${SERVER_HOST}:${SERVER_PORT}${target.path}`;
			const isDesktop = target.formFactor === 'desktop';
			const runnerResult = await lighthouse(
				url,
				{
					port: DEBUG_PORT,
					output: 'json',
					logLevel: 'error',
					onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo']
				},
				{
					extends: 'lighthouse:default',
					settings: {
						formFactor: target.formFactor,
						screenEmulation: isDesktop
							? { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false }
							: { mobile: true, width: 412, height: 823, deviceScaleFactor: 1.75, disabled: false },
						// Match Lighthouse's official desktop preset throttling on desktop while preserving
						// Lighthouse's default Slow 4G + 4x CPU throttling on mobile targets.
						...(isDesktop
							? {
									throttling: {
										rttMs: 40,
										throughputKbps: 10 * 1024,
										cpuSlowdownMultiplier: 1,
										requestLatencyMs: 0,
										downloadThroughputKbps: 0,
										uploadThroughputKbps: 0
									}
								}
							: {}),
						throttlingMethod: 'simulate',
						skipAudits: ['redirects-http']
					}
				}
			);

			if (!runnerResult?.lhr) {
				throw new Error(`Lighthouse returned empty result for ${url}`);
			}

			const lhr = runnerResult.lhr;
			const scores: Record<string, number> = {
				performance: Math.round((lhr.categories.performance?.score ?? 0) * 100),
				accessibility: Math.round((lhr.categories.accessibility?.score ?? 0) * 100),
				'best-practices': Math.round((lhr.categories['best-practices']?.score ?? 0) * 100),
				seo: Math.round((lhr.categories.seo?.score ?? 0) * 100)
			};

			const failingAudits = Object.values(lhr.audits)
				.filter(
					(a) =>
						a.score !== null &&
						a.score < 0.9 &&
						a.scoreDisplayMode !== 'informative' &&
						a.scoreDisplayMode !== 'notApplicable' &&
						a.scoreDisplayMode !== 'manual'
				)
				.map((a) => ({
					id: a.id,
					title: a.title,
					score: a.score,
					...(a.displayValue ? { displayValue: a.displayValue } : {})
				}));

			results.push({ name: target.name, url, formFactor: target.formFactor, scores, failingAudits });

			console.log(
				`[lighthouse] ${target.name}: Perf=${scores.performance} A11y=${scores.accessibility} BP=${scores['best-practices']} SEO=${scores.seo}`
			);

			for (const [cat, score] of Object.entries(scores)) {
				if (score < MIN_SCORE) {
					allPassed = false;
					console.error(`  FAIL: ${target.name} ${cat} = ${score} (< ${MIN_SCORE})`);
				}
			}
			if (failingAudits.length > 0 && !allPassed) {
				for (const audit of failingAudits.slice(0, 8)) {
					console.error(
						`    - ${audit.id}: ${audit.title} (score=${audit.score}${audit.displayValue ? `, ${audit.displayValue}` : ''})`
					);
				}
			}
		}

		mkdirSync(dirname(REPORT_OUT), { recursive: true });
		writeFileSync(
			REPORT_OUT,
			`${JSON.stringify({ auditedAt: new Date().toISOString(), minScore: MIN_SCORE, results }, null, 2)}\n`,
			'utf-8'
		);

		if (!allPassed) {
			process.exitCode = 1;
		}
	} finally {
		await browser.close();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
	}
}

runAudit().catch((err) => {
	console.error('[lighthouse] Fatal error:', err);
	process.exit(1);
});
