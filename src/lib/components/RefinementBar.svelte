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
		onItemCostChange: (amount: number | undefined) => void;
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
		onItemCostChange,
		onChannelChange,
		onPaymentMethodChange,
		onForeignToggle,
		onConditionalToggle,
		onResetRefinements
	}: Props = $props();

	let expanded = $state(false);
	let rawAmountInput = $state('');

	const QUICK_AMOUNTS = [25, 100, 500, 1500];

	$effect(() => {
		const synced = itemCostUsd !== undefined ? String(itemCostUsd) : '';
		// Keep input synchronized if cleared or changed via quick chips
		const parsedCurrent = Number.parseFloat(rawAmountInput);
		if (itemCostUsd === undefined && rawAmountInput !== '') {
			rawAmountInput = '';
		} else if (itemCostUsd !== undefined && parsedCurrent !== itemCostUsd) {
			rawAmountInput = synced;
		}
	});

	function handleAmountInput(event: Event): void {
		const val = (event.currentTarget as HTMLInputElement).value;
		rawAmountInput = val;
		const cleaned = val.replaceAll(/[^0-9.]/g, '');
		if (!cleaned) {
			onItemCostChange(undefined);
			return;
		}
		const parsed = Number.parseFloat(cleaned);
		if (Number.isFinite(parsed) && parsed > 0) {
			onItemCostChange(parsed);
		} else {
			onItemCostChange(undefined);
		}
	}
</script>

<div class="space-y-3">
	<!-- Compact Minimal Control Strip -->
	<div class="flex flex-wrap items-center justify-between gap-2">
		<div class="flex flex-wrap items-center gap-2">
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
					class="min-h-11 rounded-lg px-3.5 text-xs font-semibold transition sm:text-sm {valuationMode ===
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
					class="min-h-11 rounded-lg px-3.5 text-xs font-semibold transition sm:text-sm {valuationMode ===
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
				class="inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition sm:text-sm {walletOnly
					? 'border-emerald-600 bg-emerald-600 text-white shadow-xs dark:border-emerald-500 dark:bg-emerald-500 dark:text-slate-950'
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

		<!-- + Refine Toggle Button -->
		<button
			type="button"
			aria-expanded={expanded}
			aria-controls="refinements-panel"
			onclick={() => (expanded = !expanded)}
			class="inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition sm:text-sm {expanded ||
			activeRefinementCount > 0
				? 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200'
				: 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-700'}"
		>
			<span>+ Refine</span>
			{#if activeRefinementCount > 0}
				<span
					class="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-sky-600 px-1.5 font-mono text-[11px] font-bold text-white tabular-nums dark:bg-sky-400 dark:text-slate-950"
				>
					{activeRefinementCount}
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

	<!-- Collapsible Optional Refinements Panel -->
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
				<!-- Purchase Amount ($) -->
				<div class="space-y-2">
					<label
						for="purchase-amount-input"
						class="block text-xs font-semibold text-slate-700 dark:text-slate-300"
					>
						Purchase Amount (optional)
					</label>
					<div class="flex items-center gap-2">
						<div class="relative flex-1">
							<span
								class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-slate-400"
								aria-hidden="true"
							>
								$
							</span>
							<input
								id="purchase-amount-input"
								type="text"
								inputmode="decimal"
								placeholder="Any (% mode)"
								value={rawAmountInput}
								oninput={handleAmountInput}
								class="min-h-11 w-full rounded-xl border border-slate-300 bg-white py-2 pl-7 pr-3 font-mono text-sm tabular-nums text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
							/>
						</div>
						{#if itemCostUsd !== undefined}
							<button
								type="button"
								onclick={() => {
									rawAmountInput = '';
									onItemCostChange(undefined);
								}}
								class="min-h-11 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
							>
								Clear
							</button>
						{/if}
					</div>
					<div class="flex flex-wrap gap-1.5">
						{#each QUICK_AMOUNTS as amt (amt)}
							<button
								type="button"
								onclick={() => onItemCostChange(amt)}
								class="min-h-11 rounded-lg border px-2.5 font-mono text-xs tabular-nums transition {itemCostUsd ===
								amt
									? 'border-sky-600 bg-sky-600 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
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
									? 'border-sky-600 bg-sky-600 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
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
									? 'border-sky-600 bg-sky-600 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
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
