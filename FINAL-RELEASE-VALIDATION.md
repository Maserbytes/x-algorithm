# X Algorithm release candidate validation

## Build and defaults

The candidate includes Dot's reviewed Sieve Auto precheck from 3dc0b256b905065c2529e696a7f2c1e3275728c8, independently integrated as 09f58d1. The QUInt8 and Auto paths share the same quality gate. Rejected images preserve the resident text detector and skip Sieve allocation. Eligible cold images reuse the decoded buffer. A GPU or WASM verdict remains keyed to its actual precision.

Keep the established production defaults. Use one WASM thread, retain the current residency and queue policy, and keep Sieve Auto, ModernBERT and Potion opt-in. Keep existing deterministic country/account policy and the existing classifiers. The source-only branch does not distribute the experimental weights. The browser packages contain the verifier and local model import UI. Weight redistribution remains outside this candidate.

## Matched Chrome comparison

The existing authenticated Chrome session replayed six PageDown inputs on the same X Top search, AI art, in the same temporary tab. The extension manager initially showed On. We disabled the extension for the control, enabled the protected stable 2e7630e build from the installed path, and restored and reloaded the 09f58d1 build. Inputs were matched. X's personalized results, media, scroll distances and background activity varied. Each row is one short sample.

| Build | Renderer task seconds | Renderer script seconds | Final page JS heap | Scroll distance |
| --- | ---: | ---: | ---: | ---: |
| Extension disabled | 1.73 | 0.91 | 73.6 MiB | 2,800 px |
| Protected stable 2e7630e | 1.53 | 0.82 | 81.1 MiB | 2,800 px |
| Integrated 09f58d1 | 1.85 | 0.98 | 76.6 MiB | 2,240 px |

The disabled control emitted 302 compositor BeginFrame events. A targeted repeat on the same Search route captured 364 stable and 362 candidate events, with scroll distances of 3,359 and 3,360 px. All three captured streams had p50 and p95 spacing of 16.67 ms and zero gaps over 50 ms. A separate candidate profile sample captured 824 BeginFrame events with p50 and p95 16.67 ms, p99 16.72 ms and two gaps over 50 ms. These are compositor scheduling events. Frame presentation and frame pacing under precisely identical live feed contents remain outside this comparison. Renderer cumulative task times and page heap exclude the extension worker. The short Search samples contained no completed image trace.

In an earlier installed MV3 trial the stock extension requested two threads and the runtime used one. The temporary isolated extension did use two. Sieve warm median was 3.03 s with one thread and 2.87 s with two in this trial. Whole-Chrome sampled private commit maxima were 1,958 and 1,996 MiB. CPU-time deltas across those sampled windows were 22.70 and 31.77 s while foreground activity differed. These overlapping browser measurements are not isolated extension memory or a clean threading causal comparison. The 41% isolated localhost improvement did not reproduce under this installed-extension workload.

## Accuracy and safeguards

| Saved labeled evaluation | Positives detected | Human posts incorrectly flagged |
| --- | ---: | ---: |
| Tamarillo Tiny, 0.96 | 22/120 | 3/120 |
| Sieve QUInt8, 0.95 | 93/120 | 0/120 |
| Sieve FP16, 0.95 | 87/120 | 1/120 |
| TMR, 0.98 | 96/138 | 16/204 |
| ModernBERT, 0.95 | 91/138 | 2/204 |

Image and text rows come from separate datasets. The image comparison uses the same 240-image score export and cannot estimate a zero false-positive rate or validate live GPU handling. The text comparison uses the existing held-out English dataset and shows the observed recall tradeoff. See [Sieve validation](SIEVE-ADAPTIVE-VALIDATION.md) and [ModernBERT validation](MODERNBERT-VALIDATION.md).

On identical authored moderation fixtures, balanced ragebait hiding was 16 true positives, zero false positives and 14 false negatives for both stable and current. Measured fixture median and p95 were 0.87/2.30 ms on stable and 0.58/1.36 ms on current in sequential local execution. These times do not measure feed responsiveness. Corroborated Potion candidates did not improve held-out moderation enough to deploy. See [semantic validation](FINAL-SEMANTIC-VALIDATION.md).

The full suite passed 123 tests with one optional test skipped. It includes zero known-exclusion leaks in the 5,120-post fixture for each of Smooth and Strict, mixed quote/repost and AI disclosure evidence, a 50,000-account index, and neural admission/cancellation regressions. The cold-precheck fixtures verify that both Sieve variants avoid model loads, evictions and cached verdict writes on abstentions. Automated fixture guarantees do not establish the location of unknown live accounts.

Typecheck and both package contracts passed. The final desktop and Edge Android ZIPs each contain 44 files. The unpacked desktop build ran in Chrome. Edge desktop, physical Edge Android and hardware WebGPU remain unverified.

## Sustained authenticated Chrome soak

The restored candidate ran for 15 min 30 s in the existing signed-in Chrome session. All 24 sampling intervals reported a visible candidate tab and completed four PageDown inputs. The test visited Search, Search Media, Following, For You and a public profile. It used the user's existing settings; no application preference was changed. Sampling did not observe every verdict. No browser crash or automation error was recorded in the 24 intervals.

| Observed measure | Result |
| --- | --- |
| Scroll inputs | 96 |
| First and final whole-Chrome private commit | 1,727 and 1,263 MiB |
| Median first and final minute private commit | 1,761 and 1,815 MiB |
| Peak private commit | 3,991 MiB across Chrome |
| Aggregate observed CPU time | 932.36 CPU-s over 923.66 s sampled, about one logical core on average |
| Page JS heap | 55.96–161.63 MiB |
| Renderer task time per sampled scroll interval | 2.02 s median, 8.37 s p95 |
| Sampled image trace dispositions | 20 worker, 12 service-cache and one skipped entry |
| Image worker time and image load time | 2.85 s worker-model median and 0.54 s fetch/decode median |
| Recorded final post-stage outcomes | 21 no evidence, two ambiguous, one likely, one failed |

The image counts are observed, deduplicated diagnostics and are not an overall cache-hit rate. Worker-model timing includes quality and preprocessing work and can include rejected candidates. It excludes queue wait and network fetch/decode. The worker queue field was zero for the captured worker entries; the visible-card wait and model-switch count were not available from those per-image DOM traces. The only recorded failed outcome was the existing image size/aspect guard. Hidden cards and uncertain states were observed, but the live session lacked independent truth labels for false-positive or false-negative calculations.

The Chrome process sampler tracked surviving process IDs between samples. Its CPU time may omit work by very short-lived children. The 3,991 MiB peak included about 2,746 MiB in one process marked as an extension renderer. That marker alone does not assign all bytes to X Algorithm. Peak and endpoint measurements do not establish a specific leak. An approximately 2.7 GiB renderer spike remains a low-memory release risk worth reproducing with attributable tooling.

The live scan exercised neural image and cache paths. It did not independently establish text inference and image inference both running against a known simultaneous excluded-country example. The persisted location and late-verdict test suite covers known-country precedence; the live snapshots alone cannot identify which posts were removed before DOM rendering, how many known exclusions were presented to the interceptor, or whether to treat absent country markers as a correctness score. Quote/repost and the 50,000-account index are covered by the saved deterministic suite. Raw browsing and process samples stay local under research/final.

After the test tab closed, whole-Chrome private commit fell from 1,232 MiB to 857 MiB in about 104 seconds. The extension-marked renderer that reached 2,746 MiB measured about 64 MiB after that idle sample. This records recovery in the tested session. It still leaves attribution and peak memory targets open.

Raw working evidence can be reproduced from the checkout's ignored research/final directory. The soak inputs are live-soak.json and live-soak-continuation.jsonl. OS samples are soak-chrome-process.jsonl and post-soak-idle.jsonl. No browser credentials, account storage or raw browsing records are required by the shipped packages.

## Concurrent model and country fixture

The localhost Chrome harness submitted real ModernBERT, two Sieve QUInt8 jobs and Potion through the production scheduler and worker with a local messaging shim. While all four requests were still pending, the production deterministic evaluator blocked 256/256 known-country cases in Smooth and 256/256 in Strict. All four neural jobs completed. The first image waited 2.80 s with 2.89 s of model load; the next image used the resident Sieve session and incurred no model load. The measured sequence switched heavy models once. Potion emitted both embeddings and was released with the Sieve model resident. A separate cold run observed an 8.95 s first-image wait, mostly while the first ModernBERT job loaded and ran. These controlled runs establish behavior under actual pending neural work with synthetic country labels. The signed-in timeline samples did not establish independently labeled live country accuracy.

| Development package | SHA-256 |
| --- | --- |
| x-algorithm-1.3.0-chrome-edge-desktop.zip | 6c01c32d017d0adff3366ec23b4e0f77b6ca525b434afe05b3f4b558c0e7dbb0 |
| x-algorithm-1.3.0-edge-android.zip | 4033b5572a575a4f26de119308731324807d15f1b2ed23c9f43cd210fde9f54d |
