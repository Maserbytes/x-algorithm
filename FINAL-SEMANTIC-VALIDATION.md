# Release candidate semantic evidence

The Potion moderation proposals stayed offline. The opt-in positive-interest ranker remains available. The fixed pilot cutoff was 0.45 cosine, with an existing context or structural signal required for any extra candidate. This evaluation uses a union of existing decisions and corroborated candidates. It never applies those decisions to X.

| Dataset and category | Positives / negatives | Existing TP / FP | Semantic alone TP / FP | Combined TP / FP |
| --- | ---: | ---: | ---: | ---: |
| Existing pilot, ragebait | 5 / 6 | 0 / 0 | 1 / 1 | 0 / 0 |
| Existing pilot, promotion | 5 / 6 | 4 / 0 | 4 / 0 | 4 / 0 |
| Existing pilot, affiliate | 5 / 6 | 3 / 0 | 5 / 1 | 4 / 0 |
| Existing pilot, engagement | 5 / 6 | 0 / 0 | 4 / 1 | 3 / 0 |
| Existing pilot, topic | 5 / 6 | 2 / 1 | 2 / 0 | 2 / 1 |
| Repository regression, ragebait | 24 / 35 | 17 / 0 | 5 / 2 | 17 / 0 |
| Repository regression, promotion | 10 / 16 | 10 / 0 | 4 / 4 | 10 / 0 |
| Civil Comments toxicity/insult proxy | 10 / 253 | 0 / 0 | 0 / 1 | 0 / 0 |

Calibration and qualitative review used the 55 authored pilot rows. The repository's existing fixtures include satire, friendly banter, criticism, news, genuine recommendations and independent launches. They are a regression set and were previously used in classifier development. The independent Civil Comments test slice has crowd-annotated scores and a different domain. It measures overt insults and false positives on low-toxicity comments, not actual ragebait intent. We kept rows at least 40 characters with toxicity at least 0.75 and insult at least 0.50, or both scores at most 0.10, and deduplicated by exact text. Civil Comments does not validate marketing, engagement farming, or interest exclusions. The small affiliate and engagement gains in the authored pilot were insufficient to change behavior. [Civil Comments dataset](https://huggingface.co/datasets/google/civil_comments)

Reproduce with `XALG_LOCAL_POTION_FINAL=1` and the local Potion model plus the Civil Comments dataset-server test rows at offsets 0, 300, 1800 and 4500, 100 rows each. Run `npm test -- tests/potion-candidate-gates.local.test.ts`. Raw local files and results are under `research/final`; the source-only branch contains neither the weights nor the raw comments.
