# Browser worker isolation probe

[Windows Chromium fixture run](https://github.com/Maserbytes/x-algorithm/actions/runs/47295897299); preview base `b1105d5`, test-only branch at `7603a25`. The probe temporarily added its own offscreen document and worker to disposable copies of the packaged extension and compared defaults against the Chrome manifest's cross-origin isolation headers. No production manifest or permissions changed.

| Disposable variant | `crossOriginIsolated` in offscreen document / worker | Shared WASM memory allocation | Pinned model metadata / public image fetch |
| --- | --- | --- | --- |
| Production manifest | false / false | available | HTTP 200 / 200 |
| Same-origin opener + require-corp embedder headers | true / true | available | HTTP 200 / 200 |

These are capability checks, not proof that ONNX Runtime starts two threads or that a real model download, full-image inference, signed-in feed or Android works. Next: instrument and verify actual packaged WASM thread counts with the original manifest first. Compare requested 1/2 threads across fresh and warmed conditions, use an isolated test-only variant if ordinary settings fall back, and retain the current one-thread default unless real model-route compatibility, score parity and responsiveness are demonstrated.
