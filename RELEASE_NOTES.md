# FeedSculpt release notes

## FeedSculpt rebrand - 2026-12-05

X Algorithm is now **FeedSculpt**. The tagline, icon, theme, installed identity, and local data are unchanged. New packages start with `feedsculpt-`; the repository name stays the same. Older entries below retain their historical names.

## Content filtering update — 2026-12-03

### Behavior and compatibility

- Fixed the timeline gate that skipped organic promotion checks when the legacy ad option was the only active content filter. A regression fixture reproduced the bypass on starting commit `8b208c0`. Paid X placements remain synchronous in fetch and XHR. The transformer now also handles paid markers on entry wrappers, items without author metadata, replacement modules, and module insertions.
- Added independent paid-partnership, affiliate, and promotional-spam controls. Legacy organic categories inherit the previous toggle until set. Disclosures, links that earn commission, and aggressive offers have distinct reasons.
- Ragebait uses author-only text for its lexical features. A contextual signal must precede automatic hiding. Replies, relationships, repetition, attributed quotations, and explicit prompts affect the decision. Ambiguous matches can collapse at higher sensitivity when the category allows it. The native timeline keeps its order. Reduced ranking applies in the ranking preview.
- AI checks report disclosures separately from strong model signals. Desktop inference keeps one pipeline resident, limits pending jobs, and saves up to 2,000 raw scores. Short or unsupported text, uncertain results, failed downloads, and overdue jobs leave posts visible. The Edge Android package uses disclosure-based AI filtering.
- AI and ragebait review supports restoring a post, confirming the classification, undoing a correction, and asking to see fewer close ragebait matches. Corrections work across tabs and service-worker restarts. Country and account exclusions retain priority.

### Classification measurements

The diagnostic suite has 72 scenario-written ragebait examples, 26 organic-ad examples, and 14 AI disclosure examples. The ragebait metrics below use 30 positive and 35 negative cases. Seven ambiguous cases have no binary label. The results measure these fixtures and do not estimate general X accuracy.

| Auto-hide profile | Baseline TP/FP/TN/FN | Updated TP/FP/TN/FN | Baseline → updated F1 |
| --- | --- | --- | --- |
| Conservative | 1 / 0 / 35 / 29 | 14 / 0 / 35 / 16 | 0.065 → 0.636 |
| Balanced | 2 / 2 / 33 / 28 | 16 / 0 / 35 / 14 | 0.118 → 0.696 |
| Aggressive | 4 / 6 / 29 / 26 | 16 / 0 / 35 / 14 | 0.200 → 0.696 |

Balanced precision and recall move from 50.0% and 6.7% to 100% and 53.3% on this fixture. The earlier rule hid a benign “Unpopular opinion” about exercise and a report quoting an inflammatory politician. The updated auto-hide profile leaves both visible, along with the seven ambiguous cases. False negatives include unsupported-language bait and harassment that avoids familiar direct-address or taunt patterns. The benchmark emits group statistics and individual case IDs for both hide and collapse.

For organic promotions, the previous semantic rule recognized 3 of 10 disclosed or spam cases and flagged 8 of 16 benign cases. The new rule recognized 10 of 10 and flagged 0 of 16. Examples include preserving a shop recommendation, a product launch, and criticism of `#ad` disclosure rules. AI disclosure rules identified 3 of 3 explicit claims and flagged 0 of 11 discussion, editing, or other nondisclosure examples. The baseline scored 2 of 3 and flagged 2 nondisclosures.

The pinned iSarcasmEval test sets provided 200 author-labeled English sarcastic examples, 200 Arabic sarcastic examples, and 49 expert-labeled English satire examples. Both versions preserved all of those labeled subsets in all three hide profiles. The English task sets overlap. These labels measure sarcasm and satire rather than ragebait intent. No independently labeled ragebait corpus of 1,000 examples was established. [SemEval task paper](https://aclanthology.org/2022.semeval-1.111/) · [Pinned test source and license](https://github.com/iabufarha/iSarcasmEval/tree/dfc708b53bde1bb571abfb5692f63231c2232195)

The packaged WASM text model flagged 9 of 16 generated passages and 0 of 24 human passages at 0.98. Six passages fell into the ambiguous band, including two generated passages. Four Claude Opus 5 samples and two Qwen samples were among the misses. This sample includes academic, encyclopedic, and literary passages. It does not cover paraphrased or mixed authorship in production. The image smoke test evaluated four human-created inputs (a portrait, Earth photograph, spacecraft photograph, and diagram) at 0.96. Three had no detected evidence, and the Earth photograph was ambiguous. A missing photo failed independently. There is no image recall estimate from this sample. [TextSight corpus and terms](https://huggingface.co/datasets/textsightai/ai-text-detection-benchmark-2026/tree/423b1768f0827675295fd6dc3cd255ad2f411183) · [NASA portrait](https://commons.wikimedia.org/wiki/File:John_Glenn_at_the_Cape_in_1962.jpg) · [NASA horizon](https://commons.wikimedia.org/wiki/File:Earth_horizon_photo_by_Carpenter_on-board_Aurora_7.jpg) · [Webb image credits](https://commons.wikimedia.org/wiki/File:James_Webb_Space_Telescope_primary_mirror_captured_by_it_from_Lagrange_2_point.jpg) · [NASA diagram](https://commons.wikimedia.org/wiki/File:NASA-UltimaThule-Formation-Diagram-20190318.jpg)

### Research and model selection

- Bouncer independently runs contextual, text, and image detectors, tracks skipped and failed detector states, prioritizes posts near the viewport, and replays cached results. Contextual desktop classification can use a local generative model with structured category prompts. Its standard AI detectors call Imbue services, with a separate native iOS text path. X Algorithm’s earlier implementation used independent local classifiers but lacked a shared resource limit, durable score cache, and explicit handling of partial results. This update implements those architectural ideas locally. Bouncer is AGPL-3.0 and no code was incorporated. No comparable Bouncer accuracy result was measured. [Inspected Bouncer revision](https://github.com/imbue-ai/bouncer/tree/3f2524eef3c66d2db27e9e609fec5dc41d6bbecc)
- Retained the existing pinned MIT TMR q8 text model (125,855,418 bytes) and Apache-2.0 Tamarillo image FP32 model (88,527,361 bytes). Existing thresholds and the 35-word minimum stay in place. The published image card reports sensitivity to X-like recompression. Evaluation here used the small X variant. Larger variants and video-frame inference need validated positive and negative test sets before adding bandwidth or CPU cost. [Pinned TMR model](https://huggingface.co/onnx-community/tmr-ai-text-detector-ONNX/tree/b9aa251e5bcda7e429fcc936767d921435945b60) · [Pinned Tamarillo model](https://huggingface.co/Tamarillo/ai-image-forensics-guard-tiny/tree/9f10e7139ec3d3a1a408ca1fd66b9a24e9600f9c)
- The existing BGE Micro option produces sentence embeddings. Generic sentiment, toxicity, and sarcasm models target different labels from intentional engagement bait. No candidate neural model was run on the contextual fixture, so the release uses the lightweight rules for the contextual stage. [BGE Micro model card](https://huggingface.co/SmartComponents/bge-micro-v2)
- C2PA verification requires a signed manifest and validation against the media and issuer. Provider watermarks such as SynthID cover supported model families. Missing credentials or a missing watermark give no basis for identifying authorship. The extension does not submit user media to verification services. Videos and GIFs are handled only through disclosures. [C2PA Content Credentials specification](https://spec.c2pa.org/specifications/specifications/2.5/specs/ContentCredentials.html) · [Google SynthID scope](https://support.google.com/gemini/answer/16722517?hl=en)

### Performance and verification

In the final runner, the text model took approximately 3.41 s to load. Batches of eight uncached text checks took 4.21–7.98 s of cumulative inference. The image model took approximately 1.80 s to load, with 2.05 s spent on four scored images and one failed request. After a full browser restart, four cached text outcomes returned without model loading or inference. The worker serializes model work and terminates when idle. Model process memory and inference on physical Android were not measured.

The sequential 220-batch runs used the same Windows runner and processed 3,520 posts per version.

| Measurement | Baseline | Updated |
| --- | ---: | ---: |
| Network transform average / p95 / maximum | 0.18 / 0.30 / 1.00 ms | 0.17 / 0.30 / 0.40 ms |
| Fixture timeline median / p95 / maximum | 3.5 / 159.5 / 269.0 ms | 3.7 / 142.1 / 255.8 ms |
| Recorded long tasks | 0 | 0 |
| Page JavaScript heap change | −20.33 MB | +23.96 MB |
| Blocked-country posts reaching the renderer | 0 | 0 |
| AboutAccountQuery calls | 4 | 3 |

The page heap is a before-and-after sample affected by garbage collection. The test does not establish steady-state memory or model memory. [Verification run](https://github.com/Maserbytes/x-algorithm/actions/runs/47108771131)

The new regressions cover ad-only preferences, paid replacement and insertion modules, disclosure coverage, combined content and country filtering, and reversible corrections. The model suite exercises real WASM inference, a failed media request, a blocked cold download, cancellation, and persisted results after service-worker and browser restart. The existing clustering fixture uses fixed relative timestamps for a reproducible input order. The geographic performance test uses warmup and median samples with its existing throughput assertions.

Authenticated Chrome DevTools confirmed that the updated build hydrated its country cache, reported 46 total pre-render removals during the live check, and performed both text and image inference with the existing preferences. The live removal total includes all enabled hard filters. The Chromium mobile stress fixture uses 4× CPU throttling. A physical Android device was unavailable.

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
