# Bundled Sieve attribution and redistribution record

On December 5, 2026, FeedSculpt's maintainer reported receiving confirmation from
the original Sieve developer to redistribute the exact FeedSculpt-derived Sieve
w5810 QUInt8 artifact and authorized including it in the standard desktop
package. This records the maintainer's report, not an independently inspected
copy of the correspondence. It does not authorize publication of a FeedSculpt
release, standalone model hosting, or redistribution of other weights.

- Packaged artifact: `sieve_w5810_uint8_dyn.onnx`; 23,820,955 bytes;
  SHA-256 `e43ea7da0e1d08620062d00152094ab0c670fbdc971918ef7c3307c427a55cd3`.
  This matches the exact QA artifact. No additional conversion was performed.
- Upstream: [Phineas1500/Sieve v0.14.0](https://github.com/Phineas1500/sieve-ai-image-detector/releases/tag/v0.14.0),
  `w5810_best_fp16.onnx`, original copyright Sriram Kiron (2026).
  [Original tagged MIT license](https://github.com/Phineas1500/sieve-ai-image-detector/blob/v0.14.0/LICENSE).
- Sieve's tagged documentation identifies [Community Forensics](https://github.com/JeongsooP/Community-Forensics)
  by Jeongsoo Park and Andrew Owens as its initialization. The packaged notices
  include [the original Community Forensics MIT license](https://github.com/JeongsooP/Community-Forensics/blob/HEAD/LICENSE)
  with Jeongsoo Park's 2025 copyright.
- Desktop packaging verifies the size and SHA-256 of the exact detector and
  includes the [attribution notice](models/SIEVE-NOTICE.txt),
  [Sieve MIT license](models/Sieve-MIT.txt) and
  [Community Forensics MIT license](models/Community-Forensics-MIT.txt).
  The weights are excluded from Git and are not web-accessible extension resources.
  No detector weights are packaged on Android. Optional FP16 is not redistributed.

FeedSculpt still requires the maintainer's separate approval before any public release.
