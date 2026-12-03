"""Summarize a paired image-model benchmark (Python standard library only)."""
import argparse
import json
import math
import statistics
from pathlib import Path


def indexed_rows(run):
    rows = {(row["id"], row["variant"]): row for row in run["rows"]}
    if len(rows) != len(run["rows"]):
        raise ValueError("Duplicate input/variant pair")
    return rows


def summarize(run):
    rows = run["rows"]
    if len(rows) < 2:
        raise ValueError("Need a first inference and at least one warm inference")
    warm = rows[1:]
    inference = sorted(row["inferenceMs"] for row in warm)
    result = {key: run[key] for key in (
        "sha256", "modelBytes", "sessionMs", "processorLoadMs", "processPeakRssKiB", "threshold"
    )}
    result.update(
        firstInferenceMs=rows[0]["inferenceMs"],
        warmMedianMs=statistics.median(inference),
        warmP95Ms=inference[math.ceil(len(inference) * 0.95) - 1],
        preprocessMedianMs=statistics.median(row["preprocessMs"] for row in warm),
    )
    for variant in sorted({row["variant"] for row in rows}):
        sample = [row for row in rows if row["variant"] == variant]

        def count(label, hide):
            return sum(row["label"] == label and (row["decision"] == "likely") == hide for row in sample)

        tp, fp, tn, fn = count("ai", True), count("human", True), count("human", False), count("ai", False)
        result[variant] = {
            "tp": tp, "fp": fp, "tn": tn, "fn": fn,
            "precision": tp / (tp + fp) if tp + fp and fp + tn else None,
            "recall": tp / (tp + fn) if tp + fn else None,
            "fpr": fp / (fp + tn) if fp + tn else None,
            "groups": {
                group: {
                    "n": sum(row["group"] == group for row in sample),
                    "likely": sum(row["group"] == group and row["decision"] == "likely" for row in sample),
                    "ambiguous": sum(row["group"] == group and row["decision"] == "ambiguous" for row in sample),
                }
                for group in sorted({row["group"] for row in sample})
            },
        }
    return result


def compare(fp32, candidate):
    a, b = indexed_rows(fp32), indexed_rows(candidate)
    if not a or a.keys() != b.keys() or fp32["threshold"] != candidate["threshold"]:
        raise ValueError("Pair the exact same input/variant keys and decision thresholds")
    flips = []
    for key, row in a.items():
        other = b[key]
        if (row["label"], row["group"]) != (other["label"], other["group"]):
            raise ValueError(f"Labels or groups differ for {key}")
        if (row["decision"] == "likely") != (other["decision"] == "likely"):
            flips.append({
                **{k: row[k] for k in ("id", "variant", "label", "group")},
                "fp32": row["score"], "candidate": other["score"],
            })
    abs_deltas = [abs(a[k]["score"] - b[k]["score"]) for k in a]
    return {
        "fp32": summarize(fp32),
        "candidate": summarize(candidate),
        "meanAbsScoreDelta": statistics.mean(abs_deltas),
        "maxAbsScoreDelta": max(abs_deltas),
        "hideDecisionFlips": flips,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fp32", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    print(json.dumps(compare(json.loads(args.fp32.read_text()), json.loads(args.candidate.read_text())), indent=2))
