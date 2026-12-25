# Recommendation Engine & Three-Layer Offline Search

This document specifies how user queries (categories, MCCs, curated US merchants, or local US businesses) are resolved **entirely on-device** with zero external search requests, and how the deterministic TypeScript scoring engine evaluates unconditional vs. conditional rewards, additive stacking, shared/billing-cycle caps, and independent purchase channels & payment methods.

---

## 1. Three-Layer Offline-First Search Architecture

All search execution happens **100% locally in the browser**—no third-party search APIs (no Photon, Nominatim, or Google Places calls) are ever contacted.

```mermaid
flowchart TD
    Input["User types query\n(e.g. 'Trader Joe's', '5411', 'Joe's Pizza Austin')"]

    subgraph LocalSearch["100% On-Device Search Pipeline (0 External Search Requests)"]
        L1["Layer 1: Bundled MiniSearch\nCategories, MCCs & Curated US Chains"]
        L3["Layer 3: Downloaded State Packs (IndexedDB)\nOptional, User-Installed Local Businesses"]
        L2["Layer 2: Local Keyword Inference\nMerchant-name patterns + US City/ZIP Gazetteer"]
        Fallback["Unknown Classification\nDefaults to General Spend + Category Picker"]
    end

    Conf{"Classification\nConfidence"}
    Curated["'curated'\nExact Category / Curated Chain / Brand-Matched POI"]
    Inferred["'inferred'\nKeyword Heuristic or Uncurated Pack Category"]
    Unknown["'unknown'\nUnrecognized Merchant -> Prompt Manual Category"]

    Engine["Deterministic Scoring Engine\n(Unconditional/Conditional, Stacking, Caps, Channel x Method)"]

    Input --> L1
    Input --> L3
    Input --> L2
    L1 -- "Exact / Fuzzy Hit" --> Conf
    L3 -- "Local POI Hit" --> Conf
    L2 -- "Keyword Match" --> Conf
    L2 -- "No Match" --> Fallback --> Conf

    Conf --> Curated --> Engine
    Conf --> Inferred --> Engine
    Conf --> Unknown --> Engine
```

### 1.1 Layer 1 — Bundled Categories, MCCs & Curated Merchants *(MVP)*
Pre-indexed with **MiniSearch** at build time and precached by the Service Worker:
- **Categories & Product Keywords:** `"groceries"`, `"supermarket"`, `"streaming"`, `"drugstore"`, `"ev charging"`, `"airfare"`, `"dining"`, etc.
- **Generic dining searches** use whole phrases from the restaurant and fast food keyword rules plus common variants. “Pizza” puts sit-down first. “Sandwich shop” puts counter service first. Both options precede partial brand matches and remain available after a category selection. Ordering to go does not determine a merchant code. Exact chains retain their own rules and local names such as “Joe's Pizza” still use the saved or inferred business path.
- **MCC Lookup:** Power users can enter a 4-digit MCC (e.g., `"5411"`, `"5812"`, `"5300"`) to resolve directly to the matching category.
- **Curated National & Regional US Chains (~300–500+ in MVP):** Captures the majority of everyday US card spend along with exact MCC quirks, channel-specific network acceptance (e.g., Costco Visa-only in-store), and issuer-specific exclusions (e.g., Walmart/Target excluded from US Supermarkets).

### 1.2 Layer 2 — Local Keyword Inference & US Location Gazetteer *(MVP)*
Runs instantaneously on-device whenever a user types an unlisted local business or location name:
- **Keyword-to-Category Classifier (`keyword-rules.json`):** Matches normalized tokens and suffixes to infer the most likely spending category (e.g., `"Joe's Pizza"` / `"Sakura Sushi"` / `"Taqueria El Sol"` → `dining.restaurants`, `"Oak St Pharmacy"` → `health.drugstores`, `"Main St Dental"` → `other.medical`, `"Quick Lube"` → `auto.service`).
- **US City / State / ZIP-3 Gazetteer (`gazetteer-us.<hash>.json`):** Recognizes US cities, states, and 3-digit ZIP prefixes locally. If the user types `"Tartine Bakery San Francisco"` and has not installed the California state pack, the UI:
  1. Immediately infers `dining.bakeries` via Layer 2 (`"Bakery"`) so the user gets an instant answer.
  2. Optionally displays a non-intrusive hint: *"Searching local businesses in California? You can download the California offline pack in Offline Data."*
  3. **Hard Privacy Rule:** The app **never automatically downloads a state pack** based on a search query. Downloading a pack always requires an explicit user tap in the Pack Manager.

### 1.3 Opt-In Device-Saved Merchant Mappings *(Phase 5)*
- When a user encounters an unrecognized local business with a non-descriptive name (e.g., *"The Copper Kettle"*, *"The Green Door"*) or a local spot whose payment terminal codes differently than inferred, they can select the exact category in 1 tap and optionally click **"Remember on this device"**.
- Typing a query never saves it. **Remember on this device** stores one mapping per `localStorage` key (`cardwise:v1:saved-merchant:<normalizedKey>`). Merchant names stay out of URLs. Users can review and delete individual entries in Settings or remove them together with **Clear All Local Data**.
- **Search Precedence (After Location Extraction):**
  1. **Exact curated merchant or category** (never overridden by a saved merchant prefix, e.g., saving `"WinCo Bakery"` never overrides searching `"WinCo Austin TX"`).
  2. **Exact saved merchant** (honoring stripped city/state suffixes, e.g., saving `"The Copper Kettle"` matches `"The Copper Kettle Austin TX"`).
  3. **Partial suggestions** (curated matches first, then partial saved merchant suggestions).
  4. **Keyword inference (Layer 2)** (with specialty food stores & corner bodegas separated into `groceries.specialty` so they do not falsely receive strict US Supermarket bonuses).
  5. **Unknown fallback (`other.general`)**.

### 1.4 Optional Downloadable State Business Packs *(Deferred per ADR-0001)*
- Evaluated via a real Wyoming (`42,354` raw → `16,439` filtered consumer rows, `162.4 KB` gzip) and California prototype on Overture Maps Places `2026-12-16.0`. Deferred in favor of higher-accuracy curated regional chains, issuer exceptions, and device-saved merchant mappings because Overture lacks verified MCCs and issuer exclusions ([ADR-0001](./adr/0001-defer-overture-state-packs.md), [ADR-0002](./adr/0002-merchant-mcc-data-sources.md)).
- The Service Worker continues to explicitly exclude `/packs/*` from automatic precaching so future opt-in packs remain architecturally safe if ever revisited.

### 1.5 Search Confidence Levels & Manual Corrections

Every resolved query carries an explicit `SearchConfidence` classification surfaced clearly to the user:

| Confidence | When Assigned | UI Treatment & User Control |
| --- | --- | --- |
| **`curated`** | Direct category/MCC selection, Layer 1 curated merchant match, or Layer 3 POI upgraded to a curated chain. | Verified badge (e.g., `Curated · Warehouse Clubs`), shows merchant-specific MCC/network rules + `[Change Category]` override. |
| **`inferred`** | Layer 2 keyword match (e.g., `"Joe's Pizza"` → Dining) or uncurated Layer 3 Overture Places category mapping. | Clear `"Inferred"` badge (e.g., `Inferred: Dining — Restaurants · [Change]`) so users know the category was estimated and can fix it in one tap. |
| **`unknown`** | Query matched neither Layer 1/3 nor Layer 2 keywords (e.g., `"Acme Corp"` or `"Cornerstone LLC"`). | Safely evaluates as `other.general` (general non-bonused spend), displays `"Category unknown — showing best everyday cards"` alongside a one-tap category picker so the user can classify it manually. |

---

## 2. Minimal Inputs & Optional Refinements

By default, **selecting only a category or merchant is sufficient**. Users never have to enter a dollar amount, payment method, or spending history to get an accurate ranking.

| Input | Required? | Default Behavior | Behavior When Provided |
| --- | --- | --- | --- |
| **Category or Merchant** | **Required** | Home page shows all cards | Triggers ranked recommendations immediately |
| **Purchase Amount (`itemCostUsd`)** | Optional | `undefined` — cards rank and display by **effective `%` return** & raw multiplier (using nominal `$100` math internally only for percentage normalization when needed, never displaying fake dollar earnings) | Shows estimated net reward value for the purchase using the selected point valuation, applicable fees and any spending cap split |
| **Purchase Channel (`channel`)** | Optional | `'in_store'` (or merchant's natural default, e.g., `'online'` for Amazon) | Evaluates channel-specific bonuses (e.g., Online Shopping 3%, Travel Portal 5x–10x) and channel-specific network rules (e.g., Costco in-store vs. Costco.com) |
| **Payment Method (`paymentMethod`)** | Optional | `'any'` (evaluates baseline card swipe; tips user if Apple Pay / Google Pay / PayPal unlocks a higher rate) | Explicitly activates method-specific rules (e.g., Apple Card 2% Apple Pay, US Bank Altitude Reserve 3x Apple/Google Pay, Q4 PayPal) **independently of `channel`** |
| **Valuation Mode (`valuationMode`)** | Optional | `'cash'` (`Cash Value` vs. `Travel Value` + custom cpp in `localStorage`) | Converts points/miles to USD equivalent (`points × cpp / 100`) |
| **Foreign / Non-USD (`isForeignTransaction`)** | Optional | `false` | Deducts `foreignTransactionFeePct` from effective return and disables `usOnly: true` rules |
| **Ephemeral Per-Card Cap Override (`ephemeralCapUsedByGroup`)** | Optional | Assumes **full cap available (`$0` used)** with explicit inline disclosure | Temporarily reduces available cap for a specific card / shared cap group in **RAM only** (never persisted to `localStorage`) |

---

## 3. Deterministic Scoring & Ranking Engine

The engine (`src/lib/engine/evaluate.ts`) is a **pure, deterministic TypeScript module** with zero network or DOM dependencies.

### 3.1 Input & Output Interfaces

```ts
export interface EvaluationContext {
  categoryId: string;
  searchConfidence: 'curated' | 'inferred' | 'unknown';
  merchant?: Merchant;
  queryLabel?: string;
  itemCostUsd?: number;              // Optional! When omitted, rank by effectiveReturnPct without cap truncation
  channel: PurchaseChannel;          // Independent of paymentMethod
  paymentMethod: PaymentMethod;      // Independent of channel
  isForeignTransaction: boolean;
  valuationMode: 'cash' | 'travel';
  customCppByCurrency: Record<string, number>;
  walletCardIds: Set<string>;
  chosenCategoriesByCard: Record<string, string[]>;
  // Quarterly user-selectable categories scoped by "<cardId>:<YYYY-Q[1-4]>" (e.g., U.S. Bank Cash+)
  chosenCategoriesByCardPeriod?: Record<string, string[]>;
  // Optional local-only activation state per "<cardId>:<scheduleId>:<periodId>"; omitted = "unknown"
  // Card-scoped so cards sharing a schedule (e.g., Freedom Flex & legacy Freedom) track activation independently.
  rotationActivationByPeriod: Record<string, 'activated' | 'unactivated'>;
  // Strictly ephemeral (in-memory only), keyed by "<cardId>:<capGroupId>:<periodKey>"
  // for calendar-bound caps (YYYY-MM / YYYY-Q[1-4] / YYYY) or "<cardId>:<capGroupId>"
  // for billing_cycle/none caps. Calendar-bound overrides expire automatically when
  // referenceDate advances past their period while still-active periods are preserved.
  ephemeralCapUsedByGroup: Record<string, number>;
  // Defaults to FALSE: rank by guaranteed unconditional earnings (plus user's explicitly
  // selected categories in chosenCategoriesByCard and locally confirmed "activated" periods).
  // Conditional bonuses (unconfirmed activation, unselected choice, auto-highest) are
  // always computed and displayed separately unless enabled.
  includeConditionalBonuses: boolean;
  referenceDate: string;             // Local ISO date "YYYY-MM-DD"
}

export interface AppliedRuleComponent {
  source: 'base' | 'static_rule' | 'rotating_rule';
  ruleId: string;
  label: string;
  rateContribution: number;          // e.g., +1 (base), +2 (dining), +4 (Q4 PayPal)
  eligibility: BonusEligibility;
  capGroupId?: string;
  capGroupLabel?: string;
  capPeriod?: CapPeriod;
  capLimitUsd?: number;
  capUsedUsd?: number;
  bonusedSpendUsd?: number;
  overflowSpendUsd?: number;
}

export interface ConditionalPotentialSummary {
  potentialEffectiveRate: number;    // Blended multiplier if conditional bonuses apply
  potentialReturnPct: number;        // Effective % return if conditional bonuses apply
  potentialNetRewardUsd?: number;    // Present when itemCostUsd is provided
  components: AppliedRuleComponent[];
  requirements: Array<{
    eligibility: BonusEligibility;
    activationState?: ActivationConfirmation;
    postDeadlineCaveat?: boolean;    // True when state is "unknown" and referenceDate > activationDeadline
    label: string;                   // e.g., "Activate Q1 by Mar 14" or "Only if activated by Mar 14"
    activationDeadline?: string;
  }>;
}

export interface CardEvaluation {
  card: CreditCard;
  eligible: boolean;                 // False if network not accepted for merchant+channel
  ineligibleReason?: string;
  hasConditionalBonus: boolean;      // True if active ranking includes an unconfirmed conditional bonus (toggle ON)
  eligibilityBadges: BonusEligibility[];
  isStacked: boolean;                // True when additive stacking combined multiple rules
  components: AppliedRuleComponent[];// Full auditable breakdown of ACTIVE ranked return
  nominalRate: number;               // Headline active rate while under cap
  effectiveRate: number;             // Blended active multiplier after cap straddling
  pointsEarned?: number;             // Present when itemCostUsd is provided
  cppUsed: number;
  grossRewardUsd?: number;           // Present when itemCostUsd is provided
  foreignFeePct: number;
  foreignFeeUsd?: number;
  netRewardUsd?: number;
  effectiveReturnPct: number;        // Active ranked return: (effectiveRate * cppUsed) - foreignFeePct
  // Displayed SEPARATELY when card has conditional potential higher than its guaranteed return
  conditionalPotential?: ConditionalPotentialSummary;
  // Populated when user marked "unactivated" and referenceDate > activationDeadline
  missedActivationNotices: string[]; // e.g., ["Q1 activation missed (deadline passed Mar 14)"]
  isInWallet: boolean;
  assumptions: string[];             // e.g., ["Assumes $1,500 quarterly cap available"]
  methodTip?: string;                // e.g., "Use Apple Pay to boost this card from 1% to 2%"
  warnings: string[];                // e.g., ["Excludes Target & Walmart", "3% foreign transaction fee"]
  tier: 'best' | 'strong' | 'baseline' | 'excluded';
}
```

### 3.2 Evaluation Algorithm

For each card in the catalog:

0. **Discontinued Card Exclusion:**
   - Cards with `card.provenance.status === 'discontinued'` (e.g., the retired Wells Fargo Bilt Mastercard) are **excluded from recommendations** so retired products are never suggested as cards to swipe (while remaining viewable as historical catalog references if linked directly).
1. **Merchant Network Acceptance Check (by `channel`):**
   - Look up `merchant.acceptedNetworks[channel === 'in_store' ? 'in_store' : 'online']`.
   - If `card.network` is absent, return `eligible: false` with `ineligibleReason` (e.g., `"Costco in-store only accepts Visa"`).
2. **Issuer Merchant Overrides:**
   - Apply any `merchant.issuerCategoryOverrides` matching `card.issuerId` (e.g., Walmart Supercenter mapped away from `groceries.supermarkets` for Amex/Chase).
3. **Rule Matching — Omitted Dimensions Are Unrestricted:**
   - A rule or active rotating category matches iff **every present dimension** in `match` succeeds (omitted dimensions act as wildcards, allowing standalone payment-method bonuses like Apple Pay 2% or standalone channel bonuses like Online Shopping 3% to match without specifying a category):
     - **Category / Merchant dimension:** If `match.categoryIds` and/or `match.merchantIds` are specified, at least one must match `effectiveCategoryId` (or ancestor) or `merchant.id`. If **both** are omitted, category and merchant are **unrestricted**.
     - **Exclusions:** Always enforced—if `match.excludeCategoryIds` matches `effectiveCategoryId` (or ancestor) or `match.excludeMerchantIds` matches `merchant.id`, the rule is disqualified.
     - **Purchase Channel dimension:** If `match.channels` is specified, it must include `context.channel`. If omitted, channel is **unrestricted**.
     - **Payment Method dimension:** If `match.paymentMethods` is specified, it must include `context.paymentMethod`. If omitted, payment method is **unrestricted**. *(When `context.paymentMethod === 'any'`, a rule requiring `apple_pay` / `google_pay` / `paypal` does not match the active swipe, but generates a `methodTip` if it would increase return.)*
     - **Domestic restriction:** If `match.usOnly` is `true`, requires `!context.isForeignTransaction`.
   - **Quarter Boundary & Three-State Activation Deadline Logic:**
     - For rotating schedules, find the `RotationPeriod` where `startDate <= context.referenceDate <= endDate`.
     - If no confirmed period covers `referenceDate` (or status is `pending_announcement`), do **not** apply stale prior-quarter categories; attach a warning (`"Current quarter rotating categories pending verification"`).
     - Per issuer terms (e.g., [Chase Freedom Flex activation terms](https://www.chase.com/personal/credit-cards/education/chase-cards/how-to-activate-chase-freedom-flex-rewards-categories)), cardholders who activated **on or before** `activationDeadline` remain eligible through `period.endDate`. Resolve `activationKey = `${card.id}:${schedule.id}:${period.id}``, `activationState = context.rotationActivationByPeriod[activationKey] ?? 'unknown'`, and `isPastDeadline = Boolean(period.activationDeadline && context.referenceDate > period.activationDeadline)`:
       - **`activated`:** Eligible in the **Guaranteed / Confirmed Active Bucket** through `period.endDate` (including dates after `activationDeadline`, e.g., Mar 15–31!).
       - **`unactivated`:**
         - If `!isPastDeadline`: placed in the **Conditional Potential Bucket** (`"Activate by <deadline> to earn bonus"`).
         - If `isPastDeadline`: **missed activation**—ineligible for this period; excluded from both active earnings and `conditionalPotential`, and recorded in `missedActivationNotices` (`"Activation deadline passed (<deadline>) — bonus missed"`).
       - **`unknown` (default):**
         - If `!isPastDeadline`: placed in the **Conditional Potential Bucket** (`"Requires activation by <deadline>"`).
         - If `isPastDeadline`: still excluded from default unconditional ranking, and placed in `conditionalPotential` with **`postDeadlineCaveat: true`** (`"Only available if previously activated by <deadline> — confirm Activated or Missed"`), clearly distinguishing previously completed activation from missed activation.
4. **Partitioning Active (Guaranteed) vs. Conditional Potential Rules:**
   - Every matched, eligible rule is classified into one of two buckets:
     - **Guaranteed / Confirmed Active Bucket:**
       - `eligibility === 'unconditional'`
       - `eligibility === 'requires_activation'` **when `activationState === 'activated'`** (valid through `period.endDate`)
       - `eligibility === 'requires_user_selection'` **if and only if** the user explicitly selected that category/rule for this card in `context.chosenCategoriesByCard` (for `cadence: 'persistent'` groups like BofA Customized Cash) or in `context.chosenCategoriesByCardPeriod["<cardId>:<YYYY-Q[1-4]>"]` for the active quarter of `referenceDate` (for `cadence: 'quarterly'` groups like U.S. Bank Cash+; prior-quarter selections expire automatically at quarter boundaries and prompt reconfirmation). The client also refreshes `referenceDate` automatically whenever a suspended or backgrounded tab resumes (`visibilitychange`, `focus`, `pageshow`, and periodic midnight checks).
       - `eligibility === 'requires_issuer_portal'` **if and only if** `context.channel === 'travel_portal'`
     - **Conditional Potential Bucket:**
       - `eligibility === 'requires_activation'` when `activationState === 'unknown'` (with `postDeadlineCaveat` if past deadline) OR `activationState === 'unactivated'` before deadline
       - `eligibility === 'requires_user_selection'` when **not** selected in `chosenCategoriesByCard`
       - `eligibility === 'auto_highest_category'` (e.g., Citi Custom Cash — depends on total cycle spend across categories)
       - `eligibility === 'requires_merchant_condition'` (unverifiable merchant-specific conditions such as Booking.com's designated Apple Card booking link—never counted in unconditional ranking by default)
   - **Default (`includeConditionalBonuses: false`):**
     - Primary card return (`effectiveReturnPct`, `netRewardUsd`) is computed **strictly from the Guaranteed / Confirmed Active Bucket** so unactivated or unselected conditional cards never outrank an unconditional card by default.
     - Separately, the engine evaluates `Guaranteed + Conditional Potential`; if that yields a strictly higher return, it populates `cardEvaluation.conditionalPotential` so the UI displays the potential earnings and exact requirement/caveat separately.
   - **When user explicitly toggles `includeConditionalBonuses: true`:**
     - Both buckets feed into the primary active return (still excluding confirmed `unactivated` periods past `activationDeadline`) and carry prominent eligibility / post-deadline caveat badges.
5. **Rule Resolution — `highest_only` vs. `additive_over_base` Stacking:**
   - **Case A (`stackingMode === 'highest_only'`):** Evaluate each candidate rule + base rate independently (accounting for its `capGroupId` and `ephemeralCapUsedByGroup`) and select the single rule maximizing effective return.
   - **Case B (`stackingMode === 'additive_over_base'`):** Start from `card.baseRate` and collect all mutually stackable candidate rules (as explicitly permitted by `stackableWithIds` / `stackableWithStaticRules`). Each component applies its `additiveBonusDelta` over its own `capGroupId` ceiling!
6. **Cap-Straddling Math (Per Card × Cap Group × Active Period):**
   - Resolve `periodKey = getCapPeriodKey(capGroup.period, context.referenceDate)` (`YYYY-MM`, `YYYY-Q[1-4]`, `YYYY`, or `null` for `billing_cycle`/`none`) and `capKey = periodKey ? `${card.id}:${capGroup.id}:${periodKey}` : `${card.id}:${capGroup.id}``. Shared caps apply across all rules referencing `capGroup.id` on the same card while remaining isolated from other cards sharing the same rotational schedule, and calendar-bound overrides expire cleanly when `referenceDate` moves into a new period (preserving overrides whose periods remain active).
   - Let `capUsed = ephemeralCapUsedByGroup[capKey] ?? 0` and remaining cap $R = \max(0, L - \text{capUsed})$.
   - **When `itemCostUsd` is omitted (minimal input mode):**
     - If $R > 0$: apply full bonus rate and record `assumptions.push(capGroup.assumptionDisclosure)` (e.g., *"Assumes $500 billing-cycle cap available"*).
     - If the user explicitly set `capUsed >= L` (exhausted cap): apply `postCapRate` (0 bonus delta) cleanly!
   - **When `itemCostUsd = C` is provided:**
     - Bonused spend $B = \min(C, R)$, overflow spend $O = C - B$.
     - For `highest_only`: $\text{pts} = B \cdot r_{\text{bonus}} + O \cdot r_{\text{postCap}}$.
     - For `additive_over_base`: compute `baseRate * C` plus each stacked component's $\text{delta}_i \cdot \min(C, R_i)$, yielding exact blended `effectiveRate = totalPts / C`.
7. **Valuation & Foreign Fee Adjustment:**
   - Resolve `cppUsed` from `customCppByCurrency` or `valuationMode` (`cash` vs. `travel`).
   - `effectiveReturnPct = (effectiveRate * cppUsed) - (isForeignTransaction ? card.foreignTransactionFeePct : 0)`.
   - If `itemCostUsd` is provided, compute exact `pointsEarned`, `grossRewardUsd`, `foreignFeeUsd`, and `netRewardUsd`.

### 3.3 Ranking & Tie-Breaking
1. `eligible === true` first.
2. Highest active `effectiveReturnPct` (computed from unconditional + explicitly user-selected rules by default, so conditional bonuses never unfairly beat unconditional cards).
3. Lower `annualFeeUsd` on ties (within `0.05%`).
4. Higher `conditionalPotential.potentialReturnPct` as a secondary tie-breaker when active returns and fees tie.
5. Cards in user's `"My Wallet"` first on exact ties.

---

## 4. Worked Examples

### Example 1: Additive Stacking + Conditional Activation Separation + Cost Straddling
> **Scenario:** User searches `"Chipotle"` (`curated` → `dining.fast_casual`), sets **Channel = Online**, **Payment Method = PayPal**, **Purchase Amount = `$2,000`**, on **Nov 10** (before Q4 Dec 14 activation deadline) during a Q4 **PayPal 5%** quarter, **Cash Value (`1.0¢`)**.

- **Default Mode (`includeConditionalBonuses: false`) — Chase Freedom Flex:**
  - **Active Guaranteed Return:** Base (`1%`) + Unconditional Dining (`+2%`) = **`3.0%` (`$60.00`)** — ranked strictly on guaranteed `3.0%` so it does *not* beat an unconditional `4%` dining card automatically.
  - **Displayed Separately (`conditionalPotential`):** *"Up to **6.00% (`$120.00`)** with Q4 PayPal activation (by Dec 14): 7% stacked (`1% base + 2% Dining + 4% Q4 PayPal`) on first `$1,500`, then 3% on remaining `$500`."*
- **With `includeConditionalBonuses: true`:** Chase Freedom Flex ranks at **`6.00%` (`$120.00`)** with a clear `Requires Q4 Activation` badge.
- **On Dec 20 (after Dec 14 activation deadline, still within Q4 through Dec 31):**
  - If user confirmed **`activated`**: Q4 PayPal remains **eligible through Dec 31** → Chase Freedom Flex ranks actively at **`6.00%` (`$120.00`)** (`7%` on first `$1,500`, `3%` on remaining `$500`).
  - If user marked **`unactivated`**: Q4 PayPal is recorded as **Missed Activation** and excluded from both active earnings and `conditionalPotential` → card shows **`3.0%` (`$60.00`)** plus `"Q4 activation missed (deadline passed Dec 14)"`.
  - If activation state is **`unknown`** (default): card ranks at guaranteed **`3.0%` (`$60.00`)**, while `conditionalPotential` displays with a post-deadline caveat: *"Up to **6.00% (`$120.00`)** only if previously activated by Dec 14 — confirm Activated or Missed."*

### Example 2: Independent Channel × Payment Method (Omitted Category = Unrestricted)
> **Scenario:** User searches `"Target"` (`curated` → `retail.superstores`), **Channel = Online**, **Payment Method = Apple Pay**, no purchase amount entered.
- **US Bank Altitude Reserve:** Rule has `paymentMethods: ['apple_pay', 'google_pay']` and omitted `categoryIds`/`channels` (unrestricted!) → matches **`3x` (`3.0%` cash / `4.5%` travel)** (**Unconditional** → **#1 Best Pick**).
- **Apple Card:** Rule has `paymentMethods: ['apple_pay']` and omitted `categoryIds`/`channels` → matches **`2.0%`** (**Unconditional**).
- **BofA Customized Cash:** Rule has `channels: ['online', 'in_app']` and omitted `paymentMethods`/`categoryIds`:
  - If user selected `Online Shopping` in their wallet preferences → ranks at **`3.0%`** (Active, assumes `$2,500` quarterly combined cap available).
  - If user has *not* selected `Online Shopping` → ranks at guaranteed **`1.0%`** base rate, with **`conditionalPotential: 3.0% (Select Online Shopping as choice category)`** displayed separately!
- **Amex Blue Cash Preferred:** Excluded from US Supermarkets via Target override → **`1.0%` baseline** (with caveat: *"Target is excluded from US Supermarkets"*).
