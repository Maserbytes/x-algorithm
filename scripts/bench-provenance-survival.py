"""Measure survival of a JPEG C2PA container marker, not credential validity."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

C2PA_UUID = bytes.fromhex("6332706100110010800000AA00389B71")


def contains_candidate_marker(path: Path) -> bool:
    with path.open("rb") as image:
        if image.read(2) != b"\xff\xd8":
            return False
        for _ in range(4096):
            marker = image.read(2)
            if len(marker) != 2 or marker[0] != 0xff:
                return False
            while marker[1] == 0xff:
                following = image.read(1)
                if not following:
                    return False
                marker = b"\xff" + following
            if marker[1] in (0xda, 0xd9):
                return False
            raw_length = image.read(2)
            if len(raw_length) != 2:
                return False
            length = int.from_bytes(raw_length, "big")
            if length < 2:
                return False
            payload = image.read(length - 2)
            if len(payload) != length - 2:
                return False
            if marker[1] == 0xeb and C2PA_UUID in payload:
                return True
        return False


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jpeg", type=Path, nargs="+")
    args = parser.parse_args()
    version = subprocess.check_output(["magick", "-version"], text=True).splitlines()[0]
    rows = []
    with tempfile.TemporaryDirectory(prefix="xalg-provenance-") as temp:
        for index, path in enumerate(args.jpeg):
            row = {"fixture": path.name, "original_marker": contains_candidate_marker(path)}
            for label, extra in (("reencode", []), ("stripped_reencode", ["-strip"])):
                output = Path(temp) / f"{index}-{label}.jpg"
                subprocess.run(["magick", str(path.resolve()), "-resize", "512x512>", *extra,
                                "-quality", "78", str(output)], check=True)
                row[label + "_marker"] = contains_candidate_marker(output)
            rows.append(row)
    print(json.dumps({"image_magick": version, "results": rows}, indent=2))


if __name__ == "__main__":
    main()
