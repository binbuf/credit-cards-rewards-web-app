<script lang="ts">
	import { resolve } from '$app/paths';
	import type { CardEvaluation } from '$lib/engine/index.js';
	import type {
		CapGroup,
		CreditCard,
		RewardCurrency,
		RotationalSchedule
	} from '$lib/schemas/index.js';
	import type { PreviousQuarterChoices } from '$lib/stores/preferences.svelte.js';
	import { createFocusTrap } from '$lib/utils/focus-trap.js';
	import CardDetailContent from './CardDetailContent.svelte';

	interface Props {
		card: CreditCard;
		currency: RewardCurrency | undefined;
		rotation: RotationalSchedule | undefined;
		evaluation?: CardEvaluation;
		itemCostUsd?: number;
		inWallet: boolean;
		chosenRuleIds: string[];
		previousQuarterChoices?: PreviousQuarterChoices | null;
		rotationActivationByPeriod: Record<string, 'activated' | 'unactivated'>;
		ephemeralCapUsedByGroup: Record<string, number>;
		referenceDate: string;
		onClose: () => void;
		onToggleWallet: (cardId: string) => void;
		onToggleChoiceRule: (card: CreditCard, ruleId: string) => { changed: boolean; reason?: string };
		onReconfirmPreviousQuarterChoices?: (card: CreditCard) => boolean;
		onSetRotationActivation: (
			cardId: string,
			scheduleId: string,
			periodId: string,
			state: 'unknown' | 'activated' | 'unactivated'
		) => void;
		onSetCapUsed: (cardId: string, capGroup: CapGroup, amountUsd: number) => void;
	}

	let {
		card,
		currency,
		rotation,
		evaluation,
		itemCostUsd,
		inWallet,
		chosenRuleIds,
		previousQuarterChoices = null,
		rotationActivationByPeriod,
		ephemeralCapUsedByGroup,
		referenceDate,
		onClose,
		onToggleWallet,
		onToggleChoiceRule,
		onReconfirmPreviousQuarterChoices,
		onSetRotationActivation,
		onSetCapUsed
	}: Props = $props();
</script>

<div class="fixed inset-0 z-50 flex items-end justify-center md:items-stretch md:justify-end">
	<!-- Backdrop -->
	<div
		class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
		aria-hidden="true"
		onclick={onClose}
	></div>

	<!-- Responsive Dialog: Mobile Bottom Sheet (<768px) -> Desktop Right Slide-Over (>=768px) -->
	<div
		role="dialog"
		aria-modal="true"
		aria-labelledby="card-detail-sheet-title"
		tabindex="-1"
		{@attach createFocusTrap({ onEscape: onClose })}
		class="relative z-10 flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl md:h-full md:max-h-none md:max-w-[560px] md:rounded-none md:rounded-l-2xl dark:border-slate-800 dark:bg-slate-900"
	>
		<!-- Mobile Drag Handle Indicator -->
		<div class="flex justify-center pt-2.5 md:hidden" aria-hidden="true">
			<span class="h-1.5 w-12 rounded-full bg-slate-300 dark:bg-slate-700"></span>
		</div>

		<!-- Sticky Header -->
		<div
			class="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-6 dark:border-slate-800"
		>
			<div class="min-w-0">
				<p class="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
					{card.issuerName} · {card.network.toUpperCase()}
				</p>
				<h2
					id="card-detail-sheet-title"
					class="truncate text-lg font-bold text-slate-900 dark:text-white"
				>
					{card.name}
				</h2>
			</div>

			<div class="flex shrink-0 items-center gap-1">
				<a
					href={resolve('/card/[slug]', { slug: card.id })}
					class="inline-flex min-h-11 items-center rounded-xl px-3 text-xs font-semibold text-sky-700 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-950/60"
				>
					Full Page
				</a>
				<button
					type="button"
					onclick={onClose}
					aria-label="Close card details"
					class="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path d="M18 6 6 18M6 6l12 12" stroke-linecap="round" />
					</svg>
				</button>
			</div>
		</div>

		<!-- Scrollable Body -->
		<div class="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
			<CardDetailContent
				{card}
				{currency}
				{rotation}
				{evaluation}
				{itemCostUsd}
				{inWallet}
				{chosenRuleIds}
				{previousQuarterChoices}
				{rotationActivationByPeriod}
				{ephemeralCapUsedByGroup}
				{referenceDate}
				{onToggleWallet}
				{onToggleChoiceRule}
				{onReconfirmPreviousQuarterChoices}
				{onSetRotationActivation}
				{onSetCapUsed}
			/>
		</div>
	</div>
</div>
