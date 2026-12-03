# Image detector pilot v1

This is a diagnostic comparison, not a production submission or a claim about all AI images.

## Reproduce

1. Use Node 24 and install the existing lockfile with `npm ci`. The runner uses the locked Transformers.js, Sharp, and ONNX Runtime Web dependencies.
2. Get `config.json`, `preprocessor_config.json`, and `onnx/model.onnx` from [the pinned Tamarillo model revision](https://huggingface.co/Tamarillo/ai-image-forensics-guard-tiny/tree/9f10e7139ec3d3a1a408ca1fd66b9a24e9600f9c). Save the JSON files together in a processor directory. FP32 SHA‑256: `6e2d9fb000bcbd1552c7cdb719d8e5fdf378a589c7f56ad391808537c6aac832`. The publisher labels the model Apache-2.0; neither model weights nor images are included here.
3. To build the experimental graph, install `onnx==1.21.0` and `onnxruntime==1.24.4` in a separate Python environment, then run:

   ```python
   import onnx
   from onnxruntime.quantization import QuantType, quantize_dynamic

   quantize_dynamic(
       "fp32.onnx", "int8.onnx", per_channel=True,
       weight_type=QuantType.QInt8, op_types_to_quantize=["MatMul", "Gemm"],
   )
   onnx.checker.check_model("int8.onnx")
   ```

   This is dynamic U8×S8 quantization of constant-weight matrix operations. It does not quantize every operator or calibrate on the evaluation set. The generated graph has 73 MatMulInteger nodes; 24 MatMul nodes and the initial convolution remain unquantized. The candidate has SHA‑256 `d0eced92c7be57954e8ec3258b86f9f85218e3ee7b4d72e66e16a2022bd57724` in the cloud build.
4. Stage the exact public bytes listed in `image-pilot-manifest.json` in a local image directory using the specified filenames. The Met cases have a public object record and a directly identified image URL. Download the one pinned [DiffusionDB archive](https://huggingface.co/datasets/poloclub/diffusiondb/resolve/fb620fbe49fa4420e0734bd9c0df11f51176b61f/images/part-000001.zip) once (~604 MiB; SHA-256 `a20b2b7f760c204f228d0f0ebd92ca0caf37e56e03f706f5a4dd2a3d4a30c55b`) and extract only the listed entries.
5. Run one model per fresh process, serially:

   ```bash
   node scripts/eval-image-pilot.mjs fp32.onnx ./processor docs/evaluation/image-pilot-manifest.json ./images > fp32.json
   node scripts/eval-image-pilot.mjs int8.onnx ./processor docs/evaluation/image-pilot-manifest.json ./images > int8.json
   python scripts/summarize-image-pilot.py fp32.json int8.json
   ```

## Design

- AI positives came from the publisher-labeled [DiffusionDB](https://huggingface.co/datasets/poloclub/diffusiondb) Stable Diffusion archive (CC0-1.0). Select by hash-sorted filenames with one image per normalized eight-word prompt prefix and a content-keyword exclusion before any inference. This is from a single old model and archive; close semantic duplicates, domain effects and unknown training overlap remain possible.
- Human negatives are public-domain photographs and paintings from the [Met Open Access API](https://metmuseum.github.io/). Choose hash-sorted IDs from the first 100 photo and artwork search results and require the museum's public-domain flag, an appropriate catalog object name and a usable image derivative. The SHA-256 guard caught five duplicate catalog-image byte streams before any model was scored. Keeping the first gives 32 AI images, 16 paintings and 11 photographs (59 originals, 118 paired input cases per model). These are museum images, not a random sample of ordinary feed photos or digital work.
- Each source image is evaluated both as retrieved and after one controlled JPEG quality-45 encoding at a maximum 512-pixel edge, without upscaling. These are paired sensitivity cases, not independent examples. This transform does not reproduce X's actual CDN codec sequence.
- Quantization and the 0.96 decision threshold were fixed before scoring; no sample selected or excluded by model output. No fitting was performed. This is a held-out quantization comparison, not a verified split from the original model's pretraining/fine-tuning data. Scores in the 0.80–0.96 interval are ambiguous and never authorize hiding.
- Runtime is single-threaded ONNX Runtime Web under Node on a Linux x86-64 cloud CPU (Xeon Platinum 8573C reported), using Transformers.js's pinned processor configuration through Sharp. Browser pixel operations can differ. Asset download, browser worker creation, browser/phone memory and feed rendering are not measured. Source reads and JPEG generation are outside the separately reported preprocessing and inference timers.

## Pilot results

Source cases: FP32 and INT8 each marked **4/32 AI images** and **0/27 human images** as likely AI at 0.96. Recompressed cases: FP32 marked **4/32** and INT8 **5/32**, with **0/27** human cases marked by either model. There was one hide-decision flip in 118 paired input cases, always a generated image in this sample. The maximum raw score shift was 0.104, so this is not score parity. Zero false positives on 27 originals cannot establish a low production false-positive rate.

| Measure (one process per model) | FP32 | Dynamic INT8 |
| --- | ---: | ---: |
| Model file, decimal MB | 88.53 | 25.24 |
| Session init from in-memory bytes | 1,845 ms | 890 ms |
| First inference | 740 ms | 563 ms |
| Warm inference median (117 requests) | 706 ms | 399 ms |
| Warm inference p95 | 987 ms | 552 ms |
| Process peak RSS | 702 MiB | 523 MiB |

The INT8 file is 71.5% smaller; median kernel latency was 43.4% lower in the main comparison. In the reverse-order replay of the four lowest source hashes per group (12 originals, 24 inputs), median warm inference was 603 ms FP32 versus 383 ms INT8 (36.5% lower). The first pass was not isolated from all cloud load; retain the raw results as environment-specific snapshots rather than treating the median or peak RSS as a browser guarantee. See the aggregate result and the replay JSON alongside this document. Both models' low recall on this slice is a more important product constraint than the single decision flip.

As a diagnostic only, counting scores at the existing **0.80 ambiguity boundary** as if they caused hiding would flag **11/32** recompressed AI examples but would also hide **2/27** recompressed human examples (both paintings) for either graph. Do not reinterpret ambiguous scores as hide decisions.

## Independent modern positive-only slice

Add the images named in `image-modern-manifest.json` to the same local image directory and use that manifest in place of the older one. This second slice uses the [PAM∃LA dataset](https://huggingface.co/datasets/pamela-dataset/pamela) by the PAM∃LA authors, publisher CC-BY-4.0 with generator terms noted in the card, pinned at `14ebd68d2a2c34367d41020b62ee60b7504725fb`. It reads only the catalog image references and visual-group/type metadata needed for the benchmark. No ratings, participant information, prompts, or images are included in the repository.

Hash-sort files from the official unseen-test annotation, choose at most one normalized 12-word prompt prefix, and round-robin over visual groups; keep 12 artwork-style and 12 photorealistic images with intact bytes. This is a fresh challenge set, not a claim of disjointness from the detector's unknown training records. The publisher reports FLUX.2 and Nano Banana as corpus generators; these rows are not stratified by per-image generator. All labels are AI positives, so this slice measures recall and score stability, not precision or false-positive rate.

**Modern results at 0.96:** Both graphs marked **2/24** originals and **3/24** recompressed inputs as likely AI. Neither marked any of the 12 artwork-style images in either form. There were no hide-decision flips in these 48 cases, but the maximum score movement was 0.134. The warm median was 606 ms FP32 vs. 384 ms INT8 (37% lower). Taken together, the runs justify retaining INT8 as a size/speed candidate, not shipping it as an accuracy improvement or reducing the threshold. The next accuracy comparison should use a different small detector with a compatible license, generator-diverse positive examples, and fresh human photos, art and screenshots at matched false-positive targets.
