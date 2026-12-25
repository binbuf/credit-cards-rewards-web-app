# Data Provenance, Refresh Scheduling, Offline Updates & Operations

This document defines the authoritative data provenance model, conservative GitHub Actions scheduling (with corrected cron semantics and persisted fetch state), automated PR governance, Layer 3 state pack hosting within GitHub Pages limits, Service Worker offline update architecture, and the automated testing matrix.

---

## 1. Data Provenance, Candidate Sources & Licensing

### 1.1 Source Hierarchy (Official Issuer Terms Are Authoritative)

To prevent scraping errors or stale third-party blogs from polluting recommendations, our catalog enforces a strict two-tier provenance hierarchy:

1. **Authoritative Source of Truth (Primary):**
   - Official issuer card agreements, rewards program terms, and official rotating calendar pages. Every `CreditCard` and `RotationPeriod` record MUST cite an `authoritativeTermsUrl` / `authoritativeSourceUrl` and `lastVerifiedAt` date.
   - Concrete primary URLs tracked in `data/meta/sources.json`:
     - **Chase Freedom 5% Calendar:** `https://www.chase.com/personal/credit-cards/freedom/freedomfive`
     - **Discover Cashback Calendar:** `https://www.discover.com/credit-cards/cash-back/cashback-calendar.html`
     - **US Bank Cash+ Categories:** `https://cashplus.usbank.com/merchants`
     - **Official Card Terms / Summary Pages:** Issuer-hosted product terms pages for Chase, American Express, Capital One, Citi, Discover, Wells Fargo, Bank of America, US Bank, Apple Card (Goldman Sachs/Apple), and Bilt.
2. **Candidate Secondary / Change-Signal Sources (Advisory Only):**
   - Open, community-maintained structured JSON datasets (e.g., `andenacitelli/credit-card-bonuses-api` or similar MIT/open-licensed repositories) and official issuer newsroom/RSS feeds.
   - **Stable External ID & Issuer-Aware Matching:** Because community feeds separate issuer codes from card names (e.g., `issuer: "CHASE"`, `name: "Freedom Flex"`) and include business/co-brand siblings, `scripts/lib/refresh-adapters.ts` matches catalog cards first by verified stable external IDs (`provenance.externalIds.creditCardBonusesApi`, validated unique across `data/cards/*.json`) and second by strict issuer + personal/business-aware normalized fallback. Ambiguous matches (duplicate feed IDs or multiple fallback candidates) are excluded from fee diffing and reported explicitly alongside unmatched cards and stale external IDs.
   - Secondary sources may **flag potential changes** (annual fee updates, new cards, multiplier edits) inside a draft PR or maintenance Issue, but **never overwrite curated MCC rules, stacking policies, or issuer exclusions without verification against official issuer terms** during PR review.

### 1.2 Layer 3 Geospatial Data Attribution & Licensing *(Post-MVP)*

Optional state-level business packs are built from **Overture Maps Foundation (Places)** and carry mandatory machine-readable and UI-visible attribution:
- **Overture Maps Places:** Uses source-specific permissive data licenses—including **`CDLA-Permissive-2.0`** and **`Apache-2.0`** (for example, `Apache-2.0` applies to certain Places **data**, including Foursquare contributions, as well as schemas/tooling)—and **contains no OpenStreetMap (OSM) data** ([Overture Places Guide](https://docs.overturemaps.org/guides/places/), [Overture Attribution Guidelines](https://docs.overturemaps.org/attribution/)).
- **Source-Specific License Preservation:** Every compiled `StatePoiPack` preserves per-source licensing and attribution entries in `attribution.sources` (recording each contributing Places source and its exact license rather than flattening all records into a single license), and the app's **Settings → Offline Data & Attribution** view displays all source-specific license notices and links.
- **Separate OSM Data Policy:** Keeping Layer 3 state packs sourced solely from Overture Maps Places avoids mixing license regimes. If any **separately sourced OpenStreetMap data** is ever added in the future, it carries its own **ODbL 1.0** licensing and attribution obligations (`© OpenStreetMap contributors`, `https://www.openstreetmap.org/copyright`) and must be tracked and licensed separately.

---

## 2. Conservative, Rotation-Aware Refresh Scheduling

### 2.1 Corrected Cron Semantics (Avoiding POSIX DOM/DOW Pitfalls)

> [!IMPORTANT]
> In standard POSIX / GitHub Actions cron, setting **both** day-of-month and day-of-week (e.g., `0 6 14-30 3,6,9,12 4`) is evaluated as a logical **OR**—it would run on *every single day from the 14th through the 30th* plus every Thursday!

To keep runs genuinely conservative and bug-free, `.github/workflows/data-refresh.yml` uses clean weekday-only crons and delegates calendar-window filtering to TypeScript (`scripts/refresh-data.ts`):

```yaml
on:
  schedule:
    # Routine baseline check: once per week on Mondays at 06:00 UTC
    - cron: '0 6 * * 1'
    # Extra Thursday check ONLY in quarter-announcement months (Mar, Jun, Sep, Dec)
    # Day-of-month (>= 14) and pending-quarter checks are enforced inside scripts/refresh-data.ts
    - cron: '0 6 * 3,6,9,12 4'
  workflow_dispatch:
    inputs:
      force_check:
        description: 'Bypass nextCheckAfter intervals for manual run'
        type: boolean
        default: false
```

### 2.2 Separating Static Source Config from Volatile Fetch Metadata

If `lastCheckedAt`, `nextCheckAfter`, and `etag` were committed directly into `data/meta/sources.json` on every `304 Not Modified` check, the workflow would either lose its ETag/schedule state on unchanged runs OR open noisy metadata-only PRs every week.

**Solution — Dual Storage Pattern:**
- **`data/meta/sources.json` (Committed in Git):** Stores *static configuration only* (`id`, `kind`, `url`, `adapter`, `checkIntervalDays`, `windowCheckIntervalDays`, `announcementLeadDays`).
- **`.cache/refresh-state.json` (Persisted Outside Git via GitHub Actions Cache):** Stores volatile fetch metadata (`etag`, `lastModified`, `lastCheckedAt`, `nextCheckAfter`, `lastContentHash`, `consecutiveFailures`).
  - At workflow start, restore the latest cache (`actions/cache/restore` with prefix `refresh-state-`).
  - Skip any source where `now < state.nextCheckAfter` (unless `force_check` is true or a rotating quarter is `pending_announcement` inside its `announcementLeadDays` window).
  - Send conditional `If-None-Match` / `If-Modified-Since` headers. On `304 Not Modified` or unchanged content hash, update `.cache/refresh-state.json` and save via `actions/cache/save` (keyed by `refresh-state-${{ github.run_id }}`)—**zero Git diff, zero noisy PRs, full ETag persistence across runs**.

---

## 3. Refresh Workflow & Automated PR Governance

```mermaid
flowchart TD
    Trigger["Weekly Mon Cron / Guarded Thu Cron\n(or workflow_dispatch)"]
    Restore["Restore Volatile Fetch State\n(actions/cache: ETags & nextCheckAfter)"]
    Plan["Plan Due Sources\n(sources.json + refresh-state.json)"]
    Fetch["Conditional Fetch Due Sources\n(If-None-Match / Polite Delays)"]
    SaveState["Save Updated Fetch State\n(actions/cache — no noisy Git commit)"]
    Parse["Parse & Propose Structured Diffs\n(Never clobber curated MCC/visual fields)"]
    Validate["Full Local Validation Gate\n1. Zod Schema & Referential Integrity\n2. Catalog & Index Build\n3. Vitest Regression Suite"]
    DiffCheck{"Meaningful\ndata/ Diffs?"}
    OpenPR["Open / Update Rolling PR\n(branch: chore/data-refresh)"]
    ErrCheck{"Any Fetch/Parse\nFailures (403/429/DOM)?"}
    OpenIssue["Open / Update Maintenance Issue\n(label: data-maintenance)"]
    Human["Human Review Against Official Terms\n& Merge to main"]
    Deploy["GitHub Pages Auto-Deploy"]

    Trigger --> Restore --> Plan --> Fetch --> SaveState
    Fetch --> Parse --> Validate --> DiffCheck
    DiffCheck -- "Yes" --> OpenPR --> Human --> Deploy
    DiffCheck -- "No" --> ErrCheck
    Parse -. "Source Error" .-> ErrCheck
    ErrCheck -- "Yes" --> OpenIssue
```

### 3.1 Automated PR Workflow Triggers & Approval Governance
Per [GitHub Actions workflow trigger documentation](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow), when a workflow uses the default `GITHUB_TOKEN` to **open, synchronize, or reopen** a pull request, resulting `pull_request` workflows **are triggered in an approval-required state**—requiring a maintainer with write access to click **"Approve workflows to run"** in the PR merge box before `ci.yml` executes (while other PR activity types like `labeled` or `edited` do not trigger runs).

We handle this cleanly with two complementary safeguards:
1. **Self-Verifying Refresh Job:** `data-refresh.yml` runs `npm run validate:data`, `npm run check`, `npm run test`, and `npm run build` *before* opening or updating the PR, embedding the verification summary directly in the PR description.
2. **PR CI Execution & Mandatory Human Merge Approval:** Using the default `GITHUB_TOKEN` keeps setup zero-secret—the maintainer simply clicks **"Approve workflows to run"** to execute `ci.yml` during review. Alternatively, if hands-free PR CI execution is desired before the maintainer opens the PR, authenticate `peter-evans/create-pull-request` with a narrowly scoped **GitHub App installation token** (`contents: write`, `pull-requests: write`). In either configuration, `main` branch protection enforces **human maintainer approval** before merging (automated workflows never self-approve or push directly to `main`).

### 3.2 Resilient Failure Handling & Advisory Governance
Issuer pages occasionally change HTML structure or block automated HTTP clients (`403`/`429`), and advisory/freshness signals often require human judgment even when no automated `data/` diff was written. `scripts/refresh-data.ts` and `.github/workflows/data-refresh.yml` enforce three safeguards:
- **Zero Corruption on Source Errors:** When an adapter encounters a fetch or parse failure, existing `data/` files remain completely untouched.
- **Advisory & Freshness Findings Always Surface:** Even when `hasDataChanges === false`, any fetch alert (`consecutiveFailures >= 2`, or immediately during a quarter-announcement window), any advisory discrepancy (e.g., secondary annual-fee mismatch, non-pending authoritative rotation drift, parse warnings), or any freshness finding (stale card > 90 days or overdue/pending quarter) triggers a single deduplicated GitHub Issue labeled `data-maintenance` with the official `authoritativeTermsUrl` and exact target record to review.
- **Failure-Independent Alerting:** The maintenance-issue step in `.github/workflows/data-refresh.yml` executes under `always() && !cancelled()` whenever `needs_maintenance_issue == 'true'` **or** any of the `refresh`, `verify`, or `create_pr` steps fail, appending the failed step names and Actions run URL so broken validation or PR creation can never silently suppress maintenance alerts.
- **Fixture-Isolated Verification:** Unit and refresh-pipeline regression tests use isolated synthetic catalog fixtures rather than hardcoding live rotation statuses, ensuring that promoting an upcoming quarter (such as `announced_upcoming` → `confirmed`) never causes the refresh pipeline to block its own PRs.

---

## 4. Layer 3 State Packs & GitHub Pages Hosting Limits *(Deferred per ADR-0001)*

> [!NOTE]
> **Status — Deferred ([ADR-0001](./adr/0001-defer-overture-state-packs.md)):** After prototyping real Overture Maps Places (`2026-12-16.0`) extracts on Wyoming (`42,354` raw → `16,439` filtered consumer rows, `162.4 KB` gzip) and California, nationwide state business packs were deferred in favor of curated regional chains, merchant-specific issuer exceptions, smarter Layer 2 inference, and opt-in device-saved merchant mappings. The hosting guardrails below remain documented if Layer 3 is revisited in the future.

GitHub Pages enforces a **1 GB published-site limit** and a **100 GB monthly soft bandwidth limit** ([GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)). Our architecture accounts for both explicitly:

1. **Benchmark-First Prototype Gate:** Before scaling nationwide, we prototype **one large state (California)** and **one small state (Wyoming or Delaware)** in `scripts/build-state-packs.ts` (DuckDB querying Overture Maps Places Parquet, deduplicating Layer 1 national chains, dictionary-encoding cities/categories). All size, recall, and IndexedDB query-time estimates are treated strictly as **hypotheses until benchmarked**.
2. **Never Committed to Git:** State packs are built by a separate quarterly workflow (`build-state-packs.yml`) and uploaded as **GitHub Release assets** (e.g., `packs-v2027.01`), keeping the Git repository small and fast.
3. **Site-Size & Bandwidth Guardrails:**
   - Enforce a hard CI size budget on the assembled Pages artifact (e.g., total published site `< 500 MB`, leaving >50% headroom under GitHub Pages' 1 GB limit).
   - Serve packs pre-compressed/compactly encoded and immutable-cached so each user downloads a chosen state pack at most once per quarterly release (and only on explicit user opt-in).
   - **Contingency if Bandwidth Scales:** If real-world pack downloads ever approach GitHub Pages' 100 GB/month soft limit, `packs-manifest.json` can point to an optional static zero-egress object store (e.g., Cloudflare R2 with strict CORS and `connect-src` allowlist update) without changing the client pack schema or IndexedDB layer.

---

## 5. Atomic Service Worker Offline Caching & Safe Updates

`src/service-worker.ts` uses SvelteKit's native [`$service-worker` module](https://svelte.dev/docs/kit/$service-worker) (`build`, `files`, `prerendered`, `version`) to deliver reliable offline-first behavior:

1. **Explicit Navigation HTML Precaching (Excluding Optional State Packs):**
   - During `install`, precache `[...build, ...prerendered, ...coreFiles]` so cold offline navigation to `/`, prerendered `/card/[slug]` pages, and the `404.html` fallback always succeeds offline.
   - **Explicitly exclude optional Layer 3 state packs** from automatic precaching (`const coreFiles = files.filter((f) => !f.startsWith(`${base}/packs/`))` and keep state packs out of the precache manifest) so installing or updating the Service Worker never auto-downloads state packs!
2. **Atomic Core Dataset Triad Updates (`catalog` + `search-index` + `gazetteer`):**
   - `manifest.json` defines a single `datasetVersion` referencing the compatible triad: `catalog.<datasetVersion>.json`, `search-index.<datasetVersion>.json`, and `gazetteer-us.<datasetVersion>.json` along with their SHA-256 digests.
   - When online, the updater checks `manifest.json` (`cache: 'no-store'`). If `datasetVersion` changed, it downloads **all three files** into a staging cache (`dataset-staging-<datasetVersion>`), verifies HTTP 200, SHA-256 digests, Zod schema compatibility across `catalog` and `gazetteer`, **actual MiniSearch deserialization (`MiniSearch.loadJSON`) and catalog document parity** on `search-index`, and **only after all three pass** atomically switches the active `datasetVersion` pointer and cleans up old dataset caches.
   - **Failure Preservation & Consistent View Precedence:** If *any* of the three files fails (network drop, HTTP 5xx, digest mismatch, malformed JSON, or invalid MiniSearch payload such as `{}`), the staging cache is discarded and **the previously active compatible triad, app shell, and all IndexedDB state packs remain 100% intact and functional offline** (zero risk of mismatched catalog vs. search-index IDs). Once a verified cached or updated dataset is active, both Home (`/`) and standalone prerendered routes (`/card/[slug]`) consistently render from the latest verified dataset and never allow stale prerendered route props to roll back the active dataset.
3. **Honest Privacy & CSP Configuration:**
   - Static `<meta http-equiv="Content-Security-Policy">` configured in `svelte.config.js` (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self';`).
   - Privacy documentation notes transparently that [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) logs visitor IP addresses at the CDN layer and optional state-pack downloads disclose the requested state filename to GitHub's CDN—while guaranteeing that **all searches, purchase calculations, and wallet preferences stay strictly on-device**.

---

## 6. Deployment & Comprehensive Testing Matrix

### 6.1 GitHub Pages Deployment (`deploy-pages.yml`)
- `svelte.config.js` configures `@sveltejs/adapter-static` with `fallback: '404.html'`, `paths.base = process.env.BASE_PATH ?? ''`, prerendered `/card/[slug]` routes, and `static/.nojekyll`.
- Keep source on `main` and set the Pages publishing source to **GitHub Actions**. Pushes to `main` and manual runs on that branch build with the repository name as the base path (override with `PAGES_BASE_PATH`).
- After successful publication, the workflow extracts the same Pages artifact, including `.nojekyll`, and appends a static-only commit to `deploy` with the source SHA in its message. The first commit has no parent. Avoid manual edits to this generated branch. Retry a failed sync job from the original workflow run.
- CI and build jobs have read-only repository access. Only the Pages job has `pages: write` and `id-token: write`. Only the separate artifact sync job has `contents: write`.

### 6.2 Required Automated Test Coverage

Every PR (`ci.yml`) and data refresh (`data-refresh.yml`) must pass the following Vitest (engine/unit) and Playwright (browser/offline E2E) test suites:

| Category | Required Test Scenarios | Runner |
| --- | --- | --- |
| **Quarter Boundaries & Three-State Activation Deadlines** | Last day of quarter (`2027-03-31`) vs. first day of next quarter (`2027-04-01`); pending/unannounced quarter must **not** apply stale prior-quarter categories; after `activationDeadline` (e.g., `2027-03-20` vs. `2027-03-14` deadline), verify all three local states: **`activated`** remains eligible through `2027-03-31`, **`unactivated`** is marked missed and excluded from active & potential earnings, and **`unknown`** stays out of default rank while showing `conditionalPotential` with `postDeadlineCaveat: true`. | Vitest + Playwright |
| **Spending Caps** | Single-rule cap straddling; **shared cap group** across multiple categories; **`billing_cycle`** cap period; **exhausted cap** (`capUsed >= capLimit`); **ephemeral per-card cap override** (confirming cap adjustment on Card A does not alter Card B and is not written to `localStorage`). | Vitest |
| **Unconditional-First Ranking, Conditional Potential & Stacking** | Default `includeConditionalBonuses: false` ensures unconditional 4% beats unactivated 5% rotating card while displaying `conditionalPotential` separately; explicitly selected categories in `chosenCategoriesByCard` earn active rate while unselected choice cards stay in `conditionalPotential`; **additive stacking** (e.g., CFF 1% base + 2% Dining + 4% Q4 PayPal = 7% up to cap, then 3% overflow) vs. `highest_only` non-stacking cards. | Vitest + Playwright |
| **Channel × Payment Method & Unrestricted Dimensions** | Standalone payment-method rules with omitted `categoryIds`/`channels` (Apple Pay 2% & 3x both **in-store** and **online**); standalone channel rules with omitted `categoryIds`/`paymentMethods` (Online Shopping 3%); Costco Visa-only in-store vs. Mastercard accepted online; Foreign transaction fee deduction + `usOnly` deactivation. | Vitest |
| **Search Confidence & Unknown Merchants** | `curated` (exact merchant + MCC `"5411"`), `inferred` (Layer 2 `"Joe's Pizza"` → Dining), and **`unknown` merchant** (`"Acme Holdings LLC"` → general spend fallback + category picker); manual category override recalculates rankings immediately. | Vitest + Playwright |
| **Empty Wallet & No Eligible Cards** | `"My Wallet"` ON with empty wallet shows guided empty state (`+ Add Cards` / `Browse All`); `"My Wallet"` containing only Amex cards at Costco in-store shows clear `"No eligible wallet cards"` state with excluded reasons and one-tap `"Show Eligible Cards Outside My Wallet"`. | Playwright |
| **Offline Startup & Precache Hygiene** | Load app once, verify navigation HTML (`/`, `/card/[slug]`) is precached while `/packs/*` optional state packs are **not** precached; switch Playwright to `offline: true`, reload navigation routes, and run Layer 1 & Layer 2 searches with zero uncaught errors and zero external requests. | Playwright |
| **Atomic Failed Updates** | Intercept 1 of the 3 core triad files (`search-index` returns HTTP 500 while `catalog` succeeds) and intercept state-pack update with malformed JSON / network abort; verify staging cache is discarded and existing compatible offline triad + installed state packs remain intact. | Playwright |
| **Accessibility & Responsive UX** | Full **keyboard navigation** (search autocomplete arrows/Enter/Escape, focus-trapped Detail Sheet/Drawer, focus restoration on Escape); mobile **touch targets ≥ 44×44 px** verified across primary interactive controls; **`prefers-reduced-motion: reduce`** disables flip/fly/sheen animations; automated **`@axe-core/playwright` WCAG 2.1 AA** audit (`tests/e2e/a11y-audit.spec.ts`) asserting zero violations across Home, Filtered Rankings, Detail Sheet, Wallet Drawer, Settings Drawer, and `/card/[slug]` in light and dark modes. | Playwright + axe-core |
| **Performance, Best Practices & SEO** | Official Google Lighthouse audit (`npm run audit:lighthouse` / `scripts/run-lighthouse.ts`) against the production static `build/` bundle on Mobile and Desktop targets (`/` and `/card/chase-freedom-flex`), enforcing **≥ 95** across Performance, Accessibility, Best Practices, and SEO in CI. | Lighthouse (`ci.yml`) |
| **Refresh Pipeline & Freshness Governance** | Isolated synthetic-fixture tests covering conservative weekday/quarter-lead planning, `304 Not Modified` / unchanged-hash ETag persistence, guarded promotion of `pending_announcement` quarters without clobbering curated fields, end-to-end validation + scoring of refreshed data, realistic `credit-card-bonuses-api` matching coverage (stable external IDs + issuer-aware fallback + ambiguous/unmatched/stale-ID reporting while preserving strictly advisory behavior), advisory/stale-card maintenance issue generation when `hasDataChanges === false`, and `.github/workflows/data-refresh.yml` `always() && !cancelled()` failure-resilient alerting. | Vitest |
| **Privacy & Data Reset** | Verify strict CSP (`connect-src 'self'`), verify URL never contains purchase amounts/cap spend/local place queries, verify state packs are **never** auto-downloaded on search, and verify **"Clear All Local Data"** wipes `localStorage`, IndexedDB, and dynamic pack caches completely. | Playwright |
