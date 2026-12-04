#!/usr/bin/env python3
"""Write each tier's ``maxDensity`` (people/km², over TRUE cell area) into the manifest.

The client's shared colour/height domain is the densest cell any tier publishes
(``src/lib/density.ts`` ``densityDomainMax``). Dividing a tier's ``maxPopulation`` by
the resolution's MEAN hexagon area overstates it: true H3 cell area runs 0.6–1.2× the
mean (0.5× at the pentagons), and the most populous r8 cell is not the densest. So the
pipeline publishes the maximum of ``population / cellAreaKm2(h3)`` per tier, computed
from the committed tier files:

* whole tiers read their ``file``; tiled tiers every tile their ``index.json`` lists;
* the area is ``h3ronpy.cells_area_km2`` (Rust ``h3o``, the H3 library's exact
  spherical cell area) over each Arrow batch of the ``h3`` column — vectorized, no
  Python row loop; ``scripts/verify_data.mjs`` re-derives every tier's maximum with
  h3-js ``cellArea`` and fails on a mismatch.

Only ``maxDensity`` is written: the rest of the manifest (``generatedAt`` included) is
left as it is, so a re-run over unchanged data is byte-identical. ``build_parents.py``
calls :func:`with_max_density` before it writes the manifest, so ``npm run data`` (the
last step of a full rebuild) always republishes it; run this script alone to refresh
the field without rebuilding any tier.

Usage::

    python pipeline/max_density.py
"""
from __future__ import annotations

import json
import sys
import time

import duckdb
import h3ronpy
import pyarrow as pa
import pyarrow.compute as pc

from kontur_common import OUT, ROOT, log

TAG = "max_density"
#: Rows per Arrow batch (bounds memory on the 33 M-cell r8 pyramid).
BATCH_ROWS = 1 << 21
#: Published to 2 dp, like maxPopulation / sumPopulation.
DP = 2


def tier_files(entry: dict) -> list[str]:
    """The Parquet files holding a manifest entry's cells."""
    if entry.get("tiled"):
        index = json.loads((OUT.parent / entry["indexFile"]).read_text(encoding="utf-8"))
        return [(OUT.parent / t["file"]).as_posix() for t in index["tiles"]]
    return [(OUT.parent / entry["file"]).as_posix()]


def max_density(con: duckdb.DuckDBPyConnection, files: list[str]) -> tuple[float, str]:
    """max(population / true cell area km²) over ``files``, and the cell that holds it."""
    reader = con.read_parquet(files, hive_partitioning=False).select("h3, population").to_arrow_reader(BATCH_ROWS)
    best, best_cell = 0.0, ""
    for batch in reader:
        if batch.num_rows == 0:
            continue
        cells = h3ronpy.cells_parse(batch.column("h3"))
        area = pa.array(h3ronpy.cells_area_km2(cells))
        density = pc.divide(pc.cast(batch.column("population"), pa.float64()), area)
        top = pc.max(density).as_py()
        if top is not None and top > best:
            best = top
            best_cell = batch.column("h3")[pc.index(density, top).as_py()].as_py()
    return best, best_cell


def with_max_density(con: duckdb.DuckDBPyConnection, lods: list[dict]) -> list[dict]:
    """``lods`` with ``maxDensity`` (re)computed for each, placed after ``maxPopulation``."""
    out = []
    for e in lods:
        t0 = time.time()
        d, cell = max_density(con, tier_files(e))
        value = round(d, DP)
        entry: dict = {}
        for k, v in e.items():
            if k == "maxDensity":
                continue
            entry[k] = v
            if k == "maxPopulation":
                entry["maxDensity"] = value
        entry.setdefault("maxDensity", value)
        log(TAG, f"{e['lod']}: maxDensity={value:,.2f} people/km² at {cell} ({time.time() - t0:.1f}s)")
        out.append(entry)
    return out


def main() -> int:
    manifest_path = OUT / "manifest.json"
    if not manifest_path.exists():
        raise SystemExit("manifest.json missing — run build_lods.py first")
    before = manifest_path.read_text(encoding="utf-8")
    manifest = json.loads(before)
    manifest["lods"] = with_max_density(duckdb.connect(), manifest["lods"])
    after = json.dumps(manifest, indent=2)
    if after == before:
        log(TAG, f"{manifest_path.relative_to(ROOT)} unchanged")
    else:
        manifest_path.write_text(after, encoding="utf-8")
        log(TAG, f"wrote {manifest_path.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
