<script lang="ts">
	import type { CreditCard } from '$lib/schemas/index.js';
	import { createFocusTrap } from '$lib/utils/focus-trap.js';
	import CreditCardVisual from './CreditCardVisual.svelte';

	interface Props {
		cards: CreditCard[];
		walletCardIds: string[];
		chosenCategoriesByCard: Record<string, string[]>;
		onClose: () => void;
		onToggleWallet: (cardId: string) => void;
		onToggleChoiceRule: (card: CreditCard, ruleId: string) => { changed: boolean; reason?: string };
	}

	let {
		cards,
		walletCardIds,
		chosenCategoriesByCard,
		onClose,
		onToggleWallet,
		onToggleChoiceRule
	}: Props = $props();

	let filterText = $state('');
	let choiceFeedback = $state<Record<string, string>>({});

	let walletSet = $derived(new Set(walletCardIds));

	let filteredCards = $derived.by(() => {
		const term = filterText.trim().toLowerCase();
		const activeAndLegacy = cards.filter((c) => c.provenance.status !== 'discontinued');
		const sorted = [...activeAndLegacy].sort((a, b) => {
			const aIn = walletSet.has(a.id) ? 0 : 1;
			const bIn = walletSet.has(b.id) ? 0 : 1;
			if (aIn !== bIn) return aIn - bIn;
			return a.name.localeCompare(b.name);
		});
		const matching = !term
			? sorted
			: sorted.filter(
					(c) =>
						c.name.toLowerCase().includes(term) ||
						c.issuerName.toLowerCase().includes(term) ||
						c.network.toLowerCase().includes(term)
				);
		return matching.map((card) => ({
			card,
			inWallet: walletSet.has(card.id),
			choiceRules: card.rules
				.filter((r) => r.eligibility === 'requires_user_selection')
				.map((rule) => ({
					rule,
					selected: isRuleChosen(card.id, rule.id, rule.selectionAliases)
				}))
		}));
	});

	function isRuleChosen(cardId: string, ruleId: string, aliases?: string[]): boolean {
		const chosen = chosenCategoriesByCard[cardId] ?? [];
		return chosen.includes(ruleId) || (aliases?.some((a) => chosen.includes(a)) ?? false);
	}
</script>

<div class="fixed inset-0 z-50 flex justify-end">
	<div
		class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
		aria-hidden="true"
		onclick={onClose}
	></div>

	<div
		role="dialog"
		aria-modal="true"
		aria-labelledby="wallet-drawer-title"
		tabindex="-1"
		{@attach createFocusTrap({ onEscape: onClose })}
		class="relative z-10 flex h-full w-full max-w-lg flex-col bg-white shadow-2xl dark:bg-slate-900"
	>
		<!-- Header -->
		<div class="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
			<div>
				<h2 id="wallet-drawer-title" class="text-lg font-bold text-slate-900 dark:text-white">
					My Wallet ({walletCardIds.length})
				</h2>
				<p class="text-xs text-slate-500 dark:text-slate-400">
					Only card names and preferences are saved on this device. Never enter card numbers.
				</p>
			</div>
			<button
				type="button"
				onclick={onClose}
				aria-label="Close wallet drawer"
				class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
			>
				<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path d="M18 6 6 18M6 6l12 12" stroke-linecap="round" />
				</svg>
			</button>
		</div>

		<!-- Search input -->
		<div class="border-b border-slate-200 px-5 py-3 dark:border-slate-800">
			<input
				type="text"
				aria-label="Filter cards to add to wallet"
				placeholder="Filter cards by name, issuer, or network..."
				bind:value={filterText}
				class="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
			/>
		</div>

		<!-- Card Checklist -->
		<div class="flex-1 overflow-y-auto px-5 py-4">
			<ul class="space-y-3">
				{#each filteredCards as entry (entry.card.id)}
					<li
						class="rounded-2xl border p-3 transition {entry.inWallet
							? 'border-emerald-300 bg-emerald-50/40 dark:border-emerald-900/70 dark:bg-emerald-950/25'
							: 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'}"
					>
						<div class="flex items-center gap-3">
							<CreditCardVisual card={entry.card} size="mini" inWallet={entry.inWallet} />
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-bold text-slate-900 dark:text-white">
									{entry.card.name}
								</p>
								<p class="text-xs text-slate-500 dark:text-slate-400">
									{entry.card.issuerName} · {entry.card.network.toUpperCase()} ·
									{entry.card.annualFeeUsd === 0 ? '$0/yr' : `$${entry.card.annualFeeUsd}/yr`}
									{#if entry.card.provenance.status === 'legacy_no_new_apps'}
										· Legacy
									{/if}
								</p>
							</div>
							<button
								type="button"
								aria-pressed={entry.inWallet}
								onclick={() => onToggleWallet(entry.card.id)}
								class="inline-flex min-h-11 shrink-0 items-center rounded-xl border px-3.5 text-xs font-semibold transition {entry.inWallet
									? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-slate-950'
									: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}"
							>
								{entry.inWallet ? 'In Wallet ✓' : '+ Add'}
							</button>
						</div>

						<!-- Inline Choice Category Selection for Owned Choice Cards -->
						{#if entry.inWallet && entry.choiceRules.length > 0}
							<div class="mt-3 space-y-2 border-t border-black/5 pt-2.5 dark:border-white/10">
								<p class="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
									Active choice categories:
								</p>
								{#if choiceFeedback[entry.card.id]}
									<p class="text-[11px] text-amber-800 dark:text-amber-300">
										{choiceFeedback[entry.card.id]}
									</p>
								{/if}
								<div class="flex flex-wrap gap-1.5">
									{#each entry.choiceRules as choiceItem (choiceItem.rule.id)}
										<button
											type="button"
											aria-pressed={choiceItem.selected}
											onclick={() => {
												const res = onToggleChoiceRule(entry.card, choiceItem.rule.id);
												if (!res.changed && res.reason) {
													choiceFeedback = { ...choiceFeedback, [entry.card.id]: res.reason };
												} else {
													const next = { ...choiceFeedback };
													delete next[entry.card.id];
													choiceFeedback = next;
												}
											}}
											class="min-h-11 rounded-lg border px-2.5 text-[11px] font-semibold transition {choiceItem.selected
												? 'border-sky-600 bg-sky-600 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
												: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}"
										>
											{choiceItem.selected ? '✓ ' : ''}{choiceItem.rule.label}
										</button>
									{/each}
								</div>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		</div>

		<!-- Footer -->
		<div class="border-t border-slate-200 px-5 py-3 dark:border-slate-800">
			<button
				type="button"
				onclick={onClose}
				class="flex min-h-11 w-full items-center justify-center rounded-xl bg-slate-900 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950"
			>
				Done
			</button>
		</div>
	</div>
</div>
