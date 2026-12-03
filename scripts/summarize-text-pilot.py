"""Summarize a text pilot without including corpus excerpts."""
import argparse
import json
import math
import statistics
from pathlib import Path


def summarize(run):
    rows = run["rows"]
    pairs = {(row["id"], row["inputHash"]): row for row in rows}
    if len(pairs) != len(rows) or len(rows) < 2:
        raise ValueError("Need at least two unique inputs")
    warm = rows[1:]
    times = sorted(row["inferenceMs"] for row in warm)
    threshold = run["threshold"]
    groups = {}
    for group in sorted({row["group"] for row in rows}):
        matches = [row for row in rows if row["group"] == group]
        groups[group] = {
            "total": len(matches),
            "flagged": sum(row["score"] >= threshold for row in matches),
            "label": matches[0]["label"],
        }
    return ({
        **{k: run.get(k) for k in (
            "sha256", "modelBytes", "modelType", "maxTokens", "sessionMs",
            "tokenizerMs", "threshold", "processPeakRssKiB", "ineligible"
        )},
        "firstInferenceMs": rows[0]["inferenceMs"],
        "warmMedianMs": statistics.median(times),
        "warmP95Ms": times[math.ceil(len(times) * 0.95) - 1],
        "medianTokens": statistics.median(row["tokens"] for row in rows),
        "maximumTokens": max(row["tokens"] for row in rows),
        "groups": groups,
    }, pairs)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidates", type=Path, nargs="+")
    args = parser.parse_args()
    base, base_rows = summarize(json.loads(args.baseline.read_text()))
    results = {"baseline": base, "candidates": {}}
    for path in args.candidates:
        stats, rows = summarize(json.loads(path.read_text()))
        if (
            rows.keys() != base_rows.keys() or stats["threshold"] != base["threshold"] or
            any((v["group"], v["label"]) != (base_rows[k]["group"], base_rows[k]["label"]) for k, v in rows.items())
        ):
            raise ValueError(f"Input, group, label or threshold differs: {path}")
        stats["newlyFlagged"] = {
            label: sum(
                row["label"] == label and row["score"] >= base["threshold"] > base_rows[key]["score"]
                for key, row in rows.items()
            ) for label in ("human", "ai")
        }
        stats["noLongerFlaggedAI"] = sum(
            row["label"] == "ai" and base_rows[key]["score"] >= base["threshold"] > row["score"]
            for key, row in rows.items()
        )
        results["candidates"][path.stem] = stats
    print(json.dumps(results, indent=2))
