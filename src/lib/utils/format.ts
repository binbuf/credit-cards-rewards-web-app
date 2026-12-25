import type {
	BonusEligibility,
	CapPeriod,
	CreditCard,
	PaymentMethod,
	PurchaseChannel,
	RewardCurrency,
	RotationalSchedule
} from '$lib/schemas/index.js';

export const CHANNEL_OPTIONS: Array<{ value: PurchaseChannel; label: string }> = [
	{ value: 'in_store', label: 'In-Store' },
	{ value: 'online', label: 'Online' },
	{ value: 'in_app', label: 'In-App' },
	{ value: 'travel_portal', label: 'Travel Portal' }
];

export const PAYMENT_METHOD_OPTIONS: Array<{ value: PaymentMethod; label: string }> = [
	{ value: 'any', label: 'Any / Card' },
	{ value: 'apple_pay', label: 'Apple Pay' },
	{ value: 'google_pay', label: 'Google Pay' },
	{ value: 'paypal', label: 'PayPal' },
	{ value: 'physical_card', label: 'Physical Card' }
];

export function formatCurrencyUsd(amount: number): string {
	const abs = Math.abs(amount);
	const sign = amount < 0 ? '-' : '';
	return `${sign}$${abs.toLocaleString('en-US', {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	})}`;
}

export function formatRewardUsd(amount: number): string {
	return (amount > 0 ? '+' : '') + formatCurrencyUsd(amount);
}

export function formatReturnPct(pct: number): string {
	const rounded = Math.round(pct * 100) / 100;
	return `${rounded.toFixed(rounded % 1 === 0 ? 1 : 2)}%`;
}

type DisplayedReward = { netRewardUsd?: number; effectiveReturnPct: number };

export function formatRewardGap(card: DisplayedReward, peer: DisplayedReward, peerRank: 1 | 2): string {
	// Compare the displayed values as integer cents or hundredths of a percentage point.
	const amount = card.netRewardUsd;
	const otherAmount = peer.netRewardUsd;
	const dollars = amount !== undefined && otherAmount !== undefined;
	const difference = dollars
		? Math.round(amount * 100) - Math.round(otherAmount * 100)
		: Math.round(card.effectiveReturnPct * 100) - Math.round(peer.effectiveReturnPct * 100);
	if (!difference) return `Tied with #${peerRank}`;
	const magnitude = Math.abs(difference) / 100;
	const gap = dollars
		? formatCurrencyUsd(magnitude)
		: `${magnitude} percentage point${magnitude === 1 ? '' : 's'}`;
	// Within the ranking tolerance a lower annual fee can put the smaller reward first.
	if (peerRank === 2 && difference < 0) return `Lower annual fee · ${gap} less than #2`;
	return `${gap} ${difference > 0 ? 'more' : 'less'} than #${peerRank}`;
}

export function formatRateWithUnit(rate: number, currency: RewardCurrency | undefined): string {
	const rounded = Math.round(rate * 100) / 100;
	const numStr = Number.isInteger(rounded) ? rounded.toFixed(0) : String(rounded);
	if (!currency || currency.unitLabel === '%') return `${numStr}%`;
	return `${numStr}x`;
}

export function formatCapPeriod(period: CapPeriod): string {
	switch (period) {
		case 'monthly':
			return 'month';
		case 'quarterly':
			return 'quarter';
		case 'annual':
			return 'year';
		case 'billing_cycle':
			return 'billing cycle';
		case 'none':
			return 'period';
	}
}

export function formatEligibilityLabel(eligibility: BonusEligibility): string {
	switch (eligibility) {
		case 'unconditional':
			return 'Guaranteed';
		case 'requires_activation':
			return 'Requires activation';
		case 'requires_user_selection':
			return 'Selectable category';
		case 'auto_highest_category':
			return 'Auto-top category';
		case 'requires_issuer_portal':
			return 'Issuer portal only';
		case 'requires_merchant_condition':
			return 'Merchant condition';
	}
}

export function getActiveRotationPeriod(
	rotation: RotationalSchedule | undefined,
	referenceDate: string
) {
	if (!rotation) return undefined;
	return rotation.periods.find(
		(period) => period.startDate <= referenceDate && referenceDate <= period.endDate
	);
}

export function getLocalIsoDate(date: Date = new Date()): string {
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

export function buildReportOutdatedTermsUrl(card: CreditCard): string {
	const title = encodeURIComponent(`[Data Update] Outdated terms for ${card.name}`);
	const body = encodeURIComponent(
		`Card: ${card.name} (${card.id})\nLast Verified: ${card.provenance.lastVerifiedAt}\nOfficial Terms URL: ${card.provenance.authoritativeTermsUrl}\n\nWhat changed?\n- `
	);
	return `https://github.com/binbuf/credit-card-rewards-web-app/issues/new?labels=data-maintenance&title=${title}&body=${body}`;
}
