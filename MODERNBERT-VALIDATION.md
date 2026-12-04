# Tamarillo ModernBERT Q8 text validation

## Integration

ModernBERT is opt-in at 0.95. TMR remains the default at 0.98 and stays available after selecting ModernBERT. In More, import the three existing files from `research/text-model/` together, then select ModernBERT Q8. The extension verifies the pinned model and tokenizer SHA-256 hashes before storage and on worker load. The assets stay private to the extension origin. Both detectors keep the existing 35-word gate, English and Latin-script checks, and country/account admission. The score cache separates the detector, weight revision, and tokenizer policy. Old TMR score keys remain valid after rollback.

The graph takes single-sequence int64 `input_ids` and `attention_mask` and produces two float32 logits. Class 1 is AI-generated. The tokenizer uses the pinned special-token template, right truncation at 512 tokens and a retained separator, matching the supplied evaluation. There is one resident heavy detector. Cancellation before and after a run prevents obsolete scores from reaching the cache or a card.

## Accuracy on saved labeled evidence

Recomputed from the supplied held-out rows marked English and at least 35 words. The export contains scores and previews, so these statistics replay the full-text historical scores rather than re-scoring the cut-off previews.

| Detector and operating threshold | Human flagged | Generated detected | AUROC |
|---|---:|---:|---:|
| TMR at 0.98 | 16/204 (7.8%) | 96/138 (69.6%) | 0.8927 |
| ModernBERT at 0.95 | 2/204 (1.0%) | 91/138 (65.9%) | 0.8974 |
| TMR at 0.95 | 44/204 (21.6%) | 121/138 (87.7%) | 0.8927 |

For 35–75-word posts, ModernBERT caught 24/30 with 0/32 false positives versus TMR's 19/30 and 6/32 at 0.98. For posts of 150 words or more, ModernBERT caught 31/63 versus 39/63 for TMR. The two ModernBERT false positives came from that long-text group. With only two errors among 204 human examples, the approximate Wilson 95% interval for the true false positive rate is 0.27–3.50%. This dataset does not establish a live X false positive rate.

## Same-input tokenizer, output and speed checks

Six actual probe texts covered short English, punctuation, emoji, Unicode and the truncation boundary. ModernBERT's browser token IDs and masks matched the Rust reference in all six. Five short TMR JS tokenizations also matched their Rust reference. ModernBERT's Node WASM scores stayed within 0.000002 of native ONNX on all six and agreed at 0.95. TMR's largest short-probe probability difference was 0.0360, and all five decisions agreed at 0.98. These manually chosen texts test integration and numerical behavior rather than serving as another accuracy estimate.

| One-thread runtime | TMR, short-probe median | ModernBERT, short-probe median |
|---|---:|---:|
| Native ONNX Runtime, median of five per-input warm medians | 193 ms | 34 ms |
| Node ORT Web WASM, median over five short probes | 463 ms | 271 ms |

Native 512-token warm inference was 2.39 s for TMR and 0.48 s for ModernBERT. The first native session-load measurements were 1.23 s for TMR and 1.46 s for ModernBERT. The standalone WASM runs are local measurements with different pipeline wrappers, no authenticated feed, and limited repetitions.

## Mixed image and text on the 4 GB laptop

- An alternating Chrome test ran seven actual jobs in the production dedicated worker. It held and reported one detector at a time. Returning to ModernBERT cost 1.75–2.03 s to load and switching to Sieve cost 2.94–3.27 s. Warm ModernBERT text took 317 ms in that run. No worker job crashed or timed out.
- A second Chrome test submitted three image and three text jobs together through the production offscreen scheduler, with a localhost message shim and the actual dedicated worker. It grouped text first, then images, with one model switch. All six succeeded. Two resident text jobs took 136–138 ms in inference. The first image waited 5.86 s and the last result arrived after 18.40 s. This measures the scheduler's load-versus-wait tradeoff on a cold queue.
- Windows sampled aggregate Chrome private memory and system available memory around the alternating run. Over 26 samples, aggregate Chrome private memory ranged from 1,461 to 1,870 MiB and available physical memory from 362 to 847 MiB. Chrome includes other tabs and the measurement cannot be attributed to this worker alone. This is a short smoke, not a sustained memory, paging or leak test. Neither run changed the selected detector in the authenticated browser profile.

Typecheck, desktop and Android build contracts, and 33 targeted tests passed. The test count includes both actual text models and the model-switch, cancellation and country-priority regressions.

## Reproduction evidence

The `research/results/` directory contains the local raw artifacts `modernbert-native.json`, `modernbert-tests.txt`, `modernbert-mixed-chrome.json`, `modernbert-concurrent-chrome.json`, and `modernbert-mixed-memory.json`. Native timing and reference token IDs come from `research/modernbert-native.py`. To re-run the opt-in tokenizer/model test on the original machine, set `XALG_LOCAL_MODERNBERT=1` and run `npm test -- tests/modern-text.test.ts`. The cached TMR graph used for the direct comparison is pinned to the existing extension revision `b9aa251e5bcda7e429fcc936767d921435945b60`.
