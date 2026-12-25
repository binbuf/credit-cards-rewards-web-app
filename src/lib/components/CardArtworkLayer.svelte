<script lang="ts">
	import type { CardArtwork, CreditCard } from '$lib/schemas/index.js';

	interface Props {
		card: CreditCard;
		mini?: boolean;
	}

	let { card, mini = false }: Props = $props();

	let artwork = $derived<CardArtwork>(card.visual.artwork ?? 'generic');
	let isLightText = $derived(card.visual.textColor === 'light');
	let ink = $derived(isLightText ? '#ffffff' : '#0f172a');
	let accent = $derived(card.visual.accentColor);
</script>

<svg
	class="pointer-events-none absolute inset-0 h-full w-full"
	viewBox="0 0 320 202"
	preserveAspectRatio="none"
	aria-hidden="true"
>
	{#if artwork === 'amex-classic'}
		<!-- Ornate double-line guilloché border + subtle neoclassical compass rosette -->
		<rect
			x="9"
			y="9"
			width="302"
			height="184"
			rx="6"
			fill="none"
			stroke={ink}
			stroke-width={mini ? '2.2' : '1.4'}
			opacity={isLightText ? '0.32' : '0.26'}
		/>
		<rect
			x="14"
			y="14"
			width="292"
			height="174"
			rx="4"
			fill="none"
			stroke={ink}
			stroke-width={mini ? '1.2' : '0.8'}
			stroke-dasharray={mini ? undefined : '4 2.5'}
			opacity={isLightText ? '0.24' : '0.2'}
		/>
		<!-- Corner filigree ornaments -->
		<path
			d="M14 28 L28 14 M306 28 L292 14 M14 174 L28 188 M306 174 L292 188"
			stroke={ink}
			stroke-width="1.2"
			opacity={isLightText ? '0.28' : '0.22'}
		/>
		<!-- Radiating engraving medallion behind center -->
		<g opacity={isLightText ? '0.14' : '0.13'}>
			<circle cx="160" cy="108" r="56" fill="none" stroke={ink} stroke-width="1.2" />
			<circle cx="160" cy="108" r="46" fill="none" stroke={ink} stroke-width="0.9" stroke-dasharray="3 3" />
			<circle cx="160" cy="108" r="34" fill="none" stroke={ink} stroke-width="1" />
			<polygon
				points="160,64 170,96 202,108 170,120 160,152 150,120 118,108 150,96"
				fill={ink}
				opacity="0.4"
			/>
			{#if !mini}
				<path
					d="M160 52 L160 164 M104 108 L216 108 M120 68 L200 148 M200 68 L120 148"
					stroke={ink}
					stroke-width="0.7"
					opacity="0.55"
				/>
			{/if}
		</g>
	{:else if artwork === 'amex-blue-cash'}
		<!-- Frosted translucent geometric square-window aesthetic -->
		<rect
			x="166"
			y="28"
			width="126"
			height="126"
			rx="8"
			fill={isLightText ? '#ffffff' : '#0284c7'}
			opacity={isLightText ? '0.14' : '0.12'}
		/>
		<rect
			x="174"
			y="36"
			width="110"
			height="110"
			rx="6"
			fill="none"
			stroke={isLightText ? '#e0f2fe' : '#0369a1'}
			stroke-width="1.5"
			opacity={isLightText ? '0.35' : '0.28'}
		/>
		<rect
			x="196"
			y="58"
			width="66"
			height="66"
			rx="4"
			fill={isLightText ? '#7dd3fc' : '#ffffff'}
			opacity={isLightText ? '0.18' : '0.45'}
		/>
		<rect
			x="132"
			y="92"
			width="54"
			height="54"
			rx="5"
			fill={isLightText ? '#bae6fd' : '#0284c7'}
			opacity={isLightText ? '0.1' : '0.09'}
		/>
		<line
			x1="0"
			y1="146"
			x2="320"
			y2="146"
			stroke={ink}
			stroke-width="0.75"
			opacity="0.12"
		/>
	{:else if artwork === 'apple-titanium'}
		<!-- Ultra-minimalist laser-etched titanium sheen -->
		<circle cx="255" cy="40" r="118" fill="#ffffff" opacity="0.55" />
		<circle cx="48" cy="182" r="92" fill="#cbd5e1" opacity="0.22" />
		<rect
			x="5"
			y="5"
			width="310"
			height="192"
			rx="10"
			fill="none"
			stroke="#94a3b8"
			stroke-width="0.75"
			opacity="0.25"
		/>
	{:else if artwork === 'bilt-obsidian'}
		<!-- Ultra-matte architectural stealth obsidian -->
		<polygon points="185,0 320,0 320,202 120,202" fill="#ffffff" opacity="0.03" />
		<rect
			x="8"
			y="8"
			width="304"
			height="186"
			rx="8"
			fill="none"
			stroke="#e4e4e7"
			stroke-width="0.75"
			opacity="0.16"
		/>
	{:else if artwork === 'fidelity-emerald'}
		<!-- Radiant Fidelity sunbeams emanating from top-right -->
		<g opacity="0.18" stroke={accent} stroke-width="1.2">
			<line x1="296" y1="22" x2="120" y2="202" />
			<line x1="296" y1="22" x2="165" y2="202" />
			<line x1="296" y1="22" x2="215" y2="202" />
			<line x1="296" y1="22" x2="262" y2="202" />
			<line x1="296" y1="22" x2="72" y2="178" />
			<line x1="296" y1="22" x2="40" y2="122" />
		</g>
		<polygon points="195,202 320,86 320,202" fill="#ffffff" opacity="0.07" />
		<polygon points="240,202 320,126 320,202" fill={accent} opacity="0.12" />
	{:else if artwork === 'bofa-flag'}
		<!-- Sweeping diagonal parallel ribbon stripes -->
		<g opacity="0.22">
			<polygon points="186,0 220,0 162,202 128,202" fill="#ffffff" opacity="0.35" />
			<polygon points="232,0 264,0 206,202 174,202" fill={accent} opacity="0.55" />
			<polygon points="274,0 302,0 244,202 216,202" fill="#ef4444" opacity="0.5" />
		</g>
		{#if card.id === 'bofa-travel-rewards'}
			<!-- Subtle compass/globe arcs for Travel Rewards -->
			<g fill="none" stroke="#bae6fd" stroke-width="0.9" opacity="0.22">
				<circle cx="242" cy="108" r="68" />
				<ellipse cx="242" cy="108" rx="34" ry="68" />
				<path d="M174 108 H310 M184 78 Q242 94 300 78 M184 138 Q242 122 300 138" />
			</g>
		{/if}
	{:else if artwork === 'capone-venture'}
		{#if card.id === 'capital-one-venture-x'}
			<!-- Laser-etched geometric X metallic planes -->
			<polygon points="144,0 184,0 288,202 248,202" fill="#ffffff" opacity="0.08" />
			<polygon points="262,0 302,0 198,202 158,202" fill={accent} opacity="0.13" />
			<line x1="164" y1="0" x2="268" y2="202" stroke="#ffffff" stroke-width="0.9" opacity="0.18" />
			<line x1="282" y1="0" x2="178" y2="202" stroke={accent} stroke-width="0.9" opacity="0.25" />
		{:else}
			<!-- Brushed steel horizontal sheen bands -->
			<polygon points="0,0 320,0 320,76 0,118" fill="#ffffff" opacity="0.06" />
			<line x1="0" y1="72" x2="320" y2="72" stroke="#ffffff" stroke-width="0.7" opacity="0.14" />
			<line x1="0" y1="138" x2="320" y2="138" stroke="#ffffff" stroke-width="0.7" opacity="0.1" />
		{/if}
	{:else if artwork === 'capone-savor'}
		<!-- Warm burnished copper metallic luster waves -->
		<circle cx="268" cy="116" r="108" fill={accent} opacity="0.14" />
		<circle cx="268" cy="116" r="76" fill="none" stroke={accent} stroke-width="1" opacity="0.22" />
		<polygon points="170,0 245,0 165,202 90,202" fill="#ffffff" opacity="0.07" />
	{:else if artwork === 'capone-quicksilver'}
		<!-- Brushed sterling silver diagonal reflection band -->
		<polygon points="150,0 248,0 168,202 70,202" fill="#ffffff" opacity="0.34" />
		<polygon points="248,0 282,0 202,202 168,202" fill="#64748b" opacity="0.1" />
		<line x1="0" y1="54" x2="320" y2="54" stroke="#0f172a" stroke-width="0.6" opacity="0.07" />
		<line x1="0" y1="146" x2="320" y2="146" stroke="#0f172a" stroke-width="0.6" opacity="0.07" />
	{:else if artwork === 'chase-sapphire'}
		<!-- Iconic crystalline faceted metallic sapphire prisms -->
		<polygon points="168,0 320,0 248,108" fill="#ffffff" opacity="0.09" />
		<polygon points="248,108 320,0 320,148" fill={accent} opacity="0.14" />
		<polygon points="116,202 248,108 320,148 320,202" fill="#ffffff" opacity="0.06" />
		<polygon points="168,0 248,108 142,144" fill={accent} opacity="0.09" />
		<polygon points="62,202 142,144 248,108 116,202" fill="#000000" opacity="0.12" />
		<path
			d="M168 0 L248 108 L320 0 M248 108 L320 148 M248 108 L116 202 M168 0 L142 144 L62 202"
			fill="none"
			stroke={accent}
			stroke-width="0.8"
			opacity="0.28"
		/>
	{:else if artwork === 'chase-freedom'}
		<!-- Layered sweeping luminous cobalt-cyan wave ribbons -->
		<path
			d="M-12 166 C 72 108, 168 182, 260 96 C 288 70, 308 62, 332 54 L 332 210 L -12 210 Z"
			fill={accent}
			opacity="0.16"
		/>
		<path
			d="M-12 142 C 84 82, 172 148, 266 56 C 292 32, 310 24, 332 18"
			fill="none"
			stroke="#ffffff"
			stroke-width="2.2"
			opacity="0.24"
		/>
		<path
			d="M-12 154 C 86 96, 178 164, 276 74 C 298 54, 314 48, 332 42"
			fill="none"
			stroke={accent}
			stroke-width="3.5"
			opacity="0.28"
		/>
	{:else if artwork === 'chase-prime'}
		<!-- Sleek brushed slate-navy metal + signature cyan smile arc tucked cleanly under prime -->
		<polygon points="195,0 320,0 320,124 142,202 88,202" fill="#ffffff" opacity="0.045" />
		<path
			d="M94 128 Q 134 148 176 126"
			fill="none"
			stroke="#38bdf8"
			stroke-width={mini ? '3.5' : '2.8'}
			stroke-linecap="round"
			opacity="0.86"
		/>
		<path
			d="M167 124 L178 125 L173 135"
			fill="none"
			stroke="#38bdf8"
			stroke-width={mini ? '3' : '2.3'}
			stroke-linecap="round"
			stroke-linejoin="round"
			opacity="0.86"
		/>
	{:else if artwork === 'chase-ink'}
		<!-- Architectural graphite planes + crisp cyan business stripe -->
		<polygon points="214,0 320,0 320,202 156,202" fill="#000000" opacity="0.22" />
		<polygon points="204,0 218,0 160,202 146,202" fill={accent} opacity="0.55" />
		<polygon points="224,0 230,0 172,202 166,202" fill="#ffffff" opacity="0.18" />
	{:else if artwork === 'citi-custom-cash'}
		<!-- Flowing emerald-to-mint iridescent silk bands -->
		<path
			d="M120 202 C 165 130, 215 110, 320 46 L 320 202 Z"
			fill="#2dd4bf"
			opacity="0.16"
		/>
		<path
			d="M174 202 C 215 142, 255 128, 320 88 L 320 202 Z"
			fill="#5eead4"
			opacity="0.14"
		/>
		<path
			d="M72 202 C 138 118, 206 96, 320 20"
			fill="none"
			stroke="#99f6e4"
			stroke-width="2"
			opacity="0.3"
		/>
	{:else if artwork === 'citi-double-cash'}
		<!-- Iconic diagonal dual-tone split + twin accent slashes -->
		<polygon points="186,0 320,0 320,202 114,202" fill="#10b981" opacity="0.22" />
		<polygon points="178,0 188,0 116,202 106,202" fill="#ffffff" opacity="0.26" />
		<polygon points="196,0 203,0 131,202 124,202" fill="#6ee7b7" opacity="0.32" />
	{:else if artwork === 'citi-strata'}
		<!-- Terraced architectural topographic strata bands -->
		<path d="M0 168 Q 105 148 205 122 T 320 86 L 320 202 L 0 202 Z" fill="#38bdf8" opacity="0.1" />
		<path d="M0 182 Q 115 162 215 140 T 320 110 L 320 202 L 0 202 Z" fill="#0ea5e9" opacity="0.11" />
		<path d="M0 148 Q 110 124 210 96 T 320 56" fill="none" stroke="#7dd3fc" stroke-width="1.2" opacity="0.28" />
		<path d="M0 164 Q 110 140 210 112 T 320 74" fill="none" stroke="#bae6fd" stroke-width="1" opacity="0.24" />
		<path d="M0 180 Q 110 156 210 130 T 320 96" fill="none" stroke="#38bdf8" stroke-width="1" opacity="0.22" />
	{:else if artwork === 'citi-costco'}
		<!-- Brushed stainless metal + bold Costco crimson & royal-blue horizontal stripe -->
		<rect x="0" y="0" width="320" height="7" fill="#dc2626" opacity="0.92" />
		<rect x="0" y="7" width="320" height="3.5" fill="#1d4ed8" opacity="0.9" />
		<polygon points="210,10 320,10 250,202 140,202" fill="#ffffff" opacity="0.06" />
		<line x1="0" y1="68" x2="320" y2="68" stroke="#ffffff" stroke-width="0.6" opacity="0.12" />
		<line x1="0" y1="142" x2="320" y2="142" stroke="#ffffff" stroke-width="0.6" opacity="0.12" />
	{:else if artwork === 'discover-it'}
		<!-- Radiant concentric Discover pulse rings -->
		<circle cx="260" cy="108" r="96" fill={accent} opacity="0.12" />
		<circle cx="260" cy="108" r="68" fill="none" stroke={accent} stroke-width="1.4" opacity="0.24" />
		<circle cx="260" cy="108" r="42" fill="none" stroke="#ffffff" stroke-width="1.2" opacity="0.22" />
		{#if card.id === 'discover-it-miles'}
			<!-- Subtle flight-path arc -->
			<path
				d="M28 164 Q 160 66 296 48"
				fill="none"
				stroke="#e0f2fe"
				stroke-width="1.4"
				stroke-dasharray="5 4"
				opacity="0.34"
			/>
		{/if}
	{:else if artwork === 'usbank-cash-plus'}
		<!-- Deep navy with bold crimson corner wedge + subtle plus lattice -->
		<polygon points="246,0 320,0 320,96" fill="#dc2626" opacity="0.72" />
		<polygon points="228,0 242,0 320,114 320,128" fill="#ffffff" opacity="0.14" />
		{#if !mini}
			<g stroke="#93c5fd" stroke-width="1.2" opacity="0.18">
				<path d="M214 114 v12 M208 120 h12" />
				<path d="M244 134 v12 M238 140 h12" />
				<path d="M274 114 v12 M268 120 h12" />
				<path d="M244 94 v12 M238 100 h12" />
			</g>
		{/if}
	{:else if artwork === 'usbank-altitude'}
		<!-- Stylized alpine mountain ridge / elevation peak contours -->
		<polygon
			points="0,202 88,128 148,162 232,90 320,152 320,202"
			fill={accent}
			opacity={card.id === 'us-bank-altitude-go' ? '0.18' : '0.11'}
		/>
		<path
			d="M0 176 L88 108 L148 144 L232 72 L320 134"
			fill="none"
			stroke={accent}
			stroke-width="1.8"
			opacity={card.id === 'us-bank-altitude-go' ? '0.52' : '0.32'}
		/>
		<path
			d="M0 190 L94 126 L154 158 L236 92 L320 150"
			fill="none"
			stroke="#ffffff"
			stroke-width="0.9"
			opacity="0.2"
		/>
	{:else if artwork === 'wf-autograph'}
		<!-- Flowing metallic calligraphic signature ribbon -->
		<path
			d="M-10 148 C 68 112, 118 176, 188 104 C 234 56, 274 72, 330 42"
			fill="none"
			stroke={accent}
			stroke-width="3.2"
			stroke-linecap="round"
			opacity="0.46"
		/>
		<path
			d="M-10 160 C 76 126, 126 190, 198 118 C 242 74, 282 88, 330 60"
			fill="none"
			stroke="#ffffff"
			stroke-width="1.2"
			stroke-linecap="round"
			opacity="0.28"
		/>
		<polygon points="216,0 320,0 320,202 152,202" fill="#000000" opacity="0.12" />
	{:else if artwork === 'wf-active-cash'}
		<!-- Luminous ultraviolet-magenta diagonal prism facets -->
		<polygon points="154,0 264,0 176,202 88,202" fill="#e879f9" opacity="0.14" />
		<polygon points="224,0 320,0 320,136 184,202" fill="#c084fc" opacity="0.16" />
		<polygon points="268,0 320,0 320,86" fill="#ffffff" opacity="0.14" />
		<line x1="154" y1="0" x2="88" y2="202" stroke="#f0abfc" stroke-width="1" opacity="0.28" />
		<line x1="264" y1="0" x2="176" y2="202" stroke="#ffffff" stroke-width="0.9" opacity="0.22" />
	{:else}
		<!-- Fallback generic subtle geometric motif -->
		{#if card.visual.pattern === 'waves'}
			<path
				d="M-10 155 C 70 110, 140 190, 230 135 C 275 108, 305 122, 330 110 L 330 210 L -10 210 Z"
				fill={ink}
				opacity="0.12"
			/>
		{:else if card.visual.pattern === 'geometric'}
			<polygon points="210,0 320,0 320,130 245,95" fill={ink} opacity="0.12" />
			<polygon points="0,145 95,202 0,202" fill={ink} opacity="0.1" />
		{:else if card.visual.pattern === 'brushed'}
			<line x1="0" y1="48" x2="320" y2="48" stroke={ink} stroke-width="0.9" opacity="0.12" />
			<line x1="0" y1="112" x2="320" y2="112" stroke={ink} stroke-width="0.9" opacity="0.12" />
			<line x1="0" y1="164" x2="320" y2="164" stroke={ink} stroke-width="0.7" opacity="0.1" />
		{:else if card.visual.pattern === 'mesh'}
			<circle cx="270" cy="40" r="80" fill={ink} opacity="0.11" />
			<circle cx="45" cy="180" r="65" fill={ink} opacity="0.09" />
		{/if}
	{/if}
</svg>
