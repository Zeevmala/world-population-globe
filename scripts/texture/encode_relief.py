"""Encode the shaded-relief basemap textures (public/basemap/relief-*.jpg) from AWS Terrain Tiles.

Why baked relief and not displaced geometry: column height is the density channel, so real
relief under the columns would add elevation to the encoding. The globe stays a sphere; the
terrain is a picture of terrain, lit from the north-west like the scene's rim light
(``src/lib/lighting.ts``), drawn unlit through the same BitmapLayer route as the night lights.

Source
------
AWS Open Data "Terrain Tiles" (the Mapzen / Tilezen ``joerd`` build), Terrarium encoding, the
256 tiles of zoom 4, fetched 2026-11-30:

    for x in $(seq 0 15); do for y in $(seq 0 15); do
      curl -sf -o "$DIR/4_${x}_${y}.png" \
        "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/4/$x/$y.png"
    done; done

Each tile is a 256x256 RGB PNG in Web Mercator (EPSG:3857, XYZ scheme, north row first),
elevation m = R*256 + G + B/256 - 32768, land and bathymetry. At zoom 4 the land is GMTED2010
and the sea ETOPO1 (``docs/data-sources.md`` in github.com/tilezen/joerd, "What is sourced at
what zooms?"); every one of the 256 tiles answers with ``x-amz-meta-x-imagery-sources`` naming
only ``gmted/...`` and ``etopo1/ETOPO1_Bed_g.tif`` files. Both are US-government public domain;
the joerd attribution document asks for "Global ETOPO1 terrain data U.S. National Oceanic and
Atmospheric Administration" and "global GMTED2010 ... terrain data courtesy of the U.S.
Geological Survey", and for "Mapzen" when using the hosted service -- the footer credit
(``src/components/Attribution.tsx``) names all three while the relief is on screen. The tiles
(18 MB) are not committed; ``relief_tiles.sha256`` beside this script pins each one.

What it does
------------
1. DEM: the 4096x4096 Mercator mosaic. One spike is removed (a 3x3-median test, |z - median|
   > 4000 m: the source holds 11,500 m and 9,727 m at 72.4 N 78.8 W, Bylot Island, real
   summit ~1,950 m).
2. Mercator -> equirectangular 4096x2048 with an area filter: each output row is the exact
   mean of the Mercator rows its latitude interval covers (a cumulative sum along y; one
   source row at the equator, ~11 at 85 deg). Columns map 1:1 (both 4096 across 360 deg).
3. The caps poleward of 85.0511 deg, where Web Mercator ends, are filled deliberately: each
   column's last Mercator value, low-passed along the row (Gaussian, 48 px), relaxes
   (smoothstep over 2 deg) to the median of that last row -- Arctic sea floor at the north (~ -2,750 m), Antarctic ice at the south (~2,450 m;
   the real ice surface at the pole is ~2,835 m) -- and is flat beyond 87.05 deg. Repeating
   the last row instead (the prototype) drew meridional stripes into the pole.
4. Gaussian blur, sigma 1 px (separable, wraps across the antimeridian).
5. Gradients in metres per metre: north-south over 2 R dphi, east-west over
   2 R dlambda cos(phi), cos(phi) clamped at cos(85.0511 deg) so the cap does not amplify.
6. Multidirectional hillshade, altitude 45 deg: azimuth 315 x 0.5, 270 x 0.25, 360 x 0.25;
   vertical exaggeration x20 on land, x8 under the sea. The signed shade is
   s = (hillshade - sin 45) / sin 45, 0 on flat ground.
7. Colour: a value-only blue-grey base, interpolated in linear light -- sea -6000 m
   (3,7,16) -> 0 m (12,28,50); land 0 m (26,37,54) -> >= 3500 m (48,58,76) -- multiplied by
   exp(gain * s) in linear light (SHADE_GAIN_LAND 1.8, SHADE_GAIN_SEA 2.0), then held inside a
   luminance band per class by a smooth knee: land to [LAND_FLOOR, LAND_CEIL], sea under
   SEA_CEIL. The 0 m sea colour itself is Y 0.0114, so the flat shelf sits under the 0.0135
   bound with ~0.001 to spare for dither and JPEG. Land and sea are blended across the coast
   by a Gaussian (sigma 0.6 px) of the land mask, so the coast is antialiased and always a
   positive tone step. The bands were raised on 2026-12-02 (the owner's "okay" to a louder
   relief, ``knowledge/INBOX.md``) from land 0.011-0.036 / sea <= 0.008 to land 0.0155-0.046 /
   sea <= 0.0125, so the relief reads at the hero; the columns' colour floor sits above MAX_Y
   (``src/lib/colorRamp.ts``), so no column is darker than any pixel of this texture.
8. Land/sea is the DEM's zero contour (z > 0 is land, after the area filter). What that
   gets wrong: land below sea level reads as sea (the Caspian depression and the Caspian
   itself, the Dead Sea rift, the Qattara and Turfan depressions, Danakil, Death Valley;
   the Dutch polders at this resolution partly), and lakes with a surface above sea level
   read as land (the Great Lakes, Victoria, Baikal are flat land). Natural Earth's land
   outline over the relief (``useGlobeLayers.ts``) carries the coast at overview zooms.
9. 2048x1024: a 2x2 box in linear light of the 4096 image. Both: TPDF dither (+-1 LSB,
   fixed seed) before quantising, baseline JPEG quality 92, 4:4:4 (no chroma subsampling),
   then decoded and corrected: any 8x8 block whose decoded pixels break a class bound away
   from the coast has those pixels nudged in linear light and is re-encoded, until none does.

Detail level (``--detail``)
--------------------------
At zoom 8 a texel of the 4096 image covers ~32 screen pixels: Cairo is a blur with no Nile
valley. One 8192x4096 image would halve that for 128 MB decoded (16384x8192: 512 MB), so the
detail is a set of cells drawn per view: 10 x 10 degrees, DETAIL_PX = 512 (~2.2 km a texel),
between DETAIL_LAT, from the zoom-6 Terrain Tiles of rows 6..45 (60.5 S - 80.5 N), fetched
2026-12-03 the same way as the zoom-4 ones:

    for y in $(seq 6 45); do for x in $(seq 0 63); do
      curl -sf -o "$DIR/6_${x}_${y}.png" \
        "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/6/$x/$y.png"
    done; done

All 2,560 answer with ``x-amz-meta-x-imagery-sources`` naming only ``gmted/...`` and
``etopo1/...`` files (1,775 and 2,185 mentions), so the credit is the globe's.
``relief_tiles_z6.sha256`` pins each tile (161 MB, not committed). Per 10-degree band, with
DETAIL_PAD rows beyond it on each side so blur, gradients and the coast agree across band edges:
the band's Mercator rows (despiked as in step 1), an exact area mean to 18432 x 544 px in both
axes, then steps 4-8 and the encoding of step 9 unchanged (sigma 1 px, the same light, exaggeration and gains, the same
bands and correction pass).

Only cells holding land (z > 0) are written, as ``relief-detail/{west}_{south}.jpg``, listed
in ``relief-detail/index.json`` -- and not every one: ETOPO1 is the *Bed* model, so where a
zoom-6 tile is ETOPO1-only over an ice sheet (most of Greenland; zoom 4 has GMTED's ice surface
there) it holds bedrock, near or below sea level under 2 km of ice, and the cell would draw the
ice cap as sea or as a dark lowland. A cell is left out, and the globe texture stays there, when
any 1-degree block wholly land (or wholly sea) on relief-4096.jpg is mostly the other class in
the cell, or any 1-degree block's tone sits more than BLOCK_TONE_MAX levels from the globe
texture's. On the 2026-12-03 encode that leaves out 7 cells, all Greenland: -70_70, -60_70,
-50_70, -40_70, -30_70, -50_60 (class) and -40_60 (tone, 20.0 levels; mountain blocks elsewhere
reach 9.9). Measured on the 370 cells written, against relief-4096.jpg over the same ground:
mean tone |offset| p50 0.20, p95 0.92, max 3.60 levels (90_30); worst 1-degree block per cell
p95 6.1, max 9.9 (70_30, the Karakoram -- sharper relief shades darker on average); mean step
along the 254 edges where a cell meets the globe texture (80 N, 60 S, the sea, the left-out
cells) p95 1.26, max 2.69 levels (-60_60 east), per 1-degree segment p95 2.8, max 12.6. Other
land below sea level (the Caspian, the Dead Sea, Death Valley, Qattara, the polders) is sea in
both encodings alike, so no cell disagrees there.

``--check`` asserts on the DECODED committed files: max relative luminance <= 0.050 (the
ceiling the columns' colour floor is derived from, ``lib/colorRamp.ts``) and p99.9 <= 0.047; a
tonal gap between land and sea -- every pixel with 0.0135 < Y < 0.0145 lies within 2 px of the other class (the
coast's antialiased pixels) -- with known land and sea probes on the right side of it and a
sane land share; the two edge columns agree (the antimeridian seam is no rougher than any
neighbouring pair of columns); and no pixel poleward of 85 deg differs from its row's median
by more than RELIEF_AMPLITUDE (no stripes). With ``--tiles DIR`` it also rebuilds the DEM's
land mask and asserts land >= 0.0145 and sea <= 0.0135 against it, away from the coast.
On the detail level (``check_detail``): every listed cell on disk and nothing else, 512 px,
max Y <= MAX_Y in every cell and at most 0.1 % of all pixels over P999_Y; no seam between
neighbouring cells a tone step over SEAM_STEP or rougher than sqrt(2) x the roughest
neighbouring columns inside the two cells; and a georeference -- 2-degree block means of the
cells correlate with the same blocks of relief-4096.jpg, and an east-west mirror, a
north-south flip or a one-cell shift correlates worse by 0.1. Against relief-4096.jpg, per cell: the
globe's land probes in the cells that hold them, land / sea on every 1-degree block away from
the coast, mean tone within TONE_MAX, every block within BLOCK_TONE_MAX, and the mean step along
every edge onto the globe texture within BORDER_STEP. With ``--detail-tiles DIR`` the cells with
land in the DEM, less the left-out ones, are exactly the listed ones, and land / sea hold their
bands.

Reproducibility: numpy + Pillow, no row loops (the loops are over the 256 tiles and the few
correction passes). Output bytes depend on the libjpeg build; the bounds are asserted on
whatever it writes.

Usage:
    python3 -I scripts/texture/encode_relief.py <tiles-dir> [--out public/basemap]
    python3 -I scripts/texture/encode_relief.py --detail <zoom-6-tiles-dir> [--out public/basemap]
    python3 -I scripts/texture/encode_relief.py --check [--tiles <tiles-dir>] [--detail-tiles <zoom-6-tiles-dir>] [--out public/basemap]
"""

import argparse
import hashlib
import io
import json
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
MANIFEST = os.path.join(HERE, "relief_tiles.sha256")
ZOOM = 4
TILE = 256
N = TILE * 2**ZOOM  # 4096 Mercator pixels across
W, H = 4096, 2048
R_EARTH = 6371008.8
MERC_LAT = 85.05112878

SPIKE_M = 4000.0
CAP_BLEND_DEG = 2.0
CAP_SMOOTH_PX = 48
SIGMA_PX = 1.0
LIGHTS = ((315.0, 0.5), (270.0, 0.25), (360.0, 0.25))  # azimuth clockwise from north, weight
ALTITUDE = 45.0
VE_LAND, VE_SEA = 20.0, 8.0
SEA_DEEP_M, LAND_HIGH_M = 6000.0, 3500.0
SEA_DEEP, SEA_SHELF = (3, 7, 16), (12, 28, 50)
LAND_LOW, LAND_HIGH = (26, 37, 54), (48, 58, 76)
# exp(gain * s): how hard the hillshade modulates the base. Raised (2026-12-02, the owner's "okay"
# to a louder relief) from 1 on both, with the bands below, so the terrain reads at the hero.
SHADE_GAIN_LAND, SHADE_GAIN_SEA = 1.8, 2.0
COAST_SIGMA_PX = 0.6

# Luminance bands the texture is composed into (float targets, with headroom for dither + JPEG).
SEA_KNEE, SEA_CEIL = 0.0105, 0.0125
LAND_KNEE_LO, LAND_FLOOR = 0.0180, 0.0155
LAND_KNEE_HI, LAND_CEIL = 0.0360, 0.0460

# The bounds --check asserts on decoded pixels. MAX_Y is the default basemap's ceiling the
# columns' colour floor is derived from (src/lib/colorRamp.ts BASEMAP_MAX_LUMINANCE, pinned to
# this line by src/lib/basemap.test.ts): never raise it without that floor following.
MAX_Y, P999_Y = 0.050, 0.047
LAND_MIN_Y, SEA_MAX_Y = 0.0145, 0.0135
COAST_PX = 2
# Largest per-channel step (8-bit) a pixel poleward of 85 deg may sit from its row's median.
# It is the relief this encoding draws on real ground: the largest |shaded - unshaded base|
# the shade makes on land equatorward of 80 deg on the 4096 image, 30.4 levels (printed by
# an encode; 20.5 before the louder relief of 2026-12-02). The prototype, which repeated the
# last Mercator row into the caps, reads 50 on this test (its relief_ve20.png). A per-column relax passes it, so STRIPE_RATIO below
# tests the stripes themselves.
RELIEF_AMPLITUDE = 31
STRIPE_RATIO = 1.0

QUALITY = 92
MAX_BYTES = 1024 * 1024
OUTPUTS = {"relief-4096.jpg": (W, H), "relief-2048.jpg": (W // 2, H // 2)}
DITHER_SEED = 20261130

WEIGHTS = np.array([0.2126, 0.7152, 0.0722])

# The detail level: 10-degree cells of DETAIL_PX square from the zoom-6 tiles, between DETAIL_LAT.
DETAIL_ZOOM = 6
DETAIL_N = TILE * 2**DETAIL_ZOOM  # 16384 Mercator pixels across
DETAIL_CELL_DEG = 10
DETAIL_PX = 512
DETAIL_W = DETAIL_PX * 360 // DETAIL_CELL_DEG  # 18432 equirectangular pixels across
DETAIL_LAT = (-60, 80)
DETAIL_DIR = "relief-detail"
DETAIL_PAD = 16
# Largest mean signed 8-bit step allowed across a seam between two detail cells.
SEAM_STEP = 2.0
SEAM_CODEC = 2**0.5
# Land / sea split of a decoded pixel (between SEA_MAX_Y and LAND_MIN_Y), as --check reads the class.
CLASS_Y = 0.014
# A cell's mean tone may sit at most TONE_MAX 8-bit levels from the globe texture's over the same
# ground -- a quarter of the land's p5-p95 spread (Y 0.0173-0.0396, levels ~36-55) -- and the
# mean step along an edge where a cell meets the globe texture at most BORDER_STEP.
TONE_MAX = 5.0
BORDER_STEP = 3.0
# A 1-degree block may sit at most this far from the globe texture's tone. Measured on the first
# encode: mountain blocks, sharper at 2.2 km than at 9.8 km, reach 9.9 levels (70_30, the
# Karakoram); the Greenland cells on bedrock 19.9 and more. A cell past it is not written.
BLOCK_TONE_MAX = 12.0
DETAIL_MANIFEST = os.path.join(HERE, "relief_tiles_z6.sha256")

# Probes for --check without the tiles: (name, lng, lat, expected class).
PROBES = (
    ("Sahara (Tibesti foreland)", 15.0, 22.0, "land"),
    ("Tibetan Plateau", 88.0, 33.0, "land"),
    ("Amazon basin", -62.0, -5.0, "land"),
    ("Antarctic plateau", 45.0, -80.0, "land"),
    ("Greenland ice cap", -42.0, 75.0, "land"),
    ("Siberia", 105.0, 62.0, "land"),
    ("North Pacific", -160.0, 30.0, "sea"),
    ("South Atlantic", -20.0, -35.0, "sea"),
    ("Indian Ocean", 80.0, -20.0, "sea"),
    ("Arctic Ocean", 0.0, 88.0, "sea"),
    ("Southern Ocean", -120.0, -60.0, "sea"),
)


def to_linear(srgb):
    return np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


def to_srgb(linear):
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * np.power(np.maximum(linear, 0), 1 / 2.4) - 0.055)


def lin8(rgb):
    return to_linear(np.asarray(rgb, dtype=np.float64) / 255)


def luminance8(u8):
    return to_linear(u8.astype(np.float64) / 255) @ WEIGHTS


# ---- source --------------------------------------------------------------------------


def read_manifest(path=MANIFEST):
    out = {}
    with open(path) as f:
        for line in f:
            if line.strip():
                digest, name = line.split()
                out[name] = digest
    return out


def load_mercator(tiles_dir):
    """The zoom-4 mosaic, every tile checked against the committed manifest."""
    expected = read_manifest()
    if len(expected) != 4**ZOOM:
        raise SystemExit(f"{MANIFEST}: {len(expected)} entries, expected {4**ZOOM}")
    dem = np.empty((N, N), np.float64)
    bad = []
    for x in range(2**ZOOM):
        for y in range(2**ZOOM):
            name = f"{ZOOM}_{x}_{y}.png"
            raw = open(os.path.join(tiles_dir, name), "rb").read()
            if hashlib.sha256(raw).hexdigest() != expected[name]:
                bad.append(name)
                continue
            a = np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"), np.float64)
            if a.shape != (TILE, TILE, 3):
                raise SystemExit(f"{name}: shape {a.shape}")
            dem[y * TILE : (y + 1) * TILE, x * TILE : (x + 1) * TILE] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    if bad:
        raise SystemExit(f"{len(bad)} tile(s) differ from {os.path.basename(MANIFEST)}: {', '.join(bad[:8])}")
    return dem


def median3(a):
    """3x3 median, x wrapping, y edge-clamped."""
    p = np.pad(a, ((1, 1), (0, 0)), mode="edge")
    stack = [np.roll(p[1 + dy : 1 + dy + a.shape[0]], -dx, axis=1) for dy in (-1, 0, 1) for dx in (-1, 0, 1)]
    return np.median(np.stack(stack), axis=0)


def despike(dem):
    med = median3(dem)
    spikes = np.abs(dem - med) > SPIKE_M
    return np.where(spikes, med, dem), int(spikes.sum())


# ---- geometry ------------------------------------------------------------------------


def row_lat_edges(h):
    """Latitude (deg) of the top and bottom edge of each equirectangular row."""
    edges = 90 - np.arange(h + 1) * 180 / h
    return edges[:-1], edges[1:]


def row_lat_centres(h):
    return 90 - (np.arange(h) + 0.5) * 180 / h


def merc_y(lat_deg):
    """Continuous Mercator pixel row (0 at the top edge) of a latitude, clamped to the mosaic."""
    lat = np.radians(np.clip(lat_deg, -MERC_LAT, MERC_LAT))
    return np.clip((1 - np.log(np.tan(lat) + 1 / np.cos(lat)) / np.pi) / 2 * N, 0, N)


def mercator_to_equirect(dem):
    """Area-weighted resample: each output row is the mean of the Mercator rows it covers."""
    csum = np.vstack([np.zeros((1, N)), np.cumsum(dem, axis=0)])  # csum[k] = sum of rows < k

    def integral(y):  # exact integral of the piecewise-constant rows from 0 to y
        k = np.minimum(np.floor(y).astype(int), N - 1)
        f = (y - k)[:, None]
        return csum[k] + f * dem[k]

    top, bottom = row_lat_edges(H)
    y0, y1 = merc_y(top), merc_y(bottom)
    span = y1 - y0
    covered = span > 1e-9
    safe = np.where(covered, span, 1.0)[:, None]
    eq = (integral(y1) - integral(y0)) / safe
    return eq, covered


def fill_caps(eq, covered):
    """Relax the last Mercator row, low-passed in x, to its median over CAP_BLEND_DEG; flat beyond.

    The low-pass (Gaussian, CAP_SMOOTH_PX) is what keeps stripes out: carrying each column's
    own value poleward turns every column-to-column difference into a meridional streak.
    """
    lat = row_lat_centres(H)
    out = eq.copy()
    for side in ("north", "south"):
        rows = np.nonzero(~covered & ((lat > 0) if side == "north" else (lat < 0)))[0]
        if rows.size == 0:
            continue
        edge = rows.max() + 1 if side == "north" else rows.min() - 1
        raw = eq[edge]
        target = float(np.median(raw))
        last = gaussian(raw[None, :], CAP_SMOOTH_PX)[0]
        t = np.clip((np.abs(lat[rows]) - MERC_LAT) / CAP_BLEND_DEG, 0, 1)
        t = t * t * (3 - 2 * t)
        out[rows] = (1 - t)[:, None] * last[None, :] + t[:, None] * target
        print(f"cap {side}: {rows.size} rows poleward of {MERC_LAT} deg, relaxed to {target:,.0f} m (median of the last Mercator row)")
    return out


def gaussian(a, sigma):
    """Separable Gaussian: x wraps (antimeridian), y edge-clamped (poles)."""
    r = int(np.ceil(3 * sigma))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    out = sum(w * np.roll(a, s, axis=1) for s, w in zip(range(-r, r + 1), k))
    p = np.pad(out, ((r, r), (0, 0)), mode="edge")
    return sum(w * p[r + s : r + s + a.shape[0]] for s, w in zip(range(-r, r + 1), k))


def gradients(z, lat_deg=None, dphi_deg=None):
    """dz/d(east), dz/d(north) in metres per metre. A strip (the detail level) passes its own
    row latitudes and row height; the whole globe's are implied by its shape."""
    h, w = z.shape
    lat = np.radians(row_lat_centres(h) if lat_deg is None else lat_deg)
    dphi = np.radians(180 / h if dphi_deg is None else dphi_deg)
    dlam = np.radians(360 / w)
    cosphi = np.maximum(np.cos(lat), np.cos(np.radians(MERC_LAT)))[:, None]
    p = np.pad(z, ((1, 1), (0, 0)), mode="edge")
    dn = (p[:-2] - p[2:]) / (2 * R_EARTH * dphi)  # row 0 is north
    de = (np.roll(z, -1, axis=1) - np.roll(z, 1, axis=1)) / (2 * R_EARTH * dlam * cosphi)
    return de, dn


def signed_shade(de, dn, ve):
    """Multidirectional hillshade minus its flat value, relative: 0 flat, < 0 shadow, > 0 lit."""
    nx, ny = -de * ve, -dn * ve
    norm = np.sqrt(nx * nx + ny * ny + 1)
    alt = np.radians(ALTITUDE)
    hs = 0
    for az, wgt in LIGHTS:
        a = np.radians(az)
        lx, ly, lz = np.sin(a) * np.cos(alt), np.cos(a) * np.cos(alt), np.sin(alt)
        hs = hs + wgt * np.maximum(0, (nx * lx + ny * ly + lz) / norm)
    return (hs - np.sin(alt)) / np.sin(alt)


def knee_down(y, knee, ceil):
    """Identity up to the knee, then smoothly toward (never reaching) the ceiling."""
    span = ceil - knee
    return np.where(y <= knee, y, knee + span * (1 - np.exp(-(y - knee) / span)))


def knee_up(y, knee, floor):
    """Identity down to the knee, then smoothly toward (never reaching) the floor."""
    span = knee - floor
    return np.where(y >= knee, y, knee - span * (1 - np.exp(-(knee - y) / span)))


def ramp(t, a, b):
    t = np.clip(t, 0, 1)[..., None]
    return (1 - t) * lin8(a) + t * lin8(b)


def scale_to(linear, y_new):
    y = linear @ WEIGHTS
    return linear * (y_new / np.maximum(y, 1e-12))[..., None]


def compose(z_blur, land_w, de, dn):
    """Linear-light RGB: per-class base x exp(shade), held in its luminance band, blended at the coast."""
    sea = ramp(-z_blur / SEA_DEEP_M, SEA_SHELF, SEA_DEEP) * np.exp(SHADE_GAIN_SEA * signed_shade(de, dn, VE_SEA))[..., None]
    sea = scale_to(sea, knee_down(sea @ WEIGHTS, SEA_KNEE, SEA_CEIL))
    land_base = ramp(z_blur / LAND_HIGH_M, LAND_LOW, LAND_HIGH)
    land = land_base * np.exp(SHADE_GAIN_LAND * signed_shade(de, dn, VE_LAND))[..., None]
    y = land @ WEIGHTS
    land = scale_to(land, knee_down(knee_up(y, LAND_KNEE_LO, LAND_FLOOR), LAND_KNEE_HI, LAND_CEIL))
    w = land_w[..., None]
    return w * land + (1 - w) * sea, land, land_base


# ---- encoding ------------------------------------------------------------------------


def quantise(linear, seed):
    rng = np.random.default_rng(seed)
    noise = rng.random(linear.shape) - rng.random(linear.shape)  # TPDF, +-1 LSB
    return np.clip(np.round(to_srgb(linear) * 255 + noise), 0, 255).astype(np.uint8)


def encode(u8):
    buf = io.BytesIO()
    Image.fromarray(u8).save(buf, "JPEG", quality=QUALITY, subsampling="4:4:4", optimize=True)
    return buf.getvalue()


def decode(data):
    return np.asarray(Image.open(io.BytesIO(data)).convert("RGB"))


def near(mask, px):
    """True where a pixel of the other class lies within px (square neighbourhood, x wraps)."""
    out = np.zeros_like(mask)
    p = np.pad(mask, ((px, px), (0, 0)), mode="edge")
    for dy in range(-px, px + 1):
        rows = p[px + dy : px + dy + mask.shape[0]]
        for dx in range(-px, px + 1):
            out |= np.roll(rows, dx, axis=1) != mask
    return out


def encode_bounded(linear, land, seed, interior=None):
    """Encode; nudge the pixels of any 8x8 block that decodes outside its class band; repeat.

    `interior` (away from the coast) defaults to the image's own; a detail cell passes the
    one computed on its whole band, so its edge pixels see the coast across the cell edge."""
    h, w, _ = linear.shape
    if interior is None:
        interior = ~near(land, COAST_PX)
    u8 = quantise(linear, seed)
    for it in range(30):
        data = encode(u8)
        y = luminance8(decode(data))
        bad = interior & ((land & (y < LAND_MIN_Y)) | (~land & (y > SEA_MAX_Y)) | (y > MAX_Y))
        if not bad.any():
            return data, it
        def blockwise(mask):
            blocks = mask.reshape(h // 8, 8, w // 8, 8).any(axis=(1, 3))
            return np.repeat(np.repeat(blocks, 8, axis=0), 8, axis=1)

        in_block = blockwise(bad)
        # A block that rings over MAX_Y (a bright slope beside a shadow, now that the land band
        # reaches 0.046) gets its land contrast squeezed instead: its bright pixels darkened, its
        # dark ones lifted. Lifting all of it, as for a block that is only too dark, pushes the
        # bright side further over and the two corrections oscillate.
        too_bright = blockwise(interior & (y > MAX_Y))
        # Move every interior pixel of a failing block one step further inside its band.
        lin = to_linear(u8.astype(np.float64) / 255)
        yl = lin @ WEIGHTS
        target = np.where(land, np.maximum(yl, LAND_FLOOR) * 1.05, np.minimum(yl, SEA_CEIL) * 0.95)
        target = np.where(yl > LAND_CEIL, np.minimum(target, LAND_CEIL), target)
        squeezed = np.where(
            yl > LAND_KNEE_HI,
            np.minimum(yl, LAND_CEIL) * 0.95,
            np.where(yl < LAND_KNEE_LO, np.maximum(yl, LAND_FLOOR) * 1.05, yl),
        )
        target = np.where(too_bright & land, squeezed, target)
        moved = scale_to(lin, target)
        fix = (in_block & interior)[..., None]
        u8 = np.where(fix, np.clip(np.round(to_srgb(moved) * 255), 0, 255).astype(np.uint8), u8)
    raise SystemExit("bound correction did not converge")


# ---- detail level --------------------------------------------------------------------


def detail_cells():
    """(west, south) of every detail cell, west to east within each band, north band first."""
    lo, hi = DETAIL_LAT
    return [(w, s) for s in range(hi - DETAIL_CELL_DEG, lo - 1, -DETAIL_CELL_DEG) for w in range(-180, 180, DETAIL_CELL_DEG)]


def detail_name(west, south):
    return f"{DETAIL_DIR}/{west}_{south}.jpg"


def merc_y_at(lat_deg, n):
    """Continuous Mercator pixel row (0 at the top edge) of a latitude on an n-pixel mosaic."""
    lat = np.radians(np.clip(lat_deg, -MERC_LAT, MERC_LAT))
    return (1 - np.log(np.tan(lat) + 1 / np.cos(lat)) / np.pi) / 2 * n


def load_detail_rows(tiles_dir, ty0, ty1, expected):
    """Tile rows ty0..ty1 (inclusive) of the zoom-6 mosaic, all 64 columns, each tile checked."""
    rows = ty1 - ty0 + 1
    dem = np.empty((rows * TILE, DETAIL_N), np.float64)
    bad = []
    for ty in range(ty0, ty1 + 1):
        for tx in range(2**DETAIL_ZOOM):
            name = f"{DETAIL_ZOOM}_{tx}_{ty}.png"
            if name not in expected:
                raise SystemExit(f"{name} is not in {os.path.basename(DETAIL_MANIFEST)}")
            raw = open(os.path.join(tiles_dir, name), "rb").read()
            if hashlib.sha256(raw).hexdigest() != expected[name]:
                bad.append(name)
                continue
            a = np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"), np.float64)
            r = (ty - ty0) * TILE
            dem[r : r + TILE, tx * TILE : (tx + 1) * TILE] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    if bad:
        raise SystemExit(f"{len(bad)} tile(s) differ from {os.path.basename(DETAIL_MANIFEST)}: {', '.join(bad[:8])}")
    return dem


def area_mean(a, edges, axis):
    """Exact mean of piecewise-constant samples of `a` over each [edges[i], edges[i+1]) (pixel units)."""
    a = np.moveaxis(a, axis, 0)
    n = a.shape[0]
    csum = np.concatenate([np.zeros((1,) + a.shape[1:]), np.cumsum(a, axis=0)])
    e = np.clip(edges, 0, n)
    k = np.minimum(np.floor(e).astype(int), n - 1)
    f = (e - k).reshape((-1,) + (1,) * (a.ndim - 1))
    integral = csum[k] + f * a[k]
    span = np.maximum(np.diff(e), 1e-9).reshape((-1,) + (1,) * (a.ndim - 1))
    return np.moveaxis((integral[1:] - integral[:-1]) / span, 0, axis)


def detail_band(tiles_dir, south, expected):
    """One 10-degree band of the detail level, DETAIL_PAD rows beyond it on each side.

    Returns the equirectangular DEM (rows x DETAIL_W) and its row-centre latitudes. The pad is
    computed from the same Mercator rows the neighbouring band uses, so blur, gradients and the
    coast blend agree across the band edge.
    """
    dl = DETAIL_CELL_DEG / DETAIL_PX
    rows = DETAIL_PX + 2 * DETAIL_PAD
    edges = south + DETAIL_CELL_DEG + DETAIL_PAD * dl - np.arange(rows + 1) * dl
    yg = merc_y_at(edges, DETAIL_N)
    ty0 = int(np.floor(yg.min() / TILE))
    ty1 = int(np.floor((yg.max() - 1e-9) / TILE))
    merc, spikes = despike(load_detail_rows(tiles_dir, ty0, ty1, expected))
    eq = area_mean(merc, yg - ty0 * TILE, axis=0)
    eq = area_mean(eq, np.arange(DETAIL_W + 1) * (DETAIL_N / DETAIL_W), axis=1)
    return eq, (edges[:-1] + edges[1:]) / 2, spikes


def compose_band(tiles_dir, south, expected):
    """One band of the detail level composed (steps 4-8): land mask, linear RGB, interior mask."""
    z, lat, spikes = detail_band(tiles_dir, south, expected)
    land = z > 0
    z_blur = gaussian(z, SIGMA_PX)
    de, dn = gradients(z_blur, lat, DETAIL_CELL_DEG / DETAIL_PX)
    land_w = np.clip(gaussian(land.astype(np.float64), COAST_SIGMA_PX), 0, 1)
    linear = compose(z_blur, land_w, de, dn)[0]
    return land, linear, ~near(land, COAST_PX), spikes


def contradicts_globe(cell_land, cell_linear, base, west, south):
    """(1-degree blocks whose class contradicts the globe texture, worst block tone offset)."""
    return class_disagreement(cell_land, base, west, south), block_tone(cell_linear @ WEIGHTS, base, west, south)


def encode_detail(tiles_dir, out_dir):
    """Write the detail level (DETAIL_DIR) from the zoom-6 tiles, the same recipe as the globe.

    Only cells holding land are written (the open ocean keeps the globe texture: nothing is
    drawn there, and it would add ~7 MB), less those whose land or tone contradicts the globe
    texture (the docstring's "Detail level"); index.json lists them, so the app requests no
    cell that is not there.
    """
    expected = read_manifest(DETAIL_MANIFEST)
    folder = os.path.join(out_dir, DETAIL_DIR)
    os.makedirs(folder, exist_ok=True)
    for old in os.listdir(folder):
        os.remove(os.path.join(folder, old))
    written, skipped = [], []
    base = globe_y(out_dir)
    total = 0
    lo, hi = DETAIL_LAT
    for south in range(hi - DETAIL_CELL_DEG, lo - 1, -DETAIL_CELL_DEG):
        land, linear, interior, spikes = compose_band(tiles_dir, south, expected)
        band = slice(DETAIL_PAD, DETAIL_PAD + DETAIL_PX)
        sizes = []
        for i, west in enumerate(range(-180, 180, DETAIL_CELL_DEG)):
            cols = slice(i * DETAIL_PX, (i + 1) * DETAIL_PX)
            if not land[band, cols].any():
                continue
            # Where the zoom-6 tiles hold a different surface from the globe texture's (ETOPO1
            # bedrock under the Greenland ice sheet, where zoom 4 has GMTED's ice surface), the
            # cell would redraw land as sea: it is left out, and the globe texture stays there.
            # A wholly-land block can also stay land but sit on bedrock tens of metres up where the
            # ice is 2 km thick (south-east Greenland): its tone, not its class, gives it away.
            off, tone = contradicts_globe(land[band, cols], linear[band, cols], base, west, south)
            if off or tone > BLOCK_TONE_MAX:
                skipped.append(f"{west}_{south} ({off} blocks, worst block {tone:.1f} levels)")
                continue
            seed = DITHER_SEED + 1000 + (south + 90) * 36 + i
            data, _ = encode_bounded(linear[band, cols], land[band, cols], seed, interior[band, cols])
            with open(os.path.join(out_dir, detail_name(west, south)), "wb") as f:
                f.write(data)
            sizes.append(len(data))
            written.append(f"{west}_{south}")
        total += sum(sizes)
        print(f"detail band {south}..{south + DETAIL_CELL_DEG} deg: {len(sizes)} cells with land, {sum(sizes):,} bytes (largest {max(sizes, default=0):,}); {spikes} spike pixel(s) removed")
    index = {"cellDeg": DETAIL_CELL_DEG, "size": DETAIL_PX, "cells": written}
    with open(os.path.join(folder, "index.json"), "w") as f:
        json.dump(index, f, separators=(",", ":"))
        f.write("\n")
    print(f"left out, land / sea or a block's tone contradicting relief-4096.jpg: {', '.join(skipped) or 'none'}")
    print(f"detail level: {len(written)} of {len(detail_cells())} cells, {total:,} bytes")


# ---- check ---------------------------------------------------------------------------


def lnglat_px(lng, lat, w, h):
    return int(np.clip(np.floor((lng + 180) / 360 * w), 0, w - 1)), int(np.clip(np.floor((90 - lat) / 180 * h), 0, h - 1))


def check_image(name, data, size, land_truth=None):
    """All assertions on one decoded file. Returns (ok, lines)."""
    u8 = decode(data)
    h, w = u8.shape[:2]
    y = luminance8(u8)
    lines = []
    ok = True

    def item(good, text):
        nonlocal ok
        ok &= bool(good)
        lines.append(f"  {'ok  ' if good else 'FAIL'} {text}")

    item(u8.shape[:2] == (size[1], size[0]), f"{w}x{h} (expected {size[0]}x{size[1]})")
    item(len(data) <= MAX_BYTES, f"{len(data):,} bytes <= {MAX_BYTES:,}")
    p999 = float(np.percentile(y, 99.9))
    item(y.max() <= MAX_Y, f"max relative luminance {y.max():.4f} <= {MAX_Y}")
    item(p999 <= P999_Y, f"p99.9 relative luminance {p999:.4f} <= {P999_Y}")

    # Land / sea, from the pixels: the gap between the two bands is the coast's tone step.
    # Without the DEM, "the coast" has to be read off the pixels. A gap pixel counts as a
    # coast's antialiased pixel when a pixel of either band lies within COAST_PX: an island or
    # an inlet narrower than a pixel never reaches its own band, so it cannot be asked to touch
    # the other one. What this catches is a patch of gap tone wider than 2*COAST_PX; the exact
    # assertion -- land >= LAND_MIN_Y and sea <= SEA_MAX_Y against the DEM's own mask, away
    # from its coast -- needs the tiles (--tiles).
    cls_land = y >= (LAND_MIN_Y + SEA_MAX_Y) / 2
    sea_px = y <= SEA_MAX_Y
    gap = (y > SEA_MAX_Y) & (y < LAND_MIN_Y)
    by_sea = near(sea_px, COAST_PX) | sea_px
    coast = near(cls_land, COAST_PX)
    by_land = near(y >= LAND_MIN_Y, COAST_PX)
    stray = gap & ~(by_sea | by_land)
    item(not stray.any(), f"tonal gap {SEA_MAX_Y} < Y < {LAND_MIN_Y}: {int(gap.sum()):,} px ({gap.mean() * 100:.2f} %), all within {COAST_PX} px of a band pixel ({int(stray.sum())} stray)")
    lat = row_lat_centres(h)
    area = np.cos(np.radians(lat))[:, None] * np.ones((1, w))
    share = float((cls_land * area).sum() / area.sum())
    item(0.27 <= share <= 0.33, f"land share by area {share * 100:.1f} % (Earth: ~29 %)")
    for pname, lng, la, want in PROBES:
        x, yy = lnglat_px(lng, la, w, h)
        got = "land" if cls_land[yy, x] else "sea"
        item(got == want and not coast[yy, x], f"probe {pname} ({lng}, {la}): Y {y[yy, x]:.4f} reads as {got}")
    if land_truth is not None:
        interior = ~near(land_truth, COAST_PX)
        lmin = float(y[land_truth & interior].min())
        smax = float(y[~land_truth & interior].max())
        item(lmin >= LAND_MIN_Y, f"DEM land (z > 0), away from the coast: min Y {lmin:.4f} >= {LAND_MIN_Y}")
        item(smax <= SEA_MAX_Y, f"DEM sea (z <= 0), away from the coast: max Y {smax:.4f} <= {SEA_MAX_Y}")

    # Antimeridian: the seam is no rougher than neighbouring columns elsewhere.
    c = u8.astype(np.int16)
    seam = float(np.abs(c[:, 0] - c[:, -1]).mean())
    adjacent = np.abs(np.diff(c, axis=1)).mean(axis=(0, 2))
    typical = float(np.percentile(adjacent, 99))
    item(seam <= max(1.0, typical), f"antimeridian seam mean |diff| {seam:.2f} <= p99 of neighbouring columns {typical:.2f}")

    # Poles: nothing poleward of 85 deg strays from its row's median by more than the relief.
    polar = np.abs(lat) > 85
    rows = c[polar]
    dev = int(np.abs(rows - np.median(rows, axis=1, keepdims=True)).max())
    item(dev <= RELIEF_AMPLITUDE, f"poleward of 85 deg: max |pixel - row median| {dev} <= relief amplitude {RELIEF_AMPLITUDE}")
    # Stripes: a meridional streak is a column-to-column step that persists down the cap. In
    # the filled cap (past the Mercator edge and its blur) neighbouring columns must be
    # smoother than real ground at 80-85 deg; carrying each column's last value poleward
    # makes them exactly as rough as that ground.
    fill = np.abs(lat) > MERC_LAT + 0.5
    ground = (np.abs(lat) > 80) & (np.abs(lat) < 85)
    steps = np.abs(np.diff(c, axis=1)).mean(axis=(1, 2))  # per row
    worst, typical = float(steps[fill].max()), float(np.median(steps[ground]))
    item(worst <= STRIPE_RATIO * typical, f"filled cap: roughest row's mean |column step| {worst:.2f} <= {STRIPE_RATIO} x the median row of the ground at 80-85 deg ({typical:.2f}) (no stripes)")
    return ok, lines


def land_mask_from(tiles_dir):
    eq, covered = mercator_to_equirect(despike(load_mercator(tiles_dir))[0])
    return fill_caps(eq, covered) > 0


def downsample_mask(mask):
    h, w = mask.shape
    return mask.reshape(h // 2, 2, w // 2, 2).mean(axis=(1, 3)) >= 0.5


def block_means(y, rows, cols):
    """Area means of a 2-D array over the blocks cut by fractional pixel edges `rows` x `cols`."""
    return area_mean(area_mean(y, rows, axis=0), cols, axis=1)


def levels(y):
    """8-bit sRGB level of a relative luminance (for tone offsets people can read)."""
    return to_srgb(np.asarray(y, np.float64)) * 255


def globe_y(out_dir):
    """The decoded globe relief (relief-4096.jpg), relative luminance."""
    return luminance8(decode(open(os.path.join(out_dir, "relief-4096.jpg"), "rb").read()))


def globe_blocks(base, west, south):
    """Row and column edges (globe pixels) of a cell's 1-degree blocks."""
    bh, bw = base.shape
    rows = (90 - (south + DETAIL_CELL_DEG) + np.arange(DETAIL_CELL_DEG + 1)) / 180 * bh
    cols = (west + 180 + np.arange(DETAIL_CELL_DEG + 1)) / 360 * bw
    return rows, cols


def class_disagreement(cell_land, base, west, south):
    """1-degree blocks where the cell's land class contradicts the globe texture's, away from
    its coast: a block that is wholly land (or wholly sea) on the globe texture and mostly the
    other class in the cell. `cell_land` is a boolean DETAIL_PX square (DEM mask or decoded)."""
    rows, cols = globe_blocks(base, west, south)
    e = np.linspace(0, DETAIL_PX, DETAIL_CELL_DEG + 1)
    g = block_means((base >= CLASS_Y).astype(np.float64), rows, cols)
    c = block_means(cell_land.astype(np.float64), e, e)
    return int((((g >= 0.999) & (c < 0.5)) | ((g <= 0.001) & (c > 0.5))).sum())


def tone_offset(y_cell, base, west, south):
    """Cell mean tone minus the globe texture's over the same ground, in 8-bit levels."""
    rows, cols = globe_blocks(base, west, south)
    g = block_means(base, rows[[0, -1]], cols[[0, -1]])[0, 0]
    return float(levels(y_cell.mean()) - levels(g))


def block_tone(y_cell, base, west, south):
    """Largest |tone offset| (8-bit levels) of a cell's 1-degree blocks against the globe texture's."""
    rows, cols = globe_blocks(base, west, south)
    e = np.linspace(0, DETAIL_PX, DETAIL_CELL_DEG + 1)
    return float(np.abs(levels(block_means(y_cell, e, e)) - levels(block_means(base, rows, cols))).max())


def border_steps(images, base):
    """Tone step (8-bit levels, signed) at every edge of a cell whose neighbour is NOT a detail
    cell -- where the view goes from a cell to the globe texture, including 80 N and 60 S: the
    cell's strip one globe texel wide inside the edge against the globe texture's strip outside
    it, per 1-degree segment along the edge. Returns {(key, side): array of segment steps}."""
    bh, bw = base.shape
    tex = 360 / bw  # one globe texel, degrees
    px = int(round(tex / (DETAIL_CELL_DEG / DETAIL_PX)))
    e = np.linspace(0, DETAIL_PX, DETAIL_CELL_DEG + 1)
    seg = np.arange(DETAIL_CELL_DEG + 1)
    out = {}
    for key, y in images.items():
        west, south = (int(v) for v in key.split("_"))
        east, north = west + DETAIL_CELL_DEG, south + DETAIL_CELL_DEG
        wrap = lambda lng: (lng + 180) % 360 - 180  # noqa: E731
        sides = {
            "north": (f"{west}_{north}", y[:px], (90 - north - tex, 90 - north), (west, None)),
            "south": (f"{west}_{south - DETAIL_CELL_DEG}", y[-px:], (90 - south, 90 - south + tex), (west, None)),
            "west": (f"{wrap(west - DETAIL_CELL_DEG)}_{south}", y[:, :px], (90 - north, None), (wrap(west - tex), wrap(west - tex) + tex)),
            "east": (f"{wrap(east)}_{south}", y[:, -px:], (90 - north, None), (wrap(east), wrap(east) + tex)),
        }
        for side, (nkey, strip, (lat0, lat1), (lng0, lng1)) in sides.items():
            if nkey in images:
                continue
            if side in ("north", "south"):
                inside = area_mean(strip, e, axis=1).mean(axis=0)
                r = np.array([lat0, lat1]) / 180 * bh
                c = (lng0 + 180 + seg) / 360 * bw
                outside = block_means(base, r, c)[0]
            else:
                inside = area_mean(strip, e, axis=0).mean(axis=1)
                r = (lat0 + seg) / 180 * bh
                c = (np.array([lng0, lng1]) + 180) / 360 * bw
                outside = block_means(base, r, c)[:, 0]
            out[(key, side)] = levels(inside) - levels(outside)
    return out


def check_detail(out_dir, detail_tiles=None):
    """The detail level, decoded: every listed cell there and nothing else, each within the
    globe's luminance bounds, seamless against its neighbours, and drawn where the globe
    texture draws the same ground (a georeference check that a mirror, a flip or a one-cell
    shift fails). With the zoom-6 tiles: the cells with land are exactly the listed ones, and
    land / sea sit in their bands against the DEM's own mask, away from the coast."""
    lines = []
    ok = True

    def item(good, text):
        nonlocal ok
        ok &= bool(good)
        lines.append(f"  {'ok  ' if good else 'FAIL'} {text}")

    folder = os.path.join(out_dir, DETAIL_DIR)
    index_path = os.path.join(folder, "index.json")
    if not os.path.exists(index_path):
        print(f"FAIL {DETAIL_DIR}: {index_path} missing")
        return False
    index = json.load(open(index_path))
    cells = index["cells"]
    item(index["cellDeg"] == DETAIL_CELL_DEG and index["size"] == DETAIL_PX, f"index: {len(cells)} cells of {index['cellDeg']} deg, {index['size']} px (expected {DETAIL_CELL_DEG}, {DETAIL_PX})")
    allowed = {f"{w}_{s}" for w, s in detail_cells()}
    item(set(cells) <= allowed and len(set(cells)) == len(cells), f"every listed cell is a {DETAIL_CELL_DEG}-degree cell between {DETAIL_LAT[0]} and {DETAIL_LAT[1]} deg, listed once")
    on_disk = {f[:-4] for f in os.listdir(folder) if f.endswith(".jpg")}
    item(on_disk == set(cells) and len(os.listdir(folder)) == len(cells) + 1, f"{len(on_disk)} files on disk = the {len(cells)} listed + index.json")

    base = luminance8(decode(open(os.path.join(out_dir, "relief-4096.jpg"), "rb").read()))
    bh, bw = base.shape
    images = {}
    total = above = 0
    worst = (0.0, None)
    sizes = []
    over = []
    for key in cells:
        data = open(os.path.join(folder, f"{key}.jpg"), "rb").read()
        sizes.append(len(data))
        u8 = decode(data)
        if u8.shape[:2] != (DETAIL_PX, DETAIL_PX) or len(data) > MAX_BYTES:
            over.append(key)
            continue
        images[key] = u8
        y = luminance8(u8)
        total += y.size
        above += int((y > P999_Y).sum())
        if y.max() > worst[0]:
            worst = (float(y.max()), key)
    item(not over, f"every cell {DETAIL_PX}x{DETAIL_PX} and <= {MAX_BYTES:,} bytes ({len(over)} not: {', '.join(over[:5])}); {sum(sizes):,} bytes in all, largest {max(sizes):,}")
    item(worst[0] <= MAX_Y, f"max relative luminance {worst[0]:.4f} <= {MAX_Y} (cell {worst[1]})")
    item(above <= 0.001 * total, f"p99.9 relative luminance <= {P999_Y}: {above:,} of {total:,} px above it ({above / max(total, 1) * 100:.3f} % <= 0.1 %)")

    # Seams: a cell's edge column (row) against its neighbour's is no rougher than neighbouring
    # columns (rows) inside the two cells.
    rough = []
    seams = 0
    for key, u8 in images.items():
        west, south = (int(v) for v in key.split("_"))
        for nkey, axis in ((f"{(west + DETAIL_CELL_DEG + 180) % 360 - 180}_{south}", 1), (f"{west}_{south - DETAIL_CELL_DEG}", 0)):
            if nkey not in images:
                continue
            a = u8.astype(np.int16)
            b = images[nkey].astype(np.int16)
            seam = float(np.abs(a[:, -1] - b[:, 0]).mean() if axis == 1 else np.abs(a[-1] - b[0]).mean())
            inside = np.concatenate([np.abs(np.diff(a, axis=axis)).mean(axis=(1 - axis, 2)), np.abs(np.diff(b, axis=axis)).mean(axis=(1 - axis, 2))])
            # Each side of a seam is a separate JPEG (and correction pass), so its two edge
            # columns carry independent codec error where two columns inside one image share
            # it: the bound is sqrt(2) x the roughest neighbouring pair inside the two cells
            # (measured on the first encode: 3 of 628 seams over 1.0x, none over 1.06x), and
            # the seam may not be a tone step (signed mean) -- the line an eye would see.
            limit = max(1.0, SEAM_CODEC * float(inside.max()))
            step = abs(float(((a[:, -1] - b[:, 0]) if axis == 1 else (a[-1] - b[0])).mean()))
            if seam > limit or step > SEAM_STEP:
                rough.append(f"{key}|{nkey} {seam:.2f} (limit {limit:.2f}), step {step:.2f}")
            seams += 1
    item(not rough, f"{seams} seams between neighbouring cells: none rougher than sqrt(2) x the roughest neighbouring columns / rows inside its two cells, none a tone step over {SEAM_STEP} levels ({len(rough)} not: {'; '.join(rough[:4])})")

    # Georeference against the globe texture: 2-degree block means of every cell against the
    # same blocks of relief-4096.jpg; a mirrored, flipped or shifted mapping must correlate worse.
    k = DETAIL_CELL_DEG // 2
    dpx = np.linspace(0, DETAIL_PX, k + 1)
    truth, mine, alts = [], [], {"east-west mirror": [], "north-south flip": [], "one cell east": [], "one cell south": []}
    for key, u8 in images.items():
        west, south = (int(v) for v in key.split("_"))
        rows = (90 - (south + DETAIL_CELL_DEG) + np.linspace(0, DETAIL_CELL_DEG, k + 1)) / 180 * bh
        cols = (west + 180 + np.linspace(0, DETAIL_CELL_DEG, k + 1)) / 360 * bw
        ref = block_means(base, rows, cols)
        y = block_means(luminance8(u8), dpx, dpx)
        truth.append(ref.ravel())
        mine.append(y.ravel())
        alts["east-west mirror"].append(y[:, ::-1].ravel())
        alts["north-south flip"].append(y[::-1].ravel())
        east = f"{(west + DETAIL_CELL_DEG + 180) % 360 - 180}_{south}"
        south_key = f"{west}_{south - DETAIL_CELL_DEG}"
        alts["one cell east"].append(block_means(luminance8(images[east]), dpx, dpx).ravel() if east in images else np.full(k * k, np.nan))
        alts["one cell south"].append(block_means(luminance8(images[south_key]), dpx, dpx).ravel() if south_key in images else np.full(k * k, np.nan))
    t = np.concatenate(truth)

    def corr(v):
        v = np.concatenate(v)
        m = ~np.isnan(v)
        return float(np.corrcoef(t[m], v[m])[0, 1])

    r = corr(mine)
    bias = float(np.abs(np.concatenate(mine) - t).mean())
    item(r >= 0.95, f"georeference: {len(t):,} 2-degree blocks correlate with the globe texture's, r {r:.3f} >= 0.95 (mean |dY| {bias:.4f})")
    for name, v in alts.items():
        ra = corr(v)
        item(ra <= r - 0.1, f"georeference: a {name} would correlate worse, r {ra:.3f} <= {r - 0.1:.3f}")

    # Against the globe texture, cell by cell -- what a cell drawn over it may not change.
    # The land probes, in the cells that hold them, read as the globe encoder's do.
    probed = []
    for pname, lng, la, want in PROBES:
        key = f"{int(np.floor(lng / DETAIL_CELL_DEG) * DETAIL_CELL_DEG)}_{int(np.floor(la / DETAIL_CELL_DEG) * DETAIL_CELL_DEG)}"
        if key not in images:
            continue
        west, south = (int(v) for v in key.split("_"))
        y = luminance8(images[key])
        x = min(DETAIL_PX - 1, int((lng - west) / DETAIL_CELL_DEG * DETAIL_PX))
        yy = min(DETAIL_PX - 1, int((south + DETAIL_CELL_DEG - la) / DETAIL_CELL_DEG * DETAIL_PX))
        cls = y >= CLASS_Y
        got = "land" if cls[yy, x] else "sea"
        coastal = bool(near(cls, COAST_PX)[yy, x])
        item(got == want and not coastal, f"probe {pname} ({lng}, {la}) in cell {key}: Y {y[yy, x]:.4f} reads as {got}")
        probed.append(pname)
    lines.append(f"  (probes in no detail cell: {len(PROBES) - len(probed)})")
    # Land / sea on 1-degree blocks away from the coast agree with the globe texture (a DEM that
    # holds bedrock under an ice sheet, as the zoom-6 tiles do over Greenland, fails this).
    ys = {k: luminance8(u8) for k, u8 in images.items()}
    wrong = [(class_disagreement(y >= CLASS_Y, base, *(int(v) for v in k.split("_"))), k) for k, y in ys.items()]
    wrong = sorted((n, k) for n, k in wrong if n)
    item(not wrong, f"land / sea agree with relief-4096.jpg on every 1-degree block away from the coast ({len(wrong)} cells do not: {', '.join(f'{k} {n} blocks' for n, k in wrong[::-1][:6])})")
    # Mean tone per cell, and the step where a cell meets the globe texture.
    offs = sorted(((tone_offset(y, base, *(int(v) for v in k.split("_"))), k) for k, y in ys.items()), key=lambda r: -abs(r[0]))
    a = np.abs([o for o, _ in offs])
    item(a.max() <= TONE_MAX, f"cell mean tone against relief-4096.jpg: |offset| p50 {np.median(a):.2f}, p95 {np.percentile(a, 95):.2f}, max {a.max():.2f} levels ({offs[0][1]}) <= {TONE_MAX}")
    blocks = sorted(((block_tone(y, base, *(int(v) for v in k.split("_"))), k) for k, y in ys.items()), reverse=True)
    item(blocks[0][0] <= BLOCK_TONE_MAX, f"worst 1-degree block tone against relief-4096.jpg, per cell: p95 {np.percentile([b for b, _ in blocks], 95):.2f}, max {blocks[0][0]:.2f} levels ({blocks[0][1]}) <= {BLOCK_TONE_MAX}")
    steps = border_steps(ys, base)
    whole = sorted(((float(v.mean()), k) for k, v in steps.items()), key=lambda r: -abs(r[0]))
    w = np.abs([v for v, _ in whole])
    segs = np.abs(np.concatenate(list(steps.values())))
    item(w.max() <= BORDER_STEP, f"{len(steps)} cell edges onto the globe texture (80 N, 60 S, open sea, excluded cells): mean step p95 {np.percentile(w, 95):.2f}, max {w.max():.2f} levels ({whole[0][1][0]} {whole[0][1][1]}) <= {BORDER_STEP}; per 1-degree segment p95 {np.percentile(segs, 95):.2f}, p99 {np.percentile(segs, 99):.2f}, max {segs.max():.2f}")

    if detail_tiles:
        expected = read_manifest(DETAIL_MANIFEST)
        with_land, contradicting, lmin, smax = [], [], 1.0, 0.0
        lo, hi = DETAIL_LAT
        for south in range(hi - DETAIL_CELL_DEG, lo - 1, -DETAIL_CELL_DEG):
            land, linear, interior, _ = compose_band(detail_tiles, south, expected)
            band = slice(DETAIL_PAD, DETAIL_PAD + DETAIL_PX)
            for i, west in enumerate(range(-180, 180, DETAIL_CELL_DEG)):
                cols = slice(i * DETAIL_PX, (i + 1) * DETAIL_PX)
                lm, inner = land[band, cols], interior[band, cols]
                if not lm.any():
                    continue
                off, tone = contradicts_globe(lm, linear[band, cols], base, west, south)
                if off or tone > BLOCK_TONE_MAX:
                    contradicting.append(f"{west}_{south}")
                    continue
                with_land.append(f"{west}_{south}")
                if f"{west}_{south}" not in images:
                    continue
                y = luminance8(images[f"{west}_{south}"])
                if (lm & inner).any():
                    lmin = min(lmin, float(y[lm & inner].min()))
                if (~lm & inner).any():
                    smax = max(smax, float(y[~lm & inner].max()))
        item(set(with_land) == set(cells), f"the {len(with_land)} cells with land in the DEM, less the {len(contradicting)} whose land or block tone contradicts relief-4096.jpg ({', '.join(contradicting)}), are exactly the listed ones")
        item(lmin >= LAND_MIN_Y, f"DEM land (z > 0), away from the coast: min Y {lmin:.4f} >= {LAND_MIN_Y}")
        item(smax <= SEA_MAX_Y, f"DEM sea (z <= 0), away from the coast: max Y {smax:.4f} <= {SEA_MAX_Y}")

    print(f"{'ok  ' if ok else 'FAIL'} {DETAIL_DIR}/: {len(cells)} cells")
    print("\n".join(lines))
    return ok


def check(out_dir, tiles_dir=None, detail_tiles=None):
    truth = land_mask_from(tiles_dir) if tiles_dir else None
    ok = True
    for name, size in OUTPUTS.items():
        data = open(os.path.join(out_dir, name), "rb").read()
        t = None if truth is None else (truth if size[0] == W else downsample_mask(truth))
        good, lines = check_image(name, data, size, t)
        ok &= good
        print(f"{'ok  ' if good else 'FAIL'} {name}: sha256 {hashlib.sha256(data).hexdigest()}")
        print("\n".join(lines))
    return check_detail(out_dir, detail_tiles) and ok


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("tiles", nargs="?", help="directory of the 256 zoom-4 Terrarium tiles, 4_{x}_{y}.png")
    ap.add_argument("--out", default=os.path.join("public", "basemap"))
    ap.add_argument("--check", action="store_true", help="only re-check the committed outputs")
    ap.add_argument("--tiles", dest="tiles_opt", help="with --check: also assert against the DEM's land mask")
    ap.add_argument("--detail", help="encode only the detail level, from this directory of zoom-6 tiles 6_{x}_{y}.png")
    ap.add_argument("--detail-tiles", help="with --check: also assert the detail level against the zoom-6 DEM")
    a = ap.parse_args()
    if a.check:
        sys.exit(0 if check(a.out, a.tiles_opt or a.tiles, a.detail_tiles) else 1)
    if a.detail:
        encode_detail(a.detail, a.out)
        sys.exit(0 if check_detail(a.out, a.detail) else 1)
    if not a.tiles:
        ap.error("tiles directory required (or --check)")

    dem, spikes = despike(load_mercator(a.tiles))
    print(f"mercator {N}x{N}: {dem.min():,.0f} .. {dem.max():,.0f} m after removing {spikes} spike pixel(s)")
    eq, covered = mercator_to_equirect(dem)
    z = fill_caps(eq, covered)
    land = z > 0
    z_blur = gaussian(z, SIGMA_PX)
    de, dn = gradients(z_blur)
    land_w = np.clip(gaussian(land.astype(np.float64), COAST_SIGMA_PX), 0, 1)
    linear, land_lin, land_base = compose(z_blur, land_w, de, dn)

    lat = row_lat_centres(H)
    mid = (np.abs(lat) < 80)[:, None] & land & ~near(land, COAST_PX)
    amp = np.abs(to_srgb(land_lin) * 255 - to_srgb(land_base) * 255).max(axis=2)
    y = linear @ WEIGHTS
    print(
        f"composed: Y {y.min():.4f} .. {y.max():.4f}; land {land.mean() * 100:.1f} % of pixels; "
        f"largest land |shaded - base| equatorward of 80 deg {amp[mid].max():.1f} levels (RELIEF_AMPLITUDE {RELIEF_AMPLITUDE})"
    )

    os.makedirs(a.out, exist_ok=True)
    half = linear.reshape(H // 2, 2, W // 2, 2, 3).mean(axis=(1, 3))
    for (name, size), img, mask, seed in (
        (("relief-4096.jpg", (W, H)), linear, land, DITHER_SEED),
        (("relief-2048.jpg", (W // 2, H // 2)), half, downsample_mask(land), DITHER_SEED + 1),
    ):
        data, iters = encode_bounded(img, mask, seed)
        with open(os.path.join(a.out, name), "wb") as f:
            f.write(data)
        print(f"wrote {name}: {len(data):,} bytes after {iters} correction pass(es), sha256 {hashlib.sha256(data).hexdigest()}")
    sys.exit(0 if check(a.out, a.tiles) else 1)


if __name__ == "__main__":
    main()
