# Detectra v3 compact-detector pilot

Selection criterion: smaller downloadable weights and comparable or better coverage on modern generated images without materially worse low-end CPU latency or false positives. A candidate failing the low-end gate can still be investigated on real GPUs; no automatic backend/coverage swap follows from this pilot.

Source: [Detectra v3 model card and processor contract](https://huggingface.co/TensorFold/detectra-v1/blob/2bbc31161daa46932e05ee6f96e7016ee817bbde/README.md), upstream model card marked MIT. Pinned revision `2bbc31161daa46932e05ee6f96e7016ee817bbde`, ONNX SHA-256 `1414b9aafaa01a644ed706224973f09b53a1388282104409862df9893b1b962b`. No weights or images are distributed. The public positive panel is 24 PAMELA images (12 art, 12 photo-like) and the initial negative panel is 18 Wikimedia photos, each source and resize/JPEG quality 45. Source hashes are checked. Detectra uses its documented 440-short-edge / 384 center crop / ImageNet mean and standard deviation with Node bilinear resizing; this is not the extension's browser path.

## First comparison

| | Current Tamarillo FP32 | Detectra v3 FP16 |
| --- | ---: | ---: |
| Downloaded model bytes | 88.53 MB | 43.68 MB |
| Median inference on the panel, Node WASM, one thread | 605 ms | 1,740 ms |
| Modern originals flagged | 2/24 | 10/24 |
| Modern JPEG variants flagged | 3/24 | 5/24 |
| Genuine originals flagged | 0/18 | 1/18 |
| Genuine JPEG variants flagged | 1/18 | 1/18 |

Thresholds were the shipping 0.96 for Tamarillo and the developer's 0.65 for Detectra. These are not directly calibrated probabilities. The unlike thresholds, small panel and shared images across encodings prevent an accuracy claim. Timing is exploratory (separate Node WASM runs, not real browsers); the observed CPU slowdown is large enough not to use Detectra as the low-end default. An independent negative panel is required after selecting a threshold from the first negative panel. For a future WebGPU trial, verify that the graph truly uses the GPU, then compare the exact same images to WASM and check browser working set and frame time before considering any shipping plan.

## Independent negative check

For each model, round just above its largest score on the 18 initial genuine source/JPEG pairs (0.977 Tamarillo, 0.865 Detectra). Neither threshold was tuned on the 35 verified holdout sources (street, flowers, software screenshots, and animals; both encodings). At those cutoffs:

| | Tamarillo | Detectra |
| --- | ---: | ---: |
| Modern originals flagged | 2/24 | 8/24 |
| Modern JPEG variants flagged | 1/24 | 3/24 |
| Held-out genuine sources flagged in either encoding | 1/35 | 1/35 |

At existing production/vendor thresholds, 3/35 and 2/35 held-out genuine sources were flagged, respectively. The promising recall change at matched observed false positives doesn't offset almost three times slower single-thread WASM and still limited JPEG recall. Keep both production thresholds/models and use this as a shortlist result for hardware-validated experiments, not a release decision.
