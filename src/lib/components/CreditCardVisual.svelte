<script lang="ts">
	import type { CardArtwork, CreditCard } from '$lib/schemas/index.js';
	import CardArtworkLayer from './CardArtworkLayer.svelte';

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

	let artwork = $derived<CardArtwork>(card.visual.artwork ?? 'generic');
	let isLightText = $derived(card.visual.textColor === 'light');
	let isAmexClassic = $derived(artwork === 'amex-classic');
	let isAppleCard = $derived(artwork === 'apple-titanium');
	let isBilt = $derived(artwork === 'bilt-obsidian');
	let isDiscoverIt = $derived(artwork === 'discover-it');
	let isPrime = $derived(artwork === 'chase-prime');
	let isCostco = $derived(artwork === 'citi-costco');

	let surfaceClass = $derived(
		card.visual.surface === 'metallic'
			? 'card-surface-metallic'
			: card.visual.surface === 'glossy'
				? 'card-surface-glossy'
				: card.visual.surface === 'matte'
					? 'card-surface-matte'
					: card.visual.surface === 'gradient'
						? 'card-surface-gradient'
						: 'card-surface-minimal'
	);

	let chipBg = $derived(
		card.visual.chipStyle === 'gold'
			? 'linear-gradient(135deg, #f8e7a8 0%, #dfc064 38%, #c39a32 72%, #e6cb78 100%)'
			: 'linear-gradient(135deg, #f8fafc 0%, #cbd5e1 42%, #94a3b8 75%, #e2e8f0 100%)'
	);

	let faceTitle = $derived(card.visual.faceTitle ?? card.name);
	let miniLabel = $derived(isCostco ? 'COSTCO' : faceTitle);
	let faceSubtitle = $derived(card.visual.faceSubtitle);
	let tierLabel = $derived(card.visual.tierLabel);

	let primaryTextClass = $derived(isLightText ? 'text-white' : 'text-slate-950');
	let secondaryTextClass = $derived(isLightText ? 'text-white/90' : 'text-slate-900/90');
	let mutedTextClass = $derived(isLightText ? 'text-white/80' : 'text-slate-800/85');
</script>

{#if size === 'mini'}
	<div
		class="card-physical-frame-mini relative flex h-14 w-[88px] shrink-0 flex-col justify-between overflow-hidden rounded-[7px] border border-black/15 p-1.5 select-none dark:border-white/15 {surfaceClass}"
		style="background: {card.visual.backgroundCss};"
		aria-hidden="true"
	>
		<CardArtworkLayer {card} mini={true} />

		<!-- Top micro row: mini EMV chip + wallet indicator -->
		<div class="relative z-10 flex items-center justify-between gap-1">
			<div
				class="h-[11px] w-[15px] overflow-hidden rounded-[2px] border border-black/30 shadow-2xs"
				style="background: {chipBg};"
			>
				<svg class="h-full w-full opacity-55" viewBox="0 0 18 14" fill="none" stroke="#1e293b" stroke-width="0.9">
					<line x1="6" y1="0" x2="6" y2="14" />
					<line x1="12" y1="0" x2="12" y2="14" />
					<line x1="0" y1="7" x2="18" y2="7" />
				</svg>
			</div>
			{#if inWallet}
				<span
					class="inline-block h-2 w-2 rounded-full bg-emerald-400 ring-1 ring-black/40"
					title="In My Wallet"
				></span>
			{/if}
		</div>

		<!-- Bottom micro row: recognizable short face title + network emblem -->
		<div class="relative z-10 flex items-end justify-between gap-1">
			<span
				class="truncate text-[7px] font-bold tracking-tight {isPrime ||
				artwork === 'chase-freedom' ||
				artwork === 'citi-custom-cash'
					? 'lowercase'
					: 'uppercase'} {primaryTextClass}"
			>
				{miniLabel}
			</span>

			{#if card.network === 'mastercard'}
				<svg class="h-2.5 w-4 shrink-0" viewBox="0 0 24 15" aria-hidden="true">
					<circle cx="9" cy="7.5" r="6.5" fill="#eb001b" />
					<circle cx="15" cy="7.5" r="6.5" fill="#f79e1b" opacity="0.9" />
				</svg>
			{:else if card.network === 'amex'}
				<span class="rounded-[2px] bg-[#0057a8] px-1 py-px font-mono text-[6px] font-extrabold tracking-tight text-white">
					AMEX
				</span>
			{:else if card.network === 'discover'}
				<span class="font-mono text-[6.5px] font-extrabold tracking-tight {primaryTextClass}">
					DISC
				</span>
			{:else}
				<span class="font-mono text-[7px] font-extrabold italic tracking-tight {primaryTextClass}">
					VISA
				</span>
			{/if}
		</div>
	</div>
{:else}
	<div
		class="card-visual-root card-physical-frame relative flex aspect-[1.586/1] w-full flex-col justify-between overflow-hidden rounded-[13px] border border-black/15 select-none dark:border-white/15 {size ===
		'compact'
			? 'p-3.5'
			: 'p-4 sm:p-[18px]'} {surfaceClass}"
		style="background: {card.visual.backgroundCss};"
	>
		<!-- Bespoke card-family vector artwork (zero external requests) -->
		<CardArtworkLayer {card} />

		<!-- Subtle interactive metallic sheen sweep on hover (disabled under prefers-reduced-motion) -->
		<div class="card-hover-sheen pointer-events-none absolute inset-0 z-20" aria-hidden="true"></div>

		<!-- Subtle protective scrim for WCAG 2.1 AA text contrast without muting artwork -->
		{#if !isAppleCard}
			<div
				class="pointer-events-none absolute inset-x-0 bottom-0 h-[44%]"
				style="background: linear-gradient(to top, {isLightText
					? 'rgba(0,0,0,0.34)'
					: 'rgba(255,255,255,0.34)'} 0%, transparent 100%);"
				aria-hidden="true"
			></div>
		{/if}

		<!-- TOP ROW: Authentic Issuer Wordmark + Unobtrusive Status Badges -->
		<div
			class="relative z-10 flex items-start justify-between gap-2 {isCostco ? 'pt-1.5' : ''}"
		>
			{#if isAmexClassic}
				<!-- Classic Amex top framed serif-tracked wordmark -->
				<div class="flex min-w-0 flex-1 items-center gap-1.5">
					<span
						class="truncate font-serif text-[10px] font-bold uppercase tracking-[0.22em] {primaryTextClass}"
					>
						American Express
					</span>
				</div>
			{:else if isAppleCard}
				<!-- Minimalist titanium Apple Card top-left mark -->
				<div class="flex items-center gap-1.5">
					<span class="text-sm font-semibold tracking-tight text-slate-900">
						Apple Card
					</span>
				</div>
			{:else if isBilt}
				<!-- Stealth minimalist Bilt top spacer -->
				<div class="flex items-center gap-1.5">
					<span class="text-[9px] font-semibold uppercase tracking-[0.24em] text-white/75">
						Rewards
					</span>
				</div>
			{:else if card.issuerId === 'chase'}
				<div class="flex items-center gap-1.5">
					<span class="text-[11px] font-extrabold uppercase tracking-[0.18em] {primaryTextClass}">
						CHASE
					</span>
					<!-- Geometric octagonal diamond mark -->
					<svg class="h-3.5 w-3.5 shrink-0 {primaryTextClass}" viewBox="0 0 16 16" fill="none" aria-hidden="true">
						<polygon
							points="5,1.5 11,1.5 14.5,5 14.5,11 11,14.5 5,14.5 1.5,11 1.5,5"
							stroke="currentColor"
							stroke-width="1.8"
						/>
						<rect x="6" y="6" width="4" height="4" fill="currentColor" opacity="0.35" />
					</svg>
				</div>
			{:else if card.issuerId === 'capital-one'}
				<div class="flex flex-col">
					<span class="text-[11px] font-bold tracking-tight {primaryTextClass}">
						Capital One
					</span>
					<svg class="-mt-0.5 h-1.5 w-14" viewBox="0 0 56 6" fill="none" aria-hidden="true">
						<path
							d="M2 4.5 Q 28 0 54 2.5"
							stroke={isLightText ? '#f87171' : '#b91c1c'}
							stroke-width="1.6"
							stroke-linecap="round"
						/>
					</svg>
				</div>
			{:else if card.issuerId === 'citi'}
				<div class="flex items-center gap-2">
					{#if isCostco}
						<span class="text-xs font-black italic tracking-tight text-white">
							COSTCO
						</span>
						<span class="text-[10px] font-medium text-white/80">·</span>
					{/if}
					<div class="relative inline-flex items-baseline">
						<span class="text-sm font-bold lowercase leading-none tracking-tight {primaryTextClass}">
							citi
						</span>
						<svg
							class="pointer-events-none absolute -top-1 left-2 h-1.5 w-4"
							viewBox="0 0 16 6"
							fill="none"
							aria-hidden="true"
						>
							<path d="M1 5 Q 8 -1 15 5" stroke="#ef4444" stroke-width="1.8" stroke-linecap="round" />
						</svg>
					</div>
				</div>
			{:else if card.issuerId === 'discover'}
				<div class="flex items-center gap-1">
					<span class="text-[11px] font-extrabold uppercase tracking-[0.2em] {primaryTextClass}">
						DISCOVER
					</span>
					<span
						class="inline-block h-2 w-2 rounded-full bg-amber-300 ring-1 ring-black/20"
						aria-hidden="true"
					></span>
				</div>
			{:else if card.issuerId === 'bofa'}
				<div class="flex items-center gap-1.5">
					<span class="text-[10px] font-bold uppercase tracking-[0.14em] {primaryTextClass}">
						Bank of America
					</span>
					<svg class="h-3 w-4 shrink-0" viewBox="0 0 20 12" fill="none" aria-hidden="true">
						<path d="M1 9 L7 3 M5 10 L12 3" stroke="#93c5fd" stroke-width="1.7" stroke-linecap="round" />
						<path d="M9 10 L16 3 M13 10 L19 4" stroke="#f87171" stroke-width="1.7" stroke-linecap="round" />
					</svg>
				</div>
			{:else if card.issuerId === 'wells-fargo'}
				<div class="flex flex-col">
					<span class="font-serif text-[10.5px] font-bold uppercase tracking-[0.18em] {primaryTextClass}">
						Wells Fargo
					</span>
					<span class="mt-0.5 h-[1.5px] w-12 rounded-full bg-amber-300/80" aria-hidden="true"></span>
				</div>
			{:else if card.issuerId === 'us-bank'}
				<div class="flex items-center gap-1.5">
					<span class="text-[11px] font-extrabold lowercase tracking-wide {primaryTextClass}">
						u.s. bank
					</span>
					<span class="h-2 w-2 rotate-45 rounded-[1px] bg-red-500 ring-1 ring-white/40" aria-hidden="true"></span>
				</div>
			{:else if card.issuerId === 'fidelity'}
				<span class="font-serif text-xs font-bold tracking-wide {primaryTextClass}">
					Fidelity
				</span>
			{:else}
				<span class="truncate text-[10.5px] font-bold uppercase tracking-[0.15em] {primaryTextClass}">
					{card.issuerName}
				</span>
			{/if}

			<!-- Top-Right unobtrusive app overlays (Wallet star + Live Return pill) -->
			<div class="flex shrink-0 items-center gap-1.5">
				{#if inWallet}
					<span
						class="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide {isLightText
							? 'bg-emerald-950/75 text-emerald-100 ring-1 ring-emerald-300/45'
							: 'bg-emerald-900 text-white'}"
					>
						<span aria-hidden="true">★</span>
						Wallet
					</span>
				{/if}
				{#if liveBadge}
					<span
						class="rounded-full px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums {isLightText
							? 'bg-slate-950/80 text-white ring-1 ring-white/30'
							: 'bg-slate-950 text-white'}"
					>
						{liveBadge}
					</span>
				{/if}
			</div>
		</div>

		<!-- MIDDLE ROW: Authentic EMV Chip + Contactless + Iconic Physical Card Title -->
		<div class="relative z-10 flex items-center gap-3">
			<!-- Realistic 8-contact ISO 7816 metallic EMV chip + contactless waves -->
			<div class="flex shrink-0 items-center gap-1.5">
				<div
					class="relative h-[28px] w-[38px] overflow-hidden rounded-[5px] border border-black/30 shadow-xs"
					style="background: {chipBg};"
					aria-hidden="true"
				>
					<svg
						class="h-full w-full opacity-60"
						viewBox="0 0 38 28"
						fill="none"
						stroke="#1e293b"
						stroke-width="0.95"
					>
						<line x1="12.5" y1="0" x2="12.5" y2="28" />
						<line x1="25.5" y1="0" x2="25.5" y2="28" />
						<line x1="0" y1="9.5" x2="12.5" y2="9.5" />
						<line x1="0" y1="18.5" x2="12.5" y2="18.5" />
						<line x1="25.5" y1="9.5" x2="38" y2="9.5" />
						<line x1="25.5" y1="18.5" x2="38" y2="18.5" />
						<rect x="14.5" y="7.5" width="9" height="13" rx="2" />
						<line x1="19" y1="0" x2="19" y2="7.5" />
						<line x1="19" y1="20.5" x2="19" y2="28" />
					</svg>
				</div>

				{#if !isAppleCard}
					<!-- Contactless NFC Waves -->
					<svg
						class="h-4 w-4 {mutedTextClass}"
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
				{/if}
			</div>

			<!-- Card Face Product Typography -->
			{#if !isAppleCard}
				<div class="min-w-0 flex-1 {isAmexClassic ? 'text-center [container-type:inline-size]' : isBilt ? 'text-center pr-4' : ''}">
					{#if isDiscoverIt}
						<div class="flex items-baseline gap-2">
							<span
								class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/20 text-base font-black lowercase italic tracking-tight text-white ring-1 ring-white/35"
							>
								it
							</span>
							{#if faceSubtitle}
								<span class="truncate text-xs font-bold uppercase tracking-[0.16em] text-white">
									{faceSubtitle}
								</span>
							{/if}
						</div>
					{:else if isPrime}
						<p class="truncate text-xl font-extrabold lowercase leading-none tracking-tight text-white">
							prime
						</p>
					{:else if isAmexClassic}
						<p
							class="font-serif font-bold uppercase tracking-[0.2em] {size === 'compact'
								? 'text-[min(14px,12cqi)]'
								: 'text-[min(18px,12cqi)]'} {primaryTextClass}"
						>
							{faceTitle}
						</p>
					{:else if isBilt}
						<p
							class="truncate font-sans text-lg font-light uppercase tracking-[0.42em] text-white sm:text-xl"
						>
							BILT
						</p>
					{:else}
						<p
							class="truncate font-bold leading-tight {artwork === 'chase-sapphire' ||
							artwork === 'capone-venture' ||
							artwork === 'capone-savor' ||
							artwork === 'citi-strata' ||
							artwork === 'usbank-altitude' ||
							artwork === 'wf-autograph'
								? 'uppercase tracking-[0.16em]'
								: artwork === 'chase-freedom' || artwork === 'citi-custom-cash'
									? 'lowercase tracking-tight'
									: 'tracking-tight'} {size === 'compact'
								? 'text-sm'
								: 'text-[15px] sm:text-base'} {primaryTextClass}"
						>
							{faceTitle}
						</p>
						{#if faceSubtitle}
							<p
								class="mt-0.5 truncate text-[10px] font-semibold uppercase tracking-[0.18em] {secondaryTextClass}"
							>
								{faceSubtitle}
							</p>
						{/if}
					{/if}
				</div>
			{/if}
		</div>

		<!-- BOTTOM ROW: Clean Negative Space (or Optional Business/Subtitle) + Authentic Network Mark -->
		<div class="relative z-10 flex items-end justify-between gap-2">
			<div class="min-w-0">
				{#if subtitle}
					<p class="truncate text-[11px] font-medium {secondaryTextClass}">
						{subtitle}
					</p>
				{:else if card.cardType === 'business' && tierLabel !== 'BUSINESS'}
					<span
						class="inline-block text-[9.5px] font-bold uppercase tracking-[0.2em] {mutedTextClass}"
					>
						Business
					</span>
				{:else if isAppleCard}
					<span class="text-[9.5px] font-medium tracking-wider text-slate-700">
						Titanium
					</span>
				{/if}
			</div>

			<!-- Authentic Payment Network Emblem + Optional Tier -->
			<div class="flex shrink-0 flex-col items-end">
				{#if card.network === 'mastercard'}
					<div class="flex items-center gap-1.5">
						<svg
							class="h-5 w-8 shrink-0"
							viewBox="0 0 36 22"
							role="img"
							aria-label="Mastercard"
						>
							<circle cx="13" cy="11" r="9.5" fill="#eb001b" />
							<circle cx="23" cy="11" r="9.5" fill="#f79e1b" />
							<path
								d="M18 3.6 A 9.5 9.5 0 0 1 18 18.4 A 9.5 9.5 0 0 1 18 3.6 Z"
								fill="#ff5f00"
							/>
						</svg>
					</div>
				{:else if card.network === 'amex'}
					<span
						class="rounded-[3px] px-1.5 py-0.5 font-mono text-[9.5px] font-extrabold uppercase tracking-wider {isAmexClassic
							? 'bg-[#0057a8] text-white ring-1 ring-black/15'
							: isLightText
								? 'bg-white/20 text-white ring-1 ring-white/35'
								: 'bg-[#0057a8] text-white'}"
					>
						AMEX
					</span>
				{:else if card.network === 'discover'}
					<span class="font-mono text-[10px] font-extrabold uppercase tracking-[0.14em] {primaryTextClass}">
						DISCOVER
					</span>
				{:else}
					<span
						class="font-sans text-[15px] font-black italic leading-none tracking-wider {primaryTextClass}"
					>
						VISA
					</span>
				{/if}

				{#if tierLabel}
					<span
						class="mt-0.5 text-[7.5px] font-bold uppercase leading-none tracking-[0.18em] {mutedTextClass}"
					>
						{tierLabel}
					</span>
				{/if}
			</div>
		</div>
	</div>
{/if}
