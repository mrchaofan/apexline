#!/usr/bin/env python3
"""Print a Wallonia orthophoto URL and the observed cross section; optionally draw it.
Example: python3 check_spa_width.py 246 --output /tmp/la-source.png
"""
import argparse
import csv
import io
import math
import urllib.parse
import urllib.request
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("station", type=float, help="Game station in metres")
    parser.add_argument("--observations", type=Path, default=Path(__file__).resolve().parents[1] / "survey" / "spa-boundary-observations-2m.csv")
    parser.add_argument("--season", choices=["2023_ETE", "2025_PRINTEMPS"], default="2023_ETE")
    parser.add_argument("--output", type=Path, help="Save annotated image. Requires Pillow.")
    args = parser.parse_args()

    with args.observations.open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    row = min(rows, key=lambda item: abs(float(item["station_m"]) - args.station))
    station, easting, northing, left_e, left_n, width_l, width_r = [
        float(row[key]) for key in ("station_m", "easting_31370", "northing_31370", "left_e", "left_n", "left_m", "right_m")
    ]
    left = (easting + left_e * width_l, northing + left_n * width_l)
    right = (easting - left_e * width_r, northing - left_n * width_r)
    xmin, ymin = math.floor(easting) - 40, math.floor(northing) - 40
    xmax, ymax = xmin + 80, ymin + 80
    service = f"https://geoservices.wallonie.be/arcgis/rest/services/IMAGERIE/ORTHO_{args.season}/MapServer/export"
    params = dict(bbox=f"{xmin},{ymin},{xmax},{ymax}", bboxSR=31370, imageSR=31370, size="320,320", dpi=96, format="png", f="image")
    url = f"{service}?{urllib.parse.urlencode(params)}"
    print(f"Station {station:.0f} m. Left {width_l:.3f} m, right {width_r:.3f} m, total {width_l + width_r:.3f} m.")
    print(f"Lambert 72 endpoints, left ({left[0]:.3f}, {left[1]:.3f}), right ({right[0]:.3f}, {right[1]:.3f}).")
    print(url)
    if args.output:
        from PIL import Image, ImageDraw
        with urllib.request.urlopen(url, timeout=30) as response:
            photo = Image.open(io.BytesIO(response.read())).convert("RGB")
        def pixel(point):
            return ((point[0] - xmin) * 4 - .5, (ymax - point[1]) * 4 - .5)
        draw = ImageDraw.Draw(photo)
        for position, colour in [(left, "cyan"), (right, "lime")]:
            x, y = pixel(position)
            draw.line((pixel((easting, northing)), (x, y)), fill=colour, width=1)
            draw.ellipse((x-3, y-3, x+3, y+3), outline=colour, width=1)
        photo.save(args.output)


if __name__ == "__main__":
    main()
