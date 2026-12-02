# X Algorithm

**Your feed. Your rules.**

X Algorithm is a standalone Manifest V3 browser extension that filters the posts in X's own **For You** and **Following** timelines using a local recommendation engine. It does not build a second timeline. The main control is one **On/Off** switch; advanced settings are optional.

No backend, no subscription, no paid API, and no dependency on X Analytics, X Pulse, X Bond Score, or any other extension.

---

## How it works

1. An in-page bridge (`x-bridge.ts`) intercepts X's GraphQL `fetch` and `XMLHttpRequest` timeline responses and filters out confirmed excluded countries, blocked handles, and paid ads **before X renders them**, using a hydrated in-memory L1 country cache.
2. In **Smooth mode** (default), unknown authors pass cleanly without stalling native scrolling while a coordinated background scheduler resolves their `Account Based In` metadata and syncs updates (`L1`/`L2`) across all open X tabs. In **Strict mode**, unverified posts are withheld from rendering in a candidate buffer with pagination-loop protection.
3. A slim DOM companion (`timeline-app.tsx`) handles Smooth-mode newly resolved exclusions via targeted handle indexes, unsupported-schema fallbacks, AI-content/ragebait checks, and freeze/restore.
4. Turning the switch off restores DOM-hidden posts immediately and offers a one-click reload hint if posts were stripped pre-render.

The engine is the same local stack as before — semantic encoder, 11-category ragebait shield, country rules, adaptive learner — but the UI is deliberately small.

---

## Install

### Chrome / Microsoft Edge (desktop)

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Click **Load unpacked** and select `dist/` (or extract `x-algorithm-<version>-chrome-edge-desktop.zip`).
3. Sign in to X and open `https://x.com/home`.
4. Click the **X Algorithm** pill beside the For You / Following tabs. It starts **On** by default.

### Microsoft Edge on Android

Use `dist-edge-android/` (or `x-algorithm-<version>-edge-android.zip`). This variant removes the desktop-only `offscreen` permission and uses the bundled zero-download local engine. Edge Stable does not expose a "Load unpacked" UI, so sideloading requires a developer or enterprise channel; Android support is best-effort.

### Build from source

Requires Node.js 20+ (tested with Node 22).

```powershell
npm ci
npm run typecheck
npm test
npm run build
npm run package
```

- `npm run build` writes `dist/` and `dist-edge-android/`.
- `npm run package` writes ZIP archives to `release/`.
- After rebuilding, click **Reload** on the extension card in `chrome://extensions`. Keep the unpacked path unchanged so local data survives updates.

---

## Using it

- **Header pill** — `On` means filtering is active and shows how many posts are hidden; `Off` means X's feed is untouched. One click toggles.
- **Popup** — the whole extension in one window, organized into five sections: **Feed**, **Countries**, **Filters**, **Ranking**, and **More**. No separate panel or extra tab.
  - **Feed**: master On/Off, Freeze timeline, Bring back timeline before refresh, counts, and Re-rank now.
  - **Countries**: region blocks (one-click **South Asia**), searchable country blocks, and unknown-location policy.
  - **Filters**: ragebait shield, sensitivity, ad, giveaway, AI engagement spam, AI-generated content, repost, and reply toggles, and blocked accounts.
  - **Ranking**: presets and the main 0–100 sliders, plus passive learning strength.
  - **More**: performance mode, model choice, WebGPU, retention, prune/benchmark, and the before/after table.
- **Freeze / restore** — freezing snapshots the posts currently on screen. When X tries to auto-refresh with new posts, they are hidden rather than replacing your view; the restore button re-applies the snapshot and scroll position.
- **Dashboard (optional)** — topic weights, bipolar 0–100 sliders, country groups, ragebait categories, content filters, presets, shareable preset codes, adaptive learning, local model benchmarks, analytics, and retention controls.
- **AI-generated content** — enable **Likely AI-generated text and images** under **Filters** on desktop. X disclosure labels and explicit author disclosures work immediately. The first eligible text or photo downloads its model. Classification runs locally, and models use conservative thresholds. The text model targets longer English text. The image model evaluates photos. Video can be hidden when it carries an AI disclosure.
- **Ragebait collapse** — collapsed posts show a **Show post** button and the filter reason.

Defaults are intentionally mild: ads/promotional spam, suspected AI spam, giveaways, strict-excluded topics, blocked accounts/countries, and ragebait set to `hide` are removed; everything else stays.

---

## Architecture

| Module | File(s) | Responsibility |
|---|---|---|
| Pre-render network filter | `src/injected/x-bridge.ts`, `src/injected/timeline-transformer.ts` | Intercepts `fetch` & `XHR`, transforms GraphQL timeline payloads from L1 cache pre-render, handles Strict candidate buffer |
| Country metadata & scheduler | `src/geo/country-cache.ts`, `src/geo/lookup-scheduler.ts`, `src/geo/countries.ts` | L1/L2/L3 cache state machine, O(1) compiled rules, coordinated multi-tab adaptive lookup scheduler |
| DOM companion & bridge | `src/content/timeline-app.tsx`, `src/content/page-bridge.ts`, `src/content/timeline.css`, `src/content/native-ads.ts` | Fast `chrome.storage` L1 hydration, scoped observer, O(1) handle-indexed DOM updates, AI/ragebait/ad controls, On/Off pill |
| Diagnostics | `src/diagnostics/perf-diagnostics.ts` | Opt-in Performance API timings, long-task observer, cache & pagination telemetry |
| Candidate parser | `src/collector/graphql-parser.ts` | Normalizes X GraphQL payloads |
| Local database | `src/storage/db.ts` | IndexedDB stores (`XAlgorithmDB`) + compact `chrome.storage.local` L1 geo mirror |
| Semantic & AI engines | `src/ml/semantic-engine.ts`, `src/ml/local-encoder.ts`, `src/ml/topics-taxonomy.ts`, `src/ml/clustering.ts`, `src/ml/ai-content.ts` | 256-dim local embeddings, topics, custom interests, clusters, AI-content detection |
| Optional neural embeddings | `src/ml/ml.worker.ts`, `src/offscreen/offscreen.ts` | Transformers.js feature extraction, WebGPU → WASM fallback, lazy-loaded only when selected |
| Ragebait detection | `src/ml/ragebait-detector.ts` | 11 manipulation categories with satire/criticism preservation |
| Ranking & filters | `src/ranking/ranker.ts`, `src/filters/filter-engine.ts` | Explainable scoring, MMR diversity, explicit filters |
| Learner & analytics | `src/learning/adaptive-learner.ts`, `src/analytics/analytics-engine.ts` | Passive signals and real before/after metrics |
| Background | `src/background/service-worker.ts` | Message router, L1/L2 sync, coordinated L3 scheduler, background content/AI analysis, alarms, pruning |
| Popup & Dashboard | `src/popup/`, `src/dashboard/`, `src/ui/` | Smooth/Strict mode, diagnostics toggle, Countries, Filters, Ranking, Analytics |

---

## Privacy and performance
- Posts, embeddings, analyses, preferences, and feedback stay in browser IndexedDB (`XAlgorithmDB` v2).
- Network requests go only to the X endpoints the logged-in page already uses, plus optional model files from Hugging Face when you enable a neural feature. Posts and photos are analyzed on the device. The default engine downloads no models.
- No telemetry leaves the browser. Adaptive learning never performs automatic likes, follows, reposts, or replies.
- Pre-render filtering runs via a dedicated `MAIN`-world bridge (`x-bridge.js`, `62.79 kB` / `20.71 kB` gzipped) paired with a slim `ISOLATED`-world companion (`timeline-app.js`, `64.10 kB` / `21.58 kB` gzipped; `timeline-app.css`, `2.52 kB`). Transformers.js (`582.40 kB`) is lazy-loaded only for neural models.

---

## Verification and benchmarks

- `npm run typecheck` — clean (`0` errors).
- `npm test` — 10 files, 37 unit/regression tests passing.
- `npm run test:browser` — 9 Playwright Chromium E2E tests passing (warm pre-render, cold Smooth, Strict buffering/429, XHR/fallback/For You & Following, multi-tab/toggle, mobile 4x CPU, deep scroll L1→L2 & umbrella regions, native `AboutAccountQuery` isolation/reuse).
- `npm run test:stress` — 6 extended stress & benchmark suites passing (220 consecutive batches / 3,520 posts across 12,000+ L2 rows and SW restart: **0 leaked blocked posts**, **0 wasted lookups**, `avg 0.58 ms` transform; 50,500-row L2 bounded hydration & pruning; concurrent native `AboutAccountQuery` protection; persistent browser restart; Strict DOM fallback; disabled vs Smooth/Strict 60-batch comparison).
- Live Chrome verification on signed-in `x.com/home`: pre-render filtering active (`On · 55 hidden`, `avg 4.7 ms` live GraphQL transform) and native `AboutAccountQuery` (`x.com/elonmusk/about`) returned `HTTP 200` alongside background lookups.

---

## Known limitations

- X's private GraphQL API changes without notice. Query IDs are discovered from live requests with fallback constants; a future rotation may require an update.
- Filtering can only act on posts X actually renders in your signed-in sessions.
- "Account Based In" is often unavailable; a clear public profile location can be used as a fallback. The unknown-location policy applies when neither signal identifies a location.
- Edge on Android depends on browser distribution policy; WebGPU/WASM availability varies.
- Media-heavy feeds can use significant browser memory. Retention (14 days / 6000 posts by default) and pruning controls are in the dashboard.
- No license has been selected. Add your chosen license before public distribution.

---

## Project files

- `PRODUCT.md` — product definition and principles.
- `DESIGN.md` — design tokens and simplified control language.
- `src/`, `tests/`, `scripts/build.mjs`, `scripts/package.mjs`, and `RELEASE_NOTES.md`.
