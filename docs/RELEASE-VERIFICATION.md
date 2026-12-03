# X Algorithm release verification

The working branch produces a preview for verification. Do not merge it or publish a release until the owner approves and the relevant gates below are satisfied.

## Automated cloud gates

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run bench:content
npm run package
npm run test:browser
npm run test:stress
npm run test:models
```

Packaging first checks both unpacked builds: expected X-only host permissions, correct offscreen permission for desktop versus Android, script CSP, required files, identical desktop/Android timeline assets, and absence of packaged model weights. An intact ZIP or artifact check does not prove an extension installs in a browser.

The cloud runner has passed typecheck, unit/integration tests, package contract, both builds and packages, the content benchmark, offline GraphQL burst, and labeled Node/WASM model comparisons. Its browser process was denied a required local socket, so browser E2E, browser stress and browser model suite are not signed off. The separate cloud browser's X origin approval was denied before sign-in. Do not work around either restriction. Re-run Chromium fixture suites in an authorized cloud browser runner when it is available; do not move automation to the owner's PC.

## Authenticated live verification only

Use the owner's Windows computer only for approved authenticated X tests. Build and package elsewhere. Do not remove or overwrite the current extension, clear X browser data, change permissions or sign into accounts without approval. Do not run both extension versions on the same feed together. Re-enable the existing build after the test if the owner wants the prior setup. Record only aggregate timings and non-sensitive behavior; do not store cookies, DMs, usernames or screenshots unrelated to the checks.

1. **Control:** check native smoothness with the extension disabled, then with the previous and preview builds separately in the same browser under similar settings. Avoid broad conclusions from a single scroll. Record browser/OS, enabled filters, asset-cache state, time to first visible content, long stalls and CPU/memory where available.
2. **Country correctness:** exercise a known excluded country, South Asia including Sri Lanka, a quote/repost referencing an excluded account, and an unverified account. Watch deep scrolling and recycled cards in Smooth and Strict. Smooth may show unknown accounts until resolution; Strict must withhold unknowns subject to the expected boundary. Known excluded posts must not render once identity and location are available. Verify native X location lookup still works and avoid repeated/rate-limited requests.
3. **Combined filters:** check country + native ads + ragebait + AI simultaneously. A late AI result, feedback restore, or preference toggle must not reveal a still-country-blocked post. Verify filter-off behavior and the reload control for posts removed before render. Compare country-log evidence for pre-render and DOM decisions; historic unknown stages must not be mislabelled.
4. **Neural processing:** with Developer Diagnostics enabled, capture cold first-use and warm times separately for queue wait, model initialization, image fetch/decode, and remaining preprocessing/run. Trigger one safe, eligible text case and one public photo case. Scroll away during an image download to exercise cancellation without collecting feed contents. Ensure normal native scrolling while work runs.
5. **Android:** verify on a physical supported Edge build if available. Confirm disclosures and deterministic filtering, no unexpected mandatory model download, and the correct no-offscreen fallback. Device emulation is not Android sign-off.

## Go/no-go

Hold release if a verified hard-country exclusion leaks, the extension materially worsens normal scrolling, the stricter mode exposes unknowns unexpectedly, permissions differ from the intended contract, or review/restore can override a still-applicable hard filter. Do not ship a replacement model merely because it is faster. It needs representative false-positive and coverage evidence, an acceptable resource budget, clear licensing notices, and browser qualification. The current preview intentionally preserves the shipping model files and thresholds.
