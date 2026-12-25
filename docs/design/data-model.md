# Catalog & Domain Data Model

This document defines the canonical TypeScript/Zod schemas for **credit cards**, **unconditional vs. conditional reward rules**, **additive stacking**, **shared and billing-cycle caps**, **independent purchase channels and payment methods**, **reward currencies**, **categories/MCCs**, **US merchants**, **rotational schedules**, and **data provenance**.

All source files live in `data/` as human-readable JSON, validated at build and CI time by **Zod** (`src/lib/schemas/`), and compiled into content-hashed static bundles for offline-first Service Worker caching.

---

## 1. Entity Relationship Overview

```mermaid
erDiagram
    REWARD_CURRENCY ||--o{ CREDIT_CARD : "earned by"
    CREDIT_CARD ||--|{ REWARD_RULE : "defines"
    CREDIT_CARD ||--o{ CAP_GROUP : "enforces shared caps"
    CREDIT_CARD ||--o{ ROTATIONAL_SCHEDULE : "participates in"
    CAP_GROUP ||--o{ REWARD_RULE : "caps"
    CATEGORY ||--o{ CATEGORY : "parent of"
    CATEGORY ||--o{ REWARD_RULE : "matched by"
    CATEGORY ||--o{ MERCHANT : "primary category"
    CATEGORY ||--o{ KEYWORD_RULE : "inferred from"
    MERCHANT ||--o{ REWARD_RULE : "explicit match or exclusion"
    ROTATIONAL_SCHEDULE ||--|{ ROTATION_PERIOD : "contains"
    ROTATION_PERIOD }o--|{ CATEGORY : "activates"
    ROTATION_PERIOD }o--o{ MERCHANT : "activates"
    PROVENANCE_SOURCE ||--o{ CREDIT_CARD : "authoritative terms"
    PROVENANCE_SOURCE ||--o{ ROTATIONAL_SCHEDULE : "authoritative calendar"
```

---

## 2. Core TypeScript & Zod Domain Models

### 2.1 Reward Currencies & Valuation Profiles

```ts
export type CurrencyKind =
  | 'cash_back'
  | 'transferable_points'
  | 'airline_miles'
  | 'hotel_points'
  | 'store_rewards';

export interface RewardCurrency {
  id: string;                        // e.g., "usd-cash", "chase-ur", "amex-mr", "c1-miles", "bilt-pts"
  name: string;                      // e.g., "Chase Ultimate Rewards"
  shortName: string;                 // e.g., "UR pts", "MR pts", "Cash"
  kind: CurrencyKind;
  region: string;                    // ISO-3166-1 alpha-2, e.g., "US"
  unitLabel: string;                 // "%" | "pts" | "miles"
  valuations: {
    cashValueCpp: number;            // Baseline cash redemption (e.g., 1.0 for Chase UR, 0.6 for Amex MR statement credit)
    travelValueCpp: number;          // Typical travel/transfer partner value (e.g., 2.0 for Chase UR)
  };
  transferPartners?: string[];
  notes?: string;
}
```

### 2.2 Independent Purchase Channels & Payment Methods

Purchase channel (where the transaction happens) and payment method (how the card is tendered) are modeled as **orthogonal dimensions** because digital wallets such as Apple Pay and Google Pay work both **in-store** and **online/in-app**.

```ts
export type PaymentNetwork = 'visa' | 'mastercard' | 'amex' | 'discover';

// WHERE the purchase occurs
export type PurchaseChannel = 'in_store' | 'online' | 'in_app' | 'travel_portal';

// HOW the card is presented / tendered
export type PaymentMethod = 'physical_card' | 'apple_pay' | 'google_pay' | 'paypal' | 'any';
```

**Examples enabled by decoupling channel and method:**
- **Apple Card (2% via Apple Pay):** Matches `paymentMethods: ['apple_pay']` across *both* `in_store` (NFC tap) and `online` / `in_app` (Apple Pay web/app checkout).
- **US Bank Altitude Reserve (3x Mobile Wallet):** Matches `paymentMethods: ['apple_pay', 'google_pay']` across `in_store`, `online`, and `in_app`.
- **BofA Customized Cash (3% Online Shopping):** Matches `channels: ['online', 'in_app']` regardless of `paymentMethod` (`physical_card`, `apple_pay`, or `paypal`).
- **Chase Freedom Flex Q4 PayPal:** Matches `paymentMethods: ['paypal']` across eligible channels.
- **Costco Wholesale:** Network acceptance is keyed by `PurchaseChannel` (`in_store`: `['visa']`; `online`: `['visa', 'mastercard']`), independent of whether the user taps Apple Pay or inserts a physical Visa card.

### 2.3 Categories, MCCs & Keyword Inference Rules

The catalog contains 53 categories. A category may inherit a parent rule, match a specific rule or earn the base rate. A category alone cannot establish eligibility for merchant, channel or payment-specific bonuses.

- `shopping.furniture` (5712) and `entertainment.movies` (7832) are independent of hardware and live events. They complete the 12 quarterly 5% choices for [U.S. Bank Cash+](https://www.cashplus.usbank.com/merchants). Existing enrollment and shared cap rules apply. [Issuer examples and exclusions](https://www.cashplus.usbank.com/cash-plus/samplemerchants) distinguish dedicated stores from purchases of similar goods elsewhere.
- [Bank of America Customized Cash](https://www.bankofamerica.com/credit-cards/products/cash-back-credit-card/) includes furnishings. [Capital One Savor](https://www.capitalone.com/credit-cards/savor/) includes movie theaters. [Citi Custom Cash](https://www.citi.com/usc/Multi/Featured/default.htm) excludes movie theaters, museums, bowling and participatory sports from live entertainment. Live events and amusement parks qualify for that category. Keep tourist attractions, bowling and other recreation separate. See the [Visa merchant data manual](https://usa.visa.com/content/dam/VCOM/download/merchants/visa-merchant-data-standards-manual.pdf) for MCC definitions. The [Discover calendar](https://www.discover.com/credit-cards/cash-back/cashback-calendar.html) includes movies in Q4 2026 and furnishings in Q1 2027.
- [Citi Strata Premier](https://www.citi.com/credit-cards/citi-strata-premier-credit-card) and [Citi Double Cash](https://www.citi.com/credit-cards/credit-card-rewards/citi-double-cash-credit-card-benefits) earn 10x and 5% respectively on eligible Citi Travel hotel, car rental and attraction bookings. For the travel portal channel, the app models `entertainment.attractions` and `entertainment.parks` as possible attraction bookings. It cannot verify a specific listing offline. The portal rule excludes ordinary concert tickets, movies and bowling. Direct bookings use other applicable rules.
- Search tests check every catalog category by name. This verifies discoverability within the catalog. Exhaustive coverage of each issuer's terms still requires ongoing manual review.

```ts
export interface Category {
  id: string;                        // e.g., "groceries", "groceries.supermarkets", "groceries.warehouse_clubs"
  parentId: string | null;           // Enables hierarchical matching ("dining" matches "dining.cafes")
  name: string;                      // "US Supermarkets"
  shortName: string;                 // "Groceries"
  icon: string;                      // Bundled SVG icon key (no external icon CDN)
  aliases: string[];                 // ["grocery store", "produce", "food shopping"]
  mccCodes: string[];                // ["5411", "5422", "5441", "5451"]
  featuredOnHome: boolean;
  description: string;
}

// Layer 2: Local keyword-to-category inference for unlisted local businesses
export interface KeywordInferenceRule {
  id: string;
  categoryId: string;
  patterns: string[];                // Whole-word / stem tokens: ["pizza", "pizzeria", "taqueria", "bistro", "sushi"]
  excludePatterns?: string[];        // Disambiguators: e.g., ["frozen pizza"] -> groceries
  priority: number;                  // Resolves multi-keyword phrases (e.g., "gas & market")
}
```

### 2.4 Curated US Merchants (`data/merchants/us-chains.json`)

```ts
export interface Merchant {
  id: string;                        // e.g., "costco", "trader-joes", "target", "walmart-supercenter"
  name: string;                      // "Costco Wholesale"
  aliases: string[];                 // ["Costco", "Costco Wholesale Club"]
  region: string;                    // "US"
  primaryCategoryId: string;         // e.g., "groceries.warehouse_clubs"
  secondaryCategoryIds?: string[];
  mccByChannel?: Partial<Record<PurchaseChannel, string>>;
  acceptedNetworks: {
    in_store: PaymentNetwork[];      // e.g., ["visa"] for Costco in-store
    online: PaymentNetwork[];        // e.g., ["visa", "mastercard"] for Costco.com
  };
  issuerCategoryOverrides?: Array<{
    issuerId: string;
    excludeFromCategories?: string[];// e.g., Amex/Chase excluding Walmart & Target from groceries.supermarkets
    treatAsCategoryId?: string;      // e.g., "retail.superstores"
    note: string;
  }>;
  brandKeys?: string[];              // Normalized brand names used to upgrade Layer 3 state pack POIs to curated records
  coBrandCardIds?: string[];
}
```

### 2.5 Spending Caps (Individual, Shared & Billing-Cycle Aware)

```ts
export type CapPeriod = 'billing_cycle' | 'monthly' | 'quarterly' | 'annual' | 'none';

export interface CapGroup {
  id: string;                        // e.g., "cff-2027-q1-shared", "citi-custom-cash-cycle", "amex-bcp-grocery-yr"
  label: string;                     // "Combined $1,500 quarterly cap"
  amountUsd: number;                 // e.g., 1500, 500, 6000
  period: CapPeriod;                 // Distinguishes "billing_cycle" (Citi Custom Cash) from calendar "monthly"/"quarterly"
  postCapRate: number;               // Fallback multiplier once exhausted (usually card.baseRate)
  assumptionDisclosure: string;      // Shown inline: "Assumes $500 billing-cycle cap available"
}
```

> [!NOTE]
> **Why `CapGroup` is a first-class entity on `CreditCard`:** Multiple static rules or rotating categories often share a **single combined ceiling** (for example, Chase Freedom Flex's quarterly 5% categories share one `$1,500` combined cap; Capital One Savor / BofA Customized Cash share combined caps across multiple bonus categories). Modeling `capGroupId` allows both exact cap-straddling math and **ephemeral per-card / per-cap-group user adjustments** in the UI without double-counting caps.

### 2.6 Reward Eligibility, Stacking & Rules

We explicitly separate **unconditional** earnings from **conditional** bonuses, and support **additive stacking** where issuer terms permit it.

```ts
export type BonusEligibility =
  | 'unconditional'                  // Automatic on every eligible swipe (e.g., Amex Gold 4x Dining)
  | 'requires_activation'            // Must activate quarterly/promo offer (e.g., Discover it, Chase Freedom Flex)
  | 'requires_user_selection'        // User must pre-select category (e.g., BofA Customized Cash, US Bank Cash+)
  | 'auto_highest_category'          // Auto-applied ONLY if top eligible category in billing cycle (e.g., Citi Custom Cash)
  | 'requires_issuer_portal'         // Only earned when booking through issuer travel portal
  | 'requires_merchant_condition';   // Unverifiable merchant-specific condition (e.g., Booking.com designated Apple Card link)

export type StackingMode =
  | 'highest_only'                   // Standard: only the single highest matching rule applies
  | 'additive_over_base';            // Issuer terms add bonus deltas on top of base rate (e.g., Chase Freedom Flex!)

export interface RewardRule {
  id: string;
  label: string;                     // "US Supermarkets", "Dining", "Apple Pay"
  rate: number;                      // Total advertised rate when standalone (e.g., 3 for 3x, 5 for 5x)
  additiveBonusDelta?: number;       // Explicit incremental bonus over baseRate when stacking applies (e.g., +2 for 3% dining, +4 for 5% Q-rotation)
  stackableWithIds?: string[];       // Optional allowlist of rule/rotation IDs or "*" for issuer-permitted stacking
  eligibility: BonusEligibility;
  eligibilityNote?: string;          // e.g., "Requires quarterly activation before Mar 14"
  selectionGroupId?: string;         // References CreditCard.selectionGroups[].id to enforce issuer choice limits
  selectionAliases?: string[];       // Optional choice tokens (e.g., ["shopping.apparel"]) for merchant-allowlist choice rules
  capGroupId?: string;               // References CreditCard.capGroups[].id (or RotationPeriod.capGroupId)
  match: {
    // Omitted dimensions are unrestricted (wildcard).
    // Zod validation enforces that at least ONE positive dimension
    // (categoryIds, merchantIds, channels, or paymentMethods) is present.
    categoryIds?: string[];          // Omitted = any category (unless merchantIds restricts)
    merchantIds?: string[];          // Omitted = any merchant (unless categoryIds restricts)
    excludeMerchantIds?: string[];
    excludeCategoryIds?: string[];
    channels?: PurchaseChannel[];    // Omitted = any purchase channel
    paymentMethods?: PaymentMethod[];// Omitted = any payment method
    usOnly?: boolean;                // Disabled when isForeignTransaction === true
  };
  priority?: number;
  caveats?: string[];
}
```

#### How Additive Stacking Works (Real-World Example)
Under Chase Freedom Flex terms, `baseRate = 1%`, Dining adds `+2%` (3% total), and a quarterly 5% category (e.g., PayPal or Restaurants) adds `+4%` over the 1% base. When a user pays at a restaurant via **PayPal** during a PayPal 5% quarter:
- `card.stackingMode === 'additive_over_base'`
- Active stackable deltas: `baseRate (1%) + dining (+2%) + Q4 PayPal (+4%) = 7%` (up to the `$1,500` PayPal cap, then falling back to `1% + 2% = 3%`!).
- On cards with `stackingMode: 'highest_only'` (most Amex/Capital One/Discover rules), the engine strictly picks the single best matching rule—never falsely inflating rewards.

### 2.7 Credit Card Schema & Data Provenance

```ts
export type CardArtwork =
  | 'generic'
  | 'amex-classic'
  | 'amex-blue-cash'
  | 'apple-titanium'
  | 'bilt-obsidian'
  | 'fidelity-emerald'
  | 'bofa-flag'
  | 'capone-venture'
  | 'capone-savor'
  | 'capone-quicksilver'
  | 'chase-sapphire'
  | 'chase-freedom'
  | 'chase-prime'
  | 'chase-ink'
  | 'citi-custom-cash'
  | 'citi-double-cash'
  | 'citi-strata'
  | 'citi-costco'
  | 'discover-it'
  | 'usbank-cash-plus'
  | 'usbank-altitude'
  | 'wf-autograph'
  | 'wf-active-cash';

export interface CardVisualTheme {
  surface: 'metallic' | 'matte' | 'glossy' | 'gradient' | 'minimal';
  backgroundCss: string;
  accentColor: string;
  textColor: 'light' | 'dark';
  pattern?: 'none' | 'geometric' | 'waves' | 'brushed' | 'mesh';
  chipStyle: 'gold' | 'silver';
  artwork?: CardArtwork;            // Bespoke procedural card-face motif (zero external assets)
  faceTitle?: string;               // Authentic primary lettering printed on the card face
  faceSubtitle?: string;            // Optional secondary card-face line (e.g., PREFERRED, FLEX)
  tierLabel?: string;               // Optional network tier micro-label (e.g., SIGNATURE, INFINITE, WORLD ELITE)
}

export interface ProvenanceMetadata {
  authoritativeTermsUrl: string;     // Official issuer card terms / rewards guide (Source of Truth)
  secondarySourceIds?: string[];     // Optional community/feed cross-check IDs (advisory only)
  externalIds?: {                    // Stable external advisory feed identifiers (never used for scoring)
    creditCardBonusesApi?: string;   // Verified 32-char `cardId` in andenacitelli/credit-card-bonuses-api
  };
  lastVerifiedAt: string;            // ISO-8601 date of last verified review against official terms
  verifiedBy: 'manual' | 'automated_pr_reviewed';
  status: 'active' | 'legacy_no_new_apps' | 'discontinued';
  notes?: string;
}

export interface CreditCard {
  id: string;                        // URL-safe slug: "chase-freedom-flex"
  name: string;                      // "Chase Freedom Flex®"
  issuerId: string;
  issuerName: string;
  network: PaymentNetwork;
  region: string;                    // "US"
  currencyId: string;
  cardPortalValuationOverrideCpp?: number;
  annualFeeUsd: number;
  foreignTransactionFeePct: number;
  baseRate: number;
  stackingMode: StackingMode;
  capGroups: CapGroup[];
  selectionGroups?: Array<{          // Enforces per-group user choice limits & cadence (e.g., Cash+ max 2x 5%, max 1x 2%, quarterly)
    id: string;
    label: string;
    maxSelections: number;
    cadence: 'persistent' | 'quarterly'; // 'quarterly' requires reconfirmation each calendar quarter
  }>;
  rules: RewardRule[];
  rotationalScheduleId?: string;
  cardType: 'personal' | 'business';
  highlights: string[];
  keyPerks?: string[];
  visual: CardVisualTheme;
  provenance: ProvenanceMetadata;
}
```

### 2.8 Rotational Schedules (`data/rotations/schedules.json`)

```ts
export interface RotationPeriod {
  id: string;                        // e.g., "2027-Q1"
  label: string;                     // "Q1 2027 (Jan – Mar)"
  startDate: string;                 // "2027-01-01" (inclusive, local calendar date)
  endDate: string;                   // "2027-03-31" (inclusive)
  activationDeadline?: string;       // "2027-03-14"
  rate: number;                      // e.g., 5
  additiveBonusDelta: number;        // e.g., 4 (for additive_over_base cards like CFF)
  stackableWithStaticRules: boolean; // True for CFF where terms allow; false for Discover
  capGroup: CapGroup;                // Shared cap for all categories in this quarter
  status: 'confirmed' | 'announced_upcoming' | 'pending_announcement';
  categories: Array<{
    label: string;
    categoryIds?: string[];
    merchantIds?: string[];
    channels?: PurchaseChannel[];
    paymentMethods?: PaymentMethod[];
    excludeMerchantIds?: string[];
  }>;
  authoritativeSourceUrl: string;
  verifiedAt?: string;
}

export interface RotationalSchedule {
  id: string;
  cardIds: string[];
  cadence: 'quarterly' | 'monthly';
  announcementLeadDays: number;      // e.g., 18 days before quarter start
  eligibility: 'requires_activation' | 'unconditional';
  activationUrl?: string;
  periods: RotationPeriod[];
}
```

---

## 3. Layer 3 State POI Pack Schema *(Post-MVP Milestone)*

Optional state packs are **never committed to Git** and **never automatically precached** by the Service Worker. They are built in CI from **Overture Maps Places** (preserving source-specific data licensing—including `CDLA-Permissive-2.0` and `Apache-2.0` for contributing sources such as Foursquare—and containing no OSM data), deduplicated against Layer 1 national chains, and encoded compactly using dictionary-indexed columnar arrays so they load rapidly into IndexedDB:

```ts
export interface StatePoiPack {
  schemaVersion: 1;
  stateCode: string;                 // e.g., "CA", "WY"
  stateName: string;                 // "California"
  packVersion: string;               // Content hash / release date: "2027-01-15.a1b2c3"
  generatedAt: string;
  attribution: {
    // Preserves source-specific licensing and attribution for every upstream dataset in the pack
    sources: Array<{
      name: string;                  // e.g., "Overture Maps Foundation (Places)", "Foursquare Open Source Places (via Overture)"
      license: string;               // e.g., "CDLA-Permissive-2.0", "Apache-2.0"
      url: string;                   // e.g., "https://docs.overturemaps.org/guides/places/"
      datasetScope?: string;         // Optional note identifying which records/fields the license covers
    }>;
  };
  categoryDict: string[];            // Index -> Category.id
  cityDict: string[];                // Index -> City name
  // Compact tuple array: [businessName, cityDictIdx, categoryDictIdx, optionalCuratedMerchantId]
  records: Array<[string, number, number, string?]>;
}
```

---

## 4. Build-Time Data Compilation & Local Storage Schema

### 4.1 Atomic Versioned Core Dataset (`static/data/` -> hashed into build)
The core dataset triad is versioned and updated **atomically as a single compatible release** (`datasetVersion`), computed deterministically from all canonical data files, `attribution`, `schemaVersion`, search index configuration, and `compilerVersion` (with zero wall-clock timestamps in hashed artifacts so repeated builds are byte-for-byte reproducible):
- **`catalog.<datasetVersion>.json`**: Validated cards, currencies, categories, curated US merchants, keyword inference rules, active/upcoming rotational schedules, and `buildMeta` (`datasetVersion`, `compilerVersion`, `latestVerifiedAt`, `attribution`).
- **`search-index.<datasetVersion>.json`**: Prebuilt MiniSearch index for Layer 1 categories, MCCs, and curated merchants (guaranteed ID-compatible with `catalog.<datasetVersion>.json`).
- **`gazetteer-us.<datasetVersion>.json`**: Compact US City / State / 3-digit ZIP lookup table used solely on-device to recognize US locations and suggest relevant optional state packs (never auto-downloading them).
- **`manifest.json`**: Tiny version pointer containing `datasetVersion`, `compilerVersion`, `latestVerifiedAt`, and exact URLs and SHA-256 digests for all three core files so the Service Worker downloads, verifies, and activates all three atomically (or rolls back cleanly).

### 4.2 Device-Only Local State (`localStorage` — Minimal, Non-Sensitive & Isolated Keys)

To eliminate cross-tab overlapping-write resurrection (e.g., a paused theme or valuation update overwriting a deleted wallet card or saved merchant) and ensure deleting any item frees storage quota cleanly via `removeItem`, every independent preference domain uses its own dedicated `cardwise:v1:*` key:
- **`cardwise:v1:theme`**: Appearance preference (`'system' | 'light' | 'dark'`).
- **`cardwise:v1:valuation-mode`**: Default valuation preset (`'cash' | 'travel'`).
- **`cardwise:v1:wallet-only`**: Wallet-only default toggle (`'true' | 'false'`).
- **`cardwise:v1:wallet-card:<cardId>`**: Owned card membership (`'1'`; removed via `removeItem`).
- **`cardwise:v1:custom-cpp:<currencyId>`**: Per-currency custom point valuation override.
- **`cardwise:v1:choice:<cardId>`** & **`cardwise:v1:choice-period:<cardId>:<YYYY-Q[1-4]>`**: Persistent and quarterly user-selectable category rules.
- **`cardwise:v1:activation:<cardId>:<scheduleId>:<periodId>`**: Local-only card-scoped rotation activation confirmation.
- **`cardwise:v1:saved-merchant:<normalizedKey>`**: One independent key per explicitly remembered local merchant (`{ label, categoryId, savedAt }`).
- **Legacy Migration & Blocked-Storage Resilience:** Existing monolithic `cardwise:v1:prefs` blobs are read seamlessly and migrated to the isolated keys, verifying every written key via read-back before removing `cardwise:v1:prefs` (if migration fails, the legacy blob stays untouched). All `localStorage` / `IndexedDB` / `CacheStorage` accesses are guarded so blocked storage degrades gracefully to in-memory session state with visible warnings instead of throwing uncaught errors.

**Clear All Local Data** removes `cardwise:*` keys individually. If the browser blocks deletion partway through, some entries may remain. Settings reports the failure so the user can retry. The app also clears the current session's search and temporary cap adjustments.

```ts
export type ActivationConfirmation = 'activated' | 'unactivated' | 'unknown';

// Logical preference model hydrated across isolated `cardwise:v1:*` keys.
// NEVER stores card numbers, balances, spending history, or search history.
export interface LocalUserPreferences {
  schemaVersion: 1;
  walletCardIds: string[];           // Owned product IDs only: ["chase-freedom-flex", "amex-gold"]
  walletOnlyDefault: boolean;
  valuationMode: 'cash' | 'travel';
  customCppByCurrency: Record<string, number>;
  // Persistent user-selectable categories keyed by cardId (e.g., { "bofa-customized-cash": ["bofa-ccr-choice-online"] })
  chosenCategoriesByCard: Record<string, string[]>;
  // Quarterly user-selectable categories scoped by "<cardId>:<YYYY-Q[1-4]>" (e.g., { "us-bank-cash-plus:2026-Q4": ["cp-utilities"] })
  // Quarterly-enrollment cards require reconfirmation whenever the calendar quarter changes.
  chosenCategoriesByCardPeriod: Record<string, string[]>;
  // Optional local-only confirmation per "<cardId>:<scheduleId>:<periodId>"; omitted key means "unknown"
  // Includes cardId so cards sharing a rotational schedule (e.g. Freedom Flex & legacy Freedom) never leak activation state.
  rotationActivationByPeriod: Record<string, 'activated' | 'unactivated'>;
  // Optional opt-in local merchant-to-category overrides keyed by normalized merchant name.
  // Users opt in with "Remember on this device" and can remove individual entries
  // or use "Clear All Local Data".
  savedMerchantCategories: Record<
    string,
    {
      label: string;                 // Display label: "The Copper Kettle"
      categoryId: string;            // Canonical Category.id: "dining.restaurants"
      savedAt: string;               // ISO-8601 date "YYYY-MM-DD"
    }
  >;
  theme: 'system' | 'light' | 'dark';
}
```

Temporary per-card spending cap adjustments (`ephemeralCapUsedByGroup: Record<string, number>`) are held **exclusively in reactive RAM** and reset automatically when the tab closes—never persisted to `localStorage` or URLs. Calendar-bound caps (`monthly`, `quarterly`, `annual`) are keyed by **`<cardId>:<capGroupId>:<periodKey>`** (`YYYY-MM`, `YYYY-Q[1-4]`, or `YYYY`) so overrides expire automatically when `referenceDate` crosses their applicable calendar boundary (e.g., resuming a suspended tab across a quarter rollover), while overrides whose periods remain active (such as an annual cap crossing Q1→Q2, or a non-calendar-bound `billing_cycle` cap keyed by `<cardId>:<capGroupId>`) are preserved. All keys remain card-scoped so cards sharing a rotational schedule—such as Freedom Flex and legacy Freedom—track cap overrides independently while preserving shared caps across rules within each card.
