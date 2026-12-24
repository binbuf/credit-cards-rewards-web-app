<script lang="ts">
	import { resolve } from '$app/paths';
	import CardDetailContent from '$lib/components/CardDetailContent.svelte';
	import { preferencesStore } from '$lib/stores/preferences.svelte.js';
	import { sessionStore } from '$lib/stores/session.svelte.js';
	import type { PageData } from './$types.js';

	let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>{data.card.name} — CardWise</title>
</svelte:head>

<div class="mx-auto max-w-2xl space-y-5">
	<div class="flex items-center justify-between gap-2">
		<a
			href={resolve('/')}
			class="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-sky-700 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-950/50"
		>
			← Back to all cards
		</a>
		<span class="font-mono text-xs text-slate-500 dark:text-slate-400">
			v{data.manifest.datasetVersion}
		</span>
	</div>

	<div class="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-7 dark:border-slate-800 dark:bg-slate-900">
		<div class="mb-5">
			<p class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
				{data.card.issuerName} · {data.card.network.toUpperCase()}
			</p>
			<h1 class="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
				{data.card.name}
			</h1>
		</div>

		<CardDetailContent
			card={data.card}
			currency={data.currency}
			rotation={data.rotation}
			inWallet={preferencesStore.hasCardInWallet(data.card.id)}
			chosenRuleIds={preferencesStore.value.chosenCategoriesByCard[data.card.id] ?? []}
			rotationActivationByPeriod={preferencesStore.value.rotationActivationByPeriod}
			ephemeralCapUsedByGroup={sessionStore.ephemeralCapUsedByGroup}
			referenceDate={sessionStore.referenceDate}
			onToggleWallet={(cardId) => preferencesStore.toggleWalletCard(cardId)}
			onToggleChoiceRule={(card, ruleId) => preferencesStore.toggleChoiceRule(card, ruleId)}
			onSetRotationActivation={(cardId, schedId, perId, state) =>
				preferencesStore.setRotationActivation(cardId, schedId, perId, state)}
			onSetCapUsed={(cardId, capGroupId, amount) =>
				sessionStore.setCapUsed(cardId, capGroupId, amount)}
		/>
	</div>
</div>
