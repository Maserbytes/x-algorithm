# Bounded WASM threading: exact shipping detectors

Cloud CPU pilot using ONNX Runtime Web's supported Node entry point. Same pinned image FP32 and text Q8 bytes, one foreground-equivalent serial inference workload, 1/2/4 threads, three fresh processes per model/thread count in rotated order. Four deterministic tensors per process: first run separate, three warm runs. Text inputs use 128 tokens; image inputs use 224×224 pixels. Model bytes were already read before timing session creation. Effective thread counts were 1/2/4 and Node had 0/1/3 worker threads respectively. CPU time aggregates the process and its threads; peak RSS is whole Node, not incremental browser memory.

| Detector | WASM threads | Session setup median | First inference | Warm inference | Warm CPU time | Peak RSS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Image | 1 | 1,377 ms | 665 ms | 584 ms | 715 ms | 726 MiB |
| Image | 2 | 885 ms | 406 ms | 453 ms | 1,304 ms | 747 MiB |
| Image | 4 | 858 ms | 337 ms | 334 ms | 1,669 ms | 772 MiB |
| Text | 1 | 803 ms | 635 ms | 554 ms | 1,030 ms | 807 MiB |
| Text | 2 | 674 ms | 358 ms | 283 ms | 829 ms | 821 MiB |
| Text | 4 | 1,218 ms | 266 ms | 254 ms | 1,236 ms | 860 MiB |

All synthetic logits and fixed-threshold outcomes matched bit-for-bit. These are measurements on a nine-logical-CPU cloud environment, not estimates of laptop speedup. Cold timings exclude network, disk cache, tokenization, decoding, and the extension worker's own startup. More threads spending more aggregate CPU to finish sooner can harm scrolling even in a background worker.

## Browser feasibility and decision

The package's browser-targeted `onnxruntime-web/wasm` entry failed to initialize at 2/4 threads in bare Node (`[wasm] TypeError: fetch failed`); the supported Node entry completed all runs using the WASM execution provider, without a production package change. Do not infer a browser failure or success from that packaging difference. [ONNX Runtime Web requires cross-origin isolation for browser threads](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html). The production extension does not request [Chrome extension cross-origin isolation](https://developer.chrome.com/docs/extensions/develop/concepts/cross-origin-isolation), and not all extension contexts become isolated simply because the manifest opts in. Treat offscreen/worker support and model/CDN fetch behavior as separate browser gates. Thread count belongs to the worker runtime initialization, so changing it by detector may require a new runtime and defeat the single-resident-model design.

Keep one thread and current classifiers in the preview. Two threads are a more credible first candidate on supported computers: useful warm wins for both models and only modest additional peak RSS here. Four threads on image inference cost more than twice the baseline CPU time, and on text saved only another 30 ms warm while taking more setup time and memory. Before altering any release default, run controlled browser A/B with one and two threads, the same local models and settings, clean/cached model downloads, identical scroll input, mixed timeline plus many tabs, process memory and frame pacing, and actual low-memory hardware. No new runtime support is claimed until both platforms and packaged workers pass.

## Public image score parity

Hash-selected three sources per group from the pinned modern and Wikimedia manifests (six generated sources and nine human sources in total). Verified source hashes, then scored each source and its 512px JPEG-quality-45 variant. The original exact pinned FP32 model and preprocessing were shared across modes. On these **30 encodings**, both 2 and 4 threads produced exactly the same floating-point scores and decisions as 1 thread. The median run was 579 / 340 / 308 ms at 1 / 2 / 4 threads; process peak RSS for these separate exploratory runs was 720 / 747 / 800 MiB. Sample size is suitable for a parity pilot, not a claim about detection quality.

Reproduce the synthetic matrix with:
```sh
node scripts/bench-ai-threads.mjs <pinned-image.onnx> <pinned-text-q8.onnx>
```

For image parity, use the optional final Node thread argument in `scripts/eval-image-pilot.mjs` and compare using `scripts/compare-image-runtime-parity.py`. Input selection is three lowest source SHA-256 values per group, from `image-modern-manifest.json` and `image-photo-controls.json`; use the actual `imageUrl` for Wikimedia assets. No images, text, or model weights are committed.

## Public text score parity

Used the [pinned public text corpus](https://huggingface.co/datasets/textsightai/ai-text-detection-benchmark-2026/tree/423b1768f0827675295fd6dc3cd255ad2f411183) and exact matching tokenizer from the shipped model revision. Four hash-selected eligible rows per existing group, giving 16 texts (4 generated and 12 human), with 80–512 tokens and no new length cap. Checked row identifiers and token-input-source hashes before comparing. Both 2 and 4 threads produced exactly the same scores and 0.98-threshold outcomes as 1 thread. Exploratory medians were 1,085 / 573 / 357 ms at 1 / 2 / 4 threads, with whole-process peaks of 873 / 909 / 946 MiB. Four threads can help the longest examples on this host, but the extra memory and cloud-only evidence still favor trying two in the browser first. This is not a claim about multilingual detection, scroll impact, or battery.

To reproduce, run `scripts/eval-text-pilot.mjs` with final arguments `default 1 4`, `default 2 4`, and `default 4 4` against those pinned tokenizer/model/corpus files. Compare matching IDs, input hashes, scores and thresholds. The source manifests describe provenance; no new dataset/model files are added.

## Same-weight single-thread fallback experiment

Since browser threading is not ready, also measured a session specialized to one image (`freeDimensionOverrides: { batch_size: 1 }`) against the same dynamic FP32 graph, one thread, three fresh processes per mode. Synthetic logits were identical. Setup medians: 876 ms dynamic vs. 745 ms fixed; warm medians: 604 vs. 582 ms; peak RSS: 700 vs. 704 MiB. This is too small to justify restricting batch flexibility or claiming meaningful startup improvement. No graph change shipped.

Reproduce: `node scripts/bench-image-startup.mjs <pinned-image.onnx> compare-static`.
