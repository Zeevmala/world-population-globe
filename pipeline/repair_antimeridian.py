#!/usr/bin/env python3
"""Repair the committed Kontur-sourced tiers' lng/lat for cells that cross the antimeridian.

Until the fix in ``kontur_common.antimeridian_centres``, every Kontur-sourced tier stored
``ST_Centroid`` of the cell's EPSG:3857 polygon — and a polygon split across ±180° runs the
width of the map, so its centroid landed up to ~16,000 km from the cell (2026-11-30: 18 r4,
9 r6 and 9 r8 cells around Fiji, Tuvalu and Chukotka). The client culls and labels by that
lng/lat, so those columns went missing over Fiji.

A full rebuild (``build_lods.py`` + ``build_tiles.py``) now emits the H3 cell centre for
those cells. This script brings the COMMITTED files to the same result without the
multi-GB Kontur download, from the committed data alone and by the same rule:

* the crossing cells are found and centred by ``antimeridian_centres`` (h3ronpy over each
  Arrow batch of the ``h3`` column — no Python row loop), and the published FLOATs come
  from ``lng_lat_sql`` — the very SQL the full rebuild uses;
* only the files holding such a cell are rewritten: ``overview.parquet``, ``mid.parquet``
  and the r8 tiles listed in ``tiles/r8/index.json`` that contain one. r5 / r7 already
  store H3 centres (``build_parents.py``) and are not touched;
* a file is rewritten with its rows in the same order (``file_row_number``), the same
  schema and SNAPPY compression, from one thread (so a re-run is byte-identical), into a
  temporary file that replaces the original only after the decoded content has been
  compared: every ``h3`` and ``population`` identical, ``lng``/``lat`` different in
  exactly the crossing cells. A file whose crossing cells already store their centre is
  left alone, so a second run changes nothing;
* the manifest's ``bytes`` of a rewritten whole tier is updated; nothing else in it or in
  the r8 index depends on lng/lat (cell counts, Σ / max population, ``maxDensity`` and the
  r5 / r7 roll-ups are functions of ``h3`` and ``population`` only).

Usage::

    python pipeline/repair_antimeridian.py            # rewrite what needs it
    python pipeline/repair_antimeridian.py --check    # report only; exit 1 if any file needs it
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import duckdb

from kontur_common import ANTIMERIDIAN_VIEW, OUT, ROOT, antimeridian_centres, lng_lat_sql, log

TAG = "repair_antimeridian"
#: The tiers whose lng/lat is a reprojected Kontur centroid (build_lods.py / build_tiles.py).
KONTUR_LODS = ("overview", "mid", "r8")
BATCH_ROWS = 1 << 21


def tier_files(entry: dict) -> list[str]:
    """The Parquet files of a manifest entry (tiled: every tile its index lists)."""
    if entry.get("tiled"):
        index = json.loads((OUT.parent / entry["indexFile"]).read_text(encoding="utf-8"))
        return [(OUT.parent / t["file"]).as_posix() for t in index["tiles"]]
    return [(OUT.parent / entry["file"]).as_posix()]


def files_to_fix(con: duckdb.DuckDBPyConnection, files: list[str]) -> dict[str, int]:
    """file → number of its crossing cells whose stored FLOAT lng/lat is not the centre's.

    Registers the crossing cells of ``files`` as ``ANTIMERIDIAN_VIEW`` (left registered for
    :func:`rewrite`).
    """
    reader = con.read_parquet(files, hive_partitioning=False).select("h3").to_arrow_reader(BATCH_ROWS)
    con.register(ANTIMERIDIAN_VIEW, antimeridian_centres(reader))
    join, lng, lat = lng_lat_sql("t.h3", "t.lng", "t.lat")
    file_list = "[" + ", ".join(f"'{f}'" for f in files) + "]"
    rows = con.execute(
        f"""
        SELECT t.filename, count(*)
        FROM read_parquet({file_list}, hive_partitioning=false, filename=true) t {join}
        WHERE am.h3 IS NOT NULL AND (t.lng IS DISTINCT FROM {lng} OR t.lat IS DISTINCT FROM {lat})
        GROUP BY 1 ORDER BY 1
        """
    ).fetchall()
    return {f: n for f, n in rows}


def rewrite(con: duckdb.DuckDBPyConnection, path: str, expected: int) -> tuple[int, int]:
    """Rewrite ``path`` with its crossing cells' centres; return (bytes before, after)."""
    tmp = path + ".repair.tmp"
    join, lng, lat = lng_lat_sql("t.h3", "t.lng", "t.lat")
    # Through an Arrow table (nullable fields), as build_parents.py writes r5 / r7: a COPY
    # straight from read_parquet lets DuckDB 2.x mark the columns REQUIRED (its statistics
    # show no NULLs), where every committed tier declares them OPTIONAL.
    fixed = con.sql(
        f"""
        SELECT t.h3, t.population, {lng} AS lng, {lat} AS lat
        FROM read_parquet('{path}', file_row_number=true) t {join}
        ORDER BY t.file_row_number
        """
    ).to_arrow_table()
    con.register("repaired", fixed)
    con.execute("SET threads = 1")
    con.execute(f"COPY (SELECT * FROM repaired) TO '{tmp}' (FORMAT PARQUET, COMPRESSION SNAPPY)")
    con.execute("RESET threads")
    con.unregister("repaired")

    # The decoded content, row by row, against the original.
    def layout(p: str) -> list:
        """Column names, physical / logical types and compression codecs, in schema order."""
        cols = con.execute(
            f"SELECT name, type, converted_type, logical_type, repetition_type FROM parquet_schema('{p}')"
        ).fetchall()
        codecs = con.execute(f"SELECT DISTINCT compression FROM parquet_metadata('{p}')").fetchall()
        return cols[1:] + sorted(codecs)

    schema_old, schema_new = layout(path), layout(tmp)
    n_old, n_new, other, moved = con.execute(
        f"""
        WITH a AS (SELECT * FROM read_parquet('{path}', file_row_number=true)),
             b AS (SELECT * FROM read_parquet('{tmp}', file_row_number=true))
        SELECT (SELECT count(*) FROM a), (SELECT count(*) FROM b),
               count(*) FILTER (WHERE a.h3 IS DISTINCT FROM b.h3
                                   OR a.population IS DISTINCT FROM b.population),
               count(*) FILTER (WHERE a.lng IS DISTINCT FROM b.lng OR a.lat IS DISTINCT FROM b.lat)
        FROM a FULL JOIN b USING (file_row_number)
        """
    ).fetchall()[0]
    if schema_old != schema_new or n_old != n_new or other or moved != expected:
        os.remove(tmp)
        raise SystemExit(
            f"{path}: rewrite rejected — schema {'same' if schema_old == schema_new else 'changed'}, "
            f"rows {n_old:,} → {n_new:,}, h3/population changed in {other}, lng/lat changed in "
            f"{moved} (expected {expected})"
        )
    before = os.path.getsize(path)
    os.replace(tmp, path)
    return before, os.path.getsize(path)


def main() -> int:
    ap = argparse.ArgumentParser(description="Store the H3 centre for antimeridian-crossing cells.")
    ap.add_argument("--check", action="store_true", help="report only; exit 1 if a file needs repair")
    args = ap.parse_args()

    manifest_path = OUT / "manifest.json"
    before_text = manifest_path.read_text(encoding="utf-8")
    manifest = json.loads(before_text)
    con = duckdb.connect()
    pending = 0
    for entry in manifest["lods"]:
        if entry["lod"] not in KONTUR_LODS:
            continue
        files = tier_files(entry)
        fix = files_to_fix(con, files)
        crossing = con.execute(f"SELECT count(*) FROM {ANTIMERIDIAN_VIEW}").fetchall()[0][0]
        log(TAG, f"{entry['lod']}: {crossing} crossing cell(s) in {len(files):,} file(s); {sum(fix.values())} stored off-centre in {len(fix)} file(s)")
        for path, count in fix.items():
            rel = os.path.relpath(path, ROOT)
            if args.check:
                log(TAG, f"  needs repair: {rel} ({count} cell(s))")
                pending += 1
                continue
            b0, b1 = rewrite(con, path, count)
            log(TAG, f"  rewrote {rel}: {count} cell(s) moved to their H3 centre; {b0:,} B → {b1:,} B")
            if not entry.get("tiled"):
                entry["bytes"] = b1
    after_text = json.dumps(manifest, indent=2)
    if after_text != before_text:
        manifest_path.write_text(after_text, encoding="utf-8")
        log(TAG, f"wrote {manifest_path.relative_to(ROOT)} (bytes of the rewritten whole tiers)")
    else:
        log(TAG, f"{manifest_path.relative_to(ROOT)} unchanged")
    return 1 if args.check and pending else 0


if __name__ == "__main__":
    sys.exit(main())
