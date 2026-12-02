# X Algorithm v1.3.0 — Architecture Guide

## Overview

X Algorithm v1.3.0 replaces post-render CSS/DOM country gating with a **cache-first pre-render network filtering pipeline** paired with an independent **L1/L2/L3 country metadata subsystem** and a **narrowly scoped DOM companion layer**.

```
X native request (fetch / XHR)
   │
   ▼
MAIN-world x-bridge.ts ──► L1 in-memory country cache (O(1) rules)
   │                             │
   ├── Confirmed excluded ──► Dropped from GraphQL JSON before X renders
   ├── Confirmed allowed  ──► Kept untouched in GraphQL response
   ├── Unknown (Smooth)   ──► Kept in response + queued async to L3 scheduler
   └── Unknown (Strict)   ──► Withheld in Strict Candidate Buffer (+ cursor guard)
   │
   ▼
X native React virtualizer renders clean feed
   │
   ├── Background ingest (`xalg:ingest_timeline_bg`) ──► Deduplicated IDB persistence
   ├── Coordinated L3 `GeoLookupScheduler` ──► Broadcasts `xalg:l1_delta` to all tabs
   └── Scoped DOM companion (`timeline-app.tsx`) ──► Targeted handle->article updates,
                                                       ads, AI labels, freeze/restore
```

## Key Subsystems

### 1. Pre-Render Network Transformer (`src/injected/timeline-transformer.ts`, `src/injected/x-bridge.ts`)

- Intercepts both `window.fetch` and `XMLHttpRequest` (supporting `text`, `""`, and `json` `responseType` via lazy getters).
- Performs a fast-path GraphQL container lookup across `HomeTimeline`, `HomeLatestTimeline`, `SearchTimeline`, `ListLatestTweetsTimeline`, `Bookmarks`, `ExplorePage`, `GenericTimelineById`, and `TweetDetail`.
- Extracts inline `user.about_profile` metadata (`seedInlineAboutGeo`) and propagates `l1_inline_delta` synchronously to the companion layer before React renders the batch, avoiding duplicate `AboutAccountQuery` calls.
- Evaluates only synchronous L1 hard rules (`hideAdsPromotions`, blocked handles/overrides, and cached country exclusions—never overridden by `whitelist_bypass`, following, or mutual status).
- Uses a bounded initial hydration gate on `window.fetch` (0ms overhead when warm or disabled; waits up to 2,500ms only when filtering is active and L1 storage mirror is cold) so cold IndexedDB wakeups hydrate before batch 0 renders.
- **Zero blocking**: never awaits IndexedDB, service worker messages, ML inference, or `AboutAccountQuery` network calls during steady-state response transforms.
- **Safe fallback**: preserves the original response untouched on unsupported/malformed payloads and notifies the DOM companion layer.

### 2. Multi-Level Country Metadata Cache (`src/geo/country-cache.ts`, `src/storage/db.ts`, `src/geo/countries.ts`)

- **L1**: Bounded in-memory cache (`L1CountryCache`, max 10,000 entries) keyed primarily by numeric `accountId` with normalized `@handle` secondary lookup, tier-protected eviction (retaining confirmed blocked/overlapping entries longest), and handle-rebind / synthetic `handle:` key cleanup.
- **L2**: Persistent `XAlgorithmDB` IndexedDB `geo` store (`DB_VERSION = 2` with `updatedAt` index) plus a compact tuple mirror (`x_algorithm_l1_geo_v1`, max 8,000 entries) in `chrome.storage.local`. Cold L1 recovery uses bounded `IDBIndex.getAll(query, limit)` bulk queries (`getTopGeoMetadataForL1`), prioritizing excluded country/region codes first without full `.getAll()` scans, and `pruneGeoMetadata` trims non-confirmed/expired rows above 50,000 while preserving confirmed accounts.
- **L3**: `AboutAccountQuery` public metadata lookup via the user's active X session.
- **Normalization**: `normalizeGeoText` folds Latin diacritics (while preserving CJK/Hangul/Cyrillic scripts), curly quotes/dashes, ampersands, and extra spacing across official UN/ISO aliases (`Viet Nam`, `Türkiye`, `Côte d'Ivoire`, `Czechia`, `Eswatini`, `Cabo Verde`, `North Macedonia`, `Myanmar`/`Burma`, `Timor-Leste`, DR/Republic of Congo, `Macao`/`Macau`, `Hong Kong`, `Taiwan`, `Palestine`, `Holy See`, `The Gambia`, etc.) and broad umbrella X regions (`Europe`, `Africa`, `Asia`, `West Asia`, `East Asia & Pacific`, `Europe & Central Asia`). Broad regions are preserved as `RAW:`/`REG:` and never collapsed into a single ISO country code.
- Distinguishes 7 states: `allowed`, `excluded`, `unknown`, `pending`, `unavailable` (negative cache TTL: 6h), `temp_failure` (exponential backoff cooldown), and `stale`.

### 3. Coordinated L3 Lookup Scheduler (`src/geo/lookup-scheduler.ts`)

- Runs in `src/background/service-worker.ts` across all open X tabs with rolling short/long request budgets (`10 / 60s`, `45 / 15m`) persisted immediately (`x_algorithm_lookup_budget_v1`) alongside `degradeLevel` to survive SW restarts and browser restarts.
- Deduplicates queued and in-flight handles globally across tabs, prioritizes near-viewport accounts and frequently appearing authors (`hits`) with anti-starvation aging, skips deterministically excluded posts (`evaluateDeterministicContentRules`), bounds queue size (`160`), and guards stale tab/unload races via `sessionEpoch`.
- Halts background dispatches while native X `AboutAccountQuery` requests are outstanding (`beginNativeRequest` / `endNativeRequest` with 30s safety expiry + post-response cooldown), adapts concurrency/rolling limits downward on `AboutAccountQuery` `429`s (`degradeLevel` `0→1→2`) with clean-streak recovery, cancels queued work cleanly when filtering is disabled, and ignores non-geo endpoint `429`s (such as `ViewerBadgeCounts`).

### 4. Smooth vs. Strict Modes

- **Smooth mode (default)**: Known excluded accounts are removed pre-render; known allowed and unknown accounts render normally so native scrolling/pagination never stalls. Unknown accounts resolve asynchronously in the background; newly confirmed exclusions are hidden safely in DOM via the O(1) `articlesByHandle` index and excluded pre-render in future responses.
- **Strict mode**: Unknown posts are withheld into an in-memory `Strict Candidate Buffer` (`MAX_STRICT_BUFFER = 120`) rather than rendered into X's DOM with invisible CSS gates, and DOM fallback withholds unverified posts rather than failing open when schemas change or rate limits trigger. When an entire cold/blocked batch leaves 0 verified posts, any already-verified entries in the buffer are spliced in; if 0 verified entries exist, the `Bottom` cursor is temporarily held back to prevent uncontrolled pagination loops and an honest inline status pill is shown.

### 5. Slim DOM Companion & Diagnostics (`src/content/timeline-app.tsx`, `src/diagnostics/perf-diagnostics.ts`)

- Removes the global CSS country gate and pending-row collapsing entirely.
- Observes `{ childList: true, subtree: true, attributes: true, attributeFilter: ['aria-selected', 'href'] }` while ignoring engagement counter text/label/image churn.
- Uses `WeakMap` card state + `articlesByHandle` index to prevent duplicate evaluations, resets attributes immediately on recycled DOM nodes, skips geo lookups for posts already excluded deterministically, and applies hysteresis-based adaptive frame workload scaling (reducing per-frame card budget from 20 to 12 and deferring non-essential AI detection under sustained DOM frame pressure while keeping cached country filtering and ad hiding at full priority).
- Optional **Developer Diagnostics Mode** (off by default) collects Performance API timings, long tasks, cache hit rate, lookup latency, duplicate-avoidance, and adaptive degradation counters without logging cookies or auth tokens.

## Known Limitations & Remaining Risks

1. **Strict mode vs. X rate limits**: Strict mode refuses to display unverified posts. If many unknown authors appear in a cold feed and `AboutAccountQuery` hits server-side `429` or budget limits, Strict mode pauses pagination and displays the countdown pill rather than leaking unverified posts. Native availability against server-side rate limits cannot be guaranteed once an account session is already throttled by X.
2. **Turning filtering off after pre-render removal**: Posts removed from GraphQL responses before React rendered them cannot be restored via CSS alone; toggling filtering off immediately restores DOM-hidden posts and offers a one-click `"Reload feed"` pill to fetch an unfiltered timeline.
3. **X GraphQL API changes**: X periodically rotates query IDs or required feature flags; query IDs are dynamically discovered from live requests/bundles with fallback constants.
4. **Edge on Android**: Verified via mobile-sized (`390x844`) Chromium emulation with 4x CPU throttling and slow network; physical Android device testing was not available in this environment.
