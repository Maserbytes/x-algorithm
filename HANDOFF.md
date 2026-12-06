# FeedSculpt engineering handoff · 4 December 2026

## Country-filter hotfix · December 6, 2026

Started from published v1.3.0 and the integration tip 3f86540. The existing Chrome install loaded D:/x-algorithm/dist. Its popup showed feed filtering on, India checked, Smooth mode and unknown locations set to Leave them alone.

- For mounted timeline cards, a new numeric author identity now invalidates the settled DOM evaluation. When the same handle has an older allowed L1 owner, the newer trusted X observation supplies the ID. Exact per-post identities still take priority. The normal L0/L1 evaluator decides the block.
- During pre-render filtering, opaque user identifiers no longer replace a valid numeric tweet-author fallback. The same resolved identity keys inline X location metadata, including for quote and repost authors.
- Replayed the two new fixture paths against the released source in a detached worktree. Both failed there and passed on the hotfix. The full Vitest run passed 143 tests in 32 files with one optional test skipped. Typecheck passed. The package contract verified 59 desktop files and 46 Android files.
- The same Chrome extension was restored to On after the build replaced its unpacked files. The signed-in For You smoke test observed one South Asia block computed as hidden through two scrolls. Following rendered eight cards in the sample, and the tab was returned to For You. The user's originally reported posts were not identified or reproduced in that session. Smooth still allows accounts whose location remains unknown and Strict retains its original withholding policy.
- Development ZIPs are release/feedsculpt-1.3.0-chrome-edge-desktop.zip and release/feedsculpt-1.3.0-edge-android.zip. The verified Sieve source is supplied to the build through FEEDSCULPT_SIEVE_ONNX. The unpacked desktop runtime was exercised in Chrome. Physical Edge Android was not tested. The published tag and release stay at 3f86540.



## v1.3.0 distributable candidate - December 5, 2026

Starting checkpoint: `aeb0a5918d948046d342d935f392b46ce3c222ec`. The maintainer reported confirmation from the original Sieve developer for the exact verified QUInt8 artifact; see [Sieve licensing](SIEVE-LICENSING.md). The standard desktop ZIP includes the unchanged QUInt8 and ModernBERT Q8 defaults, offline-ready on clean installs. Android continues without bundled detectors. Preserve the original unpacked Chrome path, preferences, installed files and cache when updating. Keep model weights out of Git. Do not publish or merge without explicit approval.

Focused verification of the extracted ZIPs: desktop (59 files), Android (46 files), bundled SHA action, real offline Sieve and ModernBERT, Android gate closed, and a same-path trial upgrade preserving preferences, installed weights, Blocked history, cache and extension ID. Typecheck and 14 focused tests passed. Final ZIPs and SHA256SUMS.txt are in release/feedsculpt-v1.3.0-final/. This check did not repeat the whole QA campaign or test a physical Android device.

## v1.3.0 private release QA (historical) - December 5, 2026

**Historical QA note:** Sieve redistribution was unconfirmed at this checkpoint; see the current licensing record above. The build also contains the pinned ModernBERT Q8 and selects both on new desktop installs. No extra downloads or storage duplication are needed for clean offline use. Existing model selections and imported files are unchanged. Android only has the existing non-neural functionality; physical Edge Android neural verification is intentionally deferred.

Fixed overlapping native model-install reservations, the bundled Sieve checksum action, active-control contrast, an unused manifest scripting permission, and a transient disposal of an independent AI hide on ragebait-only preference changes. Browser fixture tests now monitor the hidden attribute through preference changes, including equivalent preferences with reordered keys. No classifier thresholds or country-policy rules changed.

Verification: same-path disposable upgrade preserved extension identity, settings, imported Sieve file size and modification time, Blocked history/attribution and the cache marker. The final build and both package contracts passed; both desktop bundled models performed real offline inference. The final Chrome install keeps the original unpacked path and extension identity. Keep a reversible prior-build checkpoint; do not uninstall or clear storage.

Signed-in Chrome: visited For You, Following, Search, Search Media and a profile during a 15m40s measured window before the last preference-race fix. Two mostly stationary 40-second Following traces recorded no visibility reversals; this does not rule out intermittent live scrolling flicker. Preserve the separation between signed-in evidence and fixture regressions. Do not attach private feed content or credentials.

Both audited ZIPs, the test report and checksum manifest belong in the local private release folder. The changelog covers the final QA changes. Public release remains blocked.

The final candidate passed typecheck, 138 regression tests (5 optional research cases skipped), all 17 Chromium E2E scenarios and three repeated targeted filter-stability runs. The strengthened targeted test failed all three attempts against the pre-fix package. All desktop and Android ZIP entries matched the tested build byte-for-byte.

## Earlier native AI model installation and Appearance checkpoint (historical)

See [MODEL-MANAGER-VALIDATION.md](MODEL-MANAGER-VALIDATION.md) for exact transfer sizes, upstream revisions, licensing and verification. TMR, ModernBERT, and Tamarillo Image Tiny each have a single install action. The installer shares the original private model and Transformers caches, verifies every downloaded artifact, and never uploads posts to a model service. ModernBERT is recommended without changing preferences. Unavailable detectors pause their neural checks only. Derived Sieve QUInt8 remains private/manual; pinned FP16 is linked from the upstream release and remains available to import. The logo and extension ID are unchanged. Chrome/Edge desktop and Edge Android archives were rebuilt without changing manifest permissions or adding model weights.


## Resume here

FeedSculpt is the new user-facing name for X Algorithm. Keep the GitHub repository, unpacked install path, extension identity, and local storage identifiers unchanged.

The checkout at `D:/x-algorithm` is on branch `feat/next-gen-local-inference`. Preserve the working Sieve QUInt8 integration from `1063be1`. Sieve remains installed and selected in the existing Chrome profile, with AI-generated content filtering, strong model signals and developer diagnostics enabled. Fresh desktop profiles default to verified Sieve QUInt8 when bundled. Existing preferences are preserved. Experimental weights are imported privately and stay in extension-origin storage until removed.

### Feed popup cleanup and finalized logo - December 5, 2026

Moved Country checks and the statistics reset note into collapsed-by-default Diagnostics. The trace UI retains its existing preference and active-feed requirements. Left the filter toggle, Analyzed/Kept/Hidden and Re-rank in the main Feed view. Replaced the provisional X artwork with the supplied finalized FeedSculpt logo, retaining the exact original at assets/branding/feedsculpt.png and packaging the three resized Chrome/Edge icon assets. Popup, dashboard, README and toolbar use the new artwork. The build no longer overwrites the checked-in icons.

Verified the installed Chrome toolbar and signed-in Feed popup. The collapsed 380 px view displayed 38 analyzed / 11 kept / 27 hidden without the two notes. Expanding Diagnostics showed both notices and Record 40-second trace. The toolbar displayed the new icon. Both package contracts, typecheck and the packaged browser scenario passed, including logo loading in the popup/dashboard and disclosure behavior at desktop/mobile widths. Installed manifest, service worker, timeline and bridge script hashes match the previous build; preferences and models were not modified.

### FeedSculpt branding and installed-build check - December 5, 2026

Renamed the popup, dashboard, manifest, user-facing text, active docs and developer ZIP filenames to FeedSculpt. The previous commit separately removed Freeze. The browser title and toolbar action still use the original tagline; package comparison found the same icon bytes and unchanged manifest fields apart from names and the toolbar title. The GitHub repository, extension ID, unpacked path, storage keys, and model/cache namespaces are unchanged.

Rebuilt both 44-file ZIPs as feedsculpt-1.3.0-chrome-edge-desktop.zip and feedsculpt-1.3.0-edge-android.zip. Typecheck and both browser scenarios passed, including an old profile with Freeze enabled, background/manual requests, pagination, pre-render country exclusion, deduplicated counts, and all six popup tabs at mobile widths. Upgraded the existing enabled Chrome extension in place. The real 380 px toolbar popup on a fresh signed-in For You tab displayed FeedSculpt, Filter my feed, Smooth checks ready, 36 analyzed / 12 kept / 24 hidden and Re-rank, with no Freeze or restore controls. More still reported the previously installed, selected Sieve QUInt8 model as checksum-verified. Live scroll and Show posts inputs were refused when the page context changed; only the feed load and stationary trace were verified live, with zero same-post reversals in the stationary sample. Scroll, refresh and pagination are covered by the controlled tests, not claimed as a live soak.

### Freeze Timeline retirement - December 5, 2026

Removed the toggle, previous position controls, saved anchors, and freeze-only diagnostics and refresh branches. Existing stored Freeze settings are ignored on read and omitted on write. Country and content preprocessing, native timeline pagination, and the general visibility stability trace remain. Existing open X tabs must reload once after upgrading, as with other content-script changes.

The controlled fetch and XHR tests seeded an old enabled setting and verified ordinary background/manual responses, pagination, country exclusions, and deduplicated counts. Typecheck and 23 targeted tests passed.


### Actual Chrome toolbar popup width hotfix - December 5, 2026

Compared d804f2b with the working 0e9f92f popup. The regression replaced the fixed intrinsic 380 px width with a viewport-based width inside a Chrome toolbar popup whose viewport depends on the document's preferred size. Reproduced an actual toolbar popup only 25 px wide; the regular tab fixture had a pre-sized viewport and had not detected it. The popup body now supplies a 380 px preferred width capped by its containing block, while the app fills the body and only scrolls vertically when needed. The six-tab grid and all Countries and ragebait controls are unchanged.

Installed in place and opened the real Chrome toolbar popup. Clicked and verified Feed, Countries, Filters, Blocked, Ranking and More. Each measured 380 px wide with six tabs on one row; heights adapted to content and capped at 600 px. The expanded browser fixture also switched all six tabs at widths 320, 360 and 380 for both packages. Typecheck and both 44-file package contracts passed. Packages are suffixed toolbar-width. Compared against the installed d804f2b files: popup, service worker and timeline/bridge JS were byte-identical; no preferences were reset.

### Ragebait restriction and popup layout - December 5, 2026

The popup uses six equal-width single-row tabs, including the shortened Blocked label. The Countries page keeps Block countries, shortens Block regions and no longer repeats the country check status; Feed still shows it. Tested both packaged popups at 320, 360 and 380 CSS pixels in Chromium. The Android package was built and tested at mobile widths, not on a physical phone.

Filters now shows Block ragebaits with Mild restriction (collapse with reveal) and Full restriction (hide). The mode selects the action after classification; the two choices do not change detector scores or sensitivity, and there is no new model. Preferences without a mode keep their existing category actions. The Dashboard can restore those saved actions if a mode was selected. A ragebait-only setting change keeps independent visibility decisions during reevaluation; a revealable collapse still receives eligible neural AI checks and cannot replace an existing AI hide.

Typecheck and 37 targeted tests passed, including the rerun of the strengthened neural-identity regression. The packaged browser checks confirmed legacy and new modes, reveal, off, and unchanged AI disclosures, native ads, affiliate and country exclusions. Both 44-file install packages are suffixed ragebait-ui. Installed the desktop build in place, verified the new Blocked tab, and preserved existing preferences, models and Chrome extension identity.

### Country audit author and match attribution - December 5, 2026

Verified a reported historical South Asia entry against its linked post in signed-in Chrome. The outer author quoted the different account identified in the recorded rule reason; the recorded location referred to that quoted account. No country filtering, account cache identity, or preferences were changed.

The popup and full country audit now separately label the post author, matching account, and whose location was recorded at block time. Where the saved post identifies a clear quote or repost role, the matched account is labeled accordingly. Older rows without that context say Related account rather than guessing. The exact reported row was re-opened in the installed build and showed separate author and match labels, with the location explicitly attached to the match. Existing historical versus current-cache tagging is preserved.

Typecheck, 20 targeted tests and both 44-file package contracts passed; the installed page and DOM filtering bundles were byte-identical to the previous checkpoint. Both packages are suffixed audit-roles.

### Freeze-on and Feed verification - December 5, 2026

Kept 27c673fa606bec665d2d8f6fbd18a838c1bf8c05 as the verified neural flicker checkpoint and backed up its unpacked desktop build. No changes to neural content identity, inference, or country-filter decisions. The popup switches now have accessible names. The local timeline trace also distinguishes manual, cursor-based and unclassified Home requests; it does not record request URLs, post IDs, content, or account information.

On the existing signed-in Chrome profile, a full Freeze-On trace recorded 2,265 frames across 40 seconds and nine confirmed scroll steps. Three posts entered the DOM, and two normal visibility changes occurred, with zero same-post or scroll reversals and zero stationary shifts. Two general layout shifts registered; no blank section was observed in the sampled viewport. The popup displayed 36 unique verdicts: 19 kept and 17 hidden. No classified automatic, manual or cursor request was observed in that measured interval, so these live data confirm browsing stability, not refresh interception or deep pagination. Chrome refused further live gestures when the page's targets changed. Freeze was returned to its starting Off setting; the updated and enabled unpacked build remained installed.

The isolated Chrome fixture exercises both fetch and XHR: automatic updates were held, an intentional Show posts gesture and an explicit manual request passed, a real cursor appended the next allowed post, and restoration returned to the previous pixel offset when its allowed anchor remained. Evicted anchors are unavailable and a browser reload clears the saved position. A country-excluded post never reached the DOM. Replayed responses did not inflate the exact 15 analyzed / 14 kept / 1 hidden totals. Typecheck, 16 targeted tests, the expanded browser scenario and both 44-file package contracts passed. Both packages are suffixed freeze-verified.

### Live neural visibility flicker - December 5, 2026

Reproduced the signed-in For You flicker with Freeze Off: one 20-second trace saw 69 same-post reversals. An aggregate-only attribution build then recorded 178 same-post reversals in 40 seconds during and after scrolling, all attributable to a neural hide alternating with the DOM rescan invalidating the neural input (91 hides followed by a reveal and 87 reveals followed by a hide). Freeze did not hold, capture or restore anything in that run.

The DOM now compares the underlying X media asset, not its format/size query, and retains confirmed decisions when an unchanged post has a temporarily empty DOM read. Text decision identity ignores presentation whitespace. A positively changed input or recycled post still clears stale decisions; feedback and rule changes retain their reset paths. A confirmed hide does not enqueue another model request on unrelated rescans. No model settings, thresholds, remote scoring inputs, account/country policy, or Chrome preferences changed. Attribution diagnostics contain only bounded aggregate labels and counts.

Typecheck, the targeted suite (6 tests), and both 44-file package contracts passed. Tests exercised same-asset photo format/size changes, temporary detachment, genuinely replaced media, and recycled post IDs. On the installed patched build, two complete 40-second For You traces around the same scroll depth found zero same-post reversals (down to roughly 3,200 CSS pixels), with the popup's hidden total still increasing. These were different live feed contents, not a controlled replay. This verifies the targeted mechanism and sampled improvement, not the absence of all flicker. Freeze-On and the extension-disabled live traces remain outstanding. The patched desktop build was left enabled and both development ZIPs are suffixed neural-flicker.

### Freeze Timeline and feed-session statistics

The old Freeze code hid every card outside the IDs mounted at activation. That included real pagination and recycled nodes. The new path never hides or reorders DOM cards. It suppresses only recognized automatic Home response instructions after the initial load. Cursor navigation, intentional refresh, initial browser load, and unrecognized requests pass through. Current country/account and neural filtering still process admitted posts. For intentional refresh, the popup saves and can return to an allowed prior scroll anchor while X still retains it. It cannot reconstruct an evicted virtualized feed or recover it after a browser reload, and the popup states that limitation.

Feed statistics reflect a single feed in the current document. A post ID contributes once across repeated network responses and DOM rescans; later decisions update that entry. Pre-render and DOM-hidden posts are not added as independent totals. Counts reset on route/source change or browser reload and are distinct from historical Blocked Posts and ranked-preview analytics. When diagnostics are enabled, the popup can start a bounded 20-second local trace of visibility changes, same-post reversals, node churn, layout shifts, scrolling and freeze/restore events. It collects counts, not post text or account IDs.

Verification: typecheck, 35 targeted tests, both package contracts, and a browser fixture covering Fetch and XHR, automatic no-op response, manual refresh, pagination, reload, unique counts, and an excluded-country control passed. Both development ZIPs are suffixed freeze-stats. A separate headless scrolling comparison used identical synthetic posts with the extension absent, base Freeze Off/On, and candidate Freeze Off/On. The base Freeze On marked 32 cards frozen and reduced observed scroll depth from 5,600 to 2,960 pixels. The candidate marked zero cards frozen and matched 5,600 pixels with Freeze Off or On. This reproduces and removes a concrete blank-section mechanism, not the intermittent signed-in flicker. No live scroll or extension-disabled live trace is claimed in this checkpoint.

#### Signed-in Chrome smoke check - December 5, 2026

Installed 607e94f in place under the existing unpacked extension identity and left it enabled. The signed-in For You popup displayed 38 analyzed / 24 kept / 14 hidden; after changing routes and reopening it, it displayed 6 / 5 / 1 for the restarted feed scope. Smooth checks were ready, and the existing Sieve QUInt8 model still showed its verified stored checksum. No extension preferences, account settings, or models were changed.

With Freeze Off and the diagnostic popup open, a 20-second stationary sample counted 1,103 frames, seven slow frames, and zero insertions, removals, recycled cards, visibility changes, same-post reversals, or layout shifts. A separate native scroll changed the feed offset by 120 pixels, but was not within a usable diagnostic window. Desktop input checks rejected steps when the live tab changed between observation and input, precluding a matched continuous scroll trace. This is not live proof about intermittent flicker, Freeze On, automatic vs. manual refresh, feed restoration, or an extension-disabled control. Those remain open; the preceding fixture results are unchanged. Only aggregate measurements are recorded here.

### Popup-only timeline controls

Removed the injected On/Off counter and status pill from X; kept the popup's feed toggle, overall Hidden statistic, current-tab hidden count, and location status on Feed and Countries. The popup still offers reload when disabling filtering leaves pre-filtered posts to recover or Strict has verified posts ready. Location scheduling, filtering and neural inference behavior were not changed. In-place reveal buttons are unchanged.

Verified typecheck, 13 targeted unit/DOM tests, and three Chromium fixture scenarios (Strict withholding, restoring on disable, and rate-limit pause). Both 44-file package contracts passed; development ZIPs are suffixed popup-ui. Updated the existing unpacked Chrome extension in place and verified the signed-in For You timeline, popup country status and hidden counts, and the existing Sieve model's stored hash. Physical Edge Android runtime was not checked.

### Signed-in follow-up for 538eef4

The corrected build loaded under the original extension identity and remained installed and enabled for manual testing. No preferences, model imports or account settings were changed. The installed Sieve QUInt8 file still verified in the popup.

Two historical rows for an account with an uncertain Ukraine label and five for an account with an uncertain Africa label retained their original reason and location. All seven displayed a separate current result of “Not blocked by current location rules” and the platform accuracy warning. The same signed-in For You run produced new South Asia blocks, which the updated history also showed as still blocked under current rules. A new live TMR inference scored 0.9852 against 0.98 and produced a text block. After image-heavy Search, the extension reported two completed Sieve QUInt8 image inferences. This is not a newly confirmed above-threshold image hide or an independently labeled accuracy result.

For You advanced through multiple viewports, including one measured jump of over 5,000 pixels. The tooling sampled visible states; it did not record a continuous frame trace or prove the absence of brief oscillations on live X. The automated repeated-rescan regression remains the direct visibility-mutation check. The temporary tabs were closed and the previous X tab reselected. No additional runtime changes or package rebuilds were needed.

### Filter recovery checkpoint · December 5, 2026

Recovered Codex's 12 unfinished source and test files in a separate, recoverable local checkpoint. Kept its model diagnostics, quoted-text handling, Blocked Posts search and timeline changes. The live and stateless location paths now both let uncertain, nonexcluded evidence pass under Smooth / Leave them alone. Strict retains its confirmation policy; known direct, regional and overlapping exclusions still take priority. The historical audit keeps the original reason and location, separates current cached evidence, and shows the actual current location-policy outcome for the recorded numeric account identity. It does not rewrite old events.

Repeated DOM rescans leave a valid neural hide intact, including text-only changes to an image-scored card. Replacing the evaluated photo or recycling the card for a different post clears the old hide. The fixture checks for zero hidden-attribute mutations during repeated rescans. Diagnostics record which model/input, inference or cache, score and threshold produced a new AI block. Local replay of the reported example produced two above-threshold Sieve scores (~0.9964 and ~0.9987); image provenance was not established. This is not evidence to change thresholds or degradation guards.

Windows verification: targeted suite 38 passed / 1 skipped before the full run. Full suite 123 passed / 5 skipped (optional model/evaluation inputs), including the mixed-country fixture; typecheck, desktop/Android builds and both 44-file package contracts passed. Fresh development archives are suffixed filter-fixes to preserve the earlier packages. The signed-in Chrome candidate was staged temporarily, but popup access required foreground control, so individual account and real-feed flicker retests are not counted. The original desktop files and the enabled state were restored. No raw signed-in records or private model weights are included.

### Final validation checkpoint

The integration branch includes 09f58d1, the reviewed Sieve Auto precheck adapted from Dot's 3dc0b25. Both Sieve modes reuse the prepared-image path. The unchanged runtime source passed 123 tests with one optional test skipped, typecheck, builds and both package contracts. The development ZIPs are in release under the 1.3.0 desktop and Edge Android names. Keep WASM single-threaded and Sieve Auto, ModernBERT and Potion opt-in.

Chrome showed On before testing. The authenticated session compared the disabled control, protected stable 2e7630e and the integrated candidate. It then ran a 15-minute 30-second soak with the existing filters across Search, Media, Following, For You and a profile. The original enabled state and stored settings were preserved and the verified candidate restored at dist. Local Chrome mixed-model replay also verified all 512 known-country cases under four pending real neural jobs. [Final release validation](FINAL-RELEASE-VALIDATION.md) records the performance, transient extension-renderer commit peak and recovery, accuracy, release package hashes and coverage limits. Raw browser and process evidence stays in the ignored research/final directory.

Resume with hardware WebGPU and physical Edge Android only when those environments are available. For the remaining low-memory risk, repeat the mixed-mode pressure trial with memory attribution to the installed extension renderer and matched inputs. Keep the existing release gates until those measurements and independently labeled live checks are available.

### Final integration progress

The completed Blocked Posts source was committed in f6f8feb. [Final semantic validation](FINAL-SEMANTIC-VALIDATION.md) compared corroborated Potion candidates with the current classifiers. The added held-out and toxicity-proxy evidence did not support deploying new semantic moderation or strict-topic exclusions.

Fixed QUInt8 now fetches, decodes and applies the existing quality guard before evicting a different model on a cold start. A confirmed guard abstention no longer allocates Sieve or evicts the current detector. An eligible image passes its decoded buffer to the scorer, so it is not retrieved or decoded a second time. The matched regression verifies zero cold loads and zero evictions for a rejected image. No change to the threshold, degradation logic, affinity or residency limits.

### Hardware-adaptive Sieve checkpoint

Sieve Auto is opt-in alongside the original Sieve QUInt8 and Tamarillo options. Import both verified model files in More. Hardware WebGPU requires shader-f16, multi-input and real-photo numerical parity, and a measured win over QUInt8. Startup or runtime failure uses the existing single-thread CPU path with precision-specific cache keys. A lost GPU restarts both views of the current image. See [SIEVE-ADAPTIVE-VALIDATION.md](SIEVE-ADAPTIVE-VALIDATION.md) for local Chrome fallback, the isolated one-versus-two-thread results, pinned bytes, and reproducible checks. This laptop has no usable GPU adapter. Keep the existing residency, one-thread production default, 0.95 threshold, country rules and Android disclosure fallback.

Next step: use the included benchmark on a machine with validated hardware WebGPU. Confirm the automatic selection, comparison against the native FP16 reference for independently labeled live images, and recovery from device loss on that machine. Then profile renderer contention and peak memory before enabling two CPU threads in the real extension.

### Model2Vec checkpoint

Potion Base 8M is an opt-in backend for ranked-preview custom interests. See [POTION-VALIDATION.md](POTION-VALIDATION.md) for pinned files, native and Chrome parity, the 55-example holdout, real queue timings and memory limitations. Preserve the bundled default and the existing country, Sieve and ModernBERT paths. Potion can add a bounded positive ranking score after deterministic admission. Moderation candidate scores stay offline. The accepted worker avoids retaining Potion alongside a heavyweight detector outside a ranking batch. Keep the current affinity policy unless matched tests show a worthwhile latency gain.

Next step: verify live preview changes on the same stored posts using independently labeled interest themes and paraphrases without shared tokens. Compare against the bundled model, then run a controlled sustained memory trial on the laptop before revisiting retained co-residency. Leave Potion opt-in and moderation candidates offline pending broader evidence.

### ModernBERT text checkpoint

ModernBERT Q8 is now integrated as an opt-in detector at 0.95, with TMR still the default and rollback option. See [MODERNBERT-VALIDATION.md](MODERNBERT-VALIDATION.md) for installation, actual tokenizer and ONNX parity, holdout accuracy, and both Chrome mixed-workload runs. The shared worker releases its previous detector before loading another, and the production scheduler grouped six concurrent text/image jobs in Chrome with one switch. The benchmark used localhost and left the installed authenticated Chrome profile's preferences alone. Keep 0.95 experimental until an independently labeled X sample and a sustained memory test are available. No Sieve or Model2Vec work was included in this phase.

### Search Media and performance checkpoint

See [SIEVE-MEDIA-PERFORMANCE.md](SIEVE-MEDIA-PERFORMANCE.md). The grid now associates X's thumbnail URL with the captured post without conflating delivery variants in the score cache. It applies hard decisions before waiting on neural inference. Signed-in Chrome recorded 47 grid tiles and 26 neural decisions, with 48 scored image inputs across retained live evidence, including 31 fresh model executions. Sieve preprocessing is byte-identical and faster on the tested images. The live first-pass median was 2.75 s in WASM versus 57 ms in preprocessing. Chrome reported no WebGPU adapter on this laptop, and the single-threaded CPU fallback was verified. Keep the threshold and guard unchanged. GPU qualification remains dependent on a real adapter and measured decision parity. An exploratory fixed batch changed the self-test logit and was left out. Three live scans did not locate a verifiable photo repost. For the next repost check, start from a known status and reposter timeline where X visibly identifies the repost. Preserve the separate uncommitted Blocked Posts work.

### Live image miss investigation

See [SIEVE-LIVE-MISS-INVESTIGATION.md](SIEVE-LIVE-MISS-INVESTIGATION.md) for the confirmed fixes, signed-in observations, runtime pairings, threshold sweep and limitations. Chrome's popup showed installed/verified Sieve selected and developer diagnostics enabled. The new diagnostics live on mounted articles as `data-xa-ai-trace`. Keep the 0.95 threshold and degradation guard. Two matched Search posts now hide, including one Sieve cache hit, and a new worker result scored 0.99998 and was hidden and recorded. Forty author-disclosed photo entries were hidden in the targeted Search retest. The expanded artist Search added 10 terminal results with 10 confirmed audit writes. Complete the requested 30–50 full neural traces, matched repost coverage and controlled profiling. Search Media uses a gallery outside the article scanner. The existing Blocked Posts UI work was kept separate from this investigation. Additional models remain deferred.

### Latest verified results

- The rebuilt desktop extension re-read the stored 23,820,955-byte ONNX file after the popup was reopened and verified SHA-256 `e43ea7da0e1d08620062d00152094ab0c670fbdc971918ef7c3307c427a55cd3`. More shows the persistent installation status independently of the reset file picker.
- A worker diagnostic on the authenticated X For You feed identified Sieve QUInt8 and one completed inference. That batch included roughly 3.01 s of fetch/decode and 4.12 s of preprocessing/inference. An earlier run displayed roughly 4.7–4.9 s of preprocessing/inference in two latest-batch observations. These values are not a cold-start benchmark or a controlled comparison.
- A temporary confirmed US rule generated a fresh Live DOM hidden audit entry while Sieve was active. Deterministic tests cover exclusion before neural admission. The browser check established a live country hide, without tracing admission for that specific post. The temporary US rule was removed.
- Two short DevTools scroll samples advanced the feed about 3,000 CSS pixels, with p95 frame gaps of 50.3 ms and 116.8 ms. Feed content and scroll steps differed. The samples do not quantify Sieve overhead.
- The latest typecheck, desktop and Android directory builds, and targeted tests passed. The targeted suite passed 28 tests with one opt-in real-weight case skipped. Earlier real-weight and full-suite results are recorded below. See [SIEVE-LIVE-X.md](SIEVE-LIVE-X.md) for the live measurements and limitations.

### Next implementation checkpoint

When implementation resumes, verify the live offscreen lifecycle, including the actual storage backend, cancellation, timeout recovery and idle teardown. Capture cold and warm batch timings and matched foreground scrolling samples. Verify per-post exclusion before neural admission and cover rollback, corruption, interrupted writes and quota failures. Preserve separate model/preprocessing cache keys. Add byte-digest score reuse only after measuring demand, then calibrate on independent data. WebGPU, ModernBERT and Model2Vec implementation remain deferred. The full remaining requirements and original brief are below.

### QUInt8 integration checkpoint

- `src/ml/sieve/detector.ts` starts the pinned ORT Web WASM session with one thread. It checks the input signature, output tensor and probe logit. It bounds fetch, image dimensions and aspect ratio before allocating decoded pixels. It uses the pinned Sieve pixel transformations, 0.25–0.85 TTA band, raw-logit averaging, and explicit abstention for small, degenerate or degraded inputs. Cancellation is checked around download, decode and inference, including before writing scores.
- `src/ml/sieve/image-dimensions.ts` reads JPEG, PNG and WebP dimensions. The extension verifies the decoded dimensions before canvas readback. Limits are 8 MiB encoded, four million pixels and an 8:1 aspect ratio. Unsupported or rejected media produce failed or abstained outcomes.
- `src/ml/{ai-content,ai-content-worker,ml.worker}.ts`, `src/offscreen/offscreen.ts` and `src/background/service-worker.ts` carry the selected model through serialized residency, timeout recovery, thresholding and model/preprocessing cache keys. Sieve uses the requested experimental 0.95 threshold. Canonical media keys retain the delivery variant and format. Byte-digest content reuse and cross-job in-flight deduplication beyond the existing scheduler/batch behavior are pending. Legacy image and text keys keep their existing values. Country/account filtering still runs before neural admission.
- `src/ml/model-store.ts`, `src/popup/popup.tsx` and `src/types/domain.ts` provide verified local import, selecting the installed experiment, and removal. Weight bytes are outside the extension package. Corrupt-file and interrupted-write UX, cross-browser and quota coverage remain pending.
- `tests/sieve-detector.test.ts` covers invalid/truncated image headers, model and variant keys, abstention, both TTA crop branches, high-confidence single view, cancellation, and the optional real-weights test. `tests/ai-image-timing.test.ts` covers distinguishing model sessions and never persisting abstentions. `package.json` excludes the external research checkout from the suite. The existing disclosure fixture's first readiness wait now allows 5 seconds for a loaded machine.
- The opt-in numerical test passed with the real QUInt8 file and a Pillow-decoded reference photo. `research/results/sieve-targeted.txt` records the original targeted 28-test pass. The existing Chrome window also ran a dedicated worker with Chrome JPEG decode, OPFS install/read/removal and the actual WASM asset from the build. One reference JPEG scored `0.0000912342` versus `0.0001195663` in the saved native QUInt8 run. The worker smoke ran on localhost with DevTools open, and did not install the extension or execute an authenticated timeline. `research/results/sieve-chrome.json` records the result, and `research/sieve-chrome.html` plus `research/sieve-chrome.worker.ts` reproduce it using Vite bound to localhost. The smoke tab was closed and the temporary server stopped.
- Final integration verification passed 101 tests in 19 files, including the real-weight probe `-0.2592425048`, 5,120 mixed posts per country mode, and the regression that blocks neural admission for known excluded accounts. Typecheck, desktop/Android directory builds, and both package-contract checks passed. The two built variants have 36 files each. No release archive was produced for this checkpoint. Results are in `research/results/sieve-full.txt` and `research/results/sieve-build.txt`.
- To enable the opt-in real-weights Vitest check, generate the local RGBA fixture with Pillow from `research/sieve-upstream/eval/e2e/sample_images/000000575500.jpg` to `research/results/sieve-reference.rgba`, then set `XALG_LOCAL_SIEVE=1`. The derived RGBA file already exists on this machine. Normal runs skip only the real-weight fixture.

## Branches and decisions

- Protected baseline and last fetched remote stable branch: `2e7630e682d4be3f5f2e5698a648e50d7b54661d`. The integration branch starts here. Other branches and worktrees are preserved.
- Dot reviewed through `71fe85ccc3dfcbbc9679a5a2075892a69e5a7687`. After Gemini's audited `f7ab93d`, only the hosted memory/reload comparison changed. Keep the existing 45-second release and 90-second worker termination while testing. The shorter post-disposal grace is a candidate, not a locally validated policy.
- Local commit `4c7811b68a12aaae58008b7c21fa74d2c510a205` brings in the selected runtime, product and test changes. Includes serialized disposal, residency-aware scheduling and cache recovery, owner/request cancellation and stale fetch aborts, timing diagnostics, audit evidence attribution, standalone media disclosures, promotion safeguards, and package verification. Dot's evaluation corpus, ancillary benchmark programs, and documentation history remain available in its remote-tracking branch. See `research/results/dot.patch` for its source delta.
- Local commit `5f908561ddb0157cc378e85ba08ecdb2aad679c3` preserves the new draft source. The native-ad fix handles a later placement wrapper containing the impression pixel. Its regression test and the increased 5,120-post burst **per mode** have been written, not run. That checkpoint preceded the adapter integration documented above.
- A direct dependency on the existing installed ORT Web revision was recorded to match the packaged WASM assets. Do not substitute a different runtime's loaders. Existing text processing and rollback still depend on Transformers.js.
- Private local import is the starting strategy for experimental weights. The store checks size and digest before installation and again on read, uses OPFS writable close for commit, and offers Cache Storage where OPFS directory access is unavailable. The installation UI and persistent verification indicator are implemented. Corruption recovery, quota/error handling and interrupted-write coverage still need testing. The upstream Sieve code notice is included. Redistribution permission for weights and derivatives is unresolved. Neither archive nor model weights are tracked.
- Preserve priority for account/country exclusions, exact identity with resolution/encoding-aware keys, and independently versioned model/preprocessing scores. No perceptual-hash verdict reuse. No production thresholds, new sensitivity modes, GPU acceleration or semantic auto-hide were enabled.

## Verification and results

The stable Antigravity unit suite passed **55/55 tests in 12 files** in 146.06 seconds. The stable content benchmark ran and its JSON is in `research/results/stable-content.json`. This is the pre-change baseline only. No comparable final browser/frame/memory/throughput measurements exist yet.

The last operation completed both native CPU runs with exit code zero. Hardware was an Intel Core i3-4005U at 1.70 GHz, Intel HD Graphics Family, Windows, approximately 4 GB RAM. The Python environment is 3.11.17 with ONNX 1.23.2, ORT 1.31.1, NumPy 2.1.3 and Pillow 11.1.0. A missing MSVC DLL initially prevented ORT import. A local-only `research/venv/Lib/site-packages/local-runtime.pth` points at the existing Codex bundled runtime DLL directory. If moving machines, install an appropriate MSVC runtime or update this environment-local path. Each precision ran separately with one CPU thread, six executions of the same deterministic tensor (first plus five warm), then a single-view Pillow comparison against upstream reference images. Init is sampled once and excludes download. These are native kernel observations, not WASM, end-to-end latency, accuracy estimates or a laptop soak.

| Precision | Session init ms | First ms | Warm median ms | Warm max ms | Probe logit | Reference images | Mean / max absolute score difference vs FP16 reference |
|---|---:|---:|---:|---:|---:|---:|---:|
| uint8 | 1490.8 | 1228.9 | 1050.6 | 1516.8 | -0.186451 | 17 | 0.0748 / 0.5025 |
| fp16 | 2489.1 | 1139.7 | 1238.5 | 1525.3 | 0.570122 | 17 | 0.0002 / 0.0022 |

The supplied QUInt8 graph matched 23,820,955 bytes and SHA-256 `e43ea7da0e1d08620062d00152094ab0c670fbdc971918ef7c3307c427a55cd3`. The downloaded FP16 graph matched 43,772,286 bytes and SHA-256 `8392faaf0191c339ed76cf68861b1f4fac15da67e8669fa222e3181c59b2d748`. Both passed ONNX checking and executed. Both take float `input[batch,3,384,384]` and return float `logit[batch,1]`. QUInt8 has 1,072 nodes including 49 each of MatMulInteger and DynamicQuantizeLinear. External tensors were checked. QUInt8's reference-image differences illustrate the need for separate calibration. Only the FP16 verifier enforces the upstream PIL reference-score error bounds.

Tamarillo English text Q8 at revision `8d8113c4f95f37bc90dbfffab564bba2fc1ed5d4` was downloaded with its config/tokenizer. Its 70,426,604-byte file matched the requested SHA-256. The graph passed checking and exposes int64 `input_ids` and `attention_mask` and float `logits[batch,2]`. The model config maps index 1 to `ai_generated`; the tokenizer config advertises 8,192 tokens, whereas the supplied evaluation used a 512-token cap. Local text execution, actual tokenization/probability parity and comparative measurements remain pending.

DevTools connected to the authenticated timeline in the existing Chrome window. Native Chrome UI handled the extension-only popup and file picker. Live extension inference and persistent storage verification are complete for that Chrome profile. Detailed offscreen lifecycle, browser restart and Android device runtime remain pending.

## Evidence and reproducibility

The expected `research` directory was absent. Seven supplied files were located in chat attachments, preserved under `research/originals/`, and both ZIPs passed CRC checks. Their recorded SHA-256 values are in `research/results/inputs.sha256.json`. No separately attached copy of “Build Sieve Uint8 Dyn.py” was located; the archive includes the original builder. The supplied report, original scores, and results JSON from Gemini are external evidence until independently reproduced.

- `research/sieve_w5810_uint8_dyn_onnx/` — original verified model, sums and builder.
- `research/x_algorithm_validation_artifacts/` — extracted scripts, results and manifests. The full original evaluation image corpus is not included in the archive.
- `research/sieve-upstream/` — pinned v0.14.0 checkout at `e7ed6842c597c180e6512e4cd1941b5fb978da95`, including MIT notice, reference JPEGs and scores.
- `research/w5810_best_fp16.onnx`, `research/text-model/`, `research/text-model.json`, `research/venv/` — pinned development-only inputs and runtime.
- `research/results/{native-uint8.json,native-fp16.json,checked-graphs.txt,stable-tests.txt,stable-content.json,dot.patch,inputs.sha256.json}` — local evidence. Some folders are ignored by design and must be transferred privately if resuming on another machine. A Git clone alone does not contain these files.
- The improved builder refuses an existing output filename and checks expected output digest, size and quantized node counts. It has **not** been used to regenerate and compare a candidate binary. Use a fresh destination and unique intermediate path if rebuilding. Archive originals stay untouched.

From the repository root, the already-completed native runs can be reproduced independently if needed:

```powershell
research/venv/Scripts/python.exe scripts/verify-sieve.py uint8 research/sieve_w5810_uint8_dyn_onnx/sieve_w5810_uint8_dyn.onnx research/sieve-upstream
research/venv/Scripts/python.exe scripts/verify-sieve.py fp16 research/w5810_best_fp16.onnx research/sieve-upstream
```

## Modified files

### Reviewed Dot changes and research exclusions

- `.gitignore`
- `scripts/package.mjs`
- `scripts/verify-package.mjs`
- `src/background/service-worker.ts`
- `src/content/timeline-app.tsx`
- `src/dashboard/dashboard.tsx`
- `src/filters/promotion.ts`
- `src/geo/blocked-log-utils.ts`
- `src/ml/ai-content-worker.ts`
- `src/ml/ai-content.ts`
- `src/ml/ml.worker.ts`
- `src/ml/ragebait-detector.ts`
- `src/offscreen/offscreen.ts`
- `src/popup/popup.tsx`
- `src/ranking/ranker.ts`
- `src/storage/db.ts`
- `src/types/domain.ts`
- `tests/ai-disclosure-live.test.ts`
- `tests/ai-image-timing.test.ts`
- `tests/browser/model-cache-lifecycle.ts`
- `tests/country-audit-evidence.test.ts`
- `tests/live-filter-signals.test.ts`
- `tests/offscreen-scheduler.test.ts`
- `tests/package-contract.test.mjs`
- `tests/semantic-and-ragebait.test.ts`
- `tests/transformer-burst.test.ts`

### Experimental groundwork and regression fixes

- `package-lock.json`
- `package.json`
- `public/licenses/Sieve-MIT.txt`
- `scripts/build-sieve-uint8.py`
- `scripts/verify-sieve.py`
- `src/content/native-ads.ts`
- `src/ml/model-store.ts`
- `src/ml/sieve/pixels.d.ts`
- `src/ml/sieve/pixels.js`
- `tests/integration-audit-regressions.test.ts`
- `tests/transformer-burst.test.ts`

## Remaining work and release gates

1. Preserve the integrated Sieve adapter, verified import/removal, explicit abstention, precision-specific identifiers, conditional TTA and bounded decode/resample buffers. Expand browser reference-image parity and degradation coverage, including extreme aspect ratios. Keep structural metadata declarations distinct from authenticated provenance and disclosure.
2. Preserve the connected model selection across popup, service worker, offscreen scheduler, worker residency, score cache and result invalidation. Validate fallback on platforms without offscreen documents. Verify interrupted downloads/imports, quota, offline reuse, corruption and concurrent requests. Check numerical GPU/CPU decision parity, software-adapter rejection and device loss before allowing hardware acceleration. Test one versus two threads in separate fresh runtimes. Preserve legacy models and settings.
3. Evaluate ModernBERT at the specified threshold against TMR with the actual tokenizer and masks. Preserve the 35-word minimum and language/script guards. Recalculate exported score metrics by split, word count and domain. Evaluate unseen independent images and text, including altered/recompressed real images and genuine non-native/social writing. Record denominators, uncertainty, precision-specific recall and false positives. Do not promote experimental defaults using the threshold-selection samples.
4. Run all deterministic, integration, stress and model lifecycle regressions. Require zero known-country fixture leaks, including under neural saturation. Exercise 50,000-entry index persistence, evictions, handle changes, preference revisions, recycled DOM, cancellations, cross-tab/offscreen and restart scenarios. Include the native-ad regression.
5. Measure matched stable, Dot, FP16, QUInt8, final and extension-disabled configurations, with isolated filter toggles, multiple repetitions and the original timing/memory metric list below. Separate extension-context memory from whole-browser totals. Perform the 15–30 minute low-end soak with active and idle periods.
6. Use the user's existing signed-in Chrome window and DevTools. Never kill or launch Chrome or a new profile/window. If minimized restore it; use Chrome extension control or the authorized visible `desktop_touch` screen controls. Never use `desktop_touch.browser_*`. Preserve original extension/settings, avoid two active builds simultaneously, verify actual rendered X posts and restore the original state. No X account mutations. Coordinate browser restart coverage through an allowed separate test environment if a local restart conflicts with this rule.
7. Only after image/text stability, investigate opt-in Potion semantic candidate scoring. Require corroboration for actions. Review model/dataset licensing before any redistribution. Build, verify, package and distinguish installed/executed targets from build-only targets. Disclose physical Edge Android limitations. Update the engineering journal, raw evidence and comparison report. Keep changes on the isolated integration branch. Release publication and merging into main remain outside this checkpoint.

## Original implementation requirements, verbatim as received

The following preserves the complete available assignment text, including repeated language. The recorded user message ends mid-word in section 29.C at “End-to-end filte”. Earlier sections specify the performance metrics, acceptance criteria and distribution restrictions. No missing closing text has been reconstructed.

X Algorithm — Next-Generation AI Filtering Implementation

1. Mission

Act as the principal engineer responsible for delivering the next generation of X Algorithm.

We have completed extensive architectural research, competitor analysis, real model benchmarks, quantization experiments and Chromium runtime validation.

Your task is now to independently verify the supplied research, implement the strongest validated solutions, test them on our actual hardware and deliver a thoroughly tested release candidate.

Do not merely produce another research report.

Continue through implementation, testing, debugging, optimization and regression verification. Treat intermediate milestones as progress checkpoints rather than task completion.

2. Repository and protected baseline

Local repository:
"D:\x-algorithm"

GitHub:
https://github.com/Maserbytes/x-algorithm

Stable development branch:
"feat/v1.3.0-architecture-rebuild"

Protected stable checkpoint:
"2e7630e682d4be3f5f2e5698a648e50d7b54661d"

Experimental branch:
"dot/autonomous-optimization"

Inspect the latest remote state and review the experimental branch, including changes made after Gemini's audited commit:

"f7ab93dfff00da8975ee2ac8e573788f846d33e5"

Create a separate integration branch, such as:

"feat/next-gen-local-inference"

Preserve the verified baseline. Do not overwrite existing branches, merge into main or publish a release.

Review Dot's changes individually rather than blindly merging everything.

3. Supplied research artifacts

Locate and inspect the following files supplied alongside this prompt:

- "X Algorithm Experimental Validation Report.md"
- "x_algorithm_validation_artifacts.zip"
- "sieve_w5810_uint8_dyn_onnx.zip"
- "Build Sieve Uint8 Dyn.py"
- "per_image_quantized_scores.csv"
- "per_image_quantized_scores.json"
- "per_text_prediction_scores.csv"
- "per_text_prediction_scores.json"

The model archive contains:

- "sieve_w5810_uint8_dyn.onnx"
- "SHA256SUMS.txt"
- "build_sieve_uint8_dyn.py"

Use these actual artifacts instead of unnecessarily repeating the entire cloud research assignment.

4. Mandatory preservation requirements

Preserve all existing user-facing functionality, including:

- Country and regional filtering.
- Numeric account identity.
- Pre-render geographical filtering.
- L0/L1/L2 persistent caching.
- Existing 50,000-entry blocked-account index.
- Rate-limited geographical verification.
- Smooth and Strict filtering modes.
- Quote and repost inheritance.
- Native advertisement filtering.
- Organic promotion detection.
- Ragebait detection.
- AI-generated image and text detection.
- Custom topic and account filtering.
- Existing user settings, feedback and reversible decisions.
- Chrome, Edge desktop and Edge Android compatibility.

Deterministic geographical and account filtering must always retain hard priority over probabilistic content classification.

No AI workload may delay or override a known geographical exclusion.

Do not reduce feature coverage merely to obtain impressive performance numbers.

5. Integrate verified Dot improvements

Inspect the experimental branch and selectively retain validated improvements involving:

- Model-affinity scheduling.
- Worker lifecycle synchronization.
- Model unloading races.
- Stale image-download cancellation.
- Owner-based cancellation.
- Standalone AI image disclosure detection.
- Country audit logging.
- Affiliate promotion false-positive fixes.
- Queue and inference timing diagnostics.
- Cache lifecycle handling.
- Existing regression tests.

Verify that each integrated change preserves the stable country's filtering guarantees.

Avoid duplicate implementations of functionality that already exists.

6. Primary AI image engine: Sieve

Upstream repository:
https://github.com/Phineas1500/sieve-ai-image-detector

Pinned upstream release:
https://github.com/Phineas1500/sieve-ai-image-detector/releases/tag/v0.14.0

Source revision inspected during research:
"e7ed6842c597c180e6512e4cd1941b5fb978da95"

Original model:
"w5810_best_fp16.onnx"

Size:
"43,772,286 bytes"

SHA-256:
"8392faaf0191c339ed76cf68861b1f4fac15da67e8669fa222e3181c59b2d748"

Download:
https://github.com/Phineas1500/sieve-ai-image-detector/releases/download/v0.14.0/w5810_best_fp16.onnx

Primary CPU model

Use the supplied experimental model:

"sieve_w5810_uint8_dyn.onnx"

Size:
"23,820,955 bytes"

SHA-256:
"e43ea7da0e1d08620062d00152094ab0c670fbdc971918ef7c3307c427a55cd3"

ChatGPT independently verified that the supplied archive contains a model with exactly this size and checksum.

Before integration:

- Verify the archive.
- Verify the extracted artifact.
- Validate the ONNX graph.
- Execute the actual model.
- Verify input/output names, shapes and types.
- Check numerical outputs against reference samples.
- Validate runtime compatibility.
- Confirm there are no unexpected external tensor dependencies.

Do not treat checksum verification alone as proof of model correctness.

Quantization specification

Convert original FP16 graph tensors and applicable types to FP32, then use:

quantize_dynamic(
    model_input=fp32_path,
    model_output=output_path,
    per_channel=False,
    weight_type=QuantType.QUInt8,
    op_types_to_quantize=["MatMul", "Gemm"],
)

Expected graph statistics:

- Total nodes: 1,072.
- MatMulInteger: 49.
- DynamicQuantizeLinear: 49.

Keep convolution, dynamic-activation attention operations, normalization, softmax and other excluded operations in FP32.

The supplied builder uses:

- Python 3.11.2
- ONNX 1.23.2
- ONNX Runtime 1.31.1
- NumPy 2.1.3
- Pillow 11.1.0

Use compatible, verified dependency versions.

Improve the builder to enforce expected output integrity rather than simply printing its checksum.

If rebuilding produces a different binary, investigate whether this is serialization nondeterminism or an actual graph/weight difference. Do not silently replace the verified artifact.

7. Preserve Sieve's preprocessing and forensic behavior

Do not import the entire Sieve browser extension.

Adapt its relevant MIT-licensed inference components into X Algorithm's existing architecture.

Preserve:

- Resize shorter side to 440 pixels.
- Center crop to 384 × 384.
- PIL-compatible bilinear resampling.
- RGB channel ordering.
- ImageNet normalization.
- Raw output logit interpretation.
- Calibration using sigmoid(logit + 0.20).
- Conditional second-pass TTA.
- Native-resolution crop for the second pass where appropriate.
- Small-image alternative second view.
- Degenerate-image handling.
- Compression/degradation assessment.
- Numerical backend self-testing.

Conditional TTA should follow upstream behavior, initially using the first-pass score band 0.25–0.85.

Average the appropriate raw logits before final calibration.

Preserve the degradation abstention guard:

"block >= 1.8 || d12 < 0.528"

Such inputs should not receive an unsupported hard-hide verdict.

Do not silently classify failed or skipped inference as human-generated.

Validate preprocessing parity against Sieve's reference images and outputs.

8. Provenance and metadata

Review Sieve's structural PNG/JPEG metadata parser.

Integrate useful high-confidence evidence where appropriate, but distinguish:

- Cryptographically verified provenance.
- Unsigned metadata declarations.
- Explicit author disclosures.
- Probabilistic neural classification.

Unsigned C2PA strings or structural metadata alone must not be treated as cryptographically authenticated provenance.

Avoid loading the expensive vision model unnecessarily when an independently sufficient deterministic filtering decision already exists.

Absence of metadata must never be interpreted as proof of human authorship.

9. Image confidence calibration

Previous research found:

- Sieve FP16 AUROC: 0.9698 on 599 held-out images.
- Current Tamarillo Tiny AUROC: 0.6505 on the same dataset.
- Sieve QUInt8 AUROC: 0.9854 on a separate 240-image subset.
- Sieve FP16 AUROC: 0.9847 on that same subset.

ChatGPT independently recalculated the QUInt8 results from the exported raw scores:

Threshold| Recall| False-positive rate
0.90| 81.7%| 0.83%
0.95| 77.5%| 0/120
0.96| 75.8%| 0/120
0.98| 68.3%| 0/120

Use 0.95 as the initial conservative experimental QUInt8 auto-hide threshold.

Investigate configurable sensitivity modes and an ambiguous/no-hide range.

Calibrate FP16 and QUInt8 independently. Their individual scores differ even though aggregate AUROC is nearly identical.

Do not use the supplied held-out dataset for both final threshold selection and final unbiased evaluation.

Validate on additional diverse, independently labeled images, especially:

- Smartphone portraits.
- Genuine photography.
- Screenshots.
- Memes.
- Human artwork.
- CGI and gaming images.
- AI-edited genuine photos.
- Modern previously unseen generators.
- JPEG/WebP recompression.
- Multiple X delivery resolutions.

Prioritize approximately 1% or lower false-positive rates for default automatic hiding, subject to meaningful recall and statistical uncertainty.

Do not claim a zero false-positive rate from a small evaluation sample.

Keep the original Tamarillo image detector available during development for A/B comparison and rollback, without requiring ordinary users to download both models.

10. Hardware-adaptive inference architecture

Implement a unified inference interface with runtime backend selection.

GPU path

Use the original Sieve FP16 model with WebGPU where supported.

Requirements:

- Detect actual hardware adapters.
- Reject software fallback adapters when unsuitable.
- Verify supported operators.
- Perform numerical self-tests.
- Benchmark actual performance.
- Handle device loss and initialization failures.
- Automatically fall back to WASM.

Sieve's existing self-test compares GPU and WASM logits with a tolerance of 0.5.

Preserve compatibility with the upstream test but strengthen it using multiple representative reference tensors and real-image decision parity.

Do not accept a GPU backend simply because session creation succeeds.

CPU path

Use the verified Sieve dynamic QUInt8 model.

Default to single-threaded WASM on constrained devices.

Experimentally evaluate one and two threads in separate fresh runtime instances.

Only enable multithreading automatically where measured performance and resource consumption justify it.

Do not rely solely on rounded browser device-memory values to select hardware tiers.

Use runtime capability detection, measured inference performance and conservative resource budgets.

Edge Android

Feature-detect offscreen documents, workers, WASM, OPFS and WebGPU.

Retain a compatible fallback architecture.

Do not remove Android support because a desktop-only inference mechanism is easier to implement.

If physical Android testing is unavailable, explicitly report that limitation.

11. Model loading and lifecycle

Investigate direct ONNX Runtime Web inference rather than relying on Transformers.js pipelines for every operation.

Do not unnecessarily remove Transformers.js components still required for tokenization, existing text processing or compatibility.

Implement verified, persistent model storage through OPFS where available, with a compatible fallback.

Requirements:

- Pinned model versions and URLs.
- SHA-256 verification.
- Atomic installation.
- Corruption recovery.
- Interrupted-download recovery.
- Download progress reporting.
- Storage quota handling.
- Explicit model removal.
- Offline inference after installation.

Retain a single heavyweight model slot on weak hardware unless testing justifies another arrangement.

Preserve or improve the existing 45-second idle release and 90-second worker termination behavior.

Investigate whether these durations remain optimal with smaller models and faster session creation.

Measure the entire cold-start sequence separately from cached session recreation.

Previous cloud results of approximately 240 ms session reload do not establish that the same result is achievable on our laptop.

Avoid repeated model switching, unnecessary downloads and stale queue processing.

12. AI text model upgrade

Primary replacement candidate:
https://huggingface.co/Tamarillo/ai-text-forensics-guard-tiny-en

Artifact:
"onnx/model_quantized.onnx"

Expected size:
"70,426,604 bytes"

Expected SHA-256:
"8d340b157e6d04f55b50571fbb80b0d83124bc3b9ec2c3a60427ce899d1c7485"

Compare against the existing pinned TMR Q8 model.

Preserve:

- "AI_TEXT_WORD_MINIMUM = 35".
- Existing English and Latin-script eligibility guards.
- Explicit disclosure detection.
- Existing user controls.

Use 0.95 as the initial experimental auto-hide threshold.

Independently verify the actual model's tokenizer configuration, label mapping, attention masks, input names, truncation and output probability calculation.

Evaluate particularly:

- 35–75-word posts.
- 75–150-word posts.
- Longer posts.
- Casual social-media writing.
- Human-edited AI text.
- Non-native English writing.

Research found a substantial short/medium-text improvement but weaker performance on some long and human-edited content.

Do not assume ModernBERT universally dominates the existing model.

Retain the best validated behavior without imposing two-model inference on every post.

13. Content cache safety

Improve exact content caching without unsafe perceptual verdict sharing.

Use:

- Canonical X media identifiers where identity is reliable.
- Exact content hashes.
- In-flight request deduplication.
- Versioned model, precision and preprocessing cache keys.
- Appropriate invalidation on model changes.

Account for different resolution and compression variants of the same media because the detector may produce different scores on them.

Do not blindly reuse a verdict derived from a low-resolution image for a higher-resolution version.

Never transfer a hard-hide verdict between distinct images solely because their perceptual hashes match.

Gemini's actual experiments found 40–48% false-merge rates between genuine photos and AI-edited versions using common perceptual hashes.

Do not implement this unsafe optimization.

Preserve user overrides and prevent old model scores from contaminating new model classifications.

14. Semantic filtering — second implementation phase

After the vision and text inference paths are stable, investigate:

https://huggingface.co/minishlab/potion-base-8M

Actual tested ONNX artifact size:
30,240,854 bytes.

Research reported extremely fast embedding inference, but its classification validation was too small for production auto-hide decisions.

Use it initially for:

- Improved custom topic matching.
- Semantic candidate selection.
- Ragebait candidate scoring.
- Organic promotion candidate scoring.
- Engagement bait recognition.

Preserve existing deterministic and contextual safeguards.

Do not automatically hide content based on embedding similarity alone.

Require larger evaluation datasets and corroborating evidence before enabling new semantic classifiers by default.

Protect satire, friendly banter, political disagreement, legitimate criticism, news, independent project launches and genuine recommendations.

Only load the semantic model when its features are enabled and resource constraints permit.

15. Browser and extension integration

Use the existing project architecture wherever practical.

Integrate Sieve's inference engine, not its independent background worker, all-sites permissions, content scripts, popup or settings interface.

Review the existing offscreen document and worker lifecycle before making changes.

Test the complete real MV3 offscreen lifecycle using the supported browser APIs, not merely an extension HTML page opened as a tab.

Verify:

- Offscreen creation.
- Messaging.
- Worker initialization.
- Session release.
- Worker termination.
- Model installation.
- Cancellation.
- Cross-origin image retrieval.
- CSP compatibility.
- Runtime asset packaging.
- Browser restart recovery.

Only request permissions necessary for X Algorithm's actual operation.

No broad all-sites permission should be introduced merely because Sieve uses it.

Keep all inference local.

Do not introduce mandatory external inference APIs or recurring server costs.

16. Licensing and distribution

Preserve appropriate MIT and Apache-2.0 notices and attribution.

Independently review the license governing Sieve's released weights and derivative quantized artifacts.

Sieve's source-code license does not, by itself, settle every model-weight or upstream dataset issue.

Resolve distribution terms before bundling, hosting or publishing derived weights.

Downloading directly from upstream is not automatically a solution to licensing restrictions.

If derivative distribution remains unresolved, keep the quantized artifact in development testing and identify a compliant
Sieve's source-code license does not, by itself, settle every model-weight or upstream dataset licensing issue.

Resolve distribution terms before bundling, hosting or publishing derivative weights.

Downloading directly from upstream is not automatically a solution to licensing restrictions.

If derivative distribution remains unresolved, keep the quantized artifact in development testing and identify a compliant distribution strategy.

Do not introduce any mandatory paid infrastructure, inference APIs or recurring server expenses.

17. Local research artifacts

All supplied Gemini research artifacts are located in:

"D:\x-algorithm\research"

Inspect this directory before beginning implementation.

Extract the archives into organized subdirectories and verify their checksums.

Preserve the original research artifacts so that experiments remain reproducible.

Add appropriate exclusions to ".gitignore" to prevent accidentally committing:

- Downloaded model weights.
- Quantized ONNX binaries.
- Large evaluation datasets.
- Research archives.
- Temporary benchmark outputs.
- Browser profiles.
- Authentication data.
- Machine-specific temporary files.

Small reproducible scripts, integrity manifests, engineering documentation and relevant regression fixtures may be committed when licensing permits.

Do not publish model weights or restricted evaluation data without resolving redistribution requirements.

18. Full-system performance optimization

Model inference latency alone is not our ultimate performance metric.

The extension must feel genuinely lightweight and responsive during normal X usage.

Investigate and optimize the entire processing path:

- Network response interception.
- Timeline transformation.
- DOM observation.
- Candidate extraction.
- Country cache lookups.
- Cross-context messaging.
- Image fetching.
- Image decoding.
- Image preprocessing.
- Text tokenization.
- Neural model initialization.
- Neural inference.
- Classification cache writes.
- Filtering decisions.
- UI updates.
- Garbage collection.
- Worker termination.

Identify actual bottlenecks through profiling rather than assumptions.

Pay particular attention to:

- Repeated model initialization.
- Excessive message passing.
- Duplicate inference requests.
- Unnecessary DOM traversal.
- Large temporary image buffers.
- Repeated image decoding.
- Excessive storage writes.
- Memory duplication between workers and offscreen documents.
- WASM linear-memory retention.
- CPU contention with Chromium's renderer and compositor.

Investigate whether transferable ArrayBuffers, bounded image decoding, reusable preprocessing buffers and improved worker scheduling offer measurable benefits.

Do not introduce unsafe optimizations or reduce detection coverage to improve benchmark numbers.

19. Real performance targets

The following are desired engineering outcomes, not results you may claim without measurement.

Low-end Windows hardware

Our development laptop has approximately 4 GB RAM, an older Intel integrated GPU and limited CPU performance.

Aim for:

- Substantially faster model initialization.
- Lower retained memory consumption.
- Reduced model-switching delays.
- Smooth scrolling with all filtering features enabled.
- Responsive extension controls.
- No browser crashes or resource exhaustion.
- Reliable inference cancellation.
- Approximately 1–2 seconds of warm image inference where achievable.
- Meaningfully improved AI-image detection accuracy.
- Significantly faster AI-text inference.

The original Sieve QUInt8 cloud benchmark measured approximately 808 ms of warm inference, compared with 508 ms for the original Tamarillo image model.

Therefore, do not assume that Sieve is inherently faster at every individual operation.

Its primary advantages are significantly stronger detection accuracy, smaller weights and potentially faster initialization.

Measure whether those advantages translate into a better overall browsing experience.

Modern hardware

On devices supporting reliable hardware WebGPU, aim for substantially faster inference without unnecessarily limiting capable hardware to low-end settings.

Investigate sub-second and potentially sub-200 ms image detection where the available hardware permits.

Do not invent measurements for hardware you cannot access.

Universal requirements

Regardless of hardware:

- Known country exclusions must remain immediate.
- Neural workloads must not block deterministic filtering.
- No stale inference result may affect an unrelated or recycled DOM element.
- User preferences must remain responsive.
- Memory consumption must remain bounded.
- Failed inference must not produce a fabricated classification.
- Model downloads must not repeatedly occur during normal browsing.

20. Benchmark methodology

Establish a measured baseline before integrating major changes.

Compare at least these configurations:

A. Original stable Antigravity build at "2e7630e".

B. Relevant validated Dot experimental build.

C. New Sieve FP16 implementation.

D. New Sieve QUInt8 implementation.

E. Final integrated release candidate.

Include an extension-disabled control to distinguish X's native browser jank from extension-induced regressions.

Where relevant, compare:

- Extension disabled.
- Country filtering only.
- All deterministic filters enabled.
- AI image filtering enabled.
- AI text filtering enabled.
- All features enabled simultaneously.

Use comparable hardware, browser settings, timeline fixtures and experimental conditions.

For live X measurements, disclose feed variability and avoid presenting unmatched sessions as controlled comparisons.

Run multiple repetitions rather than relying on a single measurement.

Record:

- Cold-start initialization time.
- Cached model initialization time.
- First inference latency.
- Warm inference median, p95 and maximum.
- Image fetch and decode time.
- Queue waiting time.
- Complete time from post discovery to filtering decision.
- Frames exceeding 16.7 ms, 33.3 ms and 50 ms.
- Frame-time p50, p95 and p99.
- Main-thread long tasks.
- Total CPU time.
- Peak and retained memory.
- Private committed memory where measurable.
- Model download size.
- Cache hit rates.
- Inference cancellation rates.
- Duplicate inference avoidance.
- Browser crashes and worker failures.

Distinguish page JavaScript heap, extension-context memory, worker memory and whole-browser process memory.

Do not represent whole-Chromium RSS as the extension's isolated memory usage.

Document the actual environment and limitations of every benchmark.

21. Automated correctness and regression testing

Run all existing repository tests and inspect the existing package scripts.

Extend the test suite where necessary.

Cover at least:

Country filtering

- Numeric account identity.
- Handle changes.
- Country and region inheritance.
- Cold cache initialization.
- L0/L1/L2 consistency.
- Cache eviction and recovery.
- Large blocked-account populations.
- Deep scrolling.
- Quote tweets.
- Reposts.
- Nested timeline structures.
- Unknown account handling.
- Smooth and Strict modes.
- Preference changes during active filtering.
- Rate-limited verification.
- Browser restart persistence.
- Neural inference saturation.

Retain the existing stress-test guarantees and run at least 5,000 representative fixture posts where practical.

Require zero known-country exclusion leaks in deterministic regression fixtures.

Do not describe unknown or unverified account locations as confirmed leaks.

Neural inference

- Correct model input/output handling.
- FP16 and QUInt8 compatibility.
- Backend initialization failure.
- WebGPU device loss.
- WASM fallback.
- Numerical self-test failure.
- Model corruption.
- Interrupted downloads.
- Invalid model checksums.
- Unsupported operators.
- Invalid or oversized images.
- Unsupported image formats.
- Failed image downloads.
- Image decoding errors.
- Conditional second-pass inference.
- Degradation abstention.
- Confidence threshold handling.
- Cache invalidation after model changes.

Scheduling and concurrency

- Rapid scrolling.
- Recycled timeline DOM elements.
- Switching tabs.
- Closing X tabs.
- Changing filtering preferences.
- Disabling AI features during inference.
- Model switching.
- Concurrent model initialization requests.
- Cancelling queued inference.
- Cancelling stale downloads.
- Worker termination during inference.
- Offscreen document recreation.
- Browser restart.
- Multiple X tabs requesting inference simultaneously.

Ensure all race conditions are handled correctly.

Content filtering

- Explicit AI disclosures.
- Genuine AI-related news.
- Quoted AI disclosures.
- Human-created artwork.
- AI-generated images.
- Screenshots and memes.
- Organic promotions.
- Native advertisements.
- Affiliate spam.
- Independent project announcements.
- Sarcasm.
- Satire.
- Friendly banter.
- Legitimate criticism.
- Political disagreement.
- Quoted inflammatory statements.

Existing safeguards must not regress.

Packaging

Verify successful builds and appropriate runtime assets for:

- Chrome desktop.
- Microsoft Edge desktop.
- Edge Android.

Verify that packaged builds contain all necessary WASM and JavaScript runtime assets.

Check manifest permissions, CSP, extension service-worker behavior, model asset resolution and runtime compatibility.

Do not count successful Android packaging as physical Android runtime verification.

22. Live authenticated X testing

After automated tests pass, use the locally installed Chrome or Edge browser and the existing authenticated X session to perform real-world testing.

Use supported browser automation tools where available.

Do not request account credentials unnecessarily.

Do not post, reply, like, repost, follow, unfollow or otherwise modify the user's X account.

Load the development extension separately and preserve the original installed extension and its settings.

Avoid running two competing X Algorithm builds simultaneously during measurements.

Test:

- Home timeline.
- Following timeline.
- Search results.
- User profiles.
- Replies and conversations.
- Quote tweets.
- Reposts.
- Media-heavy timelines.
- Continuous deep scrolling.
- Rapid scrolling.
- Multiple browser tabs.
- Settings changes during active browsing.

Specifically investigate whether any known excluded-country posts remain visible.

Verify actual rendered content rather than relying exclusively on internal audit logs.

Check native advertisement filtering, organic promotions, explicit AI disclosures and neural classifications.

For AI-image accuracy, use independently labeled samples or reliably disclosed generated images. Do not treat the model's own prediction as ground truth.

If a leak, incorrect classification or performance regression is discovered:

1. Reproduce the problem.
2. Identify the root cause.
3. Fix the underlying implementation.
4. Add a regression test.
5. Repeat the relevant live verification.

Do not simply document reproducible problems and stop.

Restore the original extension state when testing concludes.

23. Low-end hardware and extended soak testing

Perform sustained testing on the actual 4 GB RAM Windows laptop.

Run approximately 15–30 minutes of representative scrolling and browsing where practical.

Monitor:

- Total browser memory.
- Extension-context memory where measurable.
- Worker lifecycle.
- Private committed memory.
- System paging where observable.
- CPU saturation.
- Frame pacing.
- Queue accumulation.
- Cache growth.
- Model reload frequency.
- Browser responsiveness.
- Extension settings responsiveness.

Verify that resource consumption stabilizes rather than increasing indefinitely.

Investigate memory leaks, growing queues and repeated model reinitialization.

Test both continuously active scrolling and periods of inactivity followed by resumed browsing.

Test recovery after idle model release and full worker termination.

The implementation must remain usable on the weakest supported hardware without unnecessarily restricting stronger hardware.

Avoid running several memory-intensive benchmark processes simultaneously on the 4 GB machine.

Use sequential testing where necessary.

24. User experience and interface

Preserve the existing extension's identity, settings and core interface.

Improve the neural filtering experience where useful.

Consider:

- Clear model installation progress.
- Model readiness indicators.
- Automatic hardware backend selection.
- Transparent CPU/GPU fallback status.
- Optional manual backend override for troubleshooting.
- Conservative, Balanced and Aggressive sensitivity modes if validated.
- Explicit classification reasons.
- Reversible user overrides.
- Clear distinction between deterministic and probabilistic filtering.
- Meaningful handling of uncertain results.
- Model storage management.
- Useful performance diagnostics.

Do not overwhelm ordinary users with technical settings.

Choose sensible automatic defaults.

Expose advanced controls only where they provide meaningful value.

Avoid unnecessary visual changes or complete UI redesigns unrelated to the engineering objectives.

Do not describe probabilistic AI classifications as guaranteed proof of AI authorship.

25. Independent architectural judgment

The supplied research is a starting point, not an instruction to blindly implement every recommendation.

You are expected to independently challenge it.

If you discover a better solution, investigate and test it.

If an existing implementation is superior to a proposed replacement, retain the existing implementation.

If a new technique fails accuracy, compatibility or performance validation, reject it and identify a better alternative.

Investigate promising improvements beyond the supplied research when justified, including:

- More efficient inference operators.
- Better model initialization strategies.
- Improved model serialization.
- More reliable hardware capability detection.
- Better resource-aware scheduling.
- Improved model-specific preprocessing.
- Stronger classifier calibration.
- Safe cache optimization.
- More accurate contextual content classification.

However, do not perform a speculative full-system rewrite simply because a newer architecture appears theoretically attractive.

Prioritize measurable product improvements.

Do not introduce unnecessary dependencies, architectural complexity or maintenance burdens.

26. Autonomous engineering workflow

You are authorized to perform routine development work required to accomplish this assignment, including:

- Reading and modifying project files.
- Creating an isolated development branch.
- Installing necessary development dependencies.
- Running local commands.
- Downloading publicly available model artifacts.
- Running tests and benchmarks.
- Building development packages.
- Using supported browser automation for read-only testing.
- Debugging failures.
- Reverting unsuccessful experimental changes.
- Creating commits.
- Pushing the isolated integration branch to GitHub.

Use the available tools to complete the work directly.

Do not unnecessarily delegate routine engineering decisions back to me.

Do not stop after completing an individual benchmark, experiment, model integration or bug fix.

After each milestone:

1. Record the results.
2. Evaluate whether the result satisfies our objectives.
3. Identify the highest-value remaining improvement.
4. Implement or investigate that improvement.
5. Run relevant verification.
6. Continue until the release candidate meets the acceptance criteria or a genuine blocker prevents further progress.

Progress updates are informational checkpoints, not requests for permission to continue.

If an approach fails, investigate alternatives rather than abandoning the entire objective.

Respect actual tool permissions and approval requirements. Do not attempt to bypass sandbox protections, browser security mechanisms or platform restrictions.

Do not perform destructive operations, introduce paid services, expose private credentials, publish a release or merge into protected branches without explicit authorization.

If a genuine system limitation prevents further work, document the exact blocker, preserve the working state and provide reproducible continuation instructions.

27. Engineering journal and evidence

Maintain a concise but comprehensive engineering journal throughout development.

For every significant experiment or implementation change, record:

- Hypothesis.
- Relevant source files.
- Implementation details.
- Test methodology.
- Measured results.
- Accuracy impact.
- Performance impact.
- Regression risks.
- Decision to retain, revise or reject.
- Associated commit.

Preserve relevant benchmark scripts and raw results.

Where possible, create machine-readable benchmark output to simplify future comparisons.

Distinguish clearly between:

- Independently reproduced results.
- Supplied Gemini experimental results.
- Published upstream results.
- Local hardware measurements.
- Synthetic benchmark results.
- Engineering deductions.
- Untested hypotheses.

Do not fabricate evidence or claim tests were executed when they were not.

28. Release acceptance criteria

The final release candidate should satisfy the following requirements.

Correctness

- Existing automated tests pass.
- New regression tests pass.
- Known-country deterministic fixtures exhibit zero exclusion leaks.
- Existing filtering functionality remains operational.
- User settings and overrides remain intact.
- No newly introduced serious false-positive regressions.
- Correct handling of inference failures and uncertainty.

Accuracy

- The proposed image detector demonstrates a substantial improvement over Tamarillo Tiny on comparable labeled datasets.
- Default thresholds are calibrated using independent validation data.
- QUInt8 and FP16 are evaluated separately.
- The default auto-hide false-positive rate is conservatively controlled.
- Modern generated images and recompressed images receive meaningful coverage.
- Text detection improvements are supported by appropriate social-media-length evaluation.

Performance

- Improved or acceptably bounded end-to-end filtering latency.
- Reduced model initialization overhead where achievable.
- Improved model download size.
- Bounded memory usage.
- No significant scrolling regression relative to the stable build.
- Correct inference cancellation and model lifecycle behavior.
- Reliable CPU fallback.
- Validated GPU acceleration wherever testable.

Compatibility

- Chrome desktop builds and runs successfully.
- Edge desktop builds and runs successfully where testable.
- Edge Android packaging succeeds.
- Physical Android runtime limitations are disclosed if untested.
- No unnecessary extension permissions.
- No mandatory cloud inference.
- Appropriate licensing and attribution.

If a proposed feature cannot satisfy these criteria, do not enable it by default simply to claim completion.

Keep experimental features isolated behind appropriate controls when necessary.

29. Final deliverables

At the end of the assignment, provide:

A. Source code

A clean integration branch containing all accepted implementation changes.

Push the branch to GitHub when ready, without merging into main or publishing a release.

Provide the exact branch name and final commit SHA.

B. Installable development builds

Produce tested development packages for desktop and Edge Android using the existing project packaging mechanisms.

Provide exact local file paths.

State which packages were actually installed and executed versus only successfully built.

C. Before-and-after benchmark report

Compare the original stable build, relevant experimental builds and the final release candidate.

Include:

- Image detection accuracy.
- Text detection accuracy.
- False-positive rates.
- False-negative rates.
- Model sizes.
- Cold initialization latency.
- Warm inference latency.
- End-to-end filte
