<script lang="ts">
	import '../app.css';
	import { resolve } from '$app/paths';

	let { children } = $props();
</script>

<div class="min-h-screen flex flex-col">
	<header
		class="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90"
	>
		<div class="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
			<a
				href={resolve('/')}
				class="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-slate-900 dark:text-white"
			>
				<span
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-sky-400 dark:bg-sky-500/20"
					aria-hidden="true"
				>
					CW
				</span>
				<span>CardWise</span>
			</a>
			<span
				class="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/60 dark:text-emerald-300"
			>
				Privacy-First · Offline-First
			</span>
		</div>
	</header>

	<main class="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
		{@render children()}
	</main>

	<footer
		class="border-t border-slate-200 py-6 text-center text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400"
	>
		<div class="mx-auto max-w-3xl px-4">
			<p>
				Searches, purchase calculations, and wallet information remain entirely on your device. No
				financial accounts, tracking, or personal information are required.
			</p>
		</div>
	</footer>
</div>
