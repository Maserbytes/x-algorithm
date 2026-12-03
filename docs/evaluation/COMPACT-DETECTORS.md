# Compact detector comparisons

## Image protocol

- Reuse the 83 exact source images from [the paired image pilot](IMAGE-PILOT.md), each in its source form and under the same 512-pixel, quality-45 JPEG transform. Use the 27 older public-domain human photos and paintings as **calibration negatives**. Choose the smallest 0.001-grid threshold strictly above every calibration negative score over both encodings. Do not use positives or fresh photo controls to choose thresholds.
- Use the separately selected 18 genuine photo files in `image-photo-controls.json` (six each from Wikimedia Commons Quality Images of landscapes, buildings and food) as negative domain-shift probes. Credit and license are preserved per image in the manifest. These are curated JPEG photographs, not a random sample of X: zero false positives is a minimum observed gate, not a production false-positive guarantee. No images are redistributed. Near-duplicate title groups are excluded before inference.
- Pair each score against the same file and encoding across all models. Report caught originals, caught recompressed examples and distinct genuine source photos flagged in either variant. Also check the extension's existing 0.96 cutoff explicitly for the two versions of the same model. Nominal probability cutoffs are not comparable across unrelated models.
- A candidate needs meaningfully better recall, zero observed false positives on the independent control slice, and a viable processing budget before browser qualification. Setting a threshold from the controls after inspecting them would invalidate that independent check.

### Candidates and reproduction

| Profile | Model/checkpoint | SHA‑256 | License and constraints |
| --- | --- | --- | --- |
| `pe-core` | [PE-Core Tiny](https://huggingface.co/Deckard618/imdet/blob/17e493fd263f9195999d01dde1eee78ea8956638/pe_tiny/model.onnx) | `87cf796d2ca7cd20039e17c4be40ff4559f58d16d29410e38e3fb8234e60c10e` | Model publisher lists Apache-2.0 for this folder. |
| `pe-core` | [PE-Core Small](https://huggingface.co/Deckard618/imdet/blob/17e493fd263f9195999d01dde1eee78ea8956638/pe_small/model.onnx) | `7c65b8ec821821c298e995db8e2efffe31b4b2293fc72f7be2c7af2432ce9d91` | Model publisher lists Apache-2.0 for this folder. |
| `gpttrace` | [GPTTrace FT ViT-S INT8](https://huggingface.co/nakas/gpttrace-cf-vit-ft-v1/blob/207a51024ecfba7c6c1e5839cb3fdf80dc4b8ac1/onnx/model_int8.onnx) | `9eeafb1e166965d02071f276effe2e054162908e9ff2896fd557a6768ca5e452` | CC BY-SA 4.0 weights, local evaluation only. This tests the fine-tune on its own, not the publisher's averaged two-model pipeline. |
| `tamarillo` | [Pinned FP32 and experimental INT8](IMAGE-PILOT.md) | See pilot | Prior baseline runs reused for matching. Fresh photo scores were obtained separately. |

Merge the two original pilot manifests as a single JSON array, then run:

```sh
node scripts/eval-image-pilot.mjs model.onnx - IMAGE_COHORT.json IMAGE_DIR pe-core > cohort.json
node scripts/eval-image-pilot.mjs model.onnx - docs/evaluation/image-photo-controls.json CONTROL_DIR pe-core > controls.json
python scripts/compare-detector-candidates.py cohort.json controls.json
```

Use `gpttrace` for the one-logit GPTTrace model and an actual processor directory with `tamarillo`. The harness uses the publishers' input sizes, color normalization and output ordering. Node/WASM is single-threaded. The GPTTrace card does not specify its resize interpolation; the experiment fixes bilinear for reproducibility. Model weights stay outside the repo. All scores are offline; processing times exclude network and browser worker startup. Cloud contention varies; throughput figures are directional until a controlled device replay.

### Results

| Model | Calibrated cutoff | Caught originals / 56 | Caught JPEG variants / 56 | Fresh genuine photos flagged in either variant / 18 | Warm median ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tamarillo FP32 | 0.912 | 11 | 13 | 2 | 661 |
| Tamarillo INT8 | 0.908 | 10 | 14 | 2 | 393 |
| PE-Core Tiny | 0.955 | 1 | 0 | 0 | 199 |
| PE-Core Small | 0.929 | 11 | 4 | 0 | 685 |
| GPTTrace INT8 | 0.388 | 50 | 38 | 2 | 1,128 |

At the deployed threshold (0.96), both versions of Tamarillo flagged the **same one genuine photo**, only after JPEG recompression. Lowering the threshold to recover recall failed the fresh negative check. PE-Core Tiny was fast but caught almost nothing at the matched threshold. PE-Core Small passed the small negative check but did not improve recall under recompression. GPTTrace caught considerably more generated images but failed the independent false-positive gate and was slower than the current model in this cloud runtime. No candidate is ready to ship.

Exploratory follow-up, not an independent result: GPTTrace at **0.995** caught **37/56** original and **18/56** recompressed generated examples and flagged none of these 45 human sources. This cutoff was selected after inspecting those scores; freeze it for a fresh, disjoint controls run before drawing any conclusion. Also freeze the exploratory two-view option (both scores at least 0.90), which found 28/56 original-plus-JPEG positives and zero negatives on these already-inspected cases; it costs a second inference and is not a production suggestion yet.

### Fresh check of frozen exploratory thresholds

The separate `image-second-controls.json` contains 35 additional licensed Commons originals: 10 flowers, 10 streets, 10 software screenshots, and five animals. They are disjoint from the selection and calibration cohorts. Each was tested as retrieved and with the same JPEG transform; creator and license are listed per row.

- GPTTrace single pass at **0.995**: **0/35** new genuine sources flagged in either version (maximum score 0.9912). On the earlier positive cohort this cutoff caught 37/56 originals and 18/56 JPEG encodings. Those positive results informed the cutoff; they are **not** independent validation.
- GPTTrace two-view rule at **0.90 in both views**: **1/35** genuine sources flagged, so it fails this control set despite doubling inference work.
- Tamarillo INT8 at the current threshold **0.96**: **2/35** genuine sources flagged by one view (none by both). This additional cohort was not run with FP32; the INT8 result must not be imputed to the current shipping model.

Keep GPTTrace at 0.995 as a research candidate, not a default or browser-verified release. Its smaller file and recall are promising, but CPU kernel latency was ~1.13 s on the cloud, zero errors in 35 controls does not establish a low real-world false-positive rate, and qualified browser integration requires its own tests and license notices.
