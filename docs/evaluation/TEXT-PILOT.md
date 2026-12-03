# Local text inference pilot

## Reproduce

- The two current-model probes use the pinned [TMR weights](https://huggingface.co/onnx-community/tmr-ai-text-detector-ONNX/tree/b9aa251e5bcda7e429fcc936767d921435945b60) (MIT, publisher listing) and the original tokenizer and config. The 8-bit file is `onnx/model_quantized.onnx`; the alternative 4-bit export is `onnx/model_q4.onnx`.
- The independently trained lighter candidate uses [Tamarillo's pinned text model](https://huggingface.co/Tamarillo/ai-text-forensics-guard-tiny-en/tree/8d8113c4f95f37bc90dbfffab564bba2fc1ed5d4) (Apache-2.0, publisher listing), `onnx/model_quantized.onnx`, and its own tokenizer/config.
- Download only the four JSONL inputs expected by `scripts/eval-text-pilot.mjs` from the [pinned TextSightAI benchmark](https://huggingface.co/datasets/textsightai/ai-text-detection-benchmark-2026/tree/423b1768f0827675295fd6dc3cd255ad2f411183/data). The source includes CC BY academic and CC BY-SA Wikipedia text, public-domain literature, and labeled generated samples. This repo stores results only, no text, prompts or weights.
- Run `node scripts/eval-text-pilot.mjs TOKENIZER_DIR MODEL.onnx CORPUS_DIR [MAX_TOKENS]` then `python scripts/summarize-text-pilot.py baseline.json alternative.json ...`. Use the normal Node 24 and dependency lockfile.

Models process the exact same 116 source texts, 56 publisher-labeled generated examples and 20 human excerpts each from Wikipedia, public-domain literature and PubMed Central (authors with non-Anglophone institutional affiliations). The extension's production text eligibility and cleanup are reused. The fixed 0.98 cutoff is not optimized on these results. This is a long-form English or prose-heavy challenge set; it does not validate ordinary posts, multilingual text, or unknown training overlap. Timings are observed single-threaded cloud Node/WASM; different token lengths/models and background CPU noise can contribute to timing differences.

## Readout so far

| Variant | File size | Warm median | Generated flagged / 56 | Genuine flagged / 60 |
| --- | ---: | ---: | ---: | ---: |
| Pinned TMR Q8, unchanged 512-token model limit | 125.9 MB | 1,612 ms | 24 | 0 |
| Tamarillo Q8 candidate | 70.4 MB | 491 ms | 4 | 0 |
| Same TMR capped at 192 tokens | Unchanged | 1,068 ms | 15 | 0 |
| Same TMR capped at 256 tokens | Unchanged | 1,239 ms | 14 | 0 |

Neither shorter cap preserves the original decisions. As a post-hoc cascade check, the lighter model's score below 0.025 would avoid 84 of 116 original-model calls but would discard seven of its 24 AI positives; skip this cascade. Keep the existing model and length behavior while evaluating safer speedups.

The TMR Q4 file completed downloading at **212.27 MB**, versus 125.86 MB for Q8. I stopped its offline full-corpus run after over five minutes without a completed result; it was already disqualified for asset size. No speed or accuracy result is claimed for Q4.
