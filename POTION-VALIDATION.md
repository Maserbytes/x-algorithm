# Potion Base 8M validation

Potion is an opt-in backend for positive custom interests in X Algorithm's ranked preview. In More, import the pinned model.onnx and tokenizer.json together, select Potion and use Balanced or Maximum. The bundled encoder remains the default. The extension verifies the files and stores them privately via its existing OPFS or Cache Storage path.

- Upstream MIT revision bf8b056651a2c21b8d2565580b8569da283cab23. [Model card](https://huggingface.co/minishlab/potion-base-8M) · [Pinned LFS metadata](https://huggingface.co/api/models/minishlab/potion-base-8M/tree/bf8b056651a2c21b8d2565580b8569da283cab23/onnx?expand=true)
- model.onnx, 30,240,854 bytes, SHA-256 da4c828fe012ec97f053278f363645b52c3815ec9a1d13d695ac901398c10f2e. This matches pinned LFS and differs from the supplied digest.
- tokenizer.json, 683,666 bytes, SHA-256 e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50.

The production batch covers up to 40 recent eligible posts and 12 positive custom interests. It is low priority and caches exact texts in memory. Country and account checks, including inherited locations, run before admission. A bounded positive ranking contribution uses normalized embeddings, cosine, lexical overlap and existing topic confidence. Filtering, topic clustering and moderation use their existing inputs.

## Local model verification

Six native Python tokenizer and ONNX Reference probes covered emoji, multilingual text, blank input and 512-token truncation. Node WASM matched every token. Input is two rank-one int64 tensors, input_ids and offsets. Output is float32 embeddings with 256 components per row. Embeddings have unit L2 norm for nonempty input and zero norm for blank input. The first pair's cosine was 0.96891969. Chrome maximum absolute component error was 1.41e-8.

Native single-thread ONNX session creation took 83.3 ms and warm median was 0.74 ms per text. The Chrome localhost run took 2,314 ms from first request through worker start, verified storage read, runtime initialization and six embeddings. Warm round-trip p50 was 1.10 ms and p95 was 2.10 ms across 30 calls. These are distinct scopes from upstream cloud initialization and model execution.

## Held-out behavior

The previous research provided calibration pilot evidence. The following 55 distinct, authored challenge examples are in tests/fixtures/potion-heldout.json. Each category has five positives and six negatives. Counts are true positives followed by false positives.

| Category | Existing | Potion candidate |
| --- | ---: | ---: |
| Ragebait | 0 / 0 | 1 / 1 |
| Organic promotion | 4 / 0 | 4 / 0 |
| Affiliate spam | 3 / 0 | 5 / 1 |
| Engagement farming | 0 / 0 | 4 / 1 |
| Custom topic | 2 / 1 | 2 / 0 |

The baseline uses default triggered ragebait categories, the current promotion classifier and existing custom-topic matches. Topic methods found the same two positives. Potion's candidate rule avoided one unrelated "backups" match. The accepted code preserves existing topic signals and applies a positive ranking bonus, so these results do not establish an end-to-end ranking gain or a lower hiding false-positive rate. All four moderation candidates stayed offline. The sample includes satire, banter, criticism, news, project launches and genuine recommendations. It is too small and synthetic to establish live effectiveness.

## Residency and scheduling

The localhost Chrome harness reused the production queue and worker with a simulated MV3 transport. Before the conservative residency guard, Chrome reported both Potion and ModernBERT resident and returned a semantic request in 2.80 ms after a ModernBERT job. Whole-Chrome private commitment and system free physical memory were 1,459/532 MiB before the Potion probe and 1,708/441 MiB after the pair. These aggregate snapshots include unrelated tabs and do not isolate the model. Chrome later displayed a slow-tab prompt. The accepted worker releases Potion before a detector job and after any ranking batch that ran alongside a resident detector. The 45-second release and 90-second worker termination remain in place. The final Chrome rerun on fresh input kept ModernBERT resident and reported Potion released after ranking. That semantic request took 1.11 s with a fresh Potion session. Sustained co-residency remains unvalidated.

A fresh six-job mixed queue run took 14.73 s and switched heavy models once. The first image waited 3.28 s. The active first text job consumed 2.90 s, including 2.65 s of model loading. Two warm text jobs added 0.38 s. The earlier 5.86 s wait came from a different run. An earlier affinity cutoff could save only the warm-job portion on this trace while adding a switch, so queue policy stayed in place.

## Verification and reproduction

- Complete Vitest run with local Potion fixtures enabled: 113 passed, 2 skipped. Desktop and Edge Android builds and package contract checks passed. Typecheck passed.
- In the existing authenticated Chrome session, reloaded the development extension from D:/x-algorithm/dist, confirmed the updated native popup, imported both files, selected Potion and ran the built-in benchmark through the real MV3 worker (394.9 ms/post including cold initialization). Also confirmed the signed-in Home Following timeline via accessibility. Runtime parity and queue timings above are from localhost. Restored the original bundled embedding selection and left the pinned files installed for opt-in.
- Use scripts/verify-potion.py to regenerate native references from the pinned files in research/potion. Set XALG_LOCAL_POTION=1 and run npm test to enable the real-weight tests. Raw local logs and the browser harness are in research/potion.
