# Local AI runtime architecture: reuse first, measure residency

## What the baseline actually showed

[The laptop sample](laptop-live-image-timing-2026-12-04.md) showed 44.81 s and 4.24 s in the model-load stage, not that the GPU or the model's kernel alone was the bottleneck. The first may include model downloads. Only images ran in that live sample, so text/image switching is not established as the cause. The current worker can release after 45 seconds idle, after changing detectors, or when switching to a neural ranking model. A worker restart can also clear residency.

## Implemented

The desktop offscreen queue now prefers the detector the worker confirms is actually resident, not the last requested detector. Within the highest-priority group, requests waiting 12 s or longer take precedence over reusing the loaded model; foreground priority and the queue deadlines are unchanged. This avoids an inconsistent pairwise sort that could choose a different order depending on another job's age. A cached result no longer releases a neural ranking model, and a known positive photo can resolve a multi-photo post before starting a new inference. Uncached posts still get the same detectors, ONNX graph, input processing and thresholds. Only one neural model is kept loaded at once. The idle timers, permissions and Android behavior are unchanged.

In the repeatable mixed-queue fixture, unnecessary model swaps went from two to one. Three unchanged assertions fail against the previous implementation and pass here. Typecheck, 88 tests, content benchmark, desktop/Android builds, package contracts and ZIP integrity passed. No measured Windows scrolling latency claim.

## Faster setup with the same image weights

`node scripts/bench-image-startup.mjs <pinned-image.onnx>`: pinned FP32 graph, Node WASM, one thread, three fresh processes per mode in rotated order. Synthetic preprocessed input; medians; package runtime defaults unchanged.

| Graph optimization | Session setup | First inference | Warm inference | Whole-process peak RSS |
| --- | ---: | ---: | ---: | ---: |
| all | 1,311 ms | 711 ms | 654 ms | 699 MiB |
| extended | 904 ms | 670 ms | 606 ms | 722 MiB |
| disabled | 1,076 ms | 691 ms | 627 ms | 677 MiB |

The tested logits matched in all runs. The lower setup time is a lead, not a release gate: peak RSS went up for extended, the sample is small, and a single tensor cannot establish numerical parity on realistic photos. The benchmark starts after reading the model; it does not measure browser startup, download, IndexedDB, or page frame pacing. Browser/real-image A/B needed before changing the default.

Relevant primary sources: [Chrome offscreen API](https://developer.chrome.com/docs/extensions/reference/api/offscreen), [Chrome service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle), [ONNX Runtime session options](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.SessionOptions.html), [ORT model format](https://onnxruntime.ai/docs/performance/model-optimizations/ort-format-models.html). Transformers.js 4.3.2 serializes browser inference; retaining two sessions does not imply concurrent inference. Its model progress callback can fire "download" on a cache hit, and enabling that callback changes how response bytes are read. Do not use it to infer cold network bytes in a controlled benchmark.

## One resident model versus two

`node scripts/bench-ai-residency.mjs <pinned-image.onnx> <pinned-text-q8.onnx>`: one thread, alternating image/text for six jobs, same graphs and synthetic tensors, three fresh processes per policy. Session creation loads the local verified bytes. This deliberately switch-heavy case is an upper-bound opportunity, not a representative Home feed.

| Resident sessions | Sessions built | Median sequence | Median peak RSS | Median largest post-job RSS |
| --- | ---: | ---: | ---: | ---: |
| One, unload before switching | 6 | 6.54 s | 749 MiB | 684 MiB |
| Two, still run jobs serially | 2 | 4.61 s | 808 MiB | 800 MiB |

All logits matched. Dual residency saved 30% elapsed time here but added 58 MiB at peak and 116 MiB in the highest after-job sample. These are whole Node process numbers, not browser incremental memory. Keep a single resident model on memory-constrained hardware. A bounded two-session candidate is worth testing on devices that have measured headroom, not as the default. Separate workers would add overhead and neither this result nor the observed laptop workload justifies them.

Next: test shorter cold starts with the same pinned weights against real-image score parity and controlled browser captures. Compare cache-hit and empty-cache runs, record whether an image-only reload follows idle eviction rather than switching, and gather frame pacing plus browser working-set deltas before changing memory budgets. Do not prefetch models or schedule keepalive just to hide setup costs.

## Real-image parity follow-up

Ran the exact FP32 image weights under both `all` and `extended` WASM graph optimization on 24 modern PAMELA examples and 18 Wikimedia photos, using both the source and a resized quality-45 JPEG of each. All 42 source hashes matched the existing pinned manifests; the same pinned processor config was used. Each cohort had its own fresh process per mode; order was all/extended for PAMELA and extended/all for Wikimedia.

| Cohort | Inputs | Largest paired score difference | Decision changes | Session setup all / extended | Inference median all / extended |
| --- | ---: | ---: | ---: | ---: | ---: |
| Modern generated/photo-style and art | 48 | 0 | 0 | 1,652 / 1,137 ms | 592 / 646 ms |
| Human photographs | 36 | 0 | 0 | 687 / 1,532 ms | 617 / 641 ms |

The fixed inputs support parity, not broader detection accuracy. Setup ordering reversed between cohorts and medians were slower for extended on both cohorts (timing was exploratory, not replicated per cohort). Do not change graph settings by default. Reproduce with `scripts/eval-image-pilot.mjs` using the chosen graph option, then `scripts/compare-image-runtime-parity.py`. The follow-up also keeps other models loaded while a failed detector is in backoff; 89 tests, typecheck, builds and package checks passed.

## Offline-optimized ORT format

Converted the pinned FP32 image model locally with ONNX Runtime 1.24.4 and ONNX 1.20.1 using the [official ORT format converter](https://onnxruntime.ai/docs/performance/model-optimizations/ort-format-models.html) at Fixed optimization. The resulting 88,622,384-byte artifact (SHA-256 `cbdd1a2923ad1cc784e072c98e777f880de763a61cdfe52807e2b82220825841`) is slightly larger than the original 88,527,361-byte model; neither weights nor artifact are committed.

`node scripts/bench-image-startup.mjs <pinned-image.onnx> compare-ort <converted.ort>` ran three fresh single-threaded processes per format. Medians ONNX vs. ORT: setup **779 vs. 634 ms**, warm inference **606 vs. 616 ms**, whole-process peak **714 vs. 668 MiB**. The synthetic logits matched. All 84 real-image encodings above also matched exactly. Exploratory real-cohort runs again disagreed on faster setup: 1,652 vs. 1,253 ms on PAMELA and 687 vs. 932 ms on human photos. This doesn't reduce download size and doesn't justify a second artifact or loader yet.

The preview's optional diagnostics now label why a model had to load: empty worker, idle release, switching detectors, or switching to a neural ranking model. Warm reuse counts as zero startup. The label doesn't infer network cache state. This is local aggregate timing only, to help the next laptop check distinguish the cause of the repeat load.
