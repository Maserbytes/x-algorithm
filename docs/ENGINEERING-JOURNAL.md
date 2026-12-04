# X Algorithm engineering journal

## Checkpoint 1 — 2026-12-03

**Protected baseline:** `2e7630e682d4be3f5f2e5698a648e50d7b54661d` on `feat/v1.3.0-architecture-rebuild`. Work goes on `dot/autonomous-optimization`. No merges or releases.

### Constraints and architecture

- Protect country/account identity decisions before rendering: the MAIN world uses the L0 blocked-ID layer and L1 country metadata, while the background service worker keeps the L2 database/mirror and coordinates native-compatible rate-limited lookups. The isolated DOM layer handles fallback and late metadata. Content and neural results must not restore hard-blocked cards.
- Disclosures and deterministic ad/content signals are distinct from neural classification. The desktop offscreen worker serializes local text/image detection and optional semantic embeddings. Text is English-only and minimum-length gated; the image model reads the X CDN small photo variant before a 224×224 crop. Edge Android feed classification is disclosure/rules-only; the dashboard can still run an explicitly requested local embedding benchmark in its own worker.
- Preserve thresholds, optional features, existing databases/settings, privacy, Chrome/Edge/Edge Android compatibility, and native scrolling. No new permissions, external inference, or rate-limit workarounds. Use the cloud for build/test; do not spend a Codex run on routine work.

### Verification

| Check | Baseline | Checkpoint |
| --- | --- | --- |
| TypeScript | Pass | Pass |
| Vitest | 55/55 | 58/58, including new worker lifecycle regressions |
| Build, package, ZIP integrity | Desktop and Android built and packaged | Desktop and Android built and packaged |
| Content benchmark | Ran | Ran; content scoring code unchanged |
| Browser E2E, stress, end-to-end model suite | Could not run here | Not qualified; no browser-based performance claim |

The cloud execution environment exposed 9 logical CPUs, about 9.7 GiB reported memory, Node 24.22.3, and no visible GPU device. The system Chromium launcher was incomplete. A downloaded, version-matched Chrome for Testing binary ran its version check, but the execution environment denied the browser's required socket operation, including on the approved execution path. No changes to the browser or host security were made. No authenticated X, Windows low-end, or physical Android validation was performed. The built country/DOM entry points are byte-identical to baseline at this checkpoint.

### Findings and decisions

1. **Fix worker lifecycle before adding acceleration.** A fake-clock test reproduced dispatch of new inference while a previous ONNX session was being disposed at the 45-second idle boundary. The offscreen scheduler now waits for the release acknowledgement; a hung or failed release terminates the worker and allows fresh work to proceed. A successful release keeps the worker idle for another 45 seconds before termination. Test coverage includes a delayed release, idle termination without repeat release, and a hung release with late replies from the discarded worker. This is a correctness/resource-overlap fix, not a measured inference speedup.
2. **No live batching change.** Reproduce with `node scripts/bench-image-kernel.mjs /path/to/model.onnx`. Download the exact [pinned FP32 ONNX weights](https://huggingface.co/Tamarillo/ai-image-forensics-guard-tiny/resolve/9f10e7139ec3d3a1a408ca1fd66b9a24e9600f9c/onnx/model.onnx). CPU-only Node WASM, one thread, fixed preprocessed synthetic tensors, six warm runs per shape in rotated order. Session init after the file read: 1.46 s. First inference: 544 ms. Warm batch medians: 504 ms for one, 951 ms for two (476 ms/image), 1,967 ms for four (492 ms/image). First-input logits matched across these shapes. The Node process peak RSS across all shapes was ~733 MiB, not browser or incremental WASM memory. The ~6% median throughput gain for batch two does not justify nearly doubling time to return the first result on this evidence. This excludes network, decoding, preprocessing, disk-cache behavior, Chrome worker overhead and real feed load; it does not validate the reported Windows latency or detection quality.
3. **Do not enable threads or WebGPU by default yet.** [ONNX Runtime's Web guidance](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html) requires cross-origin isolation for browser WASM threads. A Node WASM probe worked at one thread, but the multi-thread paths failed on runtime loading; this is an environment/runtime setup failure, not a speed comparison. Before any production change, verify isolation, asset loading/CORS, CPU contention and one-thread fallback in a real extension context. For WebGPU, require adapter/session success and actual latency/score comparisons; no compatibility claims from CPU-only execution.
4. **Do not shrink the Android bundle by stripping shared ORT assets.** A build experiment reduced the archive from 27.06 to 6.69 MiB, but source review found the Android dashboard's manual neural embedding benchmark points to `ort/`. The experiment was reverted rather than removing a feature. A future packaging change needs a direct smoke test for that dashboard path.
5. **Separate accuracy from latency.** The [pinned model family card](https://huggingface.co/Tamarillo/ai-image-forensics-guard-tiny) reports material degradation on recompressed media. Its published results are not independent evidence for X Algorithm's higher threshold. [Bouncer](https://github.com/imbue-ai/bouncer) shows how a competitor separates semantic filtering and dedicated detection, with optional model backends. Its repository is AGPL-3.0; no code was reused. Treat the product as inspiration, not a locally matched performance comparison.

### Next passes

- Evaluate the exact image model and one small license-compatible candidate on labeled public images with source identity tracked across controls and recompression; include photos, digital/human artwork, screenshots and mixed/edited images. Mark uncertain labels and report abstentions. Keep candidate tuning separate from the held-out comparison. Keep original model/threshold as default until the evidence supports a change.
- Benchmark a fresh extension profile, local asset cache, and resident model separately on supported real hardware. Report download/worker startup/preprocessing/queueing/inference independently. Test throughput together with time to first result, peak memory, and scrolling responsiveness with an extension-disabled control.
- Before release candidacy, run fixture E2E/stress/model suites, browser restarts, and live authenticated scrolling/original country exclusions on approved hardware. Physical Android remains a separate check. No model-weight or country-filter change is in this checkpoint.


## Checkpoint 2 — paired image evaluation

See [Image detector pilot v1](evaluation/IMAGE-PILOT.md) for exact model provenance, source manifests and reproduction steps. The dynamic INT8 graph is experimental and not shipped. Main pilot single-threaded Node WASM warm latency was 706 → 399 ms (43% less time); a reverse-order replay measured 603 → 383 ms (36% less time). The file decreased from 88.53 MB to 25.24 MB. Neither graph marked any of the 27 human image sources for hiding at the current threshold, but both marked only 4 of 32 older generated originals. On the controlled JPEG variants the counts were 4 and 5. This is evidence for a promising performance candidate, not general accuracy or permission to loosen the threshold.

Validation used the cloud only: 58/58 tests, typecheck, build, content benchmark, model smoke tests and the image pilot. The release/browser/physical-device gates remain unverified. Live X cloud navigation is separately blocked by the browser origin permission before sign-in; this is not the shell browser socket failure. Keep all automated work in the cloud and reserve the owner’s PC for approved authenticated live X verification. No production code, thresholds, permissions, model files, or country logic changed.

Expanded the check in the same session with 24 newer generated images from PAM∃LA. Both graphs marked 2/24 originals and 3/24 after JPEG recompression. No graph or threshold was promoted; compare different detectors before investing in production acceleration for this model. The pilot manifests and aggregate results contain no images or model binaries.

## Checkpoint 3 — country audit attribution and evidence

While the image comparisons ran, I reproduced a legacy audit display bug: supplying a quote's handle with the outer author's account ID made the cache report the outer author's country. Older log rows also treated an unknown filtering stage as pre-render, and generic re-evaluations could overwrite a recorded country decision's evidence. The audit viewer now resolves a matched quote/repost to its own identity, distinguishes current-cache location from captured evidence, and displays an unknown stage honestly. A generic country row does not replace a recorded observation. No cache, country rules, pre-render transformer, filtering transport, request budget or database schema changed.

Four regressions cover quote attribution, stale/rebound handles, explicit unknown captured evidence, and low-detail overwrites. Typecheck, full Vitest (62/62), content benchmark, two builds, packaging and ZIP integrity passed. Built timeline and pre-render scripts are byte-identical to checkpoint 2. The browser and live-device verification gates remain outstanding.

## Checkpoint 4 — promotion false positives and model alternatives

The organic filter treated quoted scam language as the author's own ad and accepted affiliate discussions/questions. It now ignores quoted claims and distinguishes direct disclosures from hashtags in discussion. Tests cover both safe examples and real sponsorship, affiliate and spam signals. Native ad logic and country rules were not changed. Typecheck, 63 tests, packaging for all three supported browser targets and content fixture checks passed; existing fixture verdicts match the previous checkpoint. The new regression fails on the previous engine.

The [compact detector comparison](evaluation/COMPACT-DETECTORS.md) found no qualified replacement on the independent controls. GPTTrace showed much higher recall but failed the matched false-positive check and was slower. The baseline FP32 and candidate INT8 each flagged the same genuine photo after compression at the deployed cutoff. The rollout stays unchanged. Continue the new frozen-threshold control experiment and text comparison without using the owner's PC or changing product defaults.

## Checkpoint 5 — inference cancellation, diagnostics and offline regression coverage

- Cancelled image batches now skip ONNX inference if they become obsolete during image fetch/decode. The Transformers pipeline receives the same preloaded `RawImage` it previously fetched itself. Raw score keys, labels, thresholds and cached outcomes are unchanged. Developer Diagnostics shows last real batch queue wait, model load, fetch/decode and remaining preprocessing/inference separately; cache-only responses no longer erase that last measurement. Timings are transient and do not store private content.
- Friendly mutual banter with explicit joke cues could still trigger generic provocation after the personal-attack path spared it. The existing preservation setting now protects that same narrow signal across provocation categories. Explicit attacks for disagreeing and engagement bait still trigger. No thresholds or topic preferences changed.
- A headless offline regression exercises 4,096 fixture timeline posts in 256 mixed GraphQL batches across Smooth/Strict, with repeated cache restore and region, quote, repost, account and native ad checks. It inspects the returned payload itself rather than relying solely on reported counts. This does not replace Chromium E2E, verified scroll feel or physical-device tests.
- [Image candidate confirmation](evaluation/COMPACT-DETECTORS.md): GPTTrace at the frozen 0.995 cutoff flagged none of 35 new controls. Its lower two-view cutoff still misclassified one, and GPTTrace has a slower CPU kernel. No weights, switch or default were moved into production.
- [Text probe](evaluation/TEXT-PILOT.md): the pinned text model caught 24/56 labeled generated excerpts, versus 4/56 for the smaller model. Hard 192/256 token caps reduced recall, and the Q4 file grew. Neural model defaults remain intact. Keep the broad accuracy and device gates open.

The current check passed typecheck, 71 unit/integration tests, content benchmarks and both package integrity checks. On the offline transformer burst, p95 was 0.468 ms Smooth and 0.497 ms Strict across 120 warmed 16-post batches per mode; this measures only the GraphQL transformer on a cloud CPU, not scrolling or browser rendering. Reproduce with `XALG_BENCH_BURST=1 npm test -- tests/transformer-burst.test.ts --silent=false`.

## Checkpoint 6 — built-artifact gate

Packaging now fails before writing either ZIP if an extension widens hosts/permissions, allows remote scripts, grants Android offscreen privileges, loses required WASM or entry points, introduces model weights, or serves different timeline code across variants. Six contract tests cover valid packages and permission, CSP, missing-file, weight and parity failures. Typecheck, all 77 automated tests, content benchmark, and both ZIP integrity checks pass. [Release verification](RELEASE-VERIFICATION.md) records the distinction between the verified preview and the remaining browser and authenticated-live gates.

### Live Windows/Chrome checkpoint and country audit separation

The installed desktop preview at `19d6c76` loaded and processed an authenticated Home timeline in a dedicated tab. Smooth and Strict were exercised with the same temporary region exclusion and the original installation disabled. Preview settings and the original installation were restored afterward. The country audit mixed local ranked-pool exclusions with actual native-timeline stages; unlabelled records cannot be counted as native removals or used to infer exposure. The test did observe pre-render and live DOM audit records, but was not a controlled leak-rate or performance trial.

The follow-up records country exclusions in the local ranked preview under an explicit, filterable stage and prevents those records from replacing native audit evidence. Old records retain “Stage not recorded”; no migration or inference is applied. The change does not alter filtering rules and does not itself establish that Smooth leaked. Verified typecheck, 78 unit/integration tests, production builds, content benchmark and both package contracts.

For a dedicated scrolling leak trial, establish a candidate with independent evidence (X Account Based In, X's own Ad marker, or an explicit creator AI disclosure). Record only aggregate observed positives, no whole-feed screenshots or user identifiers. A changing Home feed without a verified positive is exposure sampling, not a matched control or a zero-leak claim.

### Positive-control live scroll and disclosure regression

A desktop Home control run with both X Algorithm copies disabled exposed an X-labelled ad. No exact Ad/Promoted/Sponsored marker appeared in eight filtered viewport steps with native ads enabled. This was unmatched exposure sampling, not a claim that all ads were suppressed. One visible account checked independently in X's About dialog was based in India; after enabling South Asia exclusion the account's sampled post was no longer present in the test Home timeline, and the audit showed live DOM hides for that account. This checks one positive control, not an exhaustive leak test.

A public X Search result stayed visible in disclosures-only mode, including after reload. A closer review showed the interface highlighted a phrase inside a longer post about offering an AI-generated art pack; it did not establish that the attached image was generated. The result stayed visible on the repaired build too, so this is not counted as a confirmed leak or positive control. Separately, a synthetic X Search DOM regression proved a true false negative: adjacent spans around an explicit line break were flattened, and late own-image source changes could leave disclosure-only evidence stale. The fix preserves explicit breaks without invoking layout, recognizes a narrow trailing X short link after standalone image credits, and refreshes photo evidence when a relevant image source changes. It excludes quote-only photos and questions, does not enable model inference in disclosures-only mode, and does not change model weights, thresholds, filters, or site access. No authenticated post identifiers, usernames, images, or feed exports are retained here.

### Cancel obsolete photo transfers and strengthen the combined-filter check

The serialized detector previously skipped inference after decoding if a scrolling job became obsolete, but an obsolete photo transfer could still occupy the worker until its request finished. The existing worker cancel message and inference deadline now abort the pending photo fetch/body read, return a deferred result, and leave the same model resident for the next job. A cancellation after decode still skips inference when possible; an already-running decode or ONNX call cannot be interrupted by this change. The non-cancelled path uses the pinned Transformers library's existing fetch implementation, HTTP status check and Blob decoder. Model inputs, URLs, thresholds, and score cache keys are unchanged.

Deterministic tests cover abort during fetch and body consumption, deferred results that do not get cached as scores, and a successful next job without restarting the detector. The X Search fixture now verifies an independently labeled synthetic AI credit alongside a native ad, an India-based excluded account, search-highlighted discussion, and a recycled allowed card. The country block survives the recycle. No model runs in disclosures-only mode. These are simulated results, not live scroll timing or neural accuracy validation.

### 2026-12-04: AI worker architecture after live laptop measurements

- Verified [live timing](evaluation/laptop-live-image-timing-2026-12-04.md): 44.81 s initial and 4.24 s later model setup; the live trace was image-only and not a matched timing comparison.
- Fixed confirmed false model affinity and unnecessary inference on cache-resolvable inputs, keeping the single-session memory policy and all filters. Three behavioral regressions fail on the prior build; 88 tests pass on the new build. Typecheck, content benchmark and both package contracts/ZIP checks passed.
- [Architecture experiments](evaluation/ai-runtime-architecture.md): alternate real ONNX text/image graphs in Node WASM, and compare image-only graph setup policies. Do not ship dual residency or a graph option yet. The next gate is real-image parity and controlled browser startup/working-set data.

- Follow-up scored 84 paired encodings from 42 public sources with no score changes when changing WASM graph optimization. Startup gains did not reliably reproduce and warm performance was worse on the two real-image cohorts, so no production graph settings changed. Also stopped backed-off detectors from triggering unnecessary model eviction; 89 tests passed.

- Converted the existing FP32 image graph to ORT format offline and validated 84 exactly matching scores. Synthetic setup and RSS improved, but real-cohort startup was mixed and weight bytes did not shrink, so no production artifact or loader changed. Added optional diagnostics that distinguish a warm model from reloading after release/switch. Typecheck, 91 tests, content benchmark, desktop/Android packages and ZIP checks passed.

- [WASM threading pilot](evaluation/ai-wasm-threading.md): reused exact pinned FP32 image and Q8 text graphs. Two threads reduced exploratory warm medians from 579 to 340 ms on 30 public image encodings and from 1,085 to 573 ms on 16 public texts; exactly the same scores. Four threads raised peak memory and CPU overhead further in the controlled matrix. Fixed single-image shape saved only 22 ms warm and stayed experimental. Neither route changes shipped behavior; the next gate is real browser isolation/fetch compatibility and frame pacing on weak hardware. This checkpoint changed only benchmark scripts/docs; typecheck and 91 tests passed.

- [Windows fixture verification](https://github.com/Maserbytes/x-algorithm/actions/runs/47292911486) closed the previous browser gate for 1037593: 15 E2E, six stress, both packages, and real local WASM passed in a standard hosted runner.
- [Cached model lifecycle](evaluation/model-cache-lifecycle.md) reproduced a real reload failure even though both model files were cached. Unified discovery and loader revision keys; built the original image pipeline using its native model and processor only, skipping an absent tokenizer. Windows verification at 4101c2a passed 93 tests, packaged regressions, and new text/image inference with model hosts blocked. The erased-cache control failed with zero inferences as expected. First-time download performance, physical Edge Android and signed-in low-end measurements remain open.
