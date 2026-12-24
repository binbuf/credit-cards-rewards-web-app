<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PageData } from './$types.js';

	let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>{data.card.name} — CardWise</title>
</svelte:head>

<div class="mx-auto max-w-3xl space-y-6">
	<a
		href={resolve('/')}
		class="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-sky-700 hover:underline dark:text-sky-400"
	>
		← Back to all cards
	</a>

	<div class="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
		<div
			class="flex flex-col justify-between gap-6 p-6 sm:flex-row sm:items-end"
			style="background: {data.card.visual.backgroundCss};"
		>
			<div>
				<p
					class="text-xs font-semibold uppercase tracking-wider {data.card.visual.textColor === 'light'
						? 'text-white/85'
						: 'text-slate-900/85'}"
				>
					{data.card.issuerName} · {data.card.network.toUpperCase()}
				</p>
				<h1
					class="mt-1 text-2xl font-bold {data.card.visual.textColor === 'light'
						? 'text-white'
						: 'text-slate-900'}"
				>
					{data.card.name}
				</h1>
			</div>
			<div
				class="font-mono text-sm tabular-nums {data.card.visual.textColor === 'light'
					? 'text-white/90'
					: 'text-slate-900/90'}"
			>
				{data.card.annualFeeUsd === 0 ? '$0 Annual Fee' : `$${data.card.annualFeeUsd}/yr`} ·
				{data.card.foreignTransactionFeePct === 0
					? 'No Foreign Fees'
					: `${data.card.foreignTransactionFeePct}% FTF`}
			</div>
		</div>

		<div class="space-y-6 p-6">
			<div>
				<h2 class="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
					Reward Rules
				</h2>
				<ul class="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
					{#each data.card.rules as rule (rule.id)}
						<li class="flex items-center justify-between gap-4 py-3 text-sm">
							<div>
								<p class="font-medium text-slate-900 dark:text-white">{rule.label}</p>
								<p class="text-xs text-slate-500 dark:text-slate-400">
									Eligibility: {rule.eligibility.replaceAll('_', ' ')}
								</p>
							</div>
							<span class="font-mono text-base font-semibold tabular-nums text-sky-700 dark:text-sky-400">
								{rule.rate}{data.currency?.unitLabel === '%' ? '%' : 'x'}
							</span>
						</li>
					{/each}
					<li class="flex items-center justify-between gap-4 py-3 text-sm">
						<span class="font-medium text-slate-700 dark:text-slate-300">Base Rate (Other Purchases)</span>
						<span class="font-mono text-base font-semibold tabular-nums">
							{data.card.baseRate}{data.currency?.unitLabel === '%' ? '%' : 'x'}
						</span>
					</li>
				</ul>
			</div>

			{#if data.rotation}
				<div>
					<h2 class="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
						Rotating Schedule
					</h2>
					<ul class="mt-3 space-y-2 text-sm">
						{#each data.rotation.periods as period (period.id)}
							<li class="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
								<div class="flex items-center justify-between">
									<span class="font-semibold">{period.label}</span>
									<span class="font-mono text-xs">{period.rate}% · {period.status}</span>
								</div>
								{#if period.categories.length > 0}
									<p class="mt-1 text-xs text-slate-600 dark:text-slate-400">
										{period.categories.map((c) => c.label).join(' · ')}
									</p>
								{:else}
									<p class="mt-1 text-xs text-slate-500">Categories pending official announcement.</p>
								{/if}
							</li>
						{/each}
					</ul>
				</div>
			{/if}

			<div class="border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
				Verified {data.card.provenance.lastVerifiedAt} ·
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- External HTTPS issuer URL -->
				<a href={data.card.provenance.authoritativeTermsUrl} target="_blank" rel="noopener noreferrer" class="underline hover:text-slate-900 dark:hover:text-white">
					Official Issuer Terms
				</a>
			</div>
		</div>
	</div>
</div>
