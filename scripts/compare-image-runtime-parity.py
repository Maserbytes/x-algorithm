"""Compare paired runs of one exact model and one fixed classification policy."""
import argparse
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


def main(args):
    reference, a = read_run(args.reference)
    candidate, b = read_run(args.candidate)
    if any(reference[k] != candidate[k] for k in ("threshold", "profile")) or a.keys() != b.keys():
        raise ValueError("Policy or matching inputs differ")
    if reference["sha256"] != candidate["sha256"]:
        if not args.converted_sha or candidate["sha256"] != args.converted_sha:
            raise ValueError("Weights differ without a verified converted artifact")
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
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference")
    parser.add_argument("candidate")
    parser.add_argument("--converted-sha", help="Expected hash of a converted artifact from the reference model")
    sys.exit(main(parser.parse_args()))
