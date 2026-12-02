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
- Handles `TimelineAddEntries`, `TimelineTimelineModule` (conversations/modules), `TimelinePinEntry`, `TimelineReplaceEntry`, `TimelineAddToModule`, repost wrappers, quoted posts, cursors (`Top`/`Bottom`), and `TimelineTerminateTimeline`.
- Evaluates only synchronous L1 hard rules (`hideAdsPromotions`, blocked handles/overrides, and cached country exclusions—never overridden by `whitelist_bypass`, following, or mutual status).
- **Zero blocking**: never awaits IndexedDB, service worker messages, ML inference, or `AboutAccountQuery` network calls inside the response path.
- **Safe fallback**: preserves the original response untouched on unsupported/malformed payloads and notifies the DOM companion layer.

### 2. Multi-Level Country Metadata Cache (`src/geo/country-cache.ts`, `src/storage/db.ts`)

- **L1**: Bounded in-memory cache (`L1CountryCache`, max 5,000 entries) keyed primarily by numeric `accountId` with normalized `@handle` secondary lookup and handle-rebind cleanup.
- **L2**: Persistent `XAlgorithmDB` IndexedDB `geo` store plus a compact tuple mirror (`x_algorithm_l1_geo_v1`) in `chrome.storage.local` so new tabs and suspended-service-worker wakeups hydrate L1 in ~1–3 ms.
- **L3**: `AboutAccountQuery` public metadata lookup via the user's active X session.
- Distinguishes 7 states: `allowed`, `excluded`, `unknown`, `pending`, `unavailable` (negative cache TTL: 6h), `temp_failure` (exponential backoff cooldown), and `stale`.
- Precomputes `CompiledCountryRules` (`Set`-based O(1) lookup, including overlapping macro-regions such as `South Asia` when `India` is blocked). Preference updates recompute decisions immediately from L1 without re-fetching accounts.

### 3. Coordinated L3 Lookup Scheduler (`src/geo/lookup-scheduler.ts`)

- Runs in `src/background/service-worker.ts` across all open X tabs.
- Deduplicates queued and in-flight handles globally across tabs.
- Prioritizes near-viewport accounts (`viewport` > `batch`), bounds queue size (160), and cancels obsolete tab/route generations.
- Uses adaptive concurrency (1–3, starting at 2, dropping to 1 on any error or `429`), minimum dispatch pacing with jitter, exponential backoff with jitter on transient errors (capped at 2 retries before a cooldown), and strict `429` / `Retry-After` / `x-rate-limit-reset` compliance.

### 4. Smooth vs. Strict Modes

- **Smooth mode (default)**: Known excluded accounts are removed pre-render; known allowed and unknown accounts render normally so native scrolling/pagination never stalls. Unknown accounts resolve asynchronously in the background; newly confirmed exclusions are hidden safely in DOM via the O(1) `articlesByHandle` index and excluded pre-render in future responses.
- **Strict mode**: Unknown posts are withheld into an in-memory `Strict Candidate Buffer` (`MAX_STRICT_BUFFER = 120`) rather than rendered into X's DOM with invisible CSS gates. When an entire cold/blocked batch leaves 0 verified posts, any already-verified entries in the buffer are spliced in; if 0 verified entries exist, the `Bottom` cursor is temporarily held back to prevent uncontrolled pagination loops and an honest inline status pill is shown.

### 5. Slim DOM Companion & Diagnostics (`src/content/timeline-app.tsx`, `src/diagnostics/perf-diagnostics.ts`)

- Removes the global CSS country gate and pending-row collapsing entirely.
- Observes `{ childList: true, subtree: true, attributes: true, attributeFilter: ['aria-selected', 'href'] }` while ignoring engagement counter text/label/image churn.
- Uses `WeakMap` card state + `articlesByHandle` index to prevent duplicate evaluations, resets attributes immediately on recycled DOM nodes, and bounds DOM work to 20 cards per `requestAnimationFrame`.
- Optional **Developer Diagnostics Mode** (off by default) collects Performance API timings, long tasks, cache hit rate, lookup latency, and duplicate-avoidance metrics without logging cookies or auth tokens.

## Known Limitations & Remaining Risks

1. **Strict mode on cold feeds**: X's React client only inserts timeline items from GraphQL responses. If every author in an initial cold batch is unknown in Strict mode, holding back the `Bottom` cursor stops pagination loops until background lookups complete and the user triggers a timeline refresh (via the inline `"Refresh"` pill).
2. **Turning filtering off after pre-render removal**: Posts removed from GraphQL responses before React rendered them cannot be restored via CSS alone; toggling filtering off immediately restores DOM-hidden posts and offers a one-click `"Reload feed"` pill to fetch an unfiltered timeline.
3. **X GraphQL API changes & `AboutAccountQuery` rate limits**: X periodically rotates query IDs or imposes strict `429` limits on `AboutAccountQuery`. Query IDs are dynamically discovered from X's live requests/bundles with fallback constants, and `429` backoffs are strictly respected.
4. **Edge on Android**: Verified via mobile-sized (`390x844`) Chromium emulation with 4x CPU throttling and slow network; physical Android device testing was not available in this environment.
