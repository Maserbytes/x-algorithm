# Overnight validation, December 5, 2026

## Checkpoint and preservation

- The desktop Codex app reported its active X Algorithm turn failed on its usage limit. A separate earlier Sieve verification turn reported completed. No Codex/browser actions were taken.
- The Windows integration branch was clean and nine commits ahead of GitHub's `6907c98`. Its checked commit was `734f043bc34fd7a91ea6f82d0cd02836358250f2`. An integrity-checked Git bundle containing the committed delta, not any ignored files, builds, model weights, or private feed data, was applied to an isolated cloud checkout. This pass did not change the Windows repository or GitHub integration branch.
- Codex integrated opt-in Sieve Auto with WebGPU qualification and QUInt8 fallback, opt-in ModernBERT Q8 and Potion positive-interest ranking, the existing Blocked Posts view, and the fixed QUInt8 cold quality check. The final local artifacts record typecheck, builds, both 44-file package contracts, and 122 tests passing with one skipped. Those are prior results, not this cloud run.

## Independent change and verification

There was a lifecycle gap in `src/ml/ai-content-worker.ts`: fixed QUInt8 checked quality before loading the model and evicting any resident detector, but Sieve Auto qualified and loaded a backend before the same guard could reject the image. That wastes startup work and may force a subsequent text reload even when an image cannot be scored. Both variants use the same quality function and prepared-buffer scorer; the patch reuses the earlier fixed-QUInt8 path for Auto too. It preserves model selection, thresholds, cancellation checks, score keys, and backend fallback. Prepared pixels can be live during backend qualification for an eligible image, so peak memory on real hardware is not inferred from this test.

- Independent Node probe with real worker orchestration and model/storage doubles: the base passed fixed QUInt8 and failed Auto; the revised implementation passed both. Rejected images retained the resident text model, did not load Sieve, and wrote no scores. Eligible images loaded once, reused the prepared buffer, and wrote the proper precision/model key.
- Targeted Vitest: 38 passed, 1 skipped in four files. Includes both Sieve choices, no model-load callback or eviction for abstentions, no verdict persistence, and precision-specific fallback writes without redundant decoding.
- Cloud full Vitest: 119 passed, 5 skipped (124 tests); private real-weight and offline semantic evaluation cases were not enabled. Typecheck, content fixture benchmark, desktop and Android builds, and both 44-file package contracts passed. Package files were built locally, not published. This is not live X, physical Android, nor actual GPU verification.

## Integration recommendations

1. Cherry-pick only the reviewed Auto preflight change and its tests onto the current integration branch after confirming Codex has not landed an equivalent change. Keep default models and gates unchanged.
2. Keep semantic moderation offline. In the existing validation, corroboration added no true-positive ragebait detections on the 24-positive repository fixture or on the Civil Comments toxicity proxy, and none for organic promotion on the repository fixture. A small authored pilot favored affiliate and engagement signals, not deployment. Use independent, representative labeled timeline data before reopening automatic hiding.
3. Keep one WASM thread by default. The published-in-handoff 2.37 s to 1.39 s median for QUInt8 used isolated Chrome workers, not the installed extension under live scrolling. A matched low-end soak should compare frame gaps, foreground CPU, and browser memory as well as application latency. Include healthy GPU qualification and forced device-loss recovery separately.
4. Leave residency timers unchanged pending matched low-end live and post-abstention memory measurements. Finish cancellation/timeout, model-store interruption/quota, browser restart, simultaneous mixed filters, and physical Android checks before release.
