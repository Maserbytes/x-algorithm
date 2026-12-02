# X Algorithm

**Your feed. Your rules.**

X Algorithm is a standalone Manifest V3 browser extension that filters the posts in X's own **For You** and **Following** timelines using a local recommendation engine. It does not build a second timeline. The main control is one **On/Off** switch; advanced settings are optional.

No backend, no subscription, no paid API, and no dependency on X Analytics, X Pulse, X Bond Score, or any other extension.

---

## How it works

1. A small content script watches the posts X already renders on `x.com/home`.
2. Visible posts are sent to the background service worker, which classifies topics, detects ragebait, resolves honest geographic metadata, applies your filters, and returns keep/hide decisions.
3. Posts that fail your rules are hidden in place. Your X feed, interactions, and layout otherwise stay exactly as they are.
4. Turning the switch off instantly restores every hidden post and pauses evaluation.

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
| In-place feed filter | `src/content/timeline-app.tsx`, `src/content/timeline.css` | Parses visible X cards, applies hide/show, owns the On/Off control. ~9.1 KB JS / 1.3 KB CSS. |
| X bridge | `src/injected/x-bridge.ts`, `src/content/page-bridge.ts` | Live GraphQL discovery, optional collection, geo lookups, RPC bridge, passive interaction observer |
| Candidate parser | `src/collector/graphql-parser.ts` | Normalizes X GraphQL payloads |
| Local database | `src/storage/db.ts` | IndexedDB stores for posts, analyses, embeddings, clusters, geo, feedback, prefs, telemetry |
| Semantic engine | `src/ml/semantic-engine.ts`, `src/ml/local-encoder.ts`, `src/ml/topics-taxonomy.ts`, `src/ml/clustering.ts` | 256-dim local embeddings, topics, custom interests, clusters |
| Optional neural embeddings | `src/ml/ml.worker.ts`, `src/offscreen/offscreen.ts` | Transformers.js feature extraction, WebGPU → WASM fallback, lazy-loaded only when selected |
| Ragebait detection | `src/ml/ragebait-detector.ts` | 11 manipulation categories with satire/criticism preservation |
| Geography | `src/geo/countries.ts` | 250 countries, explicit provenance, no fabricated nationality |
| Ranking & filters | `src/ranking/ranker.ts`, `src/filters/filter-engine.ts` | Explainable scoring, MMR diversity, explicit filters |
| Learner & analytics | `src/learning/adaptive-learner.ts`, `src/analytics/analytics-engine.ts` | Passive signals and real before/after metrics |
| Background | `src/background/service-worker.ts` | Message router, `xalg:evaluate_posts`, analysis, alarms, presets, pruning |
| Popup | `src/popup/` | All controls in one window: Feed, Countries, Filters, Ranking, More |
| Dashboard | `src/dashboard/` | Optional full analytics and advanced detail view |

---

## Privacy and performance

- Posts, embeddings, analyses, preferences, and feedback stay in browser IndexedDB.
- Network requests go only to the X endpoints the logged-in page already uses, plus optional model files from Hugging Face when you enable a neural feature. Posts and photos are analyzed on the device. The default engine downloads no models.
- No telemetry leaves the browser. Adaptive learning never performs automatic likes, follows, reposts, or replies.
- The page load path was reduced to a small DOM observer (9.12 KB JS / 1.31 KB CSS, ~3.5 KB / 0.6 KB gzipped) instead of a full second timeline renderer. Transformers.js (582 KB) is now lazy-loaded only for neural models.

---

## Verification and benchmarks

- `npm run typecheck` — clean.
- `npm test` — 6 files, 15 tests passing (including region-block regression).
- 500-post pipeline benchmark: analyze **246.1 ms** (0.492 ms/post), rank **63.3 ms**.
- Local model benchmark: `local-semantic-v1`, 256 dims, **0.9 ms / 4 posts** after warm-up; WASM SIMD available, WebGPU unavailable in the test environment.
- Live Chrome verification of v1.1.0: no Your Algorithm tab is injected, the On/Off pill appears beside the X tabs, visible posts are evaluated in place, unwanted posts are hidden with the count shown on the pill, and toggling Off restores the feed instantly. Typecheck, all tests, and both production builds pass.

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
