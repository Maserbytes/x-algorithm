# FeedSculpt

<img src="./assets/branding/feedsculpt.png" width="96" alt="FeedSculpt logo">

**Your feed. Your rules.**

FeedSculpt (formerly X Algorithm) is a standalone Manifest V3 browser extension that filters the posts in X's own **For You** and **Following** timelines using a local recommendation engine. It does not build a second timeline. The main control is one **On/Off** switch; advanced settings are optional.

**[Download FeedSculpt v1.3.0 Beta](https://github.com/Maserbytes/x-algorithm/releases/tag/v1.3.0)** · [Install](#install) · [Benchmarks](#verification-and-benchmarks)

- **Offline AI detection on desktop:** Sieve QUInt8 for images and ModernBERT Q8 for text are bundled and selected on fresh installs. No model downloads, API keys or cloud inference.
- **Country and ragebait filters:** choose countries or regions to block and decide how to handle unknown locations. Collapse or hide detected ragebait.
- **Personalized ranking and Blocked Posts:** tune topics and ranking weights, and review posts that the extension filtered with the available reasons.

No backend, subscriptions, or companion extensions are required. The GitHub beta is not a browser store listing.

## Screenshots

These are desktop beta screenshots from an isolated fixture profile, not a signed-in feed.

<img src="./docs/screenshots/offline-models.png" alt="Bundled Sieve and ModernBERT models available offline" width="300"> <img src="./docs/screenshots/ragebait-filters.png" alt="Ragebait and content filter controls" width="300">

<img src="./docs/screenshots/country-filters.png" alt="Country and region selection" width="300"> <img src="./docs/screenshots/personalized-ranking.png" alt="Personalized ranking preferences" width="300">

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

1. Download the desktop ZIP from the beta release and extract it.
2. Open the browser Extensions page, turn on **Developer mode**, and select **Load unpacked**. Choose the extracted folder containing the manifest.
3. Sign in to X, open your Home feed, and pin FeedSculpt from the toolbar. To use the neural detectors, turn on AI-generated content filtering and choose **Disclosures and strong model signals**.
4. **Upgrading an existing unpacked copy:** replace the files in the same folder and reload its existing extension card. Refresh open X tabs. Do not uninstall or move the folder if you want to keep the current extension identity, settings and locally stored models.

See [Chrome unpacked installation](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world) and [Edge desktop sideloading](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading).

### Microsoft Edge on Android

1. Download `feedsculpt-1.3.0-edge-android.zip` from the beta release. Use an Edge Android channel that exposes **Developer Options** (Microsoft's developer guide describes Canary or Beta).
2. In **Settings → About Microsoft Edge**, tap the build number five times, then open **Developer Options**.
3. If your version offers ZIP installation, select the original Android ZIP. If it only offers **Extension install by crx**, extract the ZIP on desktop and use **Pack extension** on the desktop Chrome/Edge Extensions page to create a genuine CRX. Transfer the CRX to Android and select it. Renaming a ZIP to `.crx` does not work. For upgrades of an existing packed install, reuse its signing key to retain the same extension ID; keep the key private.
4. Open X in Edge and enable FeedSculpt from the browser's Extensions menu. If your version provides neither local installer, this beta is not installable through that build's normal extensions menu.

See [Microsoft's Android developer guide](https://github.com/microsoft/amplifier-browser-bridge/blob/main/docs/ANDROID.md). The beta Android ZIP has no neural inference or bundled detector weights. Physical Android compatibility is not yet verified; neural inference is planned for a future update.

### Build from source

Verification uses Node.js 24. The browser suites use Playwright Chromium with an isolated fixture profile. They can run on a CI runner while a signed-in browser is in use.

```powershell
npm ci
npm run typecheck
npm test
$env:FEEDSCULPT_SIEVE_ONNX = "C:/path/to/sieve_w5810_uint8_dyn.onnx"
npm run build
npm run test:browser
npm run test:stress
npm run package
```

- `npm run build` writes `dist/` and `dist-edge-android/`.
- `npm run package` writes the desktop and Android ZIPs to `release/`. For source builds, set `FEEDSCULPT_SIEVE_ONNX` to the exact local artifact pinned in `models/sieve.json` (or place it in `.bundled-model-cache/sieve-q8/`). The build refuses a missing or mismatched file. This is a build-time requirement only; extension users do not download weights.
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
- **AI-generated content** — choose **Disclosures only** or **Disclosures and strong model signals**. Explicit X labels and author disclosures also cover video and GIFs. Desktop models check English text with at least 35 words and supported X photos. The included desktop detectors work without an install; change detectors in **More → AI models**. A missing detector pauses its neural checks without affecting disclosure and other filters. Short, unsupported, ambiguous, failed, and deferred checks leave posts visible. On the Edge Android build, explicit disclosures remain available.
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

ModernBERT Q8 (text) and Sieve QUInt8 (images) are included and selected on fresh desktop installations. Both run locally offline with no model download, import, or API key. Existing choices, models and caches are kept. TMR, Tamarillo, and the original Sieve FP16 upgrade are optional in **Advanced models**. See [Sieve licensing and attribution](SIEVE-LICENSING.md). The Android package omits neural inference and model weights for now.

**More → Appearance** is independent of filtering. System follows your device; Light and Dark override it without a restart.

## Privacy and performance
- Posts, embeddings, analyses, and feedback stay in browser IndexedDB (`XAlgorithmDB` v3). Preferences remain in extension-local storage.
- Network requests go only to the X endpoints the logged-in page already uses, plus optional model files from Hugging Face when you select Install (or separately enable a downloadable ranking model). Posts and photos are analyzed on the device. The default engine downloads no models.
- No telemetry leaves the browser. Adaptive learning never performs automatic likes, follows, reposts, or replies.
- The network bridge handles country rules and recognized paid placements synchronously. The DOM companion schedules content checks after rendering. The offscreen worker loads one neural model at a time. The persisted score cache can serve previously checked content after an offline restart.

---

## Verification and benchmarks

| Detector | Generated samples detected | Human samples flagged | Evaluation scope |
| --- | ---: | ---: | --- |
| Sieve QUInt8 images | 93/120 (77.5%) | 0/120 | Saved 240-image native score export, threshold 0.95 |
| ModernBERT Q8 text | 91/138 (65.9%) | 2/204 (1.0%) | Saved English held-out rows, 35+ words, threshold 0.95 |

Zero false positives in a small sample does **not** imply a zero false-positive rate. These are sample-specific measurements, not live X accuracy. On one 4 GB Windows laptop, Sieve took 2.37 s median per warm image using the shipped single-thread WASM path in an isolated Chrome worker. ModernBERT took 271 ms median across five short probes in a separate one-thread Node WASM test. Neither timing includes full feed latency, and they are not directly comparable.

See [Sieve validation](SIEVE-ADAPTIVE-VALIDATION.md), [ModernBERT validation](MODERNBERT-VALIDATION.md), and [upstream Sieve and Community Forensics attribution](SIEVE-LICENSING.md). ModernBERT comes from [Tamarillo's ModernBERT detector](https://huggingface.co/Tamarillo/ai-text-forensics-guard-tiny-en/tree/8d8113c4f95f37bc90dbfffab564bba2fc1ed5d4); pinned revisions and hashes are in [models/](models/). Both desktop bundles carry their relevant notices.

- `npm run test:model-manager` checks a clean packaged profile, appearance settings, and the model manager layout. Add `-- --download` for live pinned downloads and offline text inference, or `-- --android` to check the Android package.
- `npm run test:models` exercises the packaged desktop WASM classifiers with pinned, sourced text samples and public X photos. It requires Chromium and network access for the initial model downloads.
- `npm run bench:content -- --baseline <checkout-of-8b208c0> --isarcasm` compares the JavaScript classifiers on synthetic scenarios and uses the pinned SemEval sets to measure sarcasm and satire preservation. The measurements and their limits are in the release notes.

---

## Known limitations

- The neural detectors are probabilistic. They can miss AI-generated content or flag human work. Text inference is limited to eligible English posts of at least 35 words; image inference checks supported photo inputs, not video or animated GIF frames.
- On low-memory devices, model startup or a busy feed can delay results. Intermittent scrolling flicker was not ruled out in live testing.
- Android neural inference is planned for a later update. Desktop WASM verification does not establish physical Android compatibility.

- X's private GraphQL API changes without notice. Query IDs are discovered from live requests with fallback constants; a future rotation may require an update.
- Coverage is limited to posts and metadata available through the supported X feed responses or the page.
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
