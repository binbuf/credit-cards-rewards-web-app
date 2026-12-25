# Credit Card Rewards Optimizer — Design Proposal

> **Status:** Revised Proposal (v2 — Privacy-First & Offline-First)  
> **Target Deployment:** GitHub Pages (Static Site + Service Worker)  
> **Primary Stack:** SvelteKit (`@sveltejs/adapter-static`) · TypeScript · Tailwind CSS · GitHub Actions  
> **Geographic Scope:** United States (MVP), designed for multi-region extensibility

---

## 1. Vision & Foundational Design Principles

Choosing the optimal credit card at checkout is harder than it should be. Rewards depend on merchant category codes (MCCs), merchant-specific quirks (e.g., Costco accepting only Visa in-store, Walmart/Target excluded from most "US Supermarket" multipliers), quarterly rotating categories, shared spending caps, additive reward stacking, payment methods (Apple Pay used online vs. in-store), and how a user values points versus cash back.

This project proposes a **fast, mobile-first, privacy-first, offline-first TypeScript web application** hosted on GitHub Pages that answers one question instantaneously:

> **"I'm buying from `[a category, merchant, or US location]` — which credit card gives me the best return right now, and why?"**

### Foundational Requirements (Non-Negotiable)

The guiding principle is **maximum recommendation accuracy with minimum personal information**:

1. **No Account Integrations:** No authentication, user accounts, bank connections, transaction imports, or financial profiles.
2. **Privacy by Default:** No analytics, telemetry, tracking pixels, third-party font CDNs, external search API calls, or sensitive URL parameters (no purchase amounts, cap usage, wallet contents, or specific place queries in URLs). Strict Content Security Policy (`default-src 'self'; connect-src 'self'; font-src 'self'`).
   - **Honest Privacy Guarantee:** We do *not* promise "zero network activity"—loading the static site from GitHub Pages logs visitor IP addresses per [GitHub Pages documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages), and downloading an optional state business pack reveals the requested state to GitHub's CDN. Our guarantee to users is:
     > *"Searches, purchase calculations, and wallet information remain entirely on your device. No financial accounts, tracking, or personal information are required."*
3. **Offline-First Search & Execution:** Zero live third-party search requests. Search runs locally using bundled categories/MCCs/curated national & regional chains (Layer 1), opt-in device-saved merchant mappings, and local keyword inference + US city/state/ZIP gazetteer (Layer 2). Optional state-level Overture POI packs (Layer 3) are formally deferred per [ADR-0001](./adr/0001-defer-overture-state-packs.md).
4. **Minimal Inputs:** Selecting a category or merchant alone is sufficient to rank cards cleanly by effective `%` return and multiplier. Purchase amount (`$`), payment channel, payment method, and ephemeral cap adjustments are strictly optional refinements.
5. **Lightweight Wallet & One-Tap Wipe:** Only owned card product IDs and non-sensitive preferences (valuation mode, custom cpp, choice-category selections, and explicitly opt-in saved merchant-to-category overrides) are stored in `localStorage`. Card numbers (PANs), balances, and spending histories are **never** collected. A single **"Clear All Local Data"** action erases all preferences, saved merchant overrides, and wallet selections.
6. **Transparent Conditional Rewards:** Rank by **unconditional earnings by default** (plus categories the user explicitly selected for their own choice cards and rotating periods the user locally confirmed as `activated`), displaying conditional potential earnings (unconfirmed activation, unselected choice, or auto-top-category bonuses) separately. Support three local-only activation states (`activated`, `unactivated`, `unknown`) so previously activated cardholders remain eligible through the reward period's end while distinguishing missed activation after the deadline. Assume full spending caps are available by default with clear inline disclosures, and allow temporary **ephemeral (in-memory only)** per-card cap adjustments without storing spending history.
7. **Atomic Offline-Resilient Updates:** GitHub Actions maintains public reward datasets via reviewable Pull Requests. A Service Worker precaches navigation HTML and versioned app assets (excluding optional state packs), updates the catalog, search index, and gazetteer **atomically as one compatible version** when online, and preserves existing offline functionality whenever any update fails.

---

## 2. Proposal Index

| Document | Scope |
| --- | --- |
| **[README.md](./README.md)** *(this file)* | Executive overview, foundational principles, architecture, tech stack, repository layout, and phased roadmap |
| **[data-model.md](./data-model.md)** | Zod/TypeScript schemas for cards, unconditional vs. conditional rules, stacking, shared/billing-cycle caps, independent channel × payment method, currencies, categories, US merchants, and provenance |
| **[ranking-and-search-engine.md](./ranking-and-search-engine.md)** | 3-layer offline search (bundled catalog, local keyword inference, optional state packs), confidence levels (`curated` / `inferred` / `unknown`), cap/stacking scoring engine, and worked examples |
| **[ui-ux-design.md](./ui-ux-design.md)** | Mobile-first responsive layouts, procedural realistic credit cards, minimal-input flows, conditional/stacking disclosures, Offline Pack Manager, "Clear All Local Data", and detail views |
| **[data-pipeline-and-ops.md](./data-pipeline-and-ops.md)** | Data provenance & licensing (official issuer terms + Overture Maps Places attribution), corrected cron scheduling, ETag state persistence, automated PR governance, atomic Service Worker caching, GitHub Pages limits, and testing matrix |

---

## 3. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Automation["GitHub Actions (Offline Data Maintenance & CI/CD)"]
        Cron["Conservative Schedule\n(Weekly + Guarded Quarter-Lead)"]
        Fetcher["Source Monitors & Parsers\n(Official Issuer Terms & Calendars)"]
        PackJob["State Pack Pipeline (Post-MVP)\n(Overture Places -> Release Assets)"]
        Validator["Zod Schema + Invariant +\nVitest Regression Suite"]
        PR["Automated PR\n(Human Review Gate)"]
        Deploy["Build & Deploy\nGitHub Pages (<1 GB Limit)"]

        Cron --> Fetcher --> Validator --> PR
        PR -- "Merge to main" --> Deploy
        PackJob -. "Assembled at deploy\n(Never committed to Git)" .-> Deploy
    end

    subgraph Repo["Git Repository (Source of Truth)"]
        RawData["data/\n(cards, merchants, categories,\nrotations, currencies, keywords)"]
        AppCode["src/\n(SvelteKit + TS Engine + SW + UI)"]
    end

    subgraph Device["User Device (Offline-First Browser + Service Worker)"]
        SW["Service Worker + CacheStorage\n(App Shell + Versioned Catalog JSON)"]
        L1["Layer 1: Bundled Catalog\n(Categories, MCCs, Curated US Chains)"]
        L2["Layer 2: Local Inference\n(Keyword Classifier + City/ZIP Gazetteer)"]
        L3["Layer 3: Optional State Packs\n(User-Downloaded IndexedDB POI Packs)"]
        Engine["Deterministic Scoring Engine\n(Unconditional/Conditional, Stacking,\nShared/Billing-Cycle Caps, Channel x Method)"]
        LocalState["Device-Only State\nlocalStorage: Wallet IDs & Prefs\nIn-Memory Only: Ephemeral Cap Adjustments"]
        UI["Mobile-First SvelteKit UI\n(Card Gallery, Ranked Picks, Detail Sheet)"]

        SW --> L1
        SW --> L2
        SW -. "Explicit User Download Only" .-> L3
        L1 --> Engine
        L2 --> Engine
        L3 --> Engine
        LocalState --> Engine
        Engine --> UI
    end

    RawData --> Deploy
    AppCode --> Deploy
    Deploy -- "HTTPS Static Assets\n(connect-src 'self')" --> SW
```

---

## 4. Key Architectural & Technology Decisions

| Decision Area | Choice | Rationale |
| --- | --- | --- |
| **Framework** | **SvelteKit 2 (Svelte 5 Runes)** + `@sveltejs/adapter-static` | Minimal JS bundle, native-feeling `flip`/`fly` transitions for card filtering, clean static prerendering for GitHub Pages. |
| **Language** | **TypeScript (strict mode)** | Shared end-to-end types across Zod schemas, build scripts, recommendation engine, Service Worker, and UI. |
| **Styling & Fonts** | **Tailwind CSS v4** + self-hosted fonts (`@fontsource`) or system UI stack | Responsive mobile-first styling with **zero third-party font requests** (enforces `font-src 'self'`). |
| **Schema Validation** | **Zod** | Single source of truth for validating `data/` JSON files, compiled catalogs, and downloaded state packs before caching. |
| **Offline Search** | **3-Layer Local Architecture** (MiniSearch + Keyword Rules + IndexedDB State Packs) | Zero external search APIs; works offline inside stores; optional state packs provide local business coverage without leaking search queries. |
| **Offline Updates** | **SvelteKit `$service-worker`** | Precaches navigation HTML (`prerendered`) + app shell + versioned core datasets (explicitly excluding optional state packs), updates catalog/index/gazetteer atomically as one compatible version, and preserves working offline caches on failure. |
| **Local Persistence** | **`localStorage` (minimal) + IndexedDB (packs) + Memory (ephemeral)** | Wallet IDs and non-sensitive preferences in `localStorage`; optional state packs in IndexedDB; temporary cap adjustments in memory only; single **"Clear All Local Data"** reset. |
| **URL Hygiene** | **Non-sensitive routes only** (`/card/[slug]`, optional `?category=...`) | Never encodes dollar amounts, cap spend, wallet IDs, or specific business/place queries in URLs. |
| **Testing** | **Vitest + Playwright** | Unit tests for quarter boundaries, caps, stacking, conditional eligibility, and channel×method combos; Playwright E2E tests for offline startup, failed updates, unknown merchants, and mobile/desktop layouts. |

---

## 5. Repository Structure

```text
credit-card-rewards-web-app/
├── .github/
│   └── workflows/
│       ├── ci.yml                     # Typecheck, lint, data validation, Vitest & Playwright on PRs
│       ├── deploy-pages.yml           # Static SvelteKit build + optional pack assembly -> Pages
│       ├── data-refresh.yml           # Weekly + guarded quarter-lead refresh -> reviewable PR
│       └── build-state-packs.yml      # Post-MVP: quarterly Overture Places ETL -> Release assets
├── data/                              # Human-editable JSON source of truth (official terms)
│   ├── cards/                         # One JSON file per issuer
│   ├── categories/
│   │   ├── taxonomy.json              # Hierarchical spending categories & MCCs
│   │   ├── keyword-rules.json         # Layer 2 local keyword -> category inference rules
│   │   └── overture-mappings.json     # Layer 3 Overture Places category -> taxonomy crosswalk
│   ├── merchants/
│   │   └── us-chains.json             # Curated national & regional US merchants + MCC quirks
│   ├── currencies/
│   │   └── currencies.json            # Points/miles/cash currencies & Cash/Travel presets
│   ├── rotations/
│   │   └── schedules.json             # Quarterly/monthly rotating category schedules
│   └── meta/
│       └── sources.json               # Authoritative issuer URLs, cadence & attribution metadata
├── scripts/
│   ├── build-catalog.ts               # Validates data/ -> emits versioned static catalog & MiniSearch index
│   ├── validate-data.ts               # Strict Zod + referential integrity validator
│   ├── refresh-data.ts                # Source monitor/parser with persisted ETag cache
│   └── build-state-packs.ts           # Post-MVP: DuckDB/Overture Places pack generator & benchmarker
├── src/
│   ├── service-worker.ts              # SvelteKit SW: precache, versioned dataset refresh, safe fallback
│   ├── lib/
│   │   ├── schemas/                   # Zod schemas & inferred TS types
│   │   ├── engine/                    # Pure ranking, stacking, cap math & conditional eligibility
│   │   ├── search/                    # Layer 1 MiniSearch, Layer 2 Keyword Classifier, Layer 3 Pack Store
│   │   ├── stores/                    # Reactive state (localStorage wallet, ephemeral session overrides)
│   │   └── components/                # Card visuals, SearchOmnibox, RefinementBar, DetailSheet, PackManager
│   └── routes/
│       ├── +layout.svelte
│       ├── +page.svelte
│       └── card/[slug]/+page.svelte   # Prerendered card detail route
├── docs/
│   └── design/                        # This design proposal
├── svelte.config.js                   # adapter-static + GitHub Pages base path + CSP
└── package.json
```

---

## 6. Phased Delivery Roadmap

### Phase 1 — Foundation, Privacy Invariants & Core Catalog (MVP) *(Implemented)*
- Scaffold SvelteKit + TypeScript + Tailwind CSS + self-hosted fonts + strict CSP + `@sveltejs/adapter-static` + Vitest + Playwright.
- Implement Zod schemas (`src/lib/schemas/`) and build-time catalog compiler emitting content-hashed assets (`catalog.<hash>.json`, `search-index.<hash>.json`).
- Seed initial US catalog grounded in official issuer terms: ~25–35 flagship US credit cards, ~40 hierarchical categories + MCCs, ~300–500 curated national/regional US merchants with MCC/network quirks, and active rotating schedules.
- Configure `ci.yml` and `deploy-pages.yml` for GitHub Pages.

### Phase 2 — Scoring Engine & Layers 1–2 Offline Search (MVP) *(Implemented)*
- Implement deterministic scoring engine: unconditional vs. conditional bonuses, additive stacking (where issuer terms permit), shared & billing-cycle caps with ephemeral per-card overrides, independent purchase channel × payment method evaluation, and switchable Cash vs. Travel valuations.
- Implement **Layer 1** (bundled MiniSearch) and **Layer 2** (local keyword-to-category inference + confidence badges: `curated` / `inferred` / `unknown` + manual category override).
- Add Vitest coverage for quarter boundaries, exhausted/straddled caps, stacking, conditional bonuses, and unknown merchants.

### Phase 3 — Mobile-First UI, Visual Card System, Accessibility & Atomic Service Worker (MVP) *(Implemented)*
- Build procedural CSS/SVG credit card visuals (`<CreditCardVisual />`), Home Page card gallery, minimal-input search + optional refinements bar, filtered ranked results (unconditional-first with separate conditional potential display), and responsive Card Detail Sheet/Drawer.
- Implement empty-wallet and no-eligible-cards states, keyboard navigation, ≥ 44×44 px touch targets, `prefers-reduced-motion` support, lightweight `localStorage` Wallet, and one-tap **"Clear All Local Data"**.
- Implement the SvelteKit `$service-worker` with navigation HTML precaching, atomic versioned dataset updates (catalog + search index + gazetteer), explicit exclusion of optional state packs from automatic precaching, and Playwright tests for offline startup and failed updates.

### Phase 4 — Automated Reward Refresh Pipeline & Freshness Governance *(Implemented & Approved)*
- Deployed `data-refresh.yml` (weekly + guarded quarter-lead checks, cached ETag state, official-terms verification workflow, reviewable PRs, stable external card IDs + issuer-aware advisory matching, advisory & stale-card maintenance issues even without data diffs, and `always() && !cancelled()` failure-resilient maintenance alerting).
- Completed automated accessibility audit (`@axe-core/playwright` WCAG 2.1 AA, 0 violations) and Google Lighthouse verification (100/100/100/100 across Mobile and Desktop, wired into `ci.yml`).

### Phase 5 — Curated Regional Chains, Issuer Exceptions, Smarter Inference & Opt-In Local Saved Merchants *(Implemented — Pivoted per ADR-0001 & ADR-0002)*
- Formally deferred Overture Maps state business packs (Layer 3) after real Wyoming/California Overture `2026-12-16.0` prototyping showed high non-consumer noise and no verified MCCs or issuer exclusions ([ADR-0001](./adr/0001-defer-overture-state-packs.md)).
- Evaluated merchant-specific MCC data sources ([ADR-0002](./adr/0002-merchant-mcc-data-sources.md)) and prioritized verified merchant accuracy:
  - Expanded curated US regional chains (regional supermarkets, grocery/warehouse fuel stations, regional convenience/gas, regional transit & toll agencies, wireless MVNOs/ISPs, regional utilities/dining/retail).
  - Cataloged high-impact merchant-specific issuer exceptions & network quirks (WinCo Foods debit/cash-only, Woodman's Markets Discover-only, Meijer & Fred Meyer excluded from Amex US Supermarkets, wholesale-club & supermarket fuel stations excluded from Amex US Gas Stations, Costco Pharmacy Visa-only in-store).
  - Expanded Layer 2 local keyword inference rules and ambiguous-term handling.
  - Added opt-in, device-only saved merchant-to-category mappings (`savedMerchantCategories` in `localStorage`, never auto-saved on search, manageable in Settings, wiped by **"Clear All Local Data"**).

### Deferred / Future Milestone — Optional State Business Packs (Layer 3)
- Deferred per [ADR-0001](./adr/0001-defer-overture-state-packs.md). Revisit only if user demand for first-time opaque local business name lookup justifies the ETL/hosting overhead or if an open, MCC-enriched dataset becomes available.
