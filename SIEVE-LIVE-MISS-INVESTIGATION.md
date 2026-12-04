# Sieve image misses on authenticated X

## Confirmed findings

- Chrome's Advanced screen showed Sieve QUInt8 selected, developer diagnostics enabled and the stored 23,820,955-byte weight SHA-256 verified. The live For You response identified the Sieve model on cache and worker results. Browser control reconnected after confirming that Chrome was running, the connector extension was enabled and the native host manifest was valid.
- The prior article scanner skipped profile routes and omitted photos inside quoted cards. The updated scanner covers profile timelines and quoted media, keeps the quote's own media and disclosure separate from the outer author's, and leaves direct post links available for viewing. The first profile retest captured six hidden photo entries with the visible X disclosure label.
- Smooth-mode posts with unresolved locations previously skipped neural admission while lookup was pending. Smooth mode now uses its current hard verdict for admission. A known country/account block and Strict withholds still take precedence. Updated code rechecks the post's own current hard verdict when country data changes and again before neural matches are recorded. Unrelated location updates previously invalidated all pending results.
- Search included post `2128066741708443686` with the standalone caption `#AIart`. The old disclosure matcher missed the caption. Its sampled image scored 0.1563 in Chrome and 0.1405 natively. A lower confidence threshold in the requested range would leave that post visible. The new rule covers standalone, attached artwork declarations and narrow first-person descriptions. It covers `#AIart` and `#AIイラスト` as standalone tags. Discussion and question fixtures remain unflagged. Quote disclosures require a photo attached to the quoted author.
- Two 168×168 images on For You post `2128761928675684587` abstained at d12 0.50124 and 0.50122. X returned identical bytes for their 240×240, small, medium and original URLs. The rendition change was discarded. The untouched guard also abstained on the original responses. No sample established that an ordinary, independently labeled genuine photo was wrongly suppressed by the guard.

## Signed-in observations

Each row counts post/photo combinations observed within the mounted DOM. A post with multiple photos contributes multiple rows. The feed and Search changed between scans, so the counts describe the sessions rather than a matched causal comparison.

| Surface | Before observed | After observed | After with an AI trace | After marked hidden |
|---|---:|---:|---:|---:|
| Search Top and Latest | 13 | — | — | — |
| Search Latest with image query | — | 6 | 3 | 1 |
| For You | — | 9 | 8 | 0 |
| Following | — | 1 | 1 | 0 |
| Profile | — | 9 | 3 | 6 |
| Search targeted to the disclosed artist | — | 40 | Disclosure path | 40 |
| Search targeted to a high-scoring artist | — | 3 | 2 completed | 2 |

Two posts were matched across sessions. Post `2128066741708443686` had no hide marker before and was hidden after as “Author disclosed AI-generated content.” Its URL and ID were observed in both sessions. Post `2128475179903029721` had no hide marker before and was later hidden and recorded as “Likely AI-generated image” on a Sieve service-cache hit of 0.9999186648. In the same retest, post `2128490437237461271` ran new inference and was hidden and recorded. Its first logit was 10.61916, no second pass was needed, its final calibrated score was 0.9999799881, and the detector reported 705.5 ms fetch/decode and 7717.1 ms preprocessing/inference. The browser trace confirmed the audit write succeeded. The third photo did not have a completed result in that snapshot.

The 13 original Search entries had zero visible DOM hide markers during collection. The same-byte replay scored five of those images above 0.95, including both images associated with a quoted post. That replay demonstrates that some visible images scored high offline. The pre-change extension lacked per-image diagnostics, so the live queue state for those exact entries cannot be recovered retroactively.

The inspected Media tab showed 10 loaded image elements and zero tweet articles. The grid is outside the article scanner, and this change does not add a grid-specific scanner. Reposts were present in the profile or feed snapshots where marked by X's social context. A matched per-repost hide and audit record has yet to be captured. The 40-photo result verifies the explicit disclosure path. The requested 30–50 *complete live neural traces* were not obtained. Chrome DevTools detached during the longer Search follow-up. Local records preserve the individual stages observed so far.

The expanded artist Search sampled 12 photo entries. 10 reached a terminal neural result and 10 were hidden with a confirmed audit write. The per-image scores came from {'service-cache': 10}.  Raw records are preserved in `research/results/sieve-live-neural-expanded.json`. This expanded capture still fell short of 30–50 completed live neural traces.

## Same-byte Chrome and native replay

The Chrome dedicated worker and native ONNX Runtime consumed the same saved X CDN file for each row. Browser decoding used Chrome's bitmap/canvas path. Native decoding used Pillow and ran the same JS resizing, crop and normalization before inference. Some logits differed, and all 13 decisions at 0.95 agreed. No paired Search image abstained. These numbers are an inference replay and do not prove that the extension queued and hid those particular cards.

| File | Post ID | Chrome first logit | Chrome second logit | Chrome score | Native score | Chrome block / d12 |
|---|---|---:|---:|---:|---:|---:|
| 00.bin | 2128835027865923828 | -5.6630 | — | 0.0042 | 0.0042 | 1.047 / 0.672 |
| 01.bin | 2128834537438466106 | 1.0419 | 2.3318 | 0.8684 | 0.8820 | 1.032 / 0.670 |
| 02.bin | 2128834207472562327 | 10.6525 | — | 1.0000 | 1.0000 | 1.033 / 0.649 |
| 03.bin | 2128834207472562327 | 8.5398 | — | 0.9998 | 0.9998 | 1.054 / 0.679 |
| 04.bin | 2128833796699308379 | 4.5970 | — | 0.9918 | 0.9854 | 1.038 / 0.652 |
| 05.bin | 2128833254744609209 | 2.4643 | — | 0.9349 | 0.9457 | 1.089 / 0.638 |
| 06.bin | 2128833254744609209 | 2.0878 | — | 0.9079 | 0.8949 | 1.001 / 0.658 |
| 07.bin | 2128831864194396387 | 1.2460 | -0.2087 | 0.6723 | 0.5867 | 0.942 / 0.637 |
| 08.bin | 2128831804542947405 | -1.3756 | — | 0.2358 | 0.2288 | 0.946 / 0.577 |
| 09.bin | 2128475179903029721 | 9.2169 | — | 0.9999 | 0.9999 | 1.048 / 0.669 |
| 10.bin | 2128066741708443686 | -1.8863 | — | 0.1563 | 0.1405 | 1.062 / 0.658 |
| 11.bin | 2128504532954956269 | 8.7118 | — | 0.9999 | 0.9999 | 1.021 / 0.694 |
| 12.bin | 1779177978259521916 | -1.8302 | — | 0.1638 | 0.1607 | 1.083 / 0.613 |

## Threshold sweep

The saved labeled set has 120 generated and 120 genuine images. This is the existing set, not independent calibration of the changing live feed.

| Threshold | Generated detected | Genuine flagged |
|---|---:|---:|
| 0.90 | 98/120 | 1/120 |
| 0.92 | 97/120 | 1/120 |
| 0.94 | 94/120 | 1/120 |
| 0.95 | 93/120 | 0/120 |

The threshold stays at 0.95. Search captions and scores provide individual explanations but do not make an independently labeled live evaluation set.

## Timing and verification

Three earlier completed live worker samples had median fetch/decode of 373 ms and median preprocessing/inference of 2.56 s. The later neural hide took 7.72 s in preprocessing/inference. These runs had no matched throughput or cold-start control. They point to model work as the larger measured stage on this laptop, while CDN latency and queue wait can still matter. Queue admission and stale result handling were addressed in this change. Lower-level preprocessing and kernel optimization remain open pending a controlled trace.

Typecheck and both package-contract checks passed, and the desktop and Edge Android directories built. The complete repository suite passed 100 tests with one opt-in local-weight test skipped. The actual weights ran in Chrome in the signed-in extension and the separate same-byte replay.

## Local evidence

- `research/results/sieve-live-*-before.json` and `sieve-live-*-after.json` preserve the per-card public media observations from DevTools.
- `research/results/sieve-live-browser-replay.json` contains browser first and second pass logits, dimensions, quality statistics and scores. `sieve-live-native.json` contains native scores, original byte SHA-256 and the separate quote-rendition probe.
- In developer diagnostics mode, inspect an article's `data-xa-ai-trace` in DevTools. It reports queue submission, cache tier, raw logits when computed, quality, calibrated score, model, threshold, result applicability, DOM hide marker and whether its neural block was recorded. A cache hit has a score but no new raw logits. The local trace is omitted in ordinary use.
- The local photo corpus, raw session captures and replay scripts are under ignored `research/`. No model or browser data is included in the commit.
