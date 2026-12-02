# Release notes

## 1.3.0 — 2026-12-02

Complete timeline filtering architecture rebuild: genuine pre-render network filtering, multi-level L1/L2/L3 country metadata cache, coordinated cross-tab lookup scheduler, and slim DOM companion layer.

- **Pre-render GraphQL filtering (`src/injected/x-bridge.ts`, `src/injected/timeline-transformer.ts`)**: Intercepts both `window.fetch` and `XMLHttpRequest` timeline payloads (`HomeTimeline`, `HomeLatestTimeline`, `SearchTimeline`, `ListLatestTweetsTimeline`, `Bookmarks`, `ExplorePage`, `GenericTimelineById`, `TweetDetail`), removing confirmed excluded countries, ads, and blocked handles synchronously from L1 cache before X's React virtualizer renders them. Correctly handles `TimelineTimelineModule`, reposts, quoted posts, `TimelinePinEntry`, `TimelineReplaceEntry`, `TimelineAddToModule`, and pagination cursors, with safe passthrough fallback on unsupported payloads.
- **L1/L2/L3 Country Metadata Engine (`src/geo/country-cache.ts`, `src/storage/db.ts`, `src/geo/countries.ts`)**: Bounded 10,000-entry L1 cache paired with a compact 8,000-tuple `chrome.storage.local` mirror and `DB_VERSION = 2` IndexedDB store (`updatedAt` index). Cold L1 hydration uses bounded `IDBIndex.getAll` bulk reads prioritizing excluded countries/regions without full `.getAll()` scans (50,500-row L2 test hydrated 1,201 entries in `218 ms` with zero pre-render leaks vs. leaking on `95d022c`), plus capacity pruning (`pruneGeoMetadata` above 50,000 rows), inline `about_profile` reuse with synchronous `l1_inline_delta` propagation, Unicode diacritic/alias normalization (`Viet Nam`, `Türkiye`, `Côte d'Ivoire`, `Czechia`, `Eswatini`, `Cabo Verde`, etc.), and honest broad-region overlap classification.
- **Intelligent Coordinated Scheduler & Native Protection (`src/geo/lookup-scheduler.ts`, `src/background/service-worker.ts`)**: Deduplicates across posts/accounts/tabs/sessions, prioritizes viewport and repeating authors with anti-starvation aging, skips deterministically excluded posts (`evaluateDeterministicContentRules`), enforces conservative rolling budgets (`10 / 60s`, `45 / 15m`) persisted immediately across SW/browser restarts, guards `beforeunload` vs new-page races via `sessionEpoch`, pauses while native `AboutAccountQuery` calls are outstanding (`beginNativeRequest` / `endNativeRequest`), adaptively throttles (`degradeLevel`) after geo `429`s, and isolates unrelated endpoint `429`s.
- **Smooth & Strict Filtering Modes**: Adds explicit **Smooth** (default: zero stalls on unknowns, async background verification) and **Strict** (withholds unverified posts in a Strict Candidate Buffer and DOM fallback, pausing empty `Bottom` cursors without failing open) modes in Popup and Dashboard.
- **Slim DOM Companion, Adaptive Pacing & Diagnostics (`src/content/timeline-app.tsx`, `src/diagnostics/perf-diagnostics.ts`)**: Removes the global CSS country gate and pending-row collapsing, scopes DOM observation to ignore engagement counter/image/label churn, eliminates duplicate evaluations via `WeakMap` and `articlesByHandle`, skips country queuing on deterministically excluded posts, applies hysteresis-based adaptive frame workload management under DOM stress, provides a safe reload prompt when toggling off after pre-render filtering, and adds opt-in Developer Diagnostics.
- **Verification**: Typecheck (`tsc --noEmit`), 37 unit tests across 10 Vitest files, 9 Playwright browser E2E scenarios (mocked X harness + XHR/fetch + mobile 4x CPU + multi-tab + native `AboutAccountQuery`), and 6 extended stress & benchmark suites (220 consecutive batches / 3,520 posts across 12,000+ L2 rows with SW restart: **0 leaked blocked posts**, **0 wasted lookups**, `avg 0.58 ms` transform latency; 50,500-row DB scaling; concurrent native preemption; persistent browser restart) plus live Chrome DevTools inspection on `x.com/home` (`On · 55 hidden`, `avg 4.7 ms` transform, live `AboutAccountQuery` `HTTP 200` on `x.com/elonmusk/about`).

## 1.2.4

- Require country or region clearance by default when location blocks are active. Check quoted and reposting accounts when X identifies them.
- Block paid placements using X's ad markers, promoted post metadata, and disclosure labels.
- Reduce work while scrolling by skipping semantic analysis for posts awaiting location or already blocked, combining storage reads and writes, and running ranking previews after settings settle.
- Fix Match Any filtering, wire configured sources into the manual Re-rank action, and connect native interactions to local learning.


## 1.2.1

- Apply updated settings to posts already visible on X. Drain every batch and keep decisions attached to the right card when X reuses feed elements.
- Resolve country and region blocks from X's Account Based In metadata or a clear public profile location. Pace lookups in the feed tab and refresh matching cards when metadata arrives.
- Add a desktop AI-content filter with independent local text and photo models and support for X's Made with AI label.
- Package the ONNX Runtime browser assets locally and restore the reveal control for collapsed ragebait.

## 1.2.0 — 2026-11-30

Country blocks that actually work on the visible feed, all controls in the extension popup, and feed freezing.

- **Country/region blocking fix**: posts parsed from the visible X feed now get their author's `Account Based In` metadata looked up on demand, cached against an `@handle` alias, and re-evaluated. Blocking India (or any country) now hides those posts instead of leaving them because the location was unknown.
- **South Asia block**: added whole-region blocking. The popup's Countries section includes all macro regions, with South Asia (India, Pakistan, Bangladesh, Sri Lanka, Nepal, Bhutan, Maldives, Afghanistan) available as one switch. Region blocks take precedence over individual country preferences.
- **Everything in the popup**: the extension window itself now has five sections — Feed, Countries, Filters, Ranking, More — instead of a separate page or side panel. Removed the experimental side panel and its `sidePanel` permission entirely.
- **Stop auto-refresh / restore**: freezing snapshots the current timeline posts and scroll position. New posts X tries to insert are hidden instead of replacing your view; **Bring back timeline before refresh** re-applies that snapshot.
- **15 tests** now pass, including a regression test for region blocking.

## 1.1.0 — 2026-11-30

Simplified, faster in-place filtering.

- **Removed the separate Your Algorithm timeline.** X Algorithm now filters posts directly in X's For You and Following feeds. Hidden posts are removed in place; turning the switch off restores them instantly.
- **One control instead of many.** A single On/Off pill sits beside the X tabs, and the popup is now a single power switch. Advanced settings remain available through an optional link.
- **Faster load.** The content script shrank from 71.8 KB JS / 16.9 KB CSS to 9.1 KB JS / 1.3 KB CSS (3.5 KB / 0.6 KB gzipped). Prefs are read through a new lightweight `xalg:get_prefs` message instead of ranking the entire pool on page load. Toggling On/Off no longer triggers re-analysis.
- Transformers.js is lazy-loaded only when a neural model is selected, and WebGPU is no longer probed for the bundled local engine.
- Preset switching, geographic metadata, ragebait detection, analytics, and the dashboard are unchanged but optional.

## 1.0.0 — 2026-11-30

First standalone release of **X Algorithm — Your feed. Your rules.**

### Highlights

- Independent **Your Algorithm** tab injected into `x.com/home` beside For You and Following, with native-looking infinite scroll, media, reply/repost/like/bookmark actions, and SPA compatibility.
- Multi-source local candidate pool: For You, Following, natural-language interest searches, selected accounts, recommended posts, and passively observed native activity. Query IDs and feature switches are discovered from X's live requests with a fallback baseline.
- Local classification stack: deterministic 256-dimensional semantic encoder, topic taxonomy, emerging-cluster discovery, multilingual features, and an 11-category ragebait detector that preserves satire and criticism.
- Optional Transformers.js embeddings in a Web Worker, WebGPU with WASM SIMD fallback; bundled local engine requires zero downloads and is the Android-safe default.
- Explainable scoring: every post shows a score and a signal-contribution breakdown; users can correct classifications and give explicit show-more/show-less feedback.
- Honest geographic metadata for 250 countries with explicit provenance and no fabricated nationality.
- Adaptive learner with passive observation only; explicit 0–100 controls, strict exclusions, and account overrides take precedence.
- Full configuration/analytics dashboard with real before/after feed composition, preset activation/duplication, shareable preset codes, local benchmark, retention and pruning controls.
- Manifest V3 builds for Chrome/Edge desktop and an Edge-on-Android variant without the `offscreen` permission.
- No backend, no paid APIs, no required cloud AI service, and no dependency on any other extension.

### Verified in this release

- TypeScript typecheck clean; 14 tests across 6 suites passing.
- 500-post benchmark: analyze 246.1 ms (0.492 ms/post), rank 63.3 ms.
- Live local benchmark: 0.9 ms / 4 posts (0.23 ms/post after warm-up), 256 dimensions, local-js backend, no runtime errors.
- Live Chrome test with a signed-in X account: extension loaded with no manifest or runtime errors; 443 posts collected, 239 ranked, 204 filtered, 204 known-location accounts; collection, re-ranking, preset switching, explainability, like/unlike, infinite scroll, drawer, dashboard and benchmark all worked on real X data.

### Known issues and limitations

- X's private GraphQL API can rotate query IDs or required feature flags; collection may need an update after a future X change.
- Some X accounts do not expose "Account Based In" metadata; those accounts remain `unknown` rather than being inferred from a bio alone.
- Edge on Android cannot be installed through the normal stable browser UI; use a developer/enterprise channel and expect the bundled local engine path.
- Media-heavy timelines can raise browser memory usage; reduce retention or prune stored posts from the dashboard if needed.
- No license has been selected for public distribution.

### Upgrade notes

- First release; no migration from prior versions.
- Keep the unpacked install directory unchanged when updating so the extension ID and IndexedDB data remain stable. Use **Reload** on `chrome://extensions` after replacing files.
