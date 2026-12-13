#!/usr/bin/env python3
"""Generate paired left/right white-line distances (4 m stations, centimetres) from the 2 m observations. Standard library only."""
import argparse
import csv
import math
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "survey" / "spa-boundary-observations-2m.csv"
OUTPUT = ROOT / "src" / "track-width-data.json"


def smooth_periodic(values):
    count = len(values)
    filtered = [median((values[(i - 1) % count], values[i], values[(i + 1) % count])) for i in range(count)]
    sigma = 1.15
    radius = round(4 * sigma)
    weights = [math.exp(-0.5 * (j / sigma) ** 2) for j in range(-radius, radius + 1)]
    total = sum(weights)
    return [
        sum(filtered[(i + j - radius) % count] * weight for j, weight in enumerate(weights)) / total
        for i in range(count)
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    with args.source.open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    if len(rows) != 3502 or any(float(row["station_m"]) != i * 2 for i, row in enumerate(rows)):
        raise ValueError("Expected one observation each 2 m from station 0 through 7002.")
    left, right = [smooth_periodic([float(row[key]) for row in rows]) for key in ("left_m", "right_m")]
    # The next station after 7000 m is station zero on the closed circuit.
    centimetres = []
    for i in range(0, len(rows), 2):
        for width in (left[i], right[i]):
            centimetres.append(int(round(float(f"{width:.2f}") * 100)))
    lines = [", ".join(map(str, centimetres[i:i + 24])) for i in range(0, len(centimetres), 24)]
    args.output.write_text("[\n  " + ",\n  ".join(lines) + "\n]\n")



if __name__ == "__main__":
    main()
