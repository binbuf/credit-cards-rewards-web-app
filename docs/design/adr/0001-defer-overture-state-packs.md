# ADR-0001: Defer Overture Maps State Business Packs (Layer 3) in Favor of Curated Regional Chains, Issuer Exceptions & Local Saved Mappings

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** Project Owner & Architecture Review

**Implementation update.** The decision to keep merchant mappings on the device still stands. The [current preference model](../data-model.md) supersedes the original storage layout in item 4. Each saved merchant now has a separate key, and reset removes keys individually.

## Context

The initial v2 design proposal planned optional, downloadable state-level business directories built from Overture Maps Places (Layer 3) as Phase 5, gated on prototyping one small state (Wyoming) and one large state (California) before scaling nationwide.

We built and executed a prototype DuckDB ETL against the live Overture Maps Places `2026-12-16.0` GeoParquet release on S3 to measure real size, noise, query latency, and accuracy trade-offs.

### Empirical Prototype Findings (`2026-12-16.0`)

- **Wyoming (small state):**
  - Raw open places inside Wyoming (`US-WY` / `WY`, confidence ≥ 0.55): **42,354** rows.
  - Over **60%** were non-consumer entities irrelevant to credit-card checkout (churches, parks, lakes, mountains, government offices, B2B offices, law firms, real estate offices, ATMs).
  - After filtering to consumer categories and deduplicating Layer 1 chains + intra-state `(name, city)` duplicates: **16,439** records (`515.9 KB` raw JSON, `162.4 KB` gzip, `131.9 KB` brotli, `79 ms` index build, `1.28 ms` avg query latency).
  - Source licenses spanned `CDLA-Permissive-2.0` (Overture/Meta/Microsoft/BrightQuery/Uberall), `Apache-2.0` (Foursquare), and `CC0-1.0` (AllThePlaces).
- **California (large state):**
  - Raw state slice spans millions of rows, requiring DuckDB SQL pushdown and multi-minute S3 scans per state, plus ongoing quarterly ETL pipelines, GitHub Release hosting, and bandwidth/storage governance.
- **Core Product Accuracy Gap:**
  - Overture Places only supplies coarse taxonomy tags (`basic_category` / `taxonomy.primary`)—it provides **zero verified Merchant Category Codes (MCCs)** and **zero issuer-specific reward exclusions**.
  - Coarse tags such as `food_and_beverage_store` lump supermarkets, corner bodegas, and liquor shops together, creating a risk of *false confidence* (e.g., recommending a 6% US Supermarket card at a neighborhood market that actually codes as `5499`/`5921` at 1%).
  - A business directory primarily helps guess categories for opaque local names (e.g., *"The Copper Kettle"*), yet a user standing at checkout already knows whether it is a restaurant or coffee shop—and regional chains like *"Smith's"* belong directly in Layer 1 curated merchants with verified MCCs and issuer rules.

## Decision

**Defer Overture Maps State Business Packs (Layer 3) indefinitely** rather than shipping and maintaining nationwide state-pack ETL pipelines, Release asset hosting, and IndexedDB pack synchronization at this stage.

Re-scope **Phase 5** to higher-leverage recommendation accuracy investments:

1. **Expand curated US regional chains** (regional supermarkets, wholesale/grocery fuel stations, regional convenience/gas chains, regional transit & toll agencies, wireless MVNOs/ISPs, and regional utilities/dining/retail).
2. **Catalog high-impact merchant-specific reward exceptions & network quirks** (e.g., WinCo Foods debit/cash-only, Woodman's Markets Discover-only, Meijer & Fred Meyer excluded from Amex US Supermarkets, wholesale-club & supermarket fuel stations excluded from Amex US Gas Stations, Costco Pharmacy Visa-only in-store, online grocery delivery issuer differences).
3. **Sharpen Layer 2 local keyword/category inference** with richer dining/grocery/auto/health/retail/utility patterns and explicit ambiguous-term guidance.
4. **Add opt-in, device-only saved merchant-to-category mappings** stored strictly in `localStorage` (`savedMerchantCategories` inside `cardwise:v1:prefs`), never auto-saved on search, never encoded in URLs, manageable in Settings, and wiped atomically by **"Clear All Local Data"**.
5. **Evaluate merchant-specific MCC data sources** transparently in [ADR-0002](./0002-merchant-mcc-data-sources.md).

## Consequences

- **Positive:**
  - Dramatically higher real-world checkout accuracy (verified MCCs, network acceptance, and issuer exclusions instead of unverified POI guesses).
  - Zero ongoing quarterly Parquet ETL maintenance, zero Release-asset hosting complexity, and zero risk of approaching GitHub Pages' 1 GB site / 100 GB monthly bandwidth limits.
  - Preserves an even stronger privacy posture: users never reveal their home state by downloading a state pack file from a CDN.
  - Keeps Service Worker and client bundles minimal, maintaining 100/100/100/100 Lighthouse scores.
- **Trade-offs / Revisit Criteria:**
  - Unlisted local businesses with non-descriptive names (e.g., *"The Copper Kettle"*) resolve to `unknown` on first lookup until the user picks a category (1 tap) and optionally saves it locally for future lookups.
  - Revisit Layer 3 Overture packs only if user demand clearly proves first-time opaque-name discovery outweighs the maintenance cost or if a reliable open MCC-enriched dataset becomes available.
