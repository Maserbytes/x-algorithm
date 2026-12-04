# Sieve QUInt8 authenticated X validation · 4 December 2026

Tested the unpacked desktop build from `D:/x-algorithm/dist`, based on `4c273c5`, in the existing signed-in Chrome window. The Chrome integration supplied DevTools Protocol access to the foreground X tab. The automation URL policy blocked direct access to Chrome's extension manager, so the user opened the native Load unpacked dialog and desktop input completed the picker and popup setup. The original X tab had timed out during CDP focus emulation. The foreground tab accepted performance and runtime commands.

## Live results

- **Model execution.** The popup accepted the supplied ONNX file, exposed Remove Sieve model, and retained Sieve QUInt8 (experimental) after the timeline reload. With AI-generated content enabled and strong model signals selected, Images became active and the popup reported completed image batches. The signed-in timeline rendered X CDN images. Successful batches exercise the extension worker and packaged runtime. This run did not inspect individual media requests, WASM network entries, or which storage backend supplied the weights.
- **Inference latency.** Two popup observations reported queue and model-load times of 0 ms at display precision. Fetch and decode were approximately 0.74 s and 0.39 s. Preprocessing and inference were approximately 4.87 s and 4.68 s. These are latest-batch observations with unknown batch sizes and possible overlap between samples. Cold start and per-image latency were not captured.
- **Country filtering.** Temporarily enabling the United States rule in Smooth mode with confirmed location required produced a fresh audit entry marked Live DOM hidden, United States (US), Account Based In (X metadata), and Excluded country/region (United States). Sieve and strong model signals were enabled at the time. Live per-post neural admission was not traced. The earlier integration regression recorded in HANDOFF covers exclusion before neural admission.
- **Scroll behavior.** DevTools ran foreground requestAnimationFrame-driven scrolling on the signed-in home feed. With Sieve selected, a 3.2 s run advanced 3,000 CSS pixels with 125 callbacks, 50.3 ms p95, 166.7 ms max and nine gaps over 50 ms. With the US rule also active, a 4 s run advanced 3,072 CSS pixels with 96 callbacks, 116.8 ms p95, 316.7 ms max and 19 gaps over 50 ms. The rendered article count reached 10 from 5. The runs used different scroll steps and changing feed content, so the difference cannot be attributed to the country rule or Sieve. An earlier sample with unconfirmed extension configuration was discarded as a baseline. No compositor trace or matched detector-disabled comparison was captured.
- **Cleanup.** Removed the US rule, turned off the test's AI-generated content and developer diagnostics toggles, and removed the imported weight file. The popup returned to Tamarillo (default). The unpacked extension remained enabled. Chrome's extension search showed one installed X Algorithm entry. DevTools confirmed the authenticated home feed still rendered posts. No X posts or account settings were changed.

## Targeted regressions

All 28 tests passed in three files. No critical Sieve integration defect was reproduced, so this checkpoint changes documentation only. Offscreen cancellation and timeout recovery have targeted regression coverage. Live cancellation, idle teardown and cold-start timing remain unverified.

```powershell
npm test -- tests/ai-image-timing.test.ts tests/country-audit-evidence.test.ts tests/offscreen-scheduler.test.ts
```

## Persistent installation and detector identity follow-up

Before reimport, the rebuilt popup checked extension storage and reported that Sieve was not installed. This matched the cleanup above. The file input clears its value immediately after reading the selected file, and the detector menu expresses a separate saved preference.

- The input ONNX file was 23,820,955 bytes. Its SHA-256 was `e43ea7da0e1d08620062d00152094ab0c670fbdc971918ef7c3307c427a55cd3`.
- After import, selection, X refresh and reopening the popup, the extension re-read the stored blob, checked the exact size and recalculated SHA-256. It showed Sieve installed, SHA-256 verified, 23,820,955 bytes, and Sieve QUInt8 (experimental) selected even though the file picker showed No file chosen. This verified persistent extension-origin storage across popup lifetimes. The storage backend was not independently inspected.
- The authenticated For You feed generated a runtime diagnostic naming Sieve QUInt8 and one completed inference. The worker supplies the model identifier after validating a new score. The Sieve loader independently checks the pinned stored weight before it opens the session. The batch showed a detector-switch load, about 3.01 s of fetch and decode, and about 4.12 s of preprocessing and inference.
- Left Sieve installed and selected with AI-generated content, strong model signals and developer diagnostics enabled. Typecheck and desktop and Android directory builds passed. Targeted tests passed 28 with the opt-in native weight case skipped.
