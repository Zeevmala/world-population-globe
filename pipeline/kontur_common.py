"""Shared helpers for the Kontur Population pipeline.

Used by both `build_lods.py` (whole-tier LOD Parquet) and `build_tiles.py`
(r8 tile pyramid). Keeps download / decompress / schema detection / CRS handling
in one place.
"""
from __future__ import annotations

import gzip
import shutil
import urllib.request
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(__file__).resolve().parent / ".cache"
OUT = ROOT / "public" / "data"

# Kontur Population 2023-11-01 release. CC-BY 4.0 (c) Kontur + upstream sources
# (GHSL, Meta, Microsoft Buildings, Copernicus GLS, LINZ, OpenStreetMap).
DATA_DATE = "2023-11-01"
LICENSE = "CC-BY 4.0"
ATTRIBUTION = "© Kontur (kontur.io), CC-BY 4.0 — GHSL, Meta, Microsoft, Copernicus, OSM"
S3 = "https://geodata-eu-central-1-kontur-public.s3.eu-central-1.amazonaws.com/kontur_datasets"


def log(tag: str, msg: str) -> None:
    print(f"[{tag}] {msg}", flush=True)


def download(url: str, gz_path: Path, tag: str = "kontur") -> None:
    if gz_path.exists() and gz_path.stat().st_size > 0:
        log(tag, f"cache hit: {gz_path.name} ({gz_path.stat().st_size:,} B)")
        return
    gz_path.parent.mkdir(parents=True, exist_ok=True)
    log(tag, f"downloading {url}")
    req = urllib.request.Request(url, headers={"User-Agent": "world-population-globe/1.0"})
    with urllib.request.urlopen(req) as resp, open(gz_path, "wb") as fh:
        shutil.copyfileobj(resp, fh)
    log(tag, f"downloaded {gz_path.name} ({gz_path.stat().st_size:,} B)")


def decompress(gz_path: Path, gpkg_path: Path, tag: str = "kontur") -> None:
    if gpkg_path.exists() and gpkg_path.stat().st_size > 0:
        log(tag, f"already decompressed: {gpkg_path.name}")
        return
    log(tag, f"decompressing {gz_path.name}")
    with gzip.open(gz_path, "rb") as src, open(gpkg_path, "wb") as dst:
        shutil.copyfileobj(src, dst, length=1 << 22)
    log(tag, f"decompressed -> {gpkg_path.name} ({gpkg_path.stat().st_size:,} B)")


def detect_columns(con: duckdb.DuckDBPyConnection, gpkg: Path) -> tuple[str, str, str]:
    """Return (h3_col, pop_col, geom_col), case-insensitively matched."""
    desc = con.execute(f"DESCRIBE SELECT * FROM ST_Read('{gpkg.as_posix()}')").fetchall()
    names = [c[0] for c in desc]
    types = {c[0]: c[1] for c in desc}
    lower = {n.lower(): n for n in names}
    h3_col = lower.get("h3") or next((lower[k] for k in lower if "h3" in k), None)
    pop_col = lower.get("population") or next((lower[k] for k in lower if "pop" in k), None)
    geom_col = next((n for n in names if str(types[n]).startswith("GEOMETRY")), None)
    if not h3_col or not pop_col or not geom_col:
        raise SystemExit(f"could not locate h3/population/geometry columns in {types}")
    return h3_col, pop_col, geom_col


def centroid_4326(geom_col: str, table: str | None = None) -> str:
    """SQL expression: cell centroid reprojected EPSG:3857 -> EPSG:4326 (lng/lat).

    Kontur geometry is stored in Web Mercator; always_xy keeps output (lng, lat).
    Wrong for a cell whose polygon crosses the antimeridian — see
    :func:`antimeridian_centres`, which :func:`lng_lat_sql` puts in front of it.
    """
    col = f'{table}."{geom_col}"' if table else f'"{geom_col}"'
    return f"ST_Transform(ST_Centroid({col}), 'EPSG:3857', 'EPSG:4326', always_xy := true)"


#: A cell "crosses the antimeridian" when its H3 boundary's vertex longitudes span more
#: than this many degrees: no cell is that wide, so the span is the ±180° wrap. (A cell
#: over a pole would qualify too; its H3 centre is the right answer there as well.)
ANTIMERIDIAN_SPAN_DEG = 180.0
#: Name of the DuckDB relation :func:`lng_lat_sql` joins (columns ``h3, lng, lat``).
ANTIMERIDIAN_VIEW = "antimeridian_centres"


def antimeridian_centres(batches) -> "pa.Table":
    """The cells among ``batches`` whose H3 polygon crosses the antimeridian, with their
    H3 cell centre: ``(h3 VARCHAR as given, lng DOUBLE, lat DOUBLE)``.

    Kontur's EPSG:3857 polygon for such a cell runs the width of the map, so its
    ``ST_Centroid`` lands up to ~16,000 km away (2026-11-30: 18 r4, 9 r6 and 9 r8 cells
    around Fiji, Tuvalu and Chukotka, and exactly those). Its H3 centre is what r5 / r7
    already store (``build_parents.py``) and what the client's tooltip and cull expect.

    ``batches`` is any iterable of Arrow record batches with an ``h3`` string column (a
    DuckDB ``to_arrow_reader``). Vectorized: ``h3ronpy`` bounds and centres over each
    whole batch; only the (few) crossing cells are kept. The full rebuild
    (``build_lods.py``, ``build_tiles.py``) and the offline repair
    (``repair_antimeridian.py``) both call this, so they agree cell for cell; the stored
    FLOAT is ``CAST(<this DOUBLE> AS FLOAT)`` in both (:func:`lng_lat_sql`), as for r5 / r7.
    """
    import h3ronpy
    import pyarrow as pa
    import pyarrow.compute as pc
    from h3ronpy.vector import cells_bounds_arrays, cells_to_coordinates

    parts = []
    for batch in batches:
        if batch.num_rows == 0:
            continue
        ids = batch.column("h3")
        bounds = cells_bounds_arrays(h3ronpy.cells_parse(ids))
        span = pc.subtract(pa.array(bounds["maxx"]), pa.array(bounds["minx"]))
        hit = pc.greater(span, ANTIMERIDIAN_SPAN_DEG)
        if not pc.any(hit).as_py():
            continue
        crossing = ids.filter(hit)
        centre = cells_to_coordinates(h3ronpy.cells_parse(crossing))
        parts.append(
            pa.table(
                {
                    "h3": crossing.cast(pa.string()),
                    "lng": pa.array(centre["lng"], pa.float64()),
                    "lat": pa.array(centre["lat"], pa.float64()),
                }
            )
        )
    schema = pa.schema([("h3", pa.string()), ("lng", pa.float64()), ("lat", pa.float64())])
    return pa.concat_tables(parts) if parts else schema.empty_table()


def lng_lat_sql(h3_expr: str, lng_expr: str, lat_expr: str) -> tuple[str, str, str]:
    """``(join, lng, lat)`` SQL for the published ``lng`` / ``lat`` FLOAT columns: the
    cell's H3 centre where :data:`ANTIMERIDIAN_VIEW` lists it, else ``lng_expr`` /
    ``lat_expr``. ``join`` goes after the source in the FROM clause; qualify every
    source column (the view has ``h3, lng, lat`` too). One rule for the full rebuild
    and the repair. A join does not keep the source's row order: add an ORDER BY where
    that matters (the repair orders by ``file_row_number``; ``build_lods.py`` and
    ``build_tiles.py`` by a ``row_number() OVER ()`` taken as the source is scanned).
    """
    join = f"LEFT JOIN {ANTIMERIDIAN_VIEW} am ON am.h3 = {h3_expr}"
    return (
        join,
        f"CAST(COALESCE(am.lng, {lng_expr}) AS FLOAT)",
        f"CAST(COALESCE(am.lat, {lat_expr}) AS FLOAT)",
    )
