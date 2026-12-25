<script lang="ts">
	import { resolve } from '$app/paths';
	import type { CreditCard, RotationalSchedule } from '$lib/schemas/index.js';
	import { getActiveRotationPeriod } from '$lib/utils/format.js';
	import CreditCardVisual from './CreditCardVisual.svelte';

	// Keep all card details and links prerendered. Only mount expensive SVGs near the viewport.
	let artworkReady = $state<Record<string, boolean>>({});
	function revealArtwork(node: HTMLElement, id: string) {
		if (typeof IntersectionObserver === 'undefined') {
			artworkReady[id] = true;
			return;
		}
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) {
				artworkReady[id] = true;
				observer.disconnect();
			}
		}, { rootMargin: '500px' });
		observer.observe(node);
		return () => observer.disconnect();
	}

	interface Props {
		cards: CreditCard[];
		rotationById: Map<string, RotationalSchedule>;
		walletSet: Set<string>;
		walletOnly: boolean;
		issuerFilter: string;
		networkFilter: string;
		showLegacyCards: boolean;
		referenceDate: string;
		onIssuerFilterChange: (issuerId: string) => void;
		onNetworkFilterChange: (network: string) => void;
		onShowLegacyChange: (show: boolean) => void;
		onToggleWallet: (cardId: string) => void;
		onOpenCard: (card: CreditCard, event?: MouseEvent) => void;
		onOpenWalletDrawer: () => void;
		onBrowseAll: () => void;
	}

	let {
		cards,
		rotationById,
		walletSet,
		walletOnly,
		issuerFilter,
		networkFilter,
		showLegacyCards,
		referenceDate,
		onIssuerFilterChange,
		onNetworkFilterChange,
		onShowLegacyChange,
		onToggleWallet,
		onOpenCard,
		onOpenWalletDrawer,
		onBrowseAll
	}: Props = $props();

	let filtersOpen = $state(false);
	let filterCount = $derived(Number(issuerFilter !== 'all') + Number(networkFilter !== 'all') + Number(showLegacyCards));

	let issuers = $derived.by(() => {
		const map: Record<string, string> = {};
		for (const c of cards) {
			if (c.provenance.status === 'discontinued') continue;
			map[c.issuerId] = c.issuerName;
		}
		return Object.entries(map).sort((a, b) => a[1].localeCompare(b[1]));
	});

	let visibleCards = $derived.by(() => {
		return cards.filter((card) => {
			if (card.provenance.status === 'discontinued' && !showLegacyCards) return false;
			if (
				card.provenance.status === 'legacy_no_new_apps' &&
				!showLegacyCards &&
				!walletSet.has(card.id)
			) {
				return false;
			}
			if (walletOnly && !walletSet.has(card.id)) return false;
			if (issuerFilter !== 'all' && card.issuerId !== issuerFilter) return false;
			if (networkFilter !== 'all' && card.network !== networkFilter) return false;
			return true;
		});
	});

	let visibleCardEntries = $derived(
		visibleCards.map((card) => {
			const rotation = card.rotationalScheduleId
				? rotationById.get(card.rotationalScheduleId)
				: undefined;
			return {
				card,
				inWallet: walletSet.has(card.id),
				activePeriod: getActiveRotationPeriod(rotation, referenceDate)
			};
		})
	);

	let activeCount = $derived(
		showLegacyCards ? cards.length : cards.filter((c) => c.provenance.status !== 'discontinued').length
	);
</script>

<section aria-label="Credit card showcase" class="space-y-4">
	<!-- Gallery Header & Subtle Filters -->
	<div class="flex flex-wrap items-center justify-between gap-2">
		<div>
			<h2 class="font-bold sm:text-lg tracking-tight text-slate-900 dark:text-white">
				{#if walletOnly}
					My Wallet ({visibleCards.length})
				{:else}
					All US Cards ({visibleCards.length} of {activeCount})
				{/if}
			</h2>
			<p class="hidden text-xs text-slate-500 sm:block dark:text-slate-400">
				Select a category or search for a store to compare rewards.
			</p>
		</div>

		<button
			type="button"
			class="inline-flex min-h-11 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 sm:hidden dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
			aria-expanded={filtersOpen}
			aria-controls="gallery-filters"
			onclick={() => (filtersOpen = !filtersOpen)}
		>
			Filters{filterCount ? ` (${filterCount})` : ''}
			<svg aria-hidden="true" class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<path d="M3 7h4m4 0h10M3 17h10m4 0h4" /><circle cx="9" cy="7" r="2" /><circle cx="15" cy="17" r="2" />
			</svg>
		</button>
		<div id="gallery-filters" class="{filtersOpen ? 'flex' : 'hidden'} w-full flex-wrap items-center gap-2 sm:flex sm:w-auto">
			<select
				aria-label="Filter by issuer"
				value={issuerFilter}
				onchange={(e) => onIssuerFilterChange((e.currentTarget as HTMLSelectElement).value)}
				class="h-11 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
			>
				<option value="all">All Issuers</option>
				{#each issuers as [id, name] (id)}
					<option value={id}>{name}</option>
				{/each}
			</select>

			<select
				aria-label="Filter by payment network"
				value={networkFilter}
				onchange={(e) => onNetworkFilterChange((e.currentTarget as HTMLSelectElement).value)}
				class="h-11 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
			>
				<option value="all">All Networks</option>
				<option value="visa">Visa</option>
				<option value="mastercard">Mastercard</option>
				<option value="amex">American Express</option>
				<option value="discover">Discover</option>
			</select>

			<label
				class="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
			>
				<input
					type="checkbox"
					checked={showLegacyCards}
					onchange={(e) => onShowLegacyChange((e.currentTarget as HTMLInputElement).checked)}
					class="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
				/>
				<span>Legacy</span>
			</label>
		</div>
	</div>

	<!-- Empty Wallet State -->
	{#if walletOnly && walletSet.size === 0}
		<div
			class="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900"
		>
			<h3 class="text-base font-semibold text-slate-900 dark:text-white">
				Your wallet is empty
			</h3>
			<p class="mx-auto mt-1.5 max-w-md text-sm text-slate-600 dark:text-slate-400">
				Add the credit cards you carry to filter recommendations to your own wallet. Only card
				names are saved on this device — never card numbers.
			</p>
			<div class="mt-5 flex flex-wrap items-center justify-center gap-3">
				<button
					type="button"
					onclick={onOpenWalletDrawer}
					class="inline-flex min-h-11 items-center rounded-xl bg-sky-700 px-4 text-sm font-semibold text-white shadow-xs hover:bg-sky-800 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400"
				>
					+ Add Cards to My Wallet
				</button>
				<button
					type="button"
					onclick={onBrowseAll}
					class="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
				>
					Browse All Cards
				</button>
			</div>
		</div>
	{:else if visibleCards.length === 0}
		<div
			class="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900"
		>
			<p class="text-sm font-medium text-slate-700 dark:text-slate-300">
				No cards match the active issuer/network filter.
			</p>
			<button
				type="button"
				onclick={() => {
					onIssuerFilterChange('all');
					onNetworkFilterChange('all');
				}}
				class="mt-3 inline-flex min-h-11 items-center rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
			>
				Reset filters
			</button>
		</div>
	{:else}
		<div class="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
			{#each visibleCardEntries as entry, index (entry.card.id)}
				<article
					class="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs transition hover:border-slate-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
				>
					<a
						href={resolve('/card/[slug]', { slug: entry.card.id })}
						onclick={(e) => onOpenCard(entry.card, e)}
						class="block p-3 pb-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
					>
						{#if index < 4 || artworkReady[entry.card.id]}
							<CreditCardVisual card={entry.card} size="full" inWallet={entry.inWallet} />
						{:else}
							<div {@attach (node) => revealArtwork(node, entry.card.id)} class="aspect-[1.586/1] rounded-[13px] bg-slate-100 dark:bg-slate-800">
								<span class="sr-only">{entry.card.name}</span>
							</div>
						{/if}
					</a>

					<div class="flex flex-1 flex-col justify-between gap-3 p-4">
						<div class="space-y-2.5">
							<div class="flex items-start justify-between gap-2">
								<a
									href={resolve('/card/[slug]', { slug: entry.card.id })}
									onclick={(e) => onOpenCard(entry.card, e)}
									class="text-sm font-bold text-slate-900 hover:text-sky-700 dark:text-white dark:hover:text-sky-400"
								>
									{entry.card.name}
								</a>
								<span
									class="shrink-0 font-mono text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300"
								>
									{entry.card.annualFeeUsd === 0 ? '$0/yr' : `$${entry.card.annualFeeUsd}/yr`}
								</span>
							</div>

							{#if entry.activePeriod}
								<div
									class="rounded-lg bg-sky-50 px-2.5 py-1.5 text-[11px] font-medium text-sky-900 dark:bg-sky-950/60 dark:text-sky-200"
								>
									<span class="font-semibold">{entry.activePeriod.label}:</span>
									{#if entry.activePeriod.status === 'pending_announcement' || entry.activePeriod.categories.length === 0}
										Pending announcement
									{:else}
										{entry.activePeriod.categories.map((c) => c.label).join(', ')}
									{/if}
								</div>
							{/if}

							<ul class="space-y-1 text-xs text-slate-600 dark:text-slate-300">
								{#each entry.card.highlights as highlight (highlight)}
									<li class="leading-relaxed">• {highlight}</li>
								{/each}
							</ul>

							{#if entry.card.provenance.status === 'legacy_no_new_apps'}
								<span
									class="inline-flex rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200"
								>
									Legacy card (no new applications)
								</span>
							{:else if entry.card.provenance.status === 'discontinued'}
								<span
									class="inline-flex rounded-md bg-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300"
								>
									Discontinued
								</span>
							{/if}
						</div>

						<div class="flex items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
							<button
								type="button"
								onclick={() => onToggleWallet(entry.card.id)}
								aria-pressed={entry.inWallet}
								class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition {entry.inWallet
									? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300'
									: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'}"
							>
								{entry.inWallet ? '★ In Wallet' : '+ Wallet'}
							</button>

							<a
								href={resolve('/card/[slug]', { slug: entry.card.id })}
								onclick={(e) => onOpenCard(entry.card, e)}
								class="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
							>
								Details
							</a>
						</div>
					</div>
				</article>
			{/each}
		</div>
	{/if}
</section>
