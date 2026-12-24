import type {
	CreditCard,
	RotationPeriod,
	RotationalSchedule,
	SourceConfig
} from '../../src/lib/schemas/index.js';
import type { RefreshStateFile, SourceFetchState } from './refresh-state.js';

export interface ScheduleGuardDecision {
	shouldRun: boolean;
	reason: string;
}

export interface PlannedSourceCheck {
	source: SourceConfig;
	due: boolean;
	inAnnouncementWindow: boolean;
	intervalDays: number;
	reason: string;
	previousState?: SourceFetchState;
}

export interface FreshnessFinding {
	severity: 'action_required' | 'warning';
	scope: string;
	message: string;
	authoritativeUrl?: string;
}

export interface RotationReconcileChange {
	scheduleId: string;
	periodId: string;
	kind: 'promoted_confirmed' | 'added_pending_placeholder';
	summary: string;
}

const MS_PER_DAY = 86_400_000;

export function parseIsoDateUtc(isoDate: string): Date {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
	if (!match) {
		throw new Error(`Invalid ISO date: ${isoDate}`);
	}
	return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function formatIsoDateUtc(date: Date): string {
	const y = date.getUTCFullYear();
	const m = String(date.getUTCMonth() + 1).padStart(2, '0');
	const d = String(date.getUTCDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

export function daysBetweenIsoDates(fromIso: string, toIso: string): number {
	const a = parseIsoDateUtc(fromIso).getTime();
	const b = parseIsoDateUtc(toIso).getTime();
	return Math.round((b - a) / MS_PER_DAY);
}

export function addDaysIso(now: Date, days: number): string {
	return new Date(now.getTime() + days * MS_PER_DAY).toISOString();
}

export function getNextQuarterMetadata(isoDate: string): {
	id: string;
	label: string;
	startDate: string;
	endDate: string;
} {
	const date = parseIsoDateUtc(isoDate);
	const year = date.getUTCFullYear();
	const month = date.getUTCMonth() + 1;
	const currentQ = Math.floor((month - 1) / 3) + 1;
	const nextQ = currentQ === 4 ? 1 : currentQ + 1;
	const nextYear = currentQ === 4 ? year + 1 : year;
	return buildQuarterMetadata(nextYear, nextQ);
}

export function buildQuarterMetadata(
	year: number,
	quarter: number
): {
	id: string;
	label: string;
	startDate: string;
	endDate: string;
} {
	const ranges: Record<number, { months: string; start: string; end: string }> = {
		1: { months: 'Jan – Mar', start: '01-01', end: '03-31' },
		2: { months: 'Apr – Jun', start: '04-01', end: '06-30' },
		3: { months: 'Jul – Sep', start: '07-01', end: '09-30' },
		4: { months: 'Oct – Dec', start: '10-01', end: '12-31' }
	};
	const info = ranges[quarter] ?? ranges[1]!;
	return {
		id: `${year}-Q${quarter}`,
		label: `Q${quarter} ${year} (${info.months})`,
		startDate: `${year}-${info.start}`,
		endDate: `${year}-${info.end}`
	};
}

/**
 * Checks whether a rotating schedule currently needs announcement-window monitoring:
 *  - A period covering today is missing or still `pending_announcement`, OR
 *  - The next quarter's start date is within `leadDays` and its period is missing or `pending_announcement`.
 */
export function isScheduleInAnnouncementWindow(
	schedule: RotationalSchedule,
	referenceDate: string,
	leadDaysOverride?: number
): boolean {
	const leadDays = leadDaysOverride ?? schedule.announcementLeadDays;
	const currentPeriod = schedule.periods.find(
		(p) => p.startDate <= referenceDate && referenceDate <= p.endDate
	);
	if (!currentPeriod || currentPeriod.status === 'pending_announcement') {
		return true;
	}

	const nextQuarter = getNextQuarterMetadata(referenceDate);
	const daysUntilNextQuarter = daysBetweenIsoDates(referenceDate, nextQuarter.startDate);
	if (daysUntilNextQuarter <= leadDays) {
		const nextPeriod = schedule.periods.find((p) => p.id === nextQuarter.id);
		if (!nextPeriod || nextPeriod.status === 'pending_announcement') {
			return true;
		}
	}

	return false;
}

/**
 * Guards the extra Thursday cron (`0 6 * 3,6,9,12 4`) in TypeScript so it avoids
 * POSIX DOM+DOW OR semantics and only executes outside routine Mondays when:
 *  - `forceCheck` is enabled, OR
 *  - day-of-month >= 14 in Mar/Jun/Sep/Dec AND at least one rotation schedule is in an active announcement window, OR
 *  - any rotation schedule is currently missing/pending inside its announcement window.
 */
export function shouldRunScheduledRefresh(params: {
	now: Date;
	eventName: string;
	forceCheck: boolean;
	rotations: RotationalSchedule[];
}): ScheduleGuardDecision {
	const { now, eventName, forceCheck, rotations } = params;
	if (forceCheck) {
		return { shouldRun: true, reason: 'Manual force_check enabled' };
	}
	if (eventName !== 'schedule') {
		return { shouldRun: true, reason: `Non-schedule trigger (${eventName})` };
	}

	const utcDay = now.getUTCDay(); // 0=Sun, 1=Mon, ..., 4=Thu
	const utcMonth = now.getUTCMonth() + 1;
	const utcDate = now.getUTCDate();
	const referenceDate = formatIsoDateUtc(now);

	if (utcDay === 1) {
		return { shouldRun: true, reason: 'Routine weekly Monday check' };
	}

	if (utcDay === 4 && [3, 6, 9, 12].includes(utcMonth)) {
		const anyPendingWindow = rotations.some((sched) =>
			isScheduleInAnnouncementWindow(sched, referenceDate)
		);
		if (utcDate >= 14 && anyPendingWindow) {
			return {
				shouldRun: true,
				reason: `Quarter-announcement Thursday check (day ${utcDate} >= 14 with pending/unannounced rotation)`
			};
		}
		if (anyPendingWindow) {
			return {
				shouldRun: true,
				reason: 'Rotation schedule has an active pending announcement window'
			};
		}
		return {
			shouldRun: false,
			reason:
				utcDate < 14
					? `Skipping early-month Thursday (${referenceDate}, day < 14) with all upcoming rotations confirmed`
					: `Skipping Thursday quarter-lead check (${referenceDate}) because all upcoming rotations are already announced/confirmed`
		};
	}

	return { shouldRun: true, reason: `Scheduled run on ${referenceDate}` };
}

export function planDueSources(params: {
	sources: SourceConfig[];
	rotations: RotationalSchedule[];
	state: RefreshStateFile;
	now: Date;
	forceCheck: boolean;
}): PlannedSourceCheck[] {
	const { sources, rotations, state, now, forceCheck } = params;
	const referenceDate = formatIsoDateUtc(now);
	const rotationById = new Map(rotations.map((r) => [r.id, r]));

	return sources.map((source) => {
		const prev = state.sources[source.id];
		const schedule = source.scheduleId ? rotationById.get(source.scheduleId) : undefined;
		const inAnnouncementWindow = schedule
			? isScheduleInAnnouncementWindow(schedule, referenceDate, source.announcementLeadDays)
			: false;

		const intervalDays =
			inAnnouncementWindow && source.windowCheckIntervalDays
				? source.windowCheckIntervalDays
				: source.checkIntervalDays;

		if (forceCheck) {
			return {
				source,
				due: true,
				inAnnouncementWindow,
				intervalDays,
				reason: 'force_check requested',
				...(prev ? { previousState: prev } : {})
			};
		}

		if (!prev?.nextCheckAfter) {
			return {
				source,
				due: true,
				inAnnouncementWindow,
				intervalDays,
				reason: 'never checked before',
				...(prev ? { previousState: prev } : {})
			};
		}

		// If a schedule just entered an announcement window, shorten the effective wait from lastCheckedAt
		if (inAnnouncementWindow && prev.lastCheckedAt && source.windowCheckIntervalDays) {
			const lastCheckedMs = Date.parse(prev.lastCheckedAt);
			if (Number.isFinite(lastCheckedMs)) {
				const windowNextMs = lastCheckedMs + source.windowCheckIntervalDays * MS_PER_DAY;
				if (now.getTime() >= windowNextMs) {
					return {
						source,
						due: true,
						inAnnouncementWindow,
						intervalDays,
						reason: `due under ${source.windowCheckIntervalDays}-day announcement-window cadence`,
						previousState: prev
					};
				}
			}
		}

		const nextCheckMs = Date.parse(prev.nextCheckAfter);
		if (!Number.isFinite(nextCheckMs) || now.getTime() >= nextCheckMs) {
			return {
				source,
				due: true,
				inAnnouncementWindow,
				intervalDays,
				reason: `nextCheckAfter (${prev.nextCheckAfter}) reached`,
				previousState: prev
			};
		}

		return {
			source,
			due: false,
			inAnnouncementWindow,
			intervalDays,
			reason: `not due until ${prev.nextCheckAfter}`,
			previousState: prev
		};
	});
}

/**
 * Safely reconciles deterministic rotation lifecycle states without ever fabricating
 * unverified categories or `verifiedAt` timestamps:
 *  1. Promotes an already human-verified `announced_upcoming` period (with categories + `verifiedAt`)
 *     to `confirmed` once `period.startDate <= referenceDate <= period.endDate`.
 *  2. Adds a `pending_announcement` placeholder period (empty categories, no `verifiedAt`) for the
 *     next calendar quarter once `referenceDate` enters `announcementLeadDays` before that quarter.
 */
export function reconcileRotationLifecycle(
	rotations: RotationalSchedule[],
	referenceDate: string
): { updatedRotations: RotationalSchedule[]; changes: RotationReconcileChange[] } {
	const changes: RotationReconcileChange[] = [];
	const nextQuarter = getNextQuarterMetadata(referenceDate);
	const daysUntilNextQuarter = daysBetweenIsoDates(referenceDate, nextQuarter.startDate);

	const updatedRotations = rotations.map((schedule) => {
		const periods: RotationPeriod[] = schedule.periods.map((period) => {
			if (
				period.status === 'announced_upcoming' &&
				period.categories.length > 0 &&
				period.verifiedAt &&
				period.startDate <= referenceDate &&
				referenceDate <= period.endDate
			) {
				changes.push({
					scheduleId: schedule.id,
					periodId: period.id,
					kind: 'promoted_confirmed',
					summary: `Promoted previously verified ${period.label} on ${schedule.id} from announced_upcoming to confirmed`
				});
				return {
					...period,
					status: 'confirmed'
				};
			}
			return period;
		});

		if (
			schedule.cadence === 'quarterly' &&
			daysUntilNextQuarter <= schedule.announcementLeadDays &&
			!periods.some((p) => p.id === nextQuarter.id)
		) {
			const template = periods[periods.length - 1];
			if (template) {
				const qSlug = nextQuarter.id.toLowerCase();
				const prefix = schedule.id.startsWith('chase') ? 'cff' : schedule.id.split('-')[0] ?? 'rot';
				const newPeriod: RotationPeriod = {
					id: nextQuarter.id,
					label: nextQuarter.label,
					startDate: nextQuarter.startDate,
					endDate: nextQuarter.endDate,
					rate: template.rate,
					additiveBonusDelta: template.additiveBonusDelta,
					stackableWithStaticRules: template.stackableWithStaticRules,
					capGroup: {
						id: `${prefix}-${qSlug}-cap`,
						label: `${nextQuarter.id.split('-')[1]} ${nextQuarter.id.split('-')[0]} combined $${template.capGroup.amountUsd.toLocaleString('en-US')} quarterly cap`,
						amountUsd: template.capGroup.amountUsd,
						period: 'quarterly',
						postCapRate: template.capGroup.postCapRate,
						assumptionDisclosure: `Assumes $${template.capGroup.amountUsd.toLocaleString('en-US')} ${nextQuarter.id.split('-')[1]} quarterly rotating cap available`
					},
					status: 'pending_announcement',
					categories: [],
					authoritativeSourceUrl: schedule.activationUrl ?? template.authoritativeSourceUrl
				};
				periods.push(newPeriod);
				changes.push({
					scheduleId: schedule.id,
					periodId: newPeriod.id,
					kind: 'added_pending_placeholder',
					summary: `Added pending_announcement placeholder for ${newPeriod.label} on ${schedule.id} (${daysUntilNextQuarter}d before start)`
				});
			}
		}

		return {
			...schedule,
			periods
		};
	});

	return { updatedRotations, changes };
}

/**
 * Audits the catalog for staleness and missing/pending rotation coverage.
 */
export function auditCatalogFreshness(params: {
	cards: CreditCard[];
	rotations: RotationalSchedule[];
	referenceDate: string;
	staleCardWarningDays?: number;
}): FreshnessFinding[] {
	const { cards, rotations, referenceDate, staleCardWarningDays = 180 } = params;
	const findings: FreshnessFinding[] = [];
	const nextQuarter = getNextQuarterMetadata(referenceDate);
	const daysUntilNextQuarter = daysBetweenIsoDates(referenceDate, nextQuarter.startDate);

	for (const schedule of rotations) {
		const currentPeriod = schedule.periods.find(
			(p) => p.startDate <= referenceDate && referenceDate <= p.endDate
		);
		if (!currentPeriod) {
			findings.push({
				severity: 'action_required',
				scope: `rotation:${schedule.id}`,
				message: `No rotation period covers ${referenceDate}; verify official calendar and add current quarter.`,
				authoritativeUrl: schedule.activationUrl
			});
		} else if (currentPeriod.status === 'pending_announcement') {
			findings.push({
				severity: 'action_required',
				scope: `rotation:${schedule.id}:${currentPeriod.id}`,
				message: `Active quarter ${currentPeriod.label} is still marked pending_announcement; verify against official issuer calendar.`,
				authoritativeUrl: currentPeriod.authoritativeSourceUrl
			});
		}

		if (daysUntilNextQuarter <= schedule.announcementLeadDays) {
			const upcoming = schedule.periods.find((p) => p.id === nextQuarter.id);
			if (!upcoming || upcoming.status === 'pending_announcement') {
				findings.push({
					severity: 'action_required',
					scope: `rotation:${schedule.id}:${nextQuarter.id}`,
					message: `Upcoming quarter ${nextQuarter.label} begins in ${daysUntilNextQuarter} day(s) and is not yet verified.`,
					authoritativeUrl: upcoming?.authoritativeSourceUrl ?? schedule.activationUrl
				});
			}
		}
	}

	for (const card of cards) {
		if (card.provenance.status === 'discontinued') continue;
		const ageDays = daysBetweenIsoDates(card.provenance.lastVerifiedAt, referenceDate);
		if (ageDays > staleCardWarningDays) {
			findings.push({
				severity: 'warning',
				scope: `card:${card.id}`,
				message: `${card.name} was last verified ${ageDays} days ago (${card.provenance.lastVerifiedAt}); reverify against official issuer terms.`,
				authoritativeUrl: card.provenance.authoritativeTermsUrl
			});
		}
	}

	return findings;
}
