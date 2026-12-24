<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PageData } from './$types.js';

	let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>CardWise — US Credit Card Rewards Optimizer</title>
</svelte:head>

<section class="mb-8 space-y-4">
	<div class="space-y-2">
		<h1 class="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
			US Credit Card Rewards Catalog
		</h1>
		<p class="max-w-2xl text-sm text-slate-600 dark:text-slate-400">
			Phase 1 foundation live with
			<span class="font-mono font-semibold tabular-nums">{data.buildMeta.counts.cards}</span>
			cards,
			<span class="font-mono font-semibold tabular-nums">{data.buildMeta.counts.categories}</span>
			categories, and
			<span class="font-mono font-semibold tabular-nums">{data.buildMeta.counts.merchants}</span>
			curated US merchants (dataset
			<code class="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-xs dark:bg-slate-800">
				v{data.buildMeta.datasetVersion}
			</code>).
		</p>
	</div>

	<div class="flex flex-wrap gap-2" aria-label="Featured categories">
		{#each data.featuredCategories as category (category.id)}
			<span
				class="inline-flex min-h-11 items-center rounded-full border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
			>
				{category.shortName}
			</span>
		{/each}
	</div>
</section>

<section aria-label="Credit cards">
	<div class="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
		{#each data.cards as card (card.id)}
			<a
				href={resolve('/card/[slug]', { slug: card.id })}
				class="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs transition hover:border-slate-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
			>
				<div
					class="relative flex aspect-[1.586/1] flex-col justify-between p-4"
					style="background: {card.visual.backgroundCss};"
				>
					<div class="flex items-start justify-between gap-2">
						<span
							class="text-xs font-semibold uppercase tracking-wider {card.visual.textColor === 'light'
								? 'text-white/90'
								: 'text-slate-900/90'}"
						>
							{card.issuerName}
						</span>
						<span
							class="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold uppercase {card
								.visual.textColor === 'light'
								? 'bg-black/25 text-white'
								: 'bg-white/60 text-slate-900'}"
						>
							{card.network}
						</span>
					</div>
					<div>
						<p
							class="text-base font-bold leading-snug {card.visual.textColor === 'light'
								? 'text-white'
								: 'text-slate-900'}"
						>
							{card.name}
						</p>
						<p
							class="mt-1 font-mono text-xs tabular-nums {card.visual.textColor === 'light'
								? 'text-white/80'
								: 'text-slate-800/80'}"
						>
							{card.annualFeeUsd === 0 ? '$0/yr' : `$${card.annualFeeUsd}/yr`} · {card.baseRate}x base
						</p>
					</div>
				</div>

				<div class="flex flex-1 flex-col justify-between gap-3 p-4">
					<ul class="space-y-1 text-xs text-slate-600 dark:text-slate-300">
						{#each card.highlights as highlight (highlight)}
							<li>• {highlight}</li>
						{/each}
					</ul>
					{#if card.provenance.status === 'legacy_no_new_apps'}
						<span
							class="inline-flex w-fit rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200"
						>
							Legacy card
						</span>
					{:else if card.provenance.status === 'discontinued'}
						<span
							class="inline-flex w-fit rounded bg-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-800 dark:bg-slate-800 dark:text-slate-300"
						>
							Discontinued
						</span>
					{/if}
				</div>
			</a>
		{/each}
	</div>
</section>
