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

``--check`` asserts on the DECODED committed files: max relative luminance <= 0.050 (the
ceiling the columns' colour floor is derived from, ``lib/colorRamp.ts``) and p99.9 <= 0.047; a
tonal gap between land and sea -- every pixel with 0.0135 < Y < 0.0145 lies within 2 px of the other class (the
coast's antialiased pixels) -- with known land and sea probes on the right side of it and a
sane land share; the two edge columns agree (the antimeridian seam is no rougher than any
neighbouring pair of columns); and no pixel poleward of 85 deg differs from its row's median
by more than RELIEF_AMPLITUDE (no stripes). With ``--tiles DIR`` it also rebuilds the DEM's
land mask and asserts land >= 0.0145 and sea <= 0.0135 against it, away from the coast.

Reproducibility: numpy + Pillow, no row loops (the loops are over the 256 tiles and the few
correction passes). Output bytes depend on the libjpeg build; the bounds are asserted on
whatever it writes.

Usage:
    python3 -I scripts/texture/encode_relief.py <tiles-dir> [--out public/basemap]
    python3 -I scripts/texture/encode_relief.py --check [--tiles <tiles-dir>] [--out public/basemap]
"""

import argparse
import hashlib
import io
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


def read_manifest():
    out = {}
    with open(MANIFEST) as f:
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


def gradients(z):
    """dz/d(east), dz/d(north) in metres per metre."""
    h, w = z.shape
    lat = np.radians(row_lat_centres(h))
    dphi = np.radians(180 / h)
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


def encode_bounded(linear, land, seed):
    """Encode; nudge the pixels of any 8x8 block that decodes outside its class band; repeat."""
    h, w, _ = linear.shape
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


def check(out_dir, tiles_dir=None):
    truth = land_mask_from(tiles_dir) if tiles_dir else None
    ok = True
    for name, size in OUTPUTS.items():
        data = open(os.path.join(out_dir, name), "rb").read()
        t = None if truth is None else (truth if size[0] == W else downsample_mask(truth))
        good, lines = check_image(name, data, size, t)
        ok &= good
        print(f"{'ok  ' if good else 'FAIL'} {name}: sha256 {hashlib.sha256(data).hexdigest()}")
        print("\n".join(lines))
    return ok


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("tiles", nargs="?", help="directory of the 256 zoom-4 Terrarium tiles, 4_{x}_{y}.png")
    ap.add_argument("--out", default=os.path.join("public", "basemap"))
    ap.add_argument("--check", action="store_true", help="only re-check the committed outputs")
    ap.add_argument("--tiles", dest="tiles_opt", help="with --check: also assert against the DEM's land mask")
    a = ap.parse_args()
    if a.check:
        sys.exit(0 if check(a.out, a.tiles_opt or a.tiles) else 1)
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
