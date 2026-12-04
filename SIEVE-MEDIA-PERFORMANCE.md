# Search Media and Sieve performance

## Gallery filtering

X Media search returns a VerticalGrid. DOM tiles link to `/handle/status/id/photo/n`, with a square rendition such as `?name=360x360`. The same SearchTimeline result contains an original attachment such as `media/id.jpg`. The first live build discovered 35 photos and traced 20, with zero matches. Comparing a public SearchTimeline response to the same visible DOM exposed the filename suffix mismatch.

The gallery now checks the X status ID, matching author handle and canonical CDN media identity against the captured post. It keeps the trusted post's original media and author metadata, including repost/quote identity. Grid work is viewport-bounded and waits briefly during scrolling. Its hard-rule pass responds before neural admission. Strict withholds remain pending, known exclusions are displayed as filtered without waiting for WASM, and unknown/mismatched tiles never get an invented author or photo. Recycled tiles and stale replies are checked before applying a hide. The gallery preserves layout geometry when hiding an entry.

After the identity fix, signed-in Chrome saw 47 distinct gallery photo tiles. Thirty-six matched captured posts, 26 received neural decisions, and 25 tiles were hidden by the extension, including disclosure and neural matches. The 26 neural decisions were 15 likely, nine no evidence and two ambiguous. Some tile decisions cover more than one photo or quote. The independent hard-rule pass was added after this sampling run and is covered by a regression that holds the neural reply open while the country block is already applied.

Across this run and the existing Search, For You, Following and profile evidence, there are 42 unique post decisions and **48 distinct scored image inputs**. Thirty-one came from an actual worker execution, 16 from the service cache and one from the worker cache. Deduplication used post ID and normalized dispatched media URL. This is a live pipeline count, not an accuracy denominator. Raw card data are in `research/results/sieve-grid-live.json` and `research/results/sieve-grid-live-verified.json`.

## Preprocessing improvement

The first pass and the resized TTA view now compute only pixels used by the center crop. The implementation keeps the original Float32 rounding and byte-clamping sequence. A paired local benchmark used eight runs per path and image size on seeded RGBA buffers. Both tensors were byte-identical on every size, and two representative cases are pinned as SHA-256 regressions.

| Dimensions | First pass before ms | First pass after ms | Resized TTA before ms | Resized TTA after ms |
|---|---:|---:|---:|---:|
| 680×510 | 65.1 | 32.3 | 56.7 | 43.7 |
| 384×384 | 44.3 | 27.7 | 33.6 | 23.5 |
| 272×680 | 102.0 | 26.0 | 76.1 | 26.5 |
| 1600×900 | 127.9 | 45.4 | 136.1 | 50.9 |
| 2400×350 | 294.2 | 27.2 | 234.0 | 27.8 |

These are preprocessing measurements, not end-to-end speedups. Removing the full intermediate resize reduces the allocated area on especially wide or tall photos. Fetch now inspects a 64 KiB header prefix and copies the full compressed blob only if that prefix cannot establish dimensions. The existing 8 MiB transfer, 4 MP decoded and aspect-ratio limits still apply, and the same source rendition is scored. Gallery matching normalizes X's filename and query-format forms so a rendition shares its existing exact score key with article views. Scores still differ by rendition and format.

## What took time in Chrome

Existing Chrome replayed three saved X CDN files with the new stage-level instrumentation. The same files already had native ONNX Runtime results. Desktop Chrome used the extension's single-threaded WASM ORT build, while native used single-threaded native ORT and equivalent preprocessing. The native run was an earlier session, so these ratios are indicative rather than a controlled kernel comparison.

| Saved image | Local fetch ms | Decode ms | First resize ms | WASM first ms | WASM second ms | Native model total ms |
|---|---:|---:|---:|---:|---:|---:|
| 00.bin | 11.8 | 104.4 | 75.9 | 2278.0 | — | 1024.1 |
| 01.bin | 9.6 | 19.2 | 42.4 | 2414.5 | 2349.8 | 1849.2 |
| 04.bin | 13.6 | 103.7 | 48.7 | 3044.5 | — | 1217.4 |

The second pass on `01.bin` also used 36.3 ms of preprocessing. Chrome and native kept the previously verified decisions at 0.95. The dominant observed gap is model execution inside WASM, about 2.2–2.6 times the native model totals in this sample. The data do not isolate individual ONNX operators or CPU instruction dispatch. Chrome's live X context reported no cross-origin isolation and no usable WebGPU adapter. The existing CPU fallback ran both the same-byte replay and actual extension inference. Hardware acceleration stays off until a real adapter can run this graph with decision parity and improved latency. [ONNX Runtime Web performance diagnosis](https://onnxruntime.ai/docs/tutorials/web/performance-diagnosis.html) · [ONNX Runtime WebGPU guide](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html)

The live gallery produced 28 worker records with a median encoded size of 55,422 bytes. Median fetch was 416 ms, decode 27 ms, quality checks 11 ms, first preprocessing 57 ms and first execution 2,755 ms. The eight second passes had median preprocessing of 29 ms and execution of 3,052 ms. Median offscreen queue wait was 0 ms. Input sizes and the stages are available on each raw trace. These timings support keeping the cap and resolution policy, avoiding needless copies and prioritizing execution speed over further trimming download bytes. A matched scrolling frame-time comparison remains pending.

An exploratory Node WASM run alternated dynamic and fixed batch-one session configurations in ABBA order. Fixing the batch changed the self-test logit from -0.2592425 to -0.2117196 and appeared faster, but the dynamic samples had large variance and Chrome was also active. The change was excluded because decision parity on the photo set has not been established. Raw timings are in `research/results/sieve-fixed-batch.jsonl`.

## Reposts and remaining checks

Signed-in Following and two public profile scans did not produce a photo card with an explicit repost label in the sampled viewports. The earlier profile photo with a generic social-context marker could not be confirmed as a repost. The regression fixture retains the reposting account and the original author's separate identity. Country/repost pre-render handling continues to be covered by the deterministic burst suite. A matched live photo repost remains unverified.

Developer diagnostics now distinguish local article queue wait, offscreen queue wait, download, decode, quality checks, first/second preprocessing, first/second model execution and encoded size. Trace records remain bounded to the mounted cards or tiles and their batches. Raw collected session data are under ignored `research/results/`.
