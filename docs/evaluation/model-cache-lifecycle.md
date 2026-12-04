# Browser model cache lifecycle

The previous offline browser test replayed already-scored inputs, so it could pass without initializing an ONNX model. The dedicated fixture primes both pinned detector weights in a disposable Chromium profile, checks the entries in CacheStorage, restarts Chrome with model downloads blocked, and submits previously unscored inputs. It distinguishes a warm model, an idle model release, and a worker restart. A final control deletes only the disposable profile's model CacheStorage and requires the next input to fail without inference. Image reload also requires an independent successful fetch of the public fixture photo.

## Reproduction and repair

- [Original Windows run](https://github.com/Maserbytes/x-algorithm/actions/runs/47292911486): all browser/stress/model regressions passed, but did not cover new inputs from cached weights.
- [Cache regression](https://github.com/Maserbytes/x-algorithm/actions/runs/47293571391): both weight entries still existed after reopening the profile, but new text failed with model hosts blocked, with zero inferences. The exact pinned Transformers.js 4.3.2 loader performs preliminary config/tokenizer discovery outside the requested revision; fresh workers could depend on the model repository's mutable default branch even with the real assets cached.
- [Text repair and image isolation](https://github.com/Maserbytes/x-algorithm/actions/runs/47294161049): pinned the URL template for serialized detector startup and restored it afterward. New text succeeded after the browser restart, during reuse, after idle release, and after worker termination. A new image still failed before media fetching or inference, despite the photo host being reachable. The generic image-classification pipeline treats vision as multimodal and checks for a tokenizer, but this pinned vision model has no tokenizer. The repair explicitly builds the same image-classification pipeline with the same model and image processor, without that unrelated discovery request.

No weights, score thresholds, feature defaults, permissions, model host, GPU settings or idle policy changed. These tests are not a signed-in X check, do not prove low-end laptop responsiveness, and do not measure improved first-time weight download.

## Final verification

[Windows verification at 4101c2a](https://github.com/Maserbytes/x-algorithm/actions/runs/47295021288) passed the complete packaged regression suite (93 unit/integration tests, browser E2E and stress, both package contracts, real WASM models) and the separate model-cache lifecycle. Both exact model weight files were found in the reopened profile. The fixture blocked model-host network at Chromium launch; the public image was still available from its CDN. Each row below scored a new input, not a cached prediction:

| Condition | Model setup | Inference including media work |
| --- | ---: | ---: |
| Text first startup online | 2,727 ms | 798 ms |
| Text from disk after browser restart | 1,054 ms | 174 ms |
| Text while model already resident | 0 ms | 193 ms |
| Text after idle model release | 517 ms | 183 ms |
| Text after idle worker termination | 1,005 ms | 285 ms |
| Image from disk after switching detectors | 762 ms | 732 ms |

After deleting only the fixture profile's model CacheStorage, the same blocked-network fixture failed as expected with zero inferences. Fixtures avoid signed-in X and these timing snapshots are not laptop performance. Run the dedicated test with `node tests/browser/model-cache-lifecycle.ts` using a built desktop extension in an authorized Chromium runner.
