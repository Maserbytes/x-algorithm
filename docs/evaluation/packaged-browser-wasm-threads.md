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

## Memory lifecycle at one thread

[Windows lifecycle trial](https://github.com/Maserbytes/x-algorithm/actions/runs/47298098914), phase measurements at 0 / 52 / 104 sec after the last model inference. The same two detectors were exercised in alternate order. Values are whole-Chromium snapshots over the same eight reported process IDs at each checkpoint.

| Final model | Memory type | Resident | After model-release interval | After worker-termination interval |
| --- | --- | ---: | ---: | ---: |
| Image | Private committed | 934 MiB | 618 MiB | 203 MiB |
| Image | Summed working set | 1,192 MiB | 884 MiB | 455 MiB |
| Text | Private committed | 2,407 MiB | 748 MiB | 224 MiB |
| Text | Summed working set | 2,357 MiB | 1,004 MiB | 465 MiB |

Reopening the model from cache succeeded in each case with its model hosts blocked. Text setup was 1,036 and 779 ms; product diagnostics recorded an empty worker. The browser's root CDP target enumeration did not expose a dedicated-worker count in this probe and is not used as evidence. The timing checkpoints, known scheduler deadlines, and resumed inference are the evidence. Snapshots are not peak memory, and summed working sets can count shared pages more than once.

Model disposal helped, but ending the worker recovered an additional 415–524 MiB in these hosted-browser trials. The next test should keep the current 45-second active-model grace and compare only the retention period of an already released worker, measuring both memory and cache reload time before altering defaults. For context, WebAssembly linear-memory growth and browser offscreen lifecycles are distinct from ONNX session disposal ([WebAssembly Memory](https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/Memory), [Chrome offscreen API](https://developer.chrome.com/docs/extensions/reference/api/offscreen)).

## Post-disposal grace: 45 seconds versus 5 seconds

[Matched Windows fixture experiment](https://github.com/Maserbytes/x-algorithm/actions/runs/47299173974), verification-only commit `b0d1f13`. The active model grace remained 45 seconds in both conditions. The existing policy keeps the released worker for another 45 seconds; the experiment keeps it for just five. Two profiles per condition (order counterbalanced by final detector) used the same weights and fixed inputs. At +58 seconds, reopened a distinct text input from local model cache with model hosts blocked.

| Final detector before idle | Chrome private committed at +58 s, current / shorter | Cached text setup when returning, current / shorter |
| --- | ---: | ---: |
| Image | 622 / 208 MiB | 493 / 726 ms |
| Text | 723 / 223 MiB | 482 / 737 ms |

The shorter grace reclaimed approximately 414–500 MiB earlier, at the cost of about 233–255 ms to recreate the worker when the next input arrived in that idle gap. Both resumed successfully with the same filters and no model download; nothing changes about the initial 45 seconds, during which the model can stay resident. Working-set sums showed the same direction (889 / 520 and 991 / 528 MiB). These are two hosted samples per condition, not peak or laptop benchmarks. This is a stronger low-memory candidate than increasing the default thread count. Keep the existing preview unchanged until tested on the actual laptop and through the normal regression gate. Neither this experiment nor the thread instrumentation is in any release package.
