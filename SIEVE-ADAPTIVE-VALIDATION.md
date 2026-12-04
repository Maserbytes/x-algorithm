# Sieve adaptive inference validation

## Setup and behavior

In **More**, import the previously verified QUInt8 model and the pinned FP16 file, then select **Sieve Auto (experimental)**. FP16 weighs 43,772,286 bytes and its verified SHA-256 is 8392faaf0191c339ed76cf68861b1f4fac15da67e8669fa222e3181c59b2d748. Both files stay in verified local storage. Existing image detector selections remain valid. [Sieve v0.14.0](https://github.com/Phineas1500/sieve-ai-image-detector/releases/tag/v0.14.0)

The worker checks for a hardware adapter with shader-f16 and creates its own device. The GPU must run three deterministic inputs and two views of a packaged public-domain NASA photograph. Raw logit tolerance is 0.5 versus pinned native FP16 reference outputs. Scores must also agree across the inference and hide boundaries. Warm GPU runs must beat the same two warm Q8 probes by at least 15%. The numerical and timing qualification supplements ONNX Runtime Web's WebGPU validation. [NASA photograph attribution](https://scikit-image.org/docs/0.25.x/api/skimage.data.html#skimage.data.astronaut)

The numerical probe references, in order, are 0.57012165, -4.77772141 and 1.58593488. Native FP16 references for the NASA primary and native crop views are -2.19073963 and -0.27701923.

The worker releases the CPU comparison session before opening FP16. Initialization failure, rejection or device loss routes to single-thread QUInt8. A GPU run failure retries the entire image from its decoded pixels and keeps both views at the same precision. Rejected GPU paths stay on CPU until a fresh worker. Device and model release use the existing idle lifecycle and serialized detector slot. The UI reports the last backend and fallback reason. FP16 and QUInt8 verdicts use separate versioned keys, including after recovery. Country and account decisions, Sieve preprocessing, degradation abstention and the 0.95 threshold retain their existing behavior.

The supplied 240-image score export gives FP16 87/120 detected AI images and 1/120 false positives at 0.95. QUInt8 gives 93/120 and 0/120 on the same export. These are existing native scores on a small sample, not live GPU accuracy or a zero-FPR claim. Sieve Auto remains opt-in.

## Laptop measurements

Ran Chrome 158.0.8127.107 on the 4 GB Windows laptop (Intel Core i3-4005U, two cores and four logical processors) using an isolated localhost page. Each row used a new dedicated worker with a fresh runtime and five warm inferences. Both threads produced the same probe logit, -0.2592425048. Cold figures include session creation and the built-in numerical probe.

| WASM threads | Setup, two runs | Warm median across ten requests |
| --- | --- | --- |
| 1 | 5.69 s and 3.08 s | 2.37 s |
| 2 | 2.79 s and 2.42 s | 1.39 s |

Two threads reduced warm median by 41% in this isolated test. Stock extension isolation, peak memory and foreground CPU contention were not validated for two threads, so the extension remains single-threaded. The real adaptive detector with both weights installed reported no compatible adapter, selected QUInt8, finished setup in 5.52 s and scored the NASA photo 0.178625. Hardware GPU execution, Edge desktop and physical Android runtime remain unverified. Where the offscreen API is missing, the existing extension disclosure and deterministic paths remain available.

Run node scripts/bench-sieve-adaptive.mjs and open http://127.0.0.1:46932/tests/browser/sieve-adaptive.html in the existing Chrome window. The benchmark uses the two existing research weights and the dist/ort assets. Raw laptop results are in research/results/sieve-adaptive-chrome.json. On a supported device, compare the selected WebGPU backend, both real-photo checks and a representative held-out set against the saved native FP16 logits before considering broader rollout.

Targeted tests passed 44/44. The full suite with local Sieve and Potion fixtures enabled passed 120 tests, with one optional fixture skipped. Typecheck and both extension package contracts passed.
