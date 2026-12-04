# One versus two WASM threads in the packaged browser worker

[Initial Windows Chromium experiment](https://github.com/Maserbytes/x-algorithm/actions/runs/47296969891), test-only commit `54e5502`. Both shipping pinned detectors were scored through the real packaged worker. A disposable profile was primed once, then Chromium was fully restarted with model downloads blocked. The benchmark cleared only final scores in that fixture profile and sent the same two image and two text inputs, with cached-start and two subsequent warm batches per detector. Trial sequence was 1 / 2 / 2 / 1, with detector order alternated. All compared scores and verdicts were exactly identical.

The unmodified manifest really supported two threads: the runtime reported two, and one newly created `em-pthread` worker was observed (none with one thread). The worker reported `crossOriginIsolated: false`. This is one packaged Chromium/Windows observation, **not** a cross-browser guarantee; it does not justify adding the isolation headers or enabling threading everywhere.

| Detector | Threads | Median cached model setup | Median warm processing/inference per input, excluding photo load | Median warm request per input |
| --- | ---: | ---: | ---: | ---: |
| Text | 1 | 1,020 ms | 261 ms | 265 ms |
| Text | 2 | 1,095 ms | 210 ms | 216 ms |
| Image | 1 | 830 ms | 667 ms | 679 ms |
| Image | 2 | 1,049 ms | 507 ms | 558 ms |

Warm detector work took about 20% less time for text and 24% less for images. Cached initialization did not improve. Headless foreground fixture frame timers had p95 16.7–16.8 ms and no interval over 50 ms in any measured trial; this fixture does not represent live-feed scrolling. Observed Chromium process CPU per complete trial varied: 9.98/26.61 s with one thread and 25.65/25.12 s with two. Too few repeats and wide controls preclude a CPU-efficiency claim. The initial run did not measure browser working set.

## Eight-trial replication and browser process memory

[Windows Chromium replication](https://github.com/Maserbytes/x-algorithm/actions/runs/47297474585), test-only commit `e73b080`. Four trials per count with balanced detector order, same inputs, primed persistent profile, model hosts blocked. All scores matched exactly again. Cached setup median (one/two): **936 / 1,016 ms text**, **898 / 1,060 ms image**. Warm request medians per input (one/two): **302 / 211 ms text**, **740 / 549 ms image**. Those are about 30% and 26% lower in this run; the smaller improvements from the first run establish variability. The cold download was not timed in both modes because the persisted bytes were primed once. Foreground fixture frame timer p95 was 16.7–16.8 ms in all eight runs, with no intervals over 50 ms.

Observed aggregate Chromium CPU per trial (seconds): one thread 9.55 / 26.22 / 26.17 / 25.74; two threads 24.86 / 24.16 / 24.75 / 24.98. This does not establish a CPU overhead or energy saving. End-of-trial aggregate Windows working set (summed over eight reported Chromium PIDs) ranged 1,200–2,345 MiB at one thread and 2,090–2,316 MiB at two; summed working sets may count shared pages multiple times. Private committed bytes ranged 938–2,385 MiB at one and 2,118–2,351 MiB at two. These are whole-browser snapshots, not peak or laptop measurements. Several one- and two-thread trials were over 2 GiB after both detectors ran, so a memory concern remains even without multithreading. The inconsistent one-thread control does not support a reliable marginal-memory estimate attributable to threads.

**Decision:** no production backend, model weights, thresholds, or manifest changes. For a four-GB laptop, keep one thread until direct process memory and live-frame testing supports otherwise. Before choosing a two-thread default, isolate memory retained after model switching and distinguish idle session disposal from worker termination.
