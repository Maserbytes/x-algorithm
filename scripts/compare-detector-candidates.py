"""Compare candidate recall at a matched observed calibration false-positive target."""
import argparse
import json
import math
import statistics
from pathlib import Path


def load_rows(path):
    run = json.loads(path.read_text())
    rows = run["rows"]
    keyed = {(row["id"], row["variant"]): row for row in rows}
    if len(keyed) != len(rows) or not rows:
        raise ValueError("Empty run or duplicate keys")
    if any(not 0 <= row["score"] <= 1 for row in rows):
        raise ValueError("Invalid scores")
    return run, keyed


def matched(run, controls):
    primary, rows = load_rows(run)
    _, extra = load_rows(controls)
    if rows.keys() & extra.keys() or any(row["label"] != "human" for row in extra.values()):
        raise ValueError("Calibration/test overlap or unlabeled photo control")
    if primary["sha256"] != json.loads(controls.read_text())["sha256"]:
        raise ValueError("These results were not scored with the same model")
    calibration = [r for r in rows.values() if r["label"] == "human"]
    positives = [r for r in rows.values() if r["label"] == "ai"]
    if not calibration or not positives:
        raise ValueError("Need calibration negatives and independent positives")
    # Predeclared rule: zero flagged calibration photo/art inputs across both
    # encodings, with a small guard against numeric equality across runtimes.
    threshold = math.floor(max(r["score"] for r in calibration) * 1000 + 1) / 1000
    conditions = {}
    for k, cohort in (("positive_recall", positives), ("test_false_positives", list(extra.values()))):
        conditions[k] = {
            f"{group}:{variant}": {
                "total": sum(r["group"] == group and r["variant"] == variant for r in cohort),
                "flagged": sum(r["group"] == group and r["variant"] == variant and r["score"] >= threshold for r in cohort),
            }
            for group, variant in sorted({(r["group"], r["variant"]) for r in cohort})
        }
    conditions["heldout_originals_with_any_false_positive"] = len({
        r["id"] for r in extra.values() if r["score"] >= threshold
    })
    latency = sorted(r["inferenceMs"] for r in primary["rows"][1:])
    return {
        "sha256": primary["sha256"],
        "modelBytes": primary["modelBytes"],
        "sessionMs": primary["sessionMs"],
        "warmMedianMs": statistics.median(latency),
        "warmP95Ms": latency[math.ceil(len(latency) * 0.95) - 1],
        "threshold": threshold,
        "testPhotos": len({r["id"] for r in extra.values()}),
        **conditions,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cohort", type=Path)
    parser.add_argument("controls", type=Path)
    args = parser.parse_args()
    print(json.dumps(matched(args.cohort, args.controls), indent=2))
