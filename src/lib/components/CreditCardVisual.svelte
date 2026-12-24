<script lang="ts">
	import type { CreditCard } from '$lib/schemas/index.js';

	interface Props {
		card: CreditCard;
		size?: 'full' | 'compact' | 'mini';
		inWallet?: boolean;
		liveBadge?: string;
		subtitle?: string;
	}

	let {
		card,
		size = 'full',
		inWallet = false,
		liveBadge,
		subtitle
	}: Props = $props();

	let isLightText = $derived(card.visual.textColor === 'light');
	let surfaceClass = $derived(
		card.visual.surface === 'metallic'
			? 'card-surface-metallic'
			: card.visual.surface === 'glossy'
				? 'card-surface-glossy'
				: card.visual.surface === 'matte'
					? 'card-surface-matte'
					: card.visual.surface === 'gradient'
						? 'card-surface-gradient'
						: ''
	);
	let patternOpacity = $derived(isLightText ? 0.14 : 0.11);
	let chipBg = $derived(
		card.visual.chipStyle === 'gold'
			? 'linear-gradient(135deg, #f6e2a1 0%, #d4a942 48%, #b38324 100%)'
			: 'linear-gradient(135deg, #f1f5f9 0%, #cbd5e1 48%, #94a3b8 100%)'
	);
	let networkLabel = $derived(
		card.network === 'amex'
			? 'AMEX'
			: card.network === 'mastercard'
				? 'MASTERCARD'
				: card.network === 'discover'
					? 'DISCOVER'
					: 'VISA'
	);
</script>

{#if size === 'mini'}
	<div
		class="relative flex h-14 w-[88px] shrink-0 flex-col justify-between overflow-hidden rounded-lg border border-black/15 p-2 shadow-xs select-none dark:border-white/15 {surfaceClass}"
		style="background: {card.visual.backgroundCss};"
		aria-hidden="true"
	>
		<div class="relative z-10 flex items-center justify-between gap-1">
			<div
				class="h-2.5 w-3.5 rounded-[2px] border border-black/25 shadow-2xs"
				style="background: {chipBg};"
			></div>
			{#if inWallet}
				<span
					class="inline-block h-2 w-2 rounded-full bg-emerald-400 ring-1 ring-black/30"
					title="In My Wallet"
				></span>
			{/if}
		</div>
		<div class="relative z-10 flex items-end justify-between gap-1">
			<span
				class="truncate text-[8px] font-bold uppercase tracking-wider {isLightText
					? 'text-white/95'
					: 'text-slate-900/95'}"
			>
				{card.issuerName.split(' ')[0]}
			</span>
			{#if card.network === 'mastercard'}
				<span class="inline-flex items-center">
					<span class="h-2.5 w-2.5 rounded-full bg-[#eb001b]/90"></span>
					<span class="-ml-1 h-2.5 w-2.5 rounded-full bg-[#f79e1b]/90"></span>
				</span>
			{:else}
				<span
					class="font-mono text-[7px] font-bold tracking-tight {isLightText
						? 'text-white/90'
						: 'text-slate-900/90'}"
				>
					{networkLabel}
				</span>
			{/if}
		</div>
	</div>
{:else}
	<div
		class="relative flex aspect-[1.586/1] w-full flex-col justify-between overflow-hidden rounded-xl border border-black/10 shadow-sm select-none dark:border-white/15 {size ===
		'compact'
			? 'p-3.5'
			: 'p-4 sm:p-5'} {surfaceClass}"
		style="background: {card.visual.backgroundCss};"
	>
		<!-- Procedural inline SVG pattern (zero external image requests) -->
		{#if card.visual.pattern && card.visual.pattern !== 'none'}
			<svg
				class="pointer-events-none absolute inset-0 h-full w-full"
				viewBox="0 0 320 200"
				preserveAspectRatio="none"
				aria-hidden="true"
				style="opacity: {patternOpacity};"
			>
				{#if card.visual.pattern === 'waves'}
					<path
						d="M-10 155 C 70 110, 140 190, 230 135 C 275 108, 305 122, 330 110 L 330 210 L -10 210 Z"
						fill={isLightText ? '#ffffff' : '#0f172a'}
					/>
					<path
						d="M-10 120 C 80 75, 175 160, 260 95 C 295 70, 315 80, 330 75"
						fill="none"
						stroke={isLightText ? '#ffffff' : '#0f172a'}
						stroke-width="2"
					/>
				{:else if card.visual.pattern === 'geometric'}
					<polygon
						points="210,0 320,0 320,130 245,95"
						fill={isLightText ? '#ffffff' : '#0f172a'}
					/>
					<polygon
						points="0,145 95,200 0,200"
						fill={isLightText ? '#ffffff' : '#0f172a'}
					/>
					<circle
						cx="265"
						cy="155"
						r="52"
						fill="none"
						stroke={isLightText ? '#ffffff' : '#0f172a'}
						stroke-width="1.5"
					/>
				{:else if card.visual.pattern === 'brushed'}
					<line x1="0" y1="28" x2="320" y2="28" stroke={isLightText ? '#ffffff' : '#0f172a'} stroke-width="1" />
					<line x1="0" y1="64" x2="320" y2="64" stroke={isLightText ? '#ffffff' : '#0f172a'} stroke-width="0.75" />
					<line x1="0" y1="112" x2="320" y2="112" stroke={isLightText ? '#ffffff' : '#0f172a'} stroke-width="1" />
					<line x1="0" y1="158" x2="320" y2="158" stroke={isLightText ? '#ffffff' : '#0f172a'} stroke-width="0.75" />
				{:else if card.visual.pattern === 'mesh'}
					<circle cx="270" cy="40" r="80" fill={isLightText ? '#ffffff' : '#0f172a'} />
					<circle cx="45" cy="180" r="65" fill={isLightText ? '#ffffff' : '#0f172a'} />
				{/if}
			</svg>
		{/if}

		<!-- Subtle contrast scrim at bottom so card title & highlights meet WCAG AA -->
		<div
			class="pointer-events-none absolute inset-x-0 bottom-0 h-1/2"
			style="background: linear-gradient(to top, {isLightText
				? 'rgba(0,0,0,0.34)'
				: 'rgba(255,255,255,0.42)'} 0%, transparent 100%);"
			aria-hidden="true"
		></div>

		<!-- Top Row: Issuer wordmark + Wallet badge + Contactless symbol -->
		<div class="relative z-10 flex items-start justify-between gap-2">
			<span
				class="truncate text-[11px] font-bold uppercase tracking-[0.14em] {isLightText
					? 'text-white/95'
					: 'text-slate-900/95'}"
			>
				{card.issuerName}
			</span>

			<div class="flex shrink-0 items-center gap-1.5">
				{#if inWallet}
					<span
						class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide {isLightText
							? 'bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-300/40'
							: 'bg-emerald-900/15 text-emerald-950 ring-1 ring-emerald-900/25'}"
					>
						<span aria-hidden="true">★</span>
						Wallet
					</span>
				{/if}
				{#if liveBadge}
					<span
						class="rounded-full px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums {isLightText
							? 'bg-black/45 text-white ring-1 ring-white/25'
							: 'bg-slate-900 text-white'}"
					>
						{liveBadge}
					</span>
				{/if}
				<!-- Contactless NFC Waves SVG -->
				<svg
					class="h-4 w-4 {isLightText ? 'text-white/80' : 'text-slate-900/75'}"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					aria-hidden="true"
				>
					<path d="M8.5 9.5a4.5 4.5 0 0 1 0 5" />
					<path d="M12 7a8 8 0 0 1 0 10" />
					<path d="M15.5 4.5a11.5 11.5 0 0 1 0 15" />
				</svg>
			</div>
		</div>

		<!-- Middle Row: Realistic EMV Chip + Card Name -->
		<div class="relative z-10 flex items-center gap-3">
			<div
				class="relative h-7 w-9 shrink-0 overflow-hidden rounded-md border border-black/25 shadow-xs"
				style="background: {chipBg};"
				aria-hidden="true"
			>
				<svg class="h-full w-full opacity-55" viewBox="0 0 36 28" fill="none" stroke="#1e293b" stroke-width="1">
					<line x1="12" y1="0" x2="12" y2="28" />
					<line x1="24" y1="0" x2="24" y2="28" />
					<line x1="0" y1="10" x2="12" y2="10" />
					<line x1="0" y1="18" x2="12" y2="18" />
					<line x1="24" y1="10" x2="36" y2="10" />
					<line x1="24" y1="18" x2="36" y2="18" />
					<rect x="14" y="8" width="8" height="12" rx="1.5" />
				</svg>
			</div>
			<div class="min-w-0 flex-1">
				<p
					class="truncate font-bold leading-tight tracking-tight {size === 'compact'
						? 'text-sm'
						: 'text-base sm:text-[17px]'} {isLightText ? 'text-white' : 'text-slate-950'}"
				>
					{card.name}
				</p>
				{#if subtitle}
					<p
						class="mt-0.5 truncate text-[11px] font-medium {isLightText
							? 'text-white/85'
							: 'text-slate-900/80'}"
					>
						{subtitle}
					</p>
				{/if}
			</div>
		</div>

		<!-- Bottom Row: Fee / Base info + Network Mark -->
		<div class="relative z-10 flex items-end justify-between gap-2">
			<div class="min-w-0">
				<p
					class="truncate font-mono text-[11px] font-medium tabular-nums {isLightText
						? 'text-white/90'
						: 'text-slate-900/85'}"
				>
					{card.annualFeeUsd === 0 ? '$0/yr' : `$${card.annualFeeUsd}/yr`} · {card.baseRate}x base
					{#if card.foreignTransactionFeePct === 0}
						· 0% FTF
					{/if}
				</p>
			</div>

			<div class="flex shrink-0 items-center gap-1.5">
				{#if card.network === 'mastercard'}
					<span class="inline-flex items-center" role="img" aria-label="Mastercard">
						<span class="h-4 w-4 rounded-full bg-[#eb001b]/95"></span>
						<span class="-ml-1.5 h-4 w-4 rounded-full bg-[#f79e1b]/95"></span>
					</span>
				{:else if card.network === 'amex'}
					<span
						class="rounded px-1.5 py-0.5 font-mono text-[10px] font-extrabold tracking-wider {isLightText
							? 'bg-white/20 text-white ring-1 ring-white/30'
							: 'bg-slate-900/15 text-slate-950 ring-1 ring-slate-900/25'}"
					>
						AMEX
					</span>
				{:else if card.network === 'discover'}
					<span
						class="rounded-full px-2 py-0.5 font-mono text-[10px] font-extrabold tracking-wider {isLightText
							? 'bg-orange-500/35 text-white ring-1 ring-orange-200/40'
							: 'bg-slate-900 text-orange-300'}"
					>
						DISCOVER
					</span>
				{:else}
					<span
						class="font-mono text-xs font-extrabold italic tracking-wider {isLightText
							? 'text-white'
							: 'text-slate-950'}"
					>
						VISA
					</span>
				{/if}
			</div>
		</div>
	</div>
{/if}
