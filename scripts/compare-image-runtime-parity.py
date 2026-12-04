"""Compare paired runs of one exact model and one fixed classification policy."""
import json
import math
import statistics
import sys
from pathlib import Path


def read_run(filename):
    run = json.loads(Path(filename).read_text())
    rows = {(r["id"], r["variant"]): r for r in run["rows"]}
    if not rows or len(rows) != len(run["rows"]):
        raise ValueError("Empty or duplicate inputs")
    if any(not math.isfinite(r["score"]) or not 0 <= r["score"] <= 1 for r in rows.values()):
        raise ValueError("Invalid scores")
    return run, rows


def main(files):
    reference, a = read_run(files[0])
    candidate, b = read_run(files[1])
    if any(reference[k] != candidate[k] for k in ("sha256", "threshold", "profile")) or a.keys() != b.keys():
        raise ValueError("Model, policy or inputs differ")
    for k in a:
        if (a[k]["label"], a[k]["group"]) != (b[k]["label"], b[k]["group"]):
            raise ValueError(f"Inconsistent input label/group: {k}")
    candidate_differences = [k for k in a if a[k]["decision"] != b[k]["decision"]]
    print(json.dumps({
        "inputs": len(a),
        "sourcesByLabel": {label: len({key[0] for key, r in a.items() if r["label"] == label})
                           for label in sorted({r["label"] for r in a.values()})},
        "maxScoreDelta": max(abs(a[k]["score"] - b[k]["score"]) for k in a),
        "decisionMismatches": candidate_differences,
        "runtime": [{
            "optimization": run.get("graphOptimizationLevel", "default"),
            "sessionMs": run["sessionMs"],
            "medianInferenceMs": statistics.median(r["inferenceMs"] for r in run["rows"]),
            "peakRssMiB": run["processPeakRssKiB"] / 1024,
        } for run in [reference, candidate]],
    }, indent=2))
    return bool(candidate_differences)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: compare-image-runtime-parity.py <reference.json> <candidate.json>")
    sys.exit(main(sys.argv[1:]))
