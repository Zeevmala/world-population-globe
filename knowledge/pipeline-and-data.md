# The pipeline and the committed data — behaviour that is not in the docs

Read this before touching `pipeline/**`, `scripts/verify_data.mjs`, or anything that reasons
about cell areas, cell sizes or row order. Where the data comes from, its CRS, license and
tiers are in [`docs/data.md`](../docs/data.md) — the home for that; nothing here copies it.
Format: [README.md](README.md).

## DuckDB as a writer

### A DuckDB COPY keeps row order only under rules that are easy to break: a LEFT JOIN reorders; `row_number() OVER ()` follows scan order; a PARTITION_BY COPY keeps incoming order only when ordered by (partition key, row) and on one thread
- kind: measured
- evidence: tick 39 (duckdb 2.0.1: `row_number() OVER ()` matched `file_row_number` on 3 M rows,
  150 row groups, 4 threads); tick 23's checker (a plain scan kept order, a LEFT JOIN did not,
  3 of 3); the comments at `scan_row` in `pipeline/build_lods.py` and above `SET threads = 1`
  in `pipeline/build_tiles.py`
- check: none (the ordering was proven on a stand-in source; the real rebuild was not run —
  `specs/TODO.md`, Done note of tick 39, part (5))
- verified: 2026-12-04

### DuckDB 2.x `COPY (SELECT … FROM read_parquet(…)) TO … (FORMAT PARQUET)` writes columns REQUIRED when the statistics show no NULLs — go through an Arrow table to keep the committed OPTIONAL schema
- kind: measured
- evidence: tick 23 (`parquet_schema` of such a COPY); `pipeline/build_parents.py` `roll_up`
  and `pipeline/repair_antimeridian.py` both go through `.to_arrow_table()`
- check: none
- verified: 2026-12-04

### No rebuild of the committed data is byte-identical — verify a rebuild by sums and cell sets, never by bytes
- kind: measured
- evidence: the Parquet footers' `created_by` (read with hyparquet `parquetMetadata`) carry
  three DuckDB versions across the tiers, the r8 tiles themselves mixed; the r8 tiles are
  written in descending H3 order but some hold two descending runs (count them: read each
  tile's `h3` column and count ascending steps); `pipeline/requirements.txt` (the pin and why);
  `specs/TODO.md`, Done note of tick 39, part (5)
- check: `npm run verify:data` (sums, counts, roll-ups — the content, not the bytes)
- verified: 2026-12-04

A rebuild under the pinned version rewrites every footer it did not write, and a row-order
fix reorders the tiles that hold two runs.

### `h3ronpy.cells_area_km2` is vectorized and returns an arro3 array that needs `pa.array(...)`
- kind: measured
- evidence: `pipeline/max_density.py` (`area = pa.array(h3ronpy.cells_area_km2(cells))`)
- check: none
- verified: 2026-12-04

## H3 numbers

### The tiled tiers hold no pentagon — and nothing committed asserts it
- kind: measured
- evidence: 2026-12-04, `h3-js` `getPentagons(7 | 8)` → `cellToParent` at the tier's
  `parentRes` → read that tile's `h3` column: of the 12 pentagons per resolution, only some have
  a committed parent tile at all (5 at r7, 2 at r8), and none of those tiles holds its pentagon
  (the same result as tick 16's checker on 2026-11-30)
- check: none — `scripts/eval/measures/data.mjs` skips r7 / r8 for the tooltip factor on this
  assumption (its header says so); `verify:data` checks the pentagons' area bound per
  resolution, not whether a tile holds one
- verified: 2026-12-04

If the data is rebuilt, re-run the probe above, or add it to `verify:data`.

### The area model's constant `H3_AREA_SCALE` is a floor under the measured ratio, not the ratio itself
- kind: measured
- evidence: `src/lib/tierFit.ts` `H3_AREA_SCALE` and its doc comment (the measured ratio
  true ÷ (cos³θ · mean), its smallest value, and the hexagons it was measured on); pentagon ÷
  mean per resolution:
  `node -e "const h=require('h3-js');for(const r of [4,5,6,7,8])console.log(r,Math.min(...h.getPentagons(r).map(c=>h.cellArea(c,'km2')))/h.getHexagonAreaAvg(r,'km2'))"`
- check: `src/lib/tierFit.test.ts` ("every hexagon at r5–r8 is at least H3_AREA_SCALE · cos³θ × the
  mean"); `scripts/verify_data.mjs` (the pentagon area bound per tier)
- verified: 2026-12-04

The worst pentagon ratio is not at the coarsest tier: r5's pentagon `85300003fffffff` is
smaller relative to its mean than r4's, so a bracket quoted "for r4" does not bound r5.

### "One cell edge" must say which edge table — H3 v3's averages and h3-js v4's `getHexagonEdgeLengthAvg` differ by ~15 %
- kind: measured
- evidence: `node -e "const h=require('h3-js');for(const r of [4,6,8])console.log(r,h.getHexagonEdgeLengthAvg(r,'km'))"`
  prints v4's averages; compare H3 v3's published average edge table, which tick 16's reviews
  used; `docs/evals.md` states v4
- check: none
- verified: 2026-12-04

### The manifest's `approxKm` is Kontur's product name (roughly the H3 edge length), not the cell's width
- kind: measured
- evidence: `public/data/manifest.json` `approxKm`; `src/lib/cellSize.ts` header (UI sizes come
  from `hexWidthKm`, the width across flats from H3's mean cell area, never from `approxKm`);
  `src/lib/screenScale.ts` `hexWidthKm`
- check: `src/lib/cellSize.test.ts` (no nominal size in shipped code)
- verified: 2026-12-04

`src/lib/cellSize.ts` is the only place UI sizes are formatted.
