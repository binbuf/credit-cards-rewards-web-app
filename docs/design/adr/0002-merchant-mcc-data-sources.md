# ADR-0002: Merchant-Specific MCC Data Source Evaluation & Curated Exception Governance

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** Project Owner & Architecture Review

## Context

CardWise's core value is accurately predicting which credit card earns the highest return at a specific merchant. That depends on two facts:

1. **The Merchant Category Code (MCC)** assigned by the merchant's acquiring bank / payment processor (which can even differ across Visa, Mastercard, and American Express, or between in-store terminals vs. online checkout).
2. **Issuer-specific reward terms & exclusions** (e.g., American Express explicitly excluding Walmart Neighborhood Market, Meijer, Fred Meyer, Target, and supermarket/warehouse-club gas stations from US Supermarkets / US Gas Stations even when the terminal codes `5411` or `5542`).

We evaluated candidate external sources for merchant-level MCC data against CardWise's foundational requirements (privacy-first, offline-first, static GitHub Pages hosting, zero tracking, legally redistributable open data).

## Candidate MCC Sources Evaluated

| Candidate Source | Coverage | Licensing & Redistribution | Privacy / Offline Fit | Verdict |
| --- | --- | --- | --- | --- |
| **Visa Supplier Locator / Visa Merchant Search API** | High (Visa network only) | Proprietary commercial API; redistribution & scraping prohibited by Visa terms; requires commercial credentials | Fails static offline-first & zero-API-call requirements | **Not viable** for bundled static dataset |
| **Mastercard Places / Merchant Identifier API** | High (Mastercard network only) | Commercial paid API; terms prohibit caching/redistributing bulk merchant directories | Fails static offline-first & zero-API-call requirements | **Not viable** for bundled static dataset |
| **ISO 18245 / Visa Merchant Data Standards Manual (MCC Code Tables)** | All standard 4-digit MCC definitions (no merchant-to-MCC directory) | Publicly published reference manuals | Excellent as static category taxonomy reference | **Used** for `data/categories/taxonomy.json` MCC code definitions |
| **Overture Maps Places / Foursquare OS Places** | Very high POI coverage | Permissive (`CDLA-Permissive-2.0`, `Apache-2.0`, `CC0-1.0`) | Fits offline static packs | **No MCCs & no issuer exclusions** (deferred per [ADR-0001](./0001-defer-overture-state-packs.md)) |
| **Crowdsourced MCC Tools (e.g., AwardWallet Merchant Lookup, community spreadsheets)** | Broad US chains + some local spots | Proprietary (AwardWallet) or unverified crowdsourced reports; inconsistent licensing & terminal drift | Proprietary APIs incompatible; raw crowdsourced dumps unverified | **Advisory reference only** — never bulk-imported or trusted over official issuer terms |
| **Curated Merchant + Issuer Exception Catalog (`data/merchants/us-chains.json`) + Opt-In Device Overrides** | ~450+ top national & regional US chains covering the vast majority of everyday card spend, plus user's own saved local merchants | First-party curated metadata grounded in official issuer terms & verified merchant policies | **100% offline, zero external requests, instant** | **Selected architecture** |

## Decision

1. **Do not integrate proprietary live MCC lookup APIs** (Visa/Mastercard/AwardWallet) or scrape non-redistributable commercial directories.
2. **Maintain `data/merchants/us-chains.json` as our authoritative curated merchant + exception layer**, focusing on:
   - National and regional US chains where merchant-specific coding or network rules materially change the optimal card (supercenters, warehouse clubs, regional supermarkets, wholesale/grocery fuel stations, transit agencies, delivery platforms, MVNOs/ISPs, and debit/Discover-only merchants).
   - Explicit `issuerCategoryOverrides` citing verified issuer exclusions (e.g., Amex supermarket/gas exclusions, Chase/Citi superstore exclusions) and explicit `acceptedNetworks` per channel (including `[]` for debit/cash-only chains like WinCo Foods and `['discover']` for Discover-only chains like Woodman's Markets).
3. **Empower users to save verified local overrides on-device** (`savedMerchantCategories` in `localStorage`) when a local merchant codes differently than inferred (e.g., a neighborhood corner market that actually codes as `5411` or a brewery that codes as `5812` Restaurants).

## Consequences

- **Honest Confidence Signaling:** Curated chains and user-saved device overrides display explicit provenance (`Curated` vs. `Saved on device`), inferred Layer 2 matches remain clearly marked `Inferred`, and unrecognized local names stay `Category Unknown` with 1-tap override rather than guessing an unverified MCC.
- **Sustainable Maintenance:** Curated merchant exceptions can be audited and updated cleanly through the existing PR review workflow without API keys, third-party legal risk, or multi-gigabyte ETL pipelines.
