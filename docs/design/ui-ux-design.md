# Mobile-First UI/UX & Visual Card System

UI/UX polish and privacy-first clarity are first-class requirements. The app should feel like a **fast, calm, tactile wallet in your pocket**—usable one-handed in a checkout line with zero signal, while scaling gracefully to tablets and wide desktops.

---

## 1. Visual Design Direction & Privacy-Safe Assets

- **Fintech Clarity:** High-contrast surfaces, generous spacing, tabular numerals (`font-variant-numeric: tabular-nums`) so `%` returns and optional `$` rewards never shift horizontally as refinements change.
- **Adaptive Light & Dark Modes:** Respects `prefers-color-scheme` by default with a manual toggle persisted in `localStorage`.
- **Self-Hosted Typography & Icons (Zero Third-Party Requests):** Fonts (e.g., `@fontsource/inter` and `@fontsource/jetbrains-mono`, or crisp native system UI stack) and SVG icons are bundled directly into the static build—**no Google Fonts, no external icon CDNs, no external card image URLs**.
- **Motion** uses a 180 ms fade and 6 px rise when the best pick appears. Changing amounts updates the numbers in place. Reduced motion disables the entrance.

---

## 2. Bespoke Procedural Credit Card Replicas (`<CreditCardVisual />`)

Every card is rendered procedurally with layered CSS + bespoke vector artwork (`<CardArtworkLayer />`) at the standard ISO/IEC 7810 ID-1 aspect ratio (`1.586 / 1`)—crisp on Retina displays, zero copyright/broken-image risk, and zero network requests:

```text
┌──────────────────────────────────────────────┐
│  CHASE ◈                   [★ Wallet] [5.0%] │  ← Authentic issuer wordmark + optional overlays
│                                              │
│  ┌────┐                                      │
│  │ ⫿⫿ │ )))  SAPPHIRE                        │  ← 8-pad metallic EMV chip + NFC + card face title
│  └────┘      PREFERRED                       │
│                                     VISA     │  ← Clean numberless face + network & tier mark
│                                   SIGNATURE  │
└──────────────────────────────────────────────┘
```

- **Card-Family Artwork (`visual.artwork`):** Each card family renders its own recognizable geometric/material aesthetic (e.g., `amex-classic` guilloché double border & engraved medallion on Gold/Platinum/Green; `amex-blue-cash` frosted translucent panes; `chase-sapphire` crystalline cobalt/obsidian facets; `chase-freedom` sweeping azure wave ribbons; `chase-prime` dark metal with cyan smile arc; `apple-titanium` minimalist pearl-white titanium; `bilt-obsidian` matte stealth black; `citi-double-cash` diagonal teal/emerald split; `citi-costco` brushed steel with crimson/blue header bar; `capone-venture` brushed midnight metal with laser-etched `X`; `wf-autograph` calligraphic metallic signature ribbon; `wf-active-cash` ultraviolet prism facets)—all original procedural SVG with zero copyrighted bank imagery or external assets.
- **Physical Finishes (`visual.surface`):** `metallic` (micro-brushed hairline texture + directional specular sheen), `matte` (satin soft-touch falloff), `glossy` (crisp diagonal glaze), `gradient` (luminous radial highlight), and `minimal` (pearlescent titanium finish), framed with beveled card-edge highlights and a subtle pointer hover sheen (automatically disabled under `prefers-reduced-motion`).
- **Clean Numberless Card Faces:** Non-card metadata (annual fee, FTF, base rate) lives cleanly in the surrounding card tile and detail specs rather than cluttering the card face, keeping every card face realistic and WCAG 2.1 AA contrast-verified.
- **Density Modes:**
  - **Home Showcase:** Full-size realistic card replica paired with clean reward highlights, annual fee badge, active quarter pill, and quick `+ Wallet` toggle.
  - **Filtered Results & Wallet Drawer:** Full-width Hero presentation for the **#1 Best Pick**, paired with recognizable bespoke mini-card thumbnails (`88×56px`) for runners-up and wallet items so users can spot cards at a glance.

---

## 3. Minimal-Input Flows & Screen Layouts

### 3.1 State 1: Home Page (All Cards Showcase)

Prerender all card descriptions and links plus the first four card illustrations. Reserve the same aspect ratio for remaining artwork and mount it within 500 px of the viewport to limit startup work and avoid layout shifts.

The home gallery shows currently available cards and their reward highlights. Legacy cards are available through the filters. Mobile groups the filters behind one button. The **All** button beside the quick categories opens the complete catalog grouped by parent, even offline.

```text
┌─────────────────────────────────────┐
│ 💳 CardWise   [Wallet (4)] [⚙]      │  ← Compact header (Wallet drawer + Settings/Data)
├─────────────────────────────────────┤
│ ┌─────────────────────────────────┐ │  ← Sticky Local Search Omnibox (0 external calls)
│ │ 🔍 Category, store, or MCC...   │ │
│ └─────────────────────────────────┘ │
│ [Dining][Groceries][Gas & EV] [All] │  ← Quick picks and full category directory
│ [ Cash ⇄ Travel ]     [My Wallet]   │
│ [ $ Amount (optional) ] [+ Refine]  │
├─────────────────────────────────────┤
│ All US Cards              [Filters] │
│                                     │
│ ┌─────────────────────────────────┐ │
│ │   [ Realistic Card Artwork ]    │ │
│ │ Chase Freedom Flex®     $0/yr   │ │
│ │ 5% Q1 Rotating · 3% Dining/Drug │ │
│ │ 🔄 Q1 Active: Groceries, Fitness│ │
│ └─────────────────────────────────┘ │
└─────────────────────────────────────┘
```

- **No Mandatory Form Fields:** Users do *not* see an intimidating calculator form on arrival. Tapping a category chip or typing a merchant immediately filters and ranks cards by **effective `%` return** and raw multiplier.
- **Responsive Grid:** `1 col` (`< 640px`) → `2 cols` (`640px–1023px`) → `3 cols` (`1024px–1439px`) → `4 cols` (`>= 1440px`, constrained to `max-w-7xl`).

---

### 3.2 State 2: Filtered Recommendation View

When a category, curated merchant, inferred business, or Layer 3 local business is selected:

1. **Classification & Context Banner (Explicit Search Confidence):**
   - **`curated`:** `✓ Curated · Costco Wholesale — Warehouse Clubs [Change]` + alert if relevant (`⚠️ Costco in-store accepts Visa only`).
   - **`inferred`:** `✦ Inferred · "Joe's Pizza" → Dining (Restaurants) [Change Category]` so the user sees immediately it was inferred via Layer 2/3 and can correct it in one tap.
   - **`unknown`:** `? Category Unknown · "Acme Services" — Showing best everyday cards [Pick Category]` with quick category pills right below.
   - If the user entered a US city/state (via Layer 2 gazetteer) and hasn't downloaded that state's optional Layer 3 pack, show a calm, passive link (*"Want local business names in Texas? Manage offline packs"*) — **never auto-downloading**.
2. **#1 Best Pick Hero Spotlight (Unconditional-First Ranking):**
   - **Default Ranking Basis:** Ranks strictly by **guaranteed unconditional earnings** (plus categories the user explicitly selected for their own choice cards and rotating periods the user locally confirmed as `activated`), so an unconfirmed or unselected conditional bonus never falsely outranks a guaranteed card.
   - Without an amount, show effective return and multiplier. With an amount, lead with estimated net reward value, the rate and purchase total. For example, a 4% estimate on $42.50 shows +$1.70. On mobile the card name and estimate appear before artwork. Editing the search clears the previous recommendation.
   - Compare #1 with the first strong alternative using displayed cents or percentage points. Show a tie when the displayed amounts match. If the lower annual fee decides a near tie, explain why the winner earns less on this purchase.
   - **Separate Conditional Potential & Three-State Activation Controls:**
     - When `activationState === 'activated'`, the rotating bonus counts actively through `period.endDate` (even after `activationDeadline`, e.g., Mar 15–31) with an `Activated ✓` badge.
     - When `activationState === 'unknown'` or `'unactivated'` (before deadline), displays a distinct secondary callout/badge—e.g., *"Conditional potential: up to 5.0% with Q1 activation (by Mar 14)"*—without inflating default rank.
     - **After `activationDeadline` (while still within the quarter):** Distinguishes missed activation from previously completed activation: `unactivated` shows *"Q1 activation missed (deadline passed Mar 14)"* with no conditional potential, while `unknown` shows *"Potential up to 5.0% only if activated by Mar 14"* alongside a quick local-only `[Activated | Missed]` confirmation pill.
   - Clearly labels **Stacking** (`Stacked: 1% base + 2% Dining + 4% Q4 PayPal = 7%`), discloses cap assumptions inline (*"Assumes $1,500 quarterly cap available"*), and surfaces actionable **Payment Method tips** when `paymentMethod === 'any'` (*"Tip: Pay with Apple Pay to boost Apple Card to 2%"*).
3. **Top Runners-Up ("Good Options") & Conditional Toggle:**
   - Show the remaining best and strong tiers. Wrap full product names beside the thumbnail and stack estimates below the name on narrow cards. Lead with net dollars when an amount is entered. Keep conditional potential separate.
   - Users can explicitly toggle **`[ Include Conditional Bonuses ]`** (default **OFF**) to promote eligible conditional activation (excluding confirmed missed deadlines), unselected choice, and auto-top bonuses directly into the ranking.
4. **Empty Wallet & No Eligible Cards States:**
   - **Empty Wallet:** When `"My Wallet"` filter is ON and the user has not added any cards yet, display a clear guided empty state (*"Your wallet is empty — add the cards you carry to filter recommendations"*) with primary **`+ Add Cards to My Wallet`** and secondary **`Browse All Cards`** buttons.
   - **No Eligible Cards:** When zero cards in the current scope are accepted (e.g., user's wallet contains only Amex cards while searching `"Costco Wholesale"` in-store), display a clear explanation (*"None of your wallet cards are accepted here — Costco in-store accepts Visa only"*), show the excluded wallet cards with reasons, and provide a one-tap **`Show Eligible Cards Outside My Wallet`** action.
5. **Collapsed Disclosures:**
   - `▸ Other eligible cards (base rate)`
   - `▸ Not accepted / excluded here (e.g., Amex & Mastercard at Costco in-store)`

---

### 3.3 Optional Refinements Drawer (`+ Refine ▾`)

The optional amount field stays visible next to **+ Refine**. Enter a USD amount from $0.01 to $1,000,000 with up to two decimal places. It stays in memory across comparisons and clears on reload, reset or explicit removal. Invalid input shows an explanation and suspends dollar estimates.

The collapsed panel offers quick amounts ($25, $100, $500 and $1,500). Its badge counts only advanced options.
- **Purchase Channel (independent):** `In-Store` · `Online` · `In-App` · `Travel Portal`. Portal results assume a qualifying booking through each card’s own portal. Remind users to check availability and price.
- **Payment Method (independent):** `Any / Card` · `Apple Pay` · `Google Pay` · `PayPal`
- **Foreign / Non-USD Purchase:** Toggle switch.
- **Include Conditional Bonuses:** Toggle switch (default **OFF**; when enabled, promotes conditional activation—excluding confirmed missed deadlines—plus unselected choice and auto-highest-category bonuses into the primary ranking).
- **URL Hygiene:** None of these optional refinements—nor specific business search strings—are written to the URL. Only clean canonical paths (`/card/[slug]` and optional generic `?category=groceries`) appear in the address bar.

---

### 3.4 State 3: Card Detail View (Bottom Sheet / Slide-Over / Deep Link)

Uses SvelteKit shallow routing (`pushState`) to `/card/[slug]` so deep links work cleanly while preserving scroll state on close:
- **Mobile (`< 768px`):** Gesture-friendly Bottom Sheet (`85–92%` height, drag handle, sticky `"In My Wallet"` footer).
- **Desktop (`>= 768px`):** Right Slide-Over Drawer (`520–560px`) alongside the ranked results.

#### Detail View Contents
1. **Card Visual & Core Specs:** Realistic card face, issuer, network, annual fee, foreign transaction fee, and `In My Wallet` toggle.
2. **Active Calculation & Ephemeral Cap Adjustment *(when filtered)*:**
   - Itemized breakdown of base rate, any stacked additive bonuses, eligibility requirements, and dollar math (if cost entered).
   - **Temporary Cap Slider (Session-Only):** If the active rule has a cap (or shared cap group), users can temporarily slide *"Already used this quarter / billing cycle: `$0` → `$1,500`"* to test partial or exhausted caps **for this specific card/group**. Clearly labeled *"Temporary — not saved to your device"*. Calendar-bound overrides (`monthly`, `quarterly`, `annual`) expire automatically when their calendar period rolls over (including when a suspended tab resumes), while overrides whose periods remain active (e.g., an annual cap across Q1→Q2 or a `billing_cycle` cap) are preserved.
3. **Complete Reward Rules & Stacking Terms:** Full earn-rate table marking Unconditional vs. Conditional rules, shared cap groups, billing-cycle vs. calendar caps, and channel/method requirements.
4. **Rotational Calendar *(if applicable)*:** 4-quarter visual timeline (`Q1–Q4`), active quarter indicator, activation deadline, official activation link, optional local-only 3-state activation confirmation (`Unknown` / `Activated` / `Not Activated` — distinguishing previously completed activation from missed activation after the deadline), and pending-verification state when next quarter is not yet confirmed.
5. **Valuation & Provenance Footer:** Cash vs. Travel cpp breakdown, official issuer terms link (`authoritativeTermsUrl`), last verified date, and pre-filled `"Report outdated terms"` GitHub Issue link.

---

## 4. Wallet, Offline Data & Privacy Controls

Accessible from the header **`Wallet`** and **`⚙ Settings & Offline Data`** drawers:

### 4.1 Lightweight "My Wallet" Drawer
- Fast searchable list of card product IDs (including legacy cards no longer open to new applications) to toggle owned cards on/off in seconds.
- For user-selectable category cards in the user's wallet (e.g., *BofA Customized Cash*, *US Bank Cash+*), allows choosing their active bonus categories. Quarterly-enrollment cards (*US Bank Cash+*) scope selections to the active calendar quarter (`<cardId>:<YYYY-Q[1-4]>`) and display an explicit expiration notice with a one-tap reconfirmation control when a new quarter begins (including when a suspended tab resumes across midnight).
- Explicit reassurance notice: *"Only card names and preferences are saved on this device. Never enter card numbers."*

### 4.2 Offline Data, Saved Local Merchants & Attribution
- Shows current cached rewards catalog version, last updated timestamp, and offline readiness status (`Ready Offline ✓`), plus a manual `"Check for Dataset Updates"` control with atomic SHA-256 + MiniSearch verification.
- **Saved Local Merchants (Opt-In, Device-Only):** Lists any merchant-to-category overrides the user explicitly chose to remember on this device (e.g., *"The Copper Kettle → Sit-Down Restaurants"*), with one-tap removal (`Delete`) and clear notice that search queries are **never** auto-saved.
- **Optional State Business Packs *(Deferred per [ADR-0001](./adr/0001-defer-overture-state-packs.md))*:** Retains transparent documentation that Overture state packs are deferred in favor of higher-accuracy curated regional chains, issuer exceptions, and device-saved overrides (and remain excluded from automatic Service Worker precaching).
- **Attribution & Privacy Notice:**
  - Displays the honest privacy guarantee: *"Searches, purchase calculations, and wallet information remain entirely on your device. No financial accounts, tracking, or personal information are required."* (plus a concise note that GitHub Pages logs visitor IP addresses at the CDN layer).
  - Displays official issuer terms attribution (and preserves Overture Maps Foundation source-specific licensing notes if state packs are ever revisited).

### 4.3 Single "Clear All Local Data" Action
- Prominent, clearly labeled button inside Settings: **`Clear All Local Data`**.
- After confirmation, the app removes its `cardwise:*` preferences, including wallet cards, saved merchants, category choices, activation status, valuations, theme, and any remaining legacy preferences. See the [storage key layout](./data-model.md#42-device-only-local-state-localstorage--minimal-non-sensitive--isolated-keys).
- The app clears the current session's search and cap adjustments. It keeps the offline app shell and verified rewards catalog. Cleanup of any legacy state-pack databases and caches is best effort. State-pack downloads remain deferred.
- Settings shows a confirmation on success or a warning if the browser blocks preference deletion. With storage blocked, users can still search and adjust wallet and valuation settings for the session. Saving a merchant requires persistent storage.

---

## 5. Responsive Breakpoints & Accessibility Acceptance Criteria

| Breakpoint | Layout Adaptation |
| --- | --- |
| **Mobile (`320px–639px`)** | 1-column card stack, search with three common categories and a full category directory, bottom-sheet detail view, ≥ 44×44 px touch targets. |
| **Tablet (`640px–1023px`)** | 2-column card grid, prominent Hero + compact runner-up cards, slide-over detail drawer. |
| **Desktop (`1024px–1439px`)** | 3-column card grid, spacious slide-over detail drawer alongside ranked cards. |
| **Wide (`>= 1440px`)** | 4-column card grid constrained to `max-w-7xl` centered container. |

### Non-Negotiable Accessibility Criteria
- **Keyboard Navigation:** Full keyboard operation across every flow—`ArrowUp`/`ArrowDown`/`Enter`/`Escape` in search autocomplete; Tab/Shift+Tab across category chips, refinements, and card tiles; strict focus trap inside open Detail Sheets, Wallet Drawer, and Settings Modal; `Escape` closes active overlays and restores focus to the triggering element; high-visibility focus rings (`:focus-visible`).
- **Touch Targets:** Minimum **44×44 px** interactive hit areas on mobile for all category chips, card actions, wallet checkboxes, refinement toggles, state-pack download/delete buttons, and sheet dismiss controls.
- **Reduced Motion:** Full compliance with `@media (prefers-reduced-motion: reduce)`—disables the result entrance, card specular sheen transitions, and smooth scrolling, switching to instant state updates.
- **Contrast & Semantics:** WCAG 2.1 AA contrast (≥ 4.5:1 text contrast on all procedural card themes, buttons, badges, and dark/light surfaces), sequentially ordered headings (`h1` → `h2` on standalone routes, `h2` → `h3` inside modal sheets), semantic landmarks (`header`, `main`, `dialog`), and `aria-live="polite"` announcements when filtered recommendation counts or search confidence badges update.

### 5.1 Automated WCAG 2.1 AA & Lighthouse Verification
- **WCAG 2.1 AA (`tests/e2e/a11y-audit.spec.ts`):** Runs `@axe-core/playwright` (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`) on every CI run across Desktop Home (light), Filtered Rankings (light), Card Detail Sheet (light), Wallet Drawer (light), Settings Drawer (light & dark), Mobile Home (dark + 320px zero-overflow check), and standalone `/card/chase-freedom-flex` (dark & light), enforcing **0 violations**.
- **Google Lighthouse (`npm run audit:lighthouse` / `scripts/run-lighthouse.ts`):** Audits the static `build/` output (served with GitHub Pages-equivalent gzip compression and immutable/short-TTL cache headers via `scripts/serve-build.ts`) in headless Chromium across Mobile (default Slow 4G + 4× CPU throttling) and Desktop targets, enforcing **≥ 95** on Performance, Accessibility, Best Practices, and SEO in `.github/workflows/ci.yml`.
  - **Verified Phase 4 Scores:**
    - Home (Mobile): Performance **100**, Accessibility **100**, Best Practices **100**, SEO **100**
    - Home (Desktop): Performance **100**, Accessibility **100**, Best Practices **100**, SEO **100**
    - Card Detail `/card/chase-freedom-flex` (Mobile): Performance **99**, Accessibility **100**, Best Practices **100**, SEO **100**
