# Live laptop image timing — 2026-12-04 UTC

Tested the SHA-256-verified Chrome preview of `74925c7d856424d73a531cf734a5ef4b8f66143a` on the owner's low-memory Windows laptop. Used the normal signed-in X Home timeline, with the original extension temporarily disabled, preview defaults plus AI-generated-content filtering and developer diagnostics, and the default Disclosures and strong model signals mode. Observed thirteen verified scroll movements. Figures below are the preview's latest-image-batch diagnostics at two observations, not averages.

| Observation | Queue | Model load | Fetch and decode | Preprocess and run | Sum of reported stages |
| --- | ---: | ---: | ---: | ---: | ---: |
| First recorded batch in this fresh preview | 0 ms | 44.81 s | 1.24 s | 4.46 s | 50.51 s |
| Later, while scrolling | 2 ms | 4.24 s | 351 ms | 1.73 s | 6.32 s |

The later batch still reports model load; it isn't a resident-model warm sample. Model files were not independently verified to have been uncached; the first load may include download. The panel still reported that text was waiting for eligible posts. The test does not measure frame pacing, verify any classifier labels, or isolate the impact of canceling obsolete fetches. The two observations used different live feed contents and cannot be compared causally to each other or to the previous 26.65 s observation. No signed-in feed contents were saved or exported. Preview preferences were reset, the preview was disabled, and the original was verified enabled.

## Next experiment

Use paired, repeatable fixtures to separate model download, idle eviction, session creation, and repeated inference while the image model is already resident. Record cancellation counts and time until the next eligible job starts; test any residency-policy changes against worker memory and multi-tab behavior without changing model coverage, confidence thresholds, or country/ad filtering.
