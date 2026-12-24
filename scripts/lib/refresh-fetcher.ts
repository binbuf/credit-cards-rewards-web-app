import { createHash } from 'node:crypto';
import { addDaysIso, type PlannedSourceCheck } from './refresh-planner.js';
import type { SourceFetchState } from './refresh-state.js';

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ConditionalFetchResult {
	sourceId: string;
	outcome: 'not_modified' | 'unchanged_hash' | 'changed' | 'error';
	httpStatus?: number;
	body?: string;
	contentHash?: string;
	error?: string;
	requiresMaintenanceAlert: boolean;
	nextState: SourceFetchState;
}

export function sha256String(content: string): string {
	return createHash('sha256').update(content, 'utf-8').digest('hex');
}

export async function conditionalFetchSource(
	plan: PlannedSourceCheck,
	options: {
		now: Date;
		fetchFn?: FetchLike;
		timeoutMs?: number;
		userAgent?: string;
	}
): Promise<ConditionalFetchResult> {
	const {
		now,
		fetchFn = fetch,
		timeoutMs = 15_000,
		userAgent = 'CardWise-DataRefreshBot/1.0 (+https://github.com/binbuf/credit-card-rewards-web-app)'
	} = options;
	const prev = plan.previousState;
	const nowIso = now.toISOString();
	const nextCheckAfter = addDaysIso(now, plan.intervalDays);

	const headers: Record<string, string> = {
		'user-agent': userAgent,
		accept:
			plan.source.adapter === 'community-json-diff'
				? 'application/json, text/plain;q=0.9'
				: 'text/html, application/xhtml+xml, application/json;q=0.9'
	};
	if (prev?.etag) {
		headers['if-none-match'] = prev.etag;
	}
	if (prev?.lastModified) {
		headers['if-modified-since'] = prev.lastModified;
	}

	try {
		const res = await fetchFn(plan.source.url, {
			method: 'GET',
			headers,
			redirect: 'follow',
			signal: AbortSignal.timeout(timeoutMs)
		});

		const etag = res.headers.get('etag') ?? prev?.etag;
		const lastModified = res.headers.get('last-modified') ?? prev?.lastModified;

		if (res.status === 304) {
			const nextState: SourceFetchState = {
				...(etag ? { etag } : {}),
				...(lastModified ? { lastModified } : {}),
				lastCheckedAt: nowIso,
				nextCheckAfter,
				...(prev?.lastContentHash ? { lastContentHash: prev.lastContentHash } : {}),
				lastHttpStatus: 304,
				consecutiveFailures: 0
			};
			return {
				sourceId: plan.source.id,
				outcome: 'not_modified',
				httpStatus: 304,
				requiresMaintenanceAlert: false,
				nextState
			};
		}

		if (!res.ok) {
			const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
			const errMsg = `HTTP ${res.status} ${res.statusText || 'Error'}`.trim();
			const nextState: SourceFetchState = {
				...(prev?.etag ? { etag: prev.etag } : {}),
				...(prev?.lastModified ? { lastModified: prev.lastModified } : {}),
				lastCheckedAt: nowIso,
				// Retry sooner on error (1 day during announcement window, otherwise 2 days)
				nextCheckAfter: addDaysIso(now, plan.inAnnouncementWindow ? 1 : 2),
				...(prev?.lastContentHash ? { lastContentHash: prev.lastContentHash } : {}),
				lastHttpStatus: res.status,
				consecutiveFailures,
				lastError: errMsg
			};
			const requiresMaintenanceAlert =
				consecutiveFailures >= 2 || (plan.inAnnouncementWindow && consecutiveFailures >= 1);
			return {
				sourceId: plan.source.id,
				outcome: 'error',
				httpStatus: res.status,
				error: errMsg,
				requiresMaintenanceAlert,
				nextState
			};
		}

		const body = await res.text();
		const contentHash = sha256String(body);

		const nextState: SourceFetchState = {
			...(etag ? { etag } : {}),
			...(lastModified ? { lastModified } : {}),
			lastCheckedAt: nowIso,
			nextCheckAfter,
			lastContentHash: contentHash,
			lastHttpStatus: res.status,
			consecutiveFailures: 0
		};

		if (prev?.lastContentHash && prev.lastContentHash === contentHash) {
			return {
				sourceId: plan.source.id,
				outcome: 'unchanged_hash',
				httpStatus: res.status,
				contentHash,
				requiresMaintenanceAlert: false,
				nextState
			};
		}

		return {
			sourceId: plan.source.id,
			outcome: 'changed',
			httpStatus: res.status,
			body,
			contentHash,
			requiresMaintenanceAlert: false,
			nextState
		};
	} catch (err) {
		const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
		const errMsg = err instanceof Error ? err.message : String(err);
		const nextState: SourceFetchState = {
			...(prev?.etag ? { etag: prev.etag } : {}),
			...(prev?.lastModified ? { lastModified: prev.lastModified } : {}),
			lastCheckedAt: nowIso,
			nextCheckAfter: addDaysIso(now, plan.inAnnouncementWindow ? 1 : 2),
			...(prev?.lastContentHash ? { lastContentHash: prev.lastContentHash } : {}),
			...(prev?.lastHttpStatus ? { lastHttpStatus: prev.lastHttpStatus } : {}),
			consecutiveFailures,
			lastError: errMsg
		};
		const requiresMaintenanceAlert =
			consecutiveFailures >= 2 || (plan.inAnnouncementWindow && consecutiveFailures >= 1);
		return {
			sourceId: plan.source.id,
			outcome: 'error',
			error: errMsg,
			requiresMaintenanceAlert,
			nextState
		};
	}
}
