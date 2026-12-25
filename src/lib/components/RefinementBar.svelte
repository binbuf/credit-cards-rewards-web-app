<script lang="ts">
	import type { PaymentMethod, PurchaseChannel } from '$lib/schemas/index.js';
	import { CHANNEL_OPTIONS, PAYMENT_METHOD_OPTIONS } from '$lib/utils/format.js';

	interface Props {
		valuationMode: 'cash' | 'travel';
		walletOnly: boolean;
		walletCount: number;
		itemCostUsd: number | undefined;
		channel: PurchaseChannel;
		paymentMethod: PaymentMethod;
		isForeignTransaction: boolean;
		includeConditionalBonuses: boolean;
		activeRefinementCount: number;
		onValuationModeChange: (mode: 'cash' | 'travel') => void;
		onWalletOnlyToggle: () => void;
		amountInput: string;
		onChannelChange: (channel: PurchaseChannel) => void;
		onPaymentMethodChange: (method: PaymentMethod) => void;
		onForeignToggle: () => void;
		onConditionalToggle: () => void;
		onResetRefinements: () => void;
	}

	let {
		valuationMode,
		walletOnly,
		walletCount,
		itemCostUsd,
		channel,
		paymentMethod,
		isForeignTransaction,
		includeConditionalBonuses,
		activeRefinementCount,
		onValuationModeChange,
		onWalletOnlyToggle,
		amountInput = $bindable(),
		onChannelChange,
		onPaymentMethodChange,
		onForeignToggle,
		onConditionalToggle,
		onResetRefinements
	}: Props = $props();

	let expanded = $state(false);
	const QUICK_AMOUNTS = [25, 100, 500, 1500];
	let advancedCount = $derived(activeRefinementCount - Number(itemCostUsd !== undefined));
	let invalidAmount = $derived(amountInput.trim() !== '' && itemCostUsd === undefined);
</script>

<div class="space-y-3">
	<!-- Compact Minimal Control Strip -->
	<div class="flex flex-wrap items-center gap-2">
		<div class="flex w-full flex-wrap items-center justify-between gap-1 sm:w-auto sm:gap-2">
			<!-- Cash vs Travel Segmented Control -->
			<div
				class="inline-flex rounded-xl border border-slate-200 bg-slate-100/90 p-0.5 dark:border-slate-800 dark:bg-slate-900"
				role="group"
				aria-label="Reward valuation mode"
			>
				<button
					type="button"
					aria-pressed={valuationMode === 'cash'}
					onclick={() => onValuationModeChange('cash')}
					class="min-h-11 rounded-lg px-2 text-xs font-semibold transition min-[360px]:px-3.5 sm:text-sm {valuationMode ===
					'cash'
						? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
						: 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'}"
				>
					Cash Value
				</button>
				<button
					type="button"
					aria-pressed={valuationMode === 'travel'}
					onclick={() => onValuationModeChange('travel')}
					class="min-h-11 rounded-lg px-2 text-xs font-semibold transition min-[360px]:px-3.5 sm:text-sm {valuationMode ===
					'travel'
						? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
						: 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'}"
				>
					Travel Value
				</button>
			</div>

			<!-- My Wallet Filter Toggle -->
			<button
				type="button"
				aria-pressed={walletOnly}
				onclick={onWalletOnlyToggle}
				class="inline-flex min-h-11 items-center gap-2 rounded-xl border px-2 text-xs font-semibold transition min-[360px]:px-3.5 sm:text-sm {walletOnly
					? 'border-emerald-700 bg-emerald-700 text-white shadow-xs dark:border-emerald-500 dark:bg-emerald-500 dark:text-slate-950'
					: 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-700'}"
			>
				<span>My Wallet</span>
				<span
					class="rounded-full px-1.5 py-0.5 font-mono text-[11px] tabular-nums {walletOnly
						? 'bg-white/20 text-white dark:bg-slate-950/20 dark:text-slate-950'
						: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}"
				>
					{walletCount}
				</span>
			</button>
		</div>

		<div class="relative min-w-0 flex-1 sm:ml-auto sm:max-w-64 sm:basis-48">
			<label class="sr-only" for="purchase-amount-input">Purchase Amount (optional)</label>
			<span class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-semibold text-slate-600 dark:text-slate-300" aria-hidden="true">$</span>
			<input
				id="purchase-amount-input"
				type="text"
				inputmode="decimal"
				enterkeyhint="done"
				autocomplete="off"
				placeholder="Amount (optional)"
				bind:value={amountInput}
				aria-invalid={invalidAmount}
				aria-describedby={invalidAmount ? 'amount-error' : undefined}
				onkeydown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
				class="min-h-11 w-full rounded-xl border border-slate-300 bg-white py-2 {amountInput ? 'pr-11' : 'pr-1'} pl-7 text-base tabular-nums text-slate-900 placeholder:text-sm placeholder:text-slate-500 focus:border-sky-600 focus:ring-2 focus:ring-sky-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-400"
			/>
			{#if amountInput}
				<button type="button" aria-label="Clear purchase amount" onclick={() => (amountInput = '')}
					class="absolute top-0 right-0 h-11 w-11 rounded-xl text-xl text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">×</button>
			{/if}
		</div>
		<button
			type="button"
			aria-expanded={expanded}
			aria-controls="refinements-panel"
			onclick={() => (expanded = !expanded)}
			class="inline-flex min-h-11 items-center gap-2 rounded-xl border px-2 text-xs font-semibold transition min-[360px]:px-3.5 sm:text-sm {expanded ||
			advancedCount > 0
				? 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200'
				: 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-700'}"
		>
			<span>+ Refine</span>
			{#if advancedCount > 0}
				<span
					class="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-sky-700 px-1.5 font-mono text-[11px] font-bold text-white tabular-nums dark:bg-sky-400 dark:text-slate-950"
				>
					{advancedCount}
				</span>
			{/if}
			<svg
				class="h-4 w-4 transition-transform {expanded ? 'rotate-180' : ''}"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				aria-hidden="true"
			>
				<path d="m6 9 6 6 6-6" stroke-linecap="round" stroke-linejoin="round" />
			</svg>
		</button>
	</div>

	{#if invalidAmount}
		<p id="amount-error" role="status" class="text-xs text-rose-700 dark:text-rose-300">
			Enter $0.01 to $1,000,000 with up to two decimal places.
		</p>
	{/if}
	{#if expanded}
		<div
			id="refinements-panel"
			class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900"
		>
			<div class="mb-3 flex items-center justify-between gap-2">
				<p class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
					Optional Purchase Refinements (Stays in memory only)
				</p>
				{#if activeRefinementCount > 0}
					<button
						type="button"
						onclick={onResetRefinements}
						class="min-h-11 rounded-lg px-2.5 text-xs font-semibold text-sky-700 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-950/60"
					>
						Reset refinements
					</button>
				{/if}
			</div>

			<div class="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
				<div class="space-y-2">
					<span class="block text-xs font-semibold text-slate-700 dark:text-slate-300">Quick amounts</span>
					<div class="flex flex-wrap gap-1.5">
						{#each QUICK_AMOUNTS as amt (amt)}
							<button
								type="button"
								onclick={() => (amountInput = String(amt))}
								class="min-h-11 rounded-lg border px-2.5 font-mono text-xs tabular-nums transition {itemCostUsd ===
								amt
									? 'border-sky-700 bg-sky-700 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
									: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}"
							>
								${amt.toLocaleString('en-US')}
							</button>
						{/each}
					</div>
				</div>

				<!-- Independent Purchase Channel -->
				<div class="space-y-2">
					<span class="block text-xs font-semibold text-slate-700 dark:text-slate-300">
						Purchase Channel
					</span>
					<div class="flex flex-wrap gap-1.5" role="group" aria-label="Purchase channel">
						{#each CHANNEL_OPTIONS as opt (opt.value)}
							<button
								type="button"
								aria-pressed={channel === opt.value}
								onclick={() => onChannelChange(opt.value)}
								class="min-h-11 rounded-xl border px-3 text-xs font-medium transition {channel ===
								opt.value
									? 'border-sky-700 bg-sky-700 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
									: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}"
							>
								{opt.label}
							</button>
						{/each}
					</div>
				</div>

				<!-- Independent Payment Method -->
				<div class="space-y-2">
					<span class="block text-xs font-semibold text-slate-700 dark:text-slate-300">
						Payment Method
					</span>
					<div class="flex flex-wrap gap-1.5" role="group" aria-label="Payment method">
						{#each PAYMENT_METHOD_OPTIONS as opt (opt.value)}
							<button
								type="button"
								aria-pressed={paymentMethod === opt.value}
								onclick={() => onPaymentMethodChange(opt.value)}
								class="min-h-11 rounded-xl border px-3 text-xs font-medium transition {paymentMethod ===
								opt.value
									? 'border-sky-700 bg-sky-700 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
									: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}"
							>
								{opt.label}
							</button>
						{/each}
					</div>
				</div>
			</div>

			<!-- Bottom Switches: Foreign Transaction + Include Conditional Bonuses -->
			<div
				class="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800"
			>
				<button
					type="button"
					role="switch"
					aria-checked={isForeignTransaction}
					onclick={onForeignToggle}
					class="flex min-h-11 items-center gap-3 rounded-xl border border-slate-200 px-3.5 py-2 text-left transition hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"
				>
					<span
						class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition {isForeignTransaction
							? 'bg-sky-600 dark:bg-sky-400'
							: 'bg-slate-300 dark:bg-slate-700'}"
					>
						<span
							class="inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform dark:bg-slate-950 {isForeignTransaction
								? 'translate-x-6'
								: 'translate-x-1'}"
						></span>
					</span>
					<div>
						<span class="block text-xs font-semibold text-slate-900 dark:text-white">
							Foreign / Non-USD Purchase
						</span>
						<span class="block text-[11px] text-slate-500 dark:text-slate-400">
							Deducts foreign fees & disables US-only multipliers
						</span>
					</div>
				</button>

				<button
					type="button"
					role="switch"
					aria-checked={includeConditionalBonuses}
					onclick={onConditionalToggle}
					class="flex min-h-11 items-center gap-3 rounded-xl border border-slate-200 px-3.5 py-2 text-left transition hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"
				>
					<span
						class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition {includeConditionalBonuses
							? 'bg-sky-600 dark:bg-sky-400'
							: 'bg-slate-300 dark:bg-slate-700'}"
					>
						<span
							class="inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform dark:bg-slate-950 {includeConditionalBonuses
								? 'translate-x-6'
								: 'translate-x-1'}"
						></span>
					</span>
					<div>
						<span class="block text-xs font-semibold text-slate-900 dark:text-white">
							Include Conditional Bonuses
						</span>
						<span class="block text-[11px] text-slate-500 dark:text-slate-400">
							Off by default — promotes unactivated rotating & unselected choice bonuses
						</span>
					</div>
				</button>
			</div>
		</div>
	{/if}
</div>
