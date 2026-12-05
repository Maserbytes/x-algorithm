# FeedSculpt

<img src="./public/icons/icon128.png" width="96" alt="FeedSculpt logo">

**Your feed. Your rules.**

FeedSculpt (formerly X Algorithm) is a standalone Manifest V3 browser extension that filters the posts in X's own **For You** and **Following** timelines using a local recommendation engine. It does not build a second timeline. The main control is one **On/Off** switch; advanced settings are optional.

No backend, no subscription, no paid API, and no dependency on X Analytics, X Pulse, X Bond Score, or any other extension.

---

## How it works

1. An in-page bridge (`x-bridge.ts`) intercepts X's GraphQL `fetch` and `XMLHttpRequest` timeline responses and filters out confirmed excluded countries, blocked handles, and paid ads **before X renders them**, using a hydrated in-memory L1 country cache.
2. In **Smooth mode** (default), unknown authors pass cleanly without stalling native scrolling while a coordinated background scheduler resolves their `Account Based In` metadata and syncs updates (`L1`/`L2`) across all open X tabs. In **Strict mode**, unverified posts are withheld from rendering in a candidate buffer with pagination-loop protection.
3. A slim DOM companion (`timeline-app.tsx`) handles Smooth-mode newly resolved exclusions via targeted handle indexes, unsupported-schema fallbacks, and AI-content/ragebait checks.
4. Turning the switch off restores DOM-hidden posts immediately and offers a one-click reload hint if posts were stripped pre-render.

The engine is the same local stack as before — semantic encoder, 11-category ragebait shield, country rules, adaptive learner — but the UI is deliberately small.

---

## Install

### Chrome / Microsoft Edge (desktop)

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Click **Load unpacked** and select `dist/` (or extract `feedsculpt-<version>-chrome-edge-desktop.zip`).
3. Sign in to X and open `https://x.com/home`.
4. Open the extension from the browser toolbar. **Filter my feed** starts on by default.

### Microsoft Edge on Android

Use `dist-edge-android/` (or `feedsculpt-<version>-edge-android.zip`). This variant removes the desktop-only `offscreen` permission and uses the bundled zero-download local engine. Edge Stable does not expose a "Load unpacked" UI, so sideloading requires a developer or enterprise channel; Android support is best-effort.

### Build from source

Verification uses Node.js 24. The browser suites use Playwright Chromium with an isolated fixture profile. They can run on a CI runner while a signed-in browser is in use.

```powershell
npm ci
npm run typecheck
npm test
npm run build
npm run test:browser
npm run test:stress
npm run package
```

- `npm run build` writes `dist/` and `dist-edge-android/`.
- `npm run package` writes ZIP archives to `release/`.
- After rebuilding, click **Reload** on the extension card in `chrome://extensions`. If upgrading from X Algorithm, update the existing unpacked folder in place rather than installing a second copy. Keeping that folder preserves your settings, models, and cached data. Refresh open X tabs after the update.

---

## Using it

- **Popup** — the whole extension in one window, organized into six sections: **Feed**, **Countries**, **Filters**, **Blocked**, **Ranking**, and **More**.
  - **Feed**: main filtering toggle, country-check status, analyzed/kept/hidden counts, and Re-rank now.
  - **Countries**: region blocks (one-click **South Asia**), searchable country blocks, and unknown-location policy.
  - **Filters**: ragebait shield, sensitivity, ad, giveaway, AI engagement spam, AI-generated content, repost, and reply toggles, and blocked accounts.
  - **Blocked**: review recent AI and country-filter decisions.
  - **Ranking**: presets and the main 0–100 sliders, plus passive learning strength.
  - **More**: performance mode, model choice, WebGPU, retention, prune/benchmark, and the before/after table.
- **Dashboard (optional)** — topic weights, bipolar 0–100 sliders, country groups, ragebait categories, content filters, presets, shareable preset codes, adaptive learning, local model benchmarks, analytics, and retention controls.
- **Ads and promotions** — **Paid ads on X** removes recognized placements before rendering. You can independently hide disclosed paid partnerships, affiliate marketing, and promotional spam. Prior settings carry forward to those controls until you set them individually.
- **AI-generated content** — choose **Disclosures only** or **Disclosures and strong model signals**. Explicit X labels and author disclosures also cover video and GIFs. Desktop models check English text with at least 35 words and supported X photos. Install either text detector and your choice of image detector in **More → AI models**. A missing detector pauses its neural checks without affecting disclosure and other filters. Short, unsupported, ambiguous, failed, and deferred checks leave posts visible. On the Edge Android build, explicit disclosures remain available.
- **Ragebait** — use the Conservative, Balanced, or Aggressive sensitivity shortcut, or set each category’s action in the dashboard. Collapse adds a **Show post** control and gives the reason. Hide suppresses the post in place. Reduced ranking applies to the local ranking preview.
- **Review recent filter decisions** — restore a post, confirm the decision, or ask to see fewer closely related ragebait posts. Each correction can be undone. The review controls apply to AI and ragebait decisions.

The default configuration filters paid ads, selected promotions, suspected engagement spam, and giveaways. Country, account, and topic exclusions are controlled by the user. The AI-generated content toggle is off initially.

---

## Architecture

| Module | File(s) | Responsibility |
|---|---|---|
| Pre-render network filter | `src/injected/x-bridge.ts`, `src/injected/timeline-transformer.ts` | Intercepts `fetch` & `XHR`, transforms GraphQL timeline payloads from L1 cache pre-render, handles Strict candidate buffer |
| Country metadata & scheduler | `src/geo/country-cache.ts`, `src/geo/lookup-scheduler.ts`, `src/geo/countries.ts` | L1/L2/L3 cache state machine, O(1) compiled rules, coordinated multi-tab adaptive lookup scheduler |
| DOM companion & bridge | `src/content/timeline-app.tsx`, `src/content/page-bridge.ts`, `src/content/timeline.css`, `src/content/native-ads.ts` | Fast `chrome.storage` L1 hydration, scoped observer, O(1) handle-indexed DOM updates, AI/ragebait/ad controls |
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

## Local AI model manager

Open **More → AI models** to install, switch, or remove optional detectors. Each manual installation includes its pinned model, configuration and any required tokenizer. Files are downloaded from the model publisher and verified locally. A completed file can be reused on retry. Downloads do not transmit posts or photos for inference. Imported models and compatible existing caches are reused.

ModernBERT Q8 is included in the desktop extension and selected on a fresh install. It runs without a separate download. It is recommended for text based on fewer false positives and faster inference in [the saved validation](MODERNBERT-VALIDATION.md). TMR remains an alternative and existing detector selections are not changed. Direct downloads for derived Sieve QUInt8 are not provided, pending explicit redistribution clearance for the exact weights and upstream lineage. Advanced models retains offline import and links to the original Sieve FP16 release. Existing Sieve installations continue to work. Neural inference on the Android package still depends on browser support; the availability of downloads does not imply Android neural inference support, and the Android package omits the bundled weight.

**More → Appearance** is independent of filtering. System follows your device; Light and Dark override it without a restart.

## Privacy and performance
- Posts, embeddings, analyses, and feedback stay in browser IndexedDB (`XAlgorithmDB` v3). Preferences remain in extension-local storage.
- Network requests go only to the X endpoints the logged-in page already uses, plus optional model files from Hugging Face when you select Install (or separately enable a downloadable ranking model). Posts and photos are analyzed on the device. The default engine downloads no models.
- No telemetry leaves the browser. Adaptive learning never performs automatic likes, follows, reposts, or replies.
- The network bridge handles country rules and recognized paid placements synchronously. The DOM companion schedules content checks after rendering. The offscreen worker loads one neural model at a time. The persisted score cache can serve previously checked content after an offline restart.

---

## Verification and benchmarks

- `npm run test:model-manager` checks a clean packaged profile, appearance settings, and the model manager layout. Add `-- --download` for live pinned downloads and offline text inference, or `-- --android` to check the Android package.
- `npm run test:models` exercises the packaged desktop WASM classifiers with pinned, sourced text samples and public X photos. It requires Chromium and network access for the initial model downloads.
- `npm run bench:content -- --baseline <checkout-of-8b208c0> --isarcasm` compares the JavaScript classifiers on synthetic scenarios and uses the pinned SemEval sets to measure sarcasm and satire preservation. The measurements and their limits are in the release notes.

---

## Known limitations

- X's private GraphQL API changes without notice. Query IDs are discovered from live requests with fallback constants; a future rotation may require an update.
- Filtering can only act on posts X actually renders in your signed-in sessions.
- "Account Based In" is often unavailable; a clear public profile location can be used as a fallback. The unknown-location policy applies when neither signal identifies a location.
- Edge on Android depends on browser distribution policy; WebGPU/WASM availability varies.
- AI classifier scores are model signals. Video and animated GIF checks use explicit disclosures. The extension has no general watermark verifier or signed-provenance verifier. Ragebait context beyond the rendered post and already collected metadata can be missing, and the bundled ragebait patterns are primarily English.
- Media-heavy feeds can use significant browser memory. Retention (14 days / 6000 posts by default) and pruning controls are in the dashboard.
- No license has been selected. Add your chosen license before public distribution.

---

## Project files

- `PRODUCT.md` — product definition and principles.
- `DESIGN.md` — design tokens and simplified control language.
- `src/`, `tests/`, `scripts/build.mjs`, `scripts/package.mjs`, and `RELEASE_NOTES.md`.
