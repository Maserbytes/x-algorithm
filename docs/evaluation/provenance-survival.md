# JPEG provenance survival pilot

**Decision:** do not add a credential parser to the extension or replace local inference yet. Evaluate signed provenance as optional positive evidence only, with no remote lookup and no meaning assigned to an absent marker.

[The C2PA specification](https://spec.c2pa.org/specifications/specifications/2.5/specs/C2PA_Specification.html) describes embedded JPEG APP11/JUMBF stores. [The C2PA explainer](https://spec.c2pa.org/specifications/specifications/2.4/explainer/Explainer.html) distinguishes origin/integrity assertions from deciding whether underlying claims are true. A marker is not validation: a trusted and asset-bound credential with explicit generator provenance would be required before using it as positive evidence. The [browser SDK](https://github.com/contentauth/c2pa-js) is a candidate for a future local prototype; its remote manifest and other network requests would need to be disabled or independently verified. [Google SynthID](https://deepmind.google/models/synthid/) is complementary and provider-specific, rather than a general replacement for current local detectors.

## Pilot

Six publicly available JPEG fixtures selected from [contentauth/c2pa-rs](https://github.com/contentauth/c2pa-rs/tree/main/sdk/tests/fixtures). Files verified by Git blob SHA; no fixture bytes added to this repository. ImageMagick 7.1.1-43, JPEG quality 78, longest side at most 512 px. `python scripts/bench-provenance-survival.py <paths-to-fixtures>` detects only a candidate container marker, before the first JPEG scan, before and after each operation.

| Fixture | Git blob SHA | Original | Resized/re-encoded | Same with metadata stripped |
| --- | --- | --- | --- | --- |
| C.jpg | b6579b3281fbd448163f77fe46bf8d24f3e5a018 | present | absent | absent |
| CA.jpg | 551e611e5a4434355d62ce6952d65162fc991dfc | present | absent | absent |
| CACA.jpg | 7e6065991cc37d9e13bfd5db64c4c6f1131cd3c6 | present | absent | absent |
| boxhash.jpg | 96a2bedc48146eeb3500c23f9ecd128f6f35e380 | present | absent | absent |
| no_manifest.jpg | e455cdac7b1580d90a4a42a602a0ade69c9da89a | absent | absent | absent |
| IMG_0003.jpg | be277a89ae0a3d12334e6bec6cc9722691a37ba5 | absent | absent | absent |

All four marker-positive originals lost the marker in either transformation. This is neither an X CDN test nor a measure of validator accuracy. Before considering integration, use permissioned public originals and paired versions actually delivered by X, record retention by media format and variant, and verify the positive path offline with authentic and forged-claim fixtures. Do not increase requests to X or upload feed images for the pilot.
