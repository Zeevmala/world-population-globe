# Architecture — `world-population-globe`

## 1. Vision & scope

An interactive 3D globe ("Google Earth" feel) that renders **world population** as
extruded H3 hexagon columns — height and color encode population per cell. Built as a
static, CDN-served MVP designed to scale toward fine-grained (r8, ≈ 0.9 km cells) global detail.

## 2. System decisions (locked)

| Layer | Choice | Why |
|---|---|---|
| Render | **deck.gl `_GlobeView` + extruded H3 cells** (the `PolygonLayer` that `H3HexagonLayer` renders on a globe, fed from a boundary cache — see *Boundary cache* below) | WebGL2, per-cell true geometry, true radial 3D on a globe. GlobeView's only unsupported layers are Heatmap/Contour/Terrain/Mask. |
| Data | **Kontur Population** (H3, CC-BY 4.0, 2023-11-01) | SOTA H3-native global population; ships pre-aggregated resolutions that double as LOD tiers. |
| Format | **SNAPPY Parquet** read by `hyparquet` | Columnar, compact, decoded natively in-browser (no extra codec, no wasm). |
| Infra | **Static → GitHub Pages + CDN** | Zero backend; cheapest path to scale; best valuation/cost ratio. |
| State | **Zustand** | Minimal ephemeral UI/view state without Redux overhead. |

## 3. Data pipeline (`pipeline/build_lods.py`)

```
Kontur *.gpkg.gz  ──download──▶  gunzip  ──DuckDB(spatial)──▶  public/data/*.parquet + manifest.json
   (EPSG:3857)                                │
                                              ├─ select h3, population
                                              ├─ centroid = ST_Transform(ST_Centroid(geom), 3857→4326, always_xy)
                                              └─ COPY … (FORMAT PARQUET, COMPRESSION SNAPPY)
```

- **Vectorized only** — the whole transform is one DuckDB statement; no Python row loops.
- **CRS** — Kontur geometry is **EPSG:3857**; centroids are reprojected to **EPSG:4326**
  (lng/lat) for the client's viewport cull. The H3 index itself is CRS-independent and
  drives hexagon geometry client-side.
- **Column auto-detection** survives minor upstream schema drift (`h3`, `population`, geometry).
- **Output schema** per tier: `h3:VARCHAR, population:FLOAT, lng:FLOAT, lat:FLOAT`.

### LOD tiers (Kontur pre-aggregated resolutions)

Cell width is the mean width across flats, √(2A/√3) over H3's mean cell area
(`lib/screenScale.ts` `hexWidthKm`) — what the UI prints, through one formatter
(`lib/cellSize.ts`). Kontur's resolution names (the manifest's `approxKm`) are H3 edge
lengths, about half the width: 22 km / 8.5 km / 3 km / 1.2 km / 400 m for r4 … r8. They stay
in the manifest; the UI never prints them (owner's ruling 2026-12-02 — "400 m" overstated r8's
resolution about 2×).

| LOD | H3 res | cell width | cells | Parquet | role |
|---|---|---|---|---|---|
| `overview` | r4 | ≈ 45 km | 71,283 | 1.2 MB | global hero, always loaded (zoom < 3.78) |
| `r5` | r5 | ≈ 17 km | 393,791 | 6.4 MB | lazy whole-load, viewport-culled (3.78–5.18) — **H3-parent roll-up of `mid`** |
| `mid` | r6 | ≈ 6.5 km | 2,016,971 | 31 MB | lazy whole-load, viewport-culled (5.18–6.59) |
| `r7` | r7 | ≈ 2.4 km | 9,012,014 | 141 MB · 2,409 tiles | **tiled by r2 parent**, streamed per-viewport (6.59–7.99) — **H3-parent roll-up of `r8`** |
| `r8` | r8 | ≈ 0.9 km | 32,957,699 | 502 MB · 12,761 tiles | **tiled**, streamed per-viewport (7.99 to the zoom-10 maximum) |

**Bands are cut by on-screen cell size** (decided 2026-11-18, Option A in `specs/TODO.md`):
a tier starts where its hexagon is **3 CSS px across flats at the equator**. On deck.gl's
GlobeView px/km at the view center = 512·2^zoom / (2π·6371·cos lat) (held to the real
`GlobeViewport` within 1 % by `src/lib/bands.test.ts`), and an H3 hexagon of mean area A is
√(2A/√3) across, which puts r5 at 3.78, r6 at 5.18, r7 at 6.59 and r8 at 7.99. The old bands (2.2 / 4.5,
maximum zoom 7) switched each tier on ~3 zoom levels before its cells were visible — r6 cells
0.4 px across at 2.2, r8 cells 0.3 px at 4.5 — so the 120 k cap truncated sub-pixel prisms.
The tier table and the rule live in **one** place, `pipeline/tiers.py`; every pipeline script
reads it and `build_parents.py` re-applies it to the whole manifest, which the client reads —
nothing in `src/` types a band. `scripts/bands.test.mjs` pins the committed manifest to the rule.

**The manifest's bands are nominal; the client selects per view** (decided 2026-11-18, the last
Option A item; `src/lib/tierBands.ts`, `src/lib/tierFit.ts`). A tier starts at the LATER of
(1) its 3-px threshold moved by log2(cos lat) — GlobeView zooms the whole globe in by 1/cos of the
view center's latitude — and (2) the zoom from which its cull window cannot hold more than the
120 k cap: the window's ground area (the canvas rectangle grown by the re-cull drift, cut at the
horizon — `cullWindow` itself, area summed on an equal-area grid) × the most H3 cells per mean-cell
area such a window can meet anywhere along its latitude band, +3 % for sampling and boundary cells,
evaluated HELD 0.15 below the threshold with
the worst zoom-bucket and Mercator-row alignment (the row's equatorward members zoom by their own
1/cos, so the window grows with latitude: +5 % at 35°, +35 % at 60°). The fit is by construction —
no calibrated budget — and it is what a flat budget cannot be: at r5's threshold the limb sits in
the window, and a flat `W·H ÷ px²` estimate let windows reach 179 k cells over Central Asia (the
review's scan of the first cut, which used a 65 k on-screen budget). The fit is searched once per
re-cull canvas key (16 px) and 1° latitude band, at the band's poleward edge (~12 ms; warmed in idle
time by `useGlobeData`; tier selection itself skips it below the 3-px floor, but the zoom ladder
asks for the current view's bands at any zoom, so a cold band can still cost one ~12 ms frame). Costs: tiers start 0.45–0.65 zoom later than the first cut's budget on desktop
canvases (r8 at 8.95 on 1280×800 at the equator, 9.45 on 1920×1080; r5 at 4.91 / 5.44), the
thresholds step up at 1° band edges by ≤ 0.01 zoom to 60° and ≤ 0.08 at 84° (always under the
hysteresis), and the nominal bands survive only at the equator on canvases up to ~360×640. The
0.15-zoom hysteresis applies to the moved threshold, so latitude and canvas jitter cannot flap a
tier either. Every band consumer reads this one function: selection, the tile streams, the
whole-tier loader, the search's arrival zoom, the zoom ladder (which draws the bands for the
current view), `DataStatus`, the render harness, the QA page probe and the cull bench, whose
`--scan` (3,408 view centres × 5 canvases × 4 tiers, threshold and held) finds no window over the
cap.

**The window is weighed by where H3's cells are small** (decided 2026-11-19, the follow-up to the
above; `tierFit.ts` `windowWeight`). H3 lays a uniform hexagon grid on each icosahedron face's
gnomonic plane, so a hexagon's area is 1.2066 × cos³θ × the mean, θ its centre's angle to the
nearest of the 20 face centres (checked against h3-js `cellArea` at r5–r8 over the sphere and next
to all 12 vertices: the ratio is 1.2066 to within 0.1 %) — 0.605 × at a vertex, 1.21 × at a face
centre. The first cut divided every window by the smallest hexagon anywhere (0.6 × the mean); now
each window is weighed by 1 / that floor integrated over its own ground, at the worst longitude it
can be turned to (all 720 half-degree turns, summed exactly per raster row: on each parallel the
window is one or two arcs of longitude) and at every place along the meridian its band's re-cull
rows can put it (pieces ≤ 1° long; θ is widened by 1.25° for the raster cell, the turn step and the
piece). It stays a function of canvas key and latitude band only — no longitude in the cache key, so
no new place to flap — and a cold band costs ~13 ms in Node (p95 18, max 27; was ~12), plus a
0.5° raster of weights filled lazily once per session (≤ 50 ms in all). It moves r5 0.22–0.25
zoom and mid 0.11–0.13 earlier on 1280×800 and 1920×1080 (r7 0.04–0.08, r8 0.01–0.07: their windows
are small enough to sit next to a vertex). `scripts/bench/h3_window_count.mjs` counts real H3 cells
in the worst windows at every vertex, face centre and a 10° grid on five canvases: ≤ 93.5 % of the
cap. Tightening the re-cull drift margin was weighed and not taken: halving the pan step wins
0.07–0.14 zoom and doubles the re-culls (and tile re-selections) per pan. While a window is being
dragged, selection reads a canvas that covers the real one with headroom (`selectionCanvas.ts`)
until 250 ms after the last resize, so a drag computes thresholds for a handful of canvases, not
one per 16 px; the threshold cache keeps the last four canvases.

**Integrity check:** every tier sums to **≈ 8.03 B** (2023 world population) — r4 to
8,031,924,025, r5/r6, the 9 M-cell r7 and the 33 M-cell r8 pyramids to 8,031,924,024. The densest r4 cells resolve to
Cairo/Jakarta/Manila/Karachi/Mumbai; the Tokyo r3 tile holds 13,586 r8 cells (23.4 M pop).

## 3b. r8 tile pyramid & streaming (`pipeline/build_tiles.py`; r7 likewise, `build_parents.py`)

The r8 tier (33 M cells) is too large to load whole, so it is **partitioned by a coarse
H3 parent** and streamed per-viewport. Fetch granularity (coarse tiles, few files) is
deliberately decoupled from render granularity (fine viewport cull).

```
Kontur r8 *.gpkg  ──DuckDB(spatial+h3)──▶  COPY … PARTITION_BY(parent) ──▶  public/data/tiles/r8/parent=<h3>/…parquet
   (EPSG:3857)        │                                                      + index.json (parent → file, cellCount)
                      ├─ parent = h3_h3_to_string(h3_cell_to_parent(h3_string_to_h3(h3), 3))
                      └─ h3, population, lng, lat (centroid 3857→4326)
```

- **Tiling at H3 r3** (~3.4° cells): 12,761 tiles, mean ~32 KB, max 0.27 MB — small enough to
  stream, few enough to commit. (r2 was rejected: single tiles reach tens of MB; r4 → 71 k files.)
- **Client streaming** (`src/data/useTileStreaming.ts`): **one `TileStream` per tiled manifest
  entry** (its own cache, retry state and timers; nothing in `src/` names a tiled tier), each
  publishing a `TileSet` to the store's `tiles[lod]`. A stream runs while its band (for this view's
  latitude and canvas) is reached or its tier is on screen (`streamWanted`). During a fly-to
  (`flyTarget`) only the tier the flight ends on streams, and it serves the **destination's** key
  from take-off — one key, no mid-flight keys (`streamView`; the tween in `lib/flight.ts` lands
  exactly on that view, so landing serves nothing again). Selection is unchanged: the tier draws
  once its tiles cover the camera. `zoomBy` sets `flyTarget` too, so any per-flight streaming rule
  runs on every +/− click: for a `zoomOnly` nudge the tier on screen keeps following the camera
  (only a tier the nudge heads into gets the destination key early). `node
  scripts/bench/flight_sim.mjs` simulates both (frames a nudge leaves the tier on screen
  uncovered must be 0). On a change of the **tile key — the cull's bucket key**
  (canvas W×H rounded up to 16 px, zoom in 1/8 steps, center in Mercator steps of 1/6 of the shorter side) it selects
  the parents (at the entry's `tileParentRes`) whose cells **overlap the key's cull window**
  (`src/lib/tiles.ts` `selectParents`: a flood fill over `gridDisk` neighbours, each cell's edge arcs
  tested exactly against the window's bounding planes — no sampling, no lng/lat seam; h3-js `polygonToCells` reads edges as lng/lat
  lines and takes any > 180° span as antimeridian-crossing), so every view sharing the key has
  its tiles. It fetches the missing ones, **LRU-caches** them (64 tiles, in-flight-deduped) and
  merges the typed arrays into one `LodData` — only when the drawn merge lacks a loaded tile or
  holds over twice as many (`needsMerge`), since every merge is a new tier object the cull pays
  12 B/cell of unit vectors for. Visible + the prefetch ring fit the 64-tile cache (the ring is cut
  nearest-first when they would not: only at 1920×1080, zoom 8, over the smallest r3 cells —
  ~51 visible + 31 ring — a view where canvas-aware selection no longer picks r8). The bookkeeping lives in `src/data/tileStream.ts` (pure, Node-tested). Visible tiles are awaited with `allSettled`: a
  failed tile never blanks the view — the tiles that loaded are published, the failed one is
  retried on a 2 s / 4 s backoff (and by any later view that wants it), at most 3 attempts per
  burst; a spent tile rests 30 s after its last failure, then gets a fresh burst (the view's retry
  timer wakes for it), so an outage heals instead of leaving permanent holes. One `console.warn`
  per tile per burst; the clock is injectable so Node tests cover all of it.
- **Render** reuses the same population layer (`layers/populationLayer.ts`); the merged set is viewport-culled like `mid`.
- **LOD selection** (`selectActive` in `lib/lod.ts`): walk from the finest tier whose threshold
  for this view (`lib/tierBands.ts`) is reached (with hysteresis) down to the first with data **for this view** — a whole tier once
  loaded, a tiled tier once its published parents cover the screen (`tileSetCovers`: exact on
  the set's own key; off it, the canvas border is walked every 16 px against the settled
  parents). So the tier on screen keeps drawing while the next tier's tiles load, a pan into
  unloaded tiles falls back to the tier below rather than drawing a previous view's tiles, and a
  cold deep link draws the finest tier loaded.
  **Serving any key other than the camera's can drop the tier on screen in the same frame:** when
  a served key's parents are all cached, `serve` publishes at once with `settled` = that key's
  visible set while keeping the old merged data, so `tileSetCovers` judges the camera against the
  new, possibly smaller, set (a zoom-in nudge's target key covers less than the start view's).
  A search flight accepts this for its first frames: between two places both at r8, r8's
  departure tiles stop covering the camera at take-off and the tier below draws until the
  destination's merge. The result is published as `activeLod`, which `Controls` reads. **Loading** (`wholeTiersFor`, `lib/tierPlan.ts`) plans for the camera, or for
  the destination of a flight under way (`flyTarget`, cleared on landing): the overview, every
  whole tier whose band holds the zoom or starts within 0.5 zoom above it (a wheel zoom-in gets a
  head start), and — when the wanted whole tier has not arrived — the whole tier below it as an
  interim (a cold deep link into r6's band fetches the 6 MB r5 alongside the 31 MB r6). Nothing is
  fetched as a fallback under a tiled tier, so a deep link to zoom 9 fetches the overview and
  tiles only, and a search flight fetches nothing for the bands it crosses — except one file: a
  search flight (not a zoom nudge) whose destination is in a tiled band also asks, once, for the
  coarsest whole tier finer than the overview (r5, 6.4 MB; `takeoffTier`), unless a finer whole
  tier is loaded, so a landing whose tiles are late draws r5, not the overview (owner 2026-12-03).
  It goes at fetch priority `low` (the tiles at the default, which Chromium sends as `High`), is
  posted at take-off so the decode pool keeps the tiles off its worker, is never retried by the
  timer (a failure is one attempt of r5's burst, and waits for the next flight under the same
  policy — `wholeTiers.ts` `takeoffDue`), and if it arrives mid-flight it is held and delivered in
  the store update that lands the flight, so the tween never switches tiers under it.
- Shared download/decompress/schema/CRS helpers live in `pipeline/kontur_common.py`.

## 4. Frontend

```
src/
  App.tsx               # full-screen shell + HUD overlays
  components/
    Globe.tsx           # DeckGL + _GlobeView, controlled viewState, idle auto-rotate, lighting
    Header / Controls / Legend / InfoPanel / Attribution / Loader
  layers/useGlobeLayers # basemap — relief (layers/nightLayer) + land outline, or night lights, or the flat sphere (SimpleMeshLayer) + land (GeoJsonLayer) — then population (layers/populationLayer: H3 cells as a PolygonLayer, cached boundaries)
  layers/useTierWarm    # runs tierWarm's plan in requestIdleCallback slices (≤ 8 ms); the layer hook draws the result
  layers/limbShadeExtension # the LayerExtension every basemap layer carries (limb shading, per fragment); never the columns
  data/
    load.ts             # manifest + LOD loaders → columnar typed arrays
    decode.worker.ts    # off-thread fetch + Parquet decode → transferable typed arrays
    decodeClient.ts     # 2-worker pool, request routing, inline fallback
    h3Column.ts         # packed BigUint64 H3 indices + lazy string materialization
    parquet.ts          # hyparquet column reader (subpath import; inline-fallback path)
    useGlobeData.ts     # eager overview + lazy r5 / mid as the view (or flight) needs them (wholeTiersFor)
    wholeTiers.ts       # r5 / mid request + bounded retry decision (planWholeTierRequests, WholeTierLoader)
    retryPolicy.ts      # the burst / backoff / cool-down shared by tiles and whole tiers
    tileStream.ts       # one tiled tier's tile cache: LRU eviction, dedupe, merge, bounded retry
    useTileStreaming.ts # every tiled tier: tile key → selectParents → tileStream, retry timer, idle ring prefetch
    useBasemapTexture.ts # relief + night-lights textures: fetched when the store says (after first paint / on the first "on"), sized to MAX_TEXTURE_SIZE
    useReliefDetail.ts  # the relief's 10° detail cells at zoom ≥ 6.5: index once, in-view cells, at most 12 held (LRU, out of view first), failures not retried
  lib/
    density.ts          # cell area per H3 res, people/km², shared cross-tier domain
    lod.ts              # pickLod() + selectActive() + streamWanted() + cullForView() + quickselect cap
    footprint.ts        # what GlobeView shows for a view + canvas; the cull's key and window
    tierBands.ts        # per-view tier thresholds: 3-px rule or window fit, + latitude; hysteresis
    tierFit.ts          # when a tier's cull window cannot overfill the cap (ground area ÷ min cell area)
    tierPlan.ts         # wholeTiersFor() (which whole tiers to fetch) + arrivalZoom() (search fly-to zoom)
    screenScale.ts      # GlobeView px/km + hexagon width — the model the bands are cut from
    zoomLadder.ts       # the zoom ladder's tier bands + cell-size labels, from the manifest
    tiles.ts            # selectParents() (parents overlapping the cull window + ring), tileSetCovers(), tileKey()
    scales.ts           # zoom-continuous column height + earth constants
    colorRamp.ts        # Inferno ramp; the colour floor above the basemap ceiling; legend CSS stops; relative luminance
    basemap.ts          # basemap state machine (relief / night / flat), layer plan, outline fade, texture choice, the luminance bound
    globeBitmapMesh.ts  # 1° lng/lat mesh for the relief, its detail cells and the night-lights BitmapLayers
    limbShade.ts        # the basemap's limb-shading factor, its fade in zoom, and the GLSL written from them
    reliefDetail.ts     # which relief detail cells a view draws / fetches / evicts (pure; zoom, device, failure)
    tierWarm.ts         # warming the next tier in idle time: what to warm, cancel rule, slice budget, the one-slot bound
    format.ts           # population / lat-lng formatting
  store/useGlobeStore   # Zustand: manifest, data, viewState, canvas size, hover, autoRotate, status
```

### Rendering & cartographic rules

- **Encoding — density, not per-cell population.** Both column height and Inferno color are
  `log1p` of **people/km²**, normalized against **one domain shared by every tier**
  (`lib/density.ts` → the densest cell any tier publishes, derived from the manifest).
  This replaced per-tier `log1p(population)/log1p(maxPopulation_of_that_tier)`, which was
  wrong twice over: an r4 cell covers 1,770 km² and an r8 cell 0.74 km² — 2,400× — so the
  same place rendered a different color on each side of a zoom threshold, and the legend's
  "density" label described a quantity the map wasn't drawing. Density is the only quantity
  comparable across resolutions, so it is the one that gets encoded, and the legend now
  prints real people/km² tick values at their true log positions.
  - **Density is over each cell's true area** (decided 2026-12-01; `lib/cellDensity.ts`).
    It used to be over the resolution's mean hexagon area, said to be "±25 %, < 1 % along
    the log ramp". Measured (2026-11-30 data audit): true ÷ mean runs 0.607–1.207 over populated
    hexagons and 0.505 at the populated pentagons — up to 4.6 % of the ramp (6.2 % at a
    pentagon), 42 % of people in cells whose readout was > 10 % off, and a legend top of
    55 k (the most populous r8 cell over the mean area) where no cell exceeds 46.4 k. Now:
    the columns divide by the area model `tierFit.ts` `cellAreaRatio` already used for the
    cap bound (1.206 · cos³θ × the mean, θ to the nearest icosahedron face centre; 0.505 ×
    for a pentagon, found from its index bits), evaluated per drawn cell from the cull's cached unit
    vectors into a float32 column on the layer's data container — within 0.3 % of h3-js
    `cellArea` on every whole tier (`scripts/cell_density.test.mjs`), ~8 ms of JS per
    120 k-cell re-cull in Node (`scripts/bench/geometry_bench.mjs`, beside ~36 ms of
    geometry); an exact `cellArea()` per drawn cell (~3.6 µs) would cost ~0.4 s. The tooltip divides by the hovered cell's exact `cellArea`
    and shows that area, so it prints no "≈". The domain's top is the manifest's per-tier
    `maxDensity` (true area), computed from the committed tiers by
    `pipeline/max_density.py` and re-derived by `verify:data`.
- **Column height is continuous in zoom, not stepped per tier.** `maxColumnHeightM(zoom)`
  (`lib/scales.ts`) = `min(800 km, max(1 km, 2.9e6 m · 2^(-1.425·zoom)))`, calibrated on the
  zoom-1.3 hero (800 km columns) and zoom ≈5.5 (13 km). The 1 km floor (since the zoom-10
  re-band) takes over at zoom ≈ 8.07, just past r8's entry: the decay alone left a 149 m
  (≈ 2 px) column over a 12 px cell at zoom 10; with the floor a full-domain r8 column stays
  about as tall as its 0.92 km cell is wide, and zooming in magnifies a fixed scene. Tallest
  column at the equator: zoom 5 → 20.8 km / 8.5 px, 7 → 2.88 km / 4.7 px, 8.5 → 1 km / 4.6 px,
  10 → 1 km / 13.1 px. Height used to
  be `approxKm × 32,000` — a per-tier constant — so crossing a threshold collapsed every
  column ~7× in one frame, the most visible seam in the render. Now both tiers agree on the
  height at the crossing, and the switch changes only mesh resolution. It rides deck.gl's
  `elevationScale` uniform (with `getElevation` returning normalized 0–1 density), so a zoom
  change costs one uniform write — no attribute re-upload, no re-cull.
- **Tier hysteresis** — a tier keeps a 0.15-zoom band below its threshold for this view once on
  screen (`lib/tierBands.ts`), so a camera resting on a threshold — in zoom, latitude or canvas
  size — can't oscillate and rebuild the layer every frame. The
  rendered tier is published to the store as `activeLod` and fed back in.
- **Color** — Inferno (perceptually uniform). Rainbow/jet is banned (fabricates breaks).
  - **A floor above the basemap** (decided by the owner 2026-12-01 / 12-02, `knowledge/INBOX.md`:
    "the shaded relief … should be visible only where the population has no columns"; no cell
    darker than the land, every column solid, no fading, no translucency). The colour is
    `inferno(t0 + (1 − t0)·t)` (`lib/colorRamp.ts` `densityColor`): a linear re-map, so order and
    spacing are kept — not a clamp, which would give every sparse cell one colour. t0 is derived,
    not typed: the smallest ramp position whose 8-bit colour has relative luminance ≥ the default
    basemap's ceiling (`BASEMAP_MAX_LUMINANCE` 0.050, which `encode_relief.py --check` holds the
    decoded relief to, pinned by `basemap.test.ts`) + a 0.005 margin → t0 ≈ 0.321, colour(0) =
    (116, 26, 107), Y 0.055 — a dim purple. Before it, 52 % of overview cells sat below ~5
    people/km² where Inferno is darker than the land and read as holes over the Sahara, Tibet,
    the Andes. Height is untouched (`getElevation` is the full 0–1 position; pinned by a digest
    in `populationLayer.test.ts`); the legend draws the same re-mapped ramp (`densityCssStops`),
    ticks at their `log1p` positions. The flat placeholder's colours sit under the ceiling too.
    What it costs: the dark third of Inferno; sparse and mid-range cells are closer in colour,
    and height carries more of that difference.
    What holds where: on the relief and the flat basemap every column top at the view centre
    (multiplier exactly 1, `lib/lighting.ts`) is brighter than every basemap pixel. Off-centre
    the headlight dims tops (to ~0.72× at the limb in sRGB value), so near the limb a floor-colour
    top can be darker than the brightest relief pixel, though not than the land typical there.
    In night mode the bound is the Inferno midpoint (0.140), far above the floor: city lights can
    be brighter than the sparsest cells — the ruling is about the land, and the night texture is
    unchanged. (The floor helps there too: colours from t ≈ 0.26 up now clear 0.140, against t
    0.5 before.)
    The limb shading (below, `lib/limbShade.ts`) only darkens the basemap, toward the limb, and
    never touches the columns: cells are judged against the land's ceiling, which it does not
    move, so "no cell darker than the land" holds as before and near the limb a column stands out
    against land darker than at the centre.
  - **A greyer low end** (decided by the owner 2026-12-03, "Greyer low end", `knowledge/INBOX.md`).
    The floor squeezed the sparse decades into one purple: ΔE76 from 0.1 to 1 people/km² fell
    20.4 → 8.2, and sparse land read as one flat field. Below t = 0.2 (≈ 7.6 people/km²,
    `LOW_END_BLEND`) the colour is now built in CIELAB as I(t) + (1 − t/0.2)²·(S − I(0)), where
    I is the re-mapped Inferno above and S is its t0 colour lifted 3 L* and greyed to chroma 8 at
    the same hue: colour(0) = (82, 70, 79), Y 0.067 — a greyed mauve, lighter than the old floor
    (Y 0.055). The weight's slope is steepest at t = 0 (spreading the bottom decade) and 0 at the
    blend point (no kink); from t = 0.2 up the colour is exactly the re-mapped Inferno, so the top
    four fifths, the night-mode bound and everything the lighting checks read are unchanged.
    What holds (`colorRamp.test.ts`): L* rises strictly (as designed; 8-bit rounding of the
    greyish low end can dip one level of green between close samples), every colour is at least
    as light as the t0 colour, the CIELAB hue only advances (Inferno's violet → red → yellow, no
    added hue), and on the committed domain ΔE76 is 20.6 from 0.1 to 1 people/km² and 27.3 from 1
    to 10 (8.2 and 26.6 before). The columns read the low end from a 1,025-sample table built at
    load (the CIELAB round trip per cell cost ≈ 0.7 µs, ×13); the legend uses 32 stops, not 16,
    so the browser's straight sRGB segments follow the low end's curve to ≈ 1.3 ΔE76.
    What it costs: the low end is less saturated, so the sparsest cells read as grey-purple
    rather than purple, and the lightness range below 10 people/km² starts higher (L* 31, not 28).
- **Performance budget**
  - overview (71 k): rendered whole.
  - r5 (394 k) and mid (2 M): **viewport-culled** to what the canvas actually shows
    (`lib/footprint.ts`), capped at 120 k cells/frame — past the cap, the key's reference
    view's on-screen cells first, then the margin nearest them; cull memoized on a coarse view
    key that includes the canvas size rounded up to 16 px (no per-tick or per-resize-frame recompute).
  - r7 (9 M total) and r8 (33 M total): only the visible r2 / r3 tiles are fetched, merged, then
    viewport-culled + capped at 120 k/frame — so render cost is bounded regardless of global cell count.
  - Data is **columnar typed arrays** + deck.gl non-iterable `{length}` accessors → no per-cell objects.
  - **Decoding runs in a worker** (`data/decode.worker.ts`, 2-worker pool). Measured on the
    committed data, the mid tier costs **2.44 s** of pure decode (metadata 4 ms · population
    296 ms · lng 163 ms · lat 164 ms · **h3 1,817 ms**) — and it used to run on the main
    thread the instant the camera crossed into its band (then zoom 2.2), freezing the app mid-gesture. The worker
    fetches and decodes, then **transfers** the buffers, so the main thread pays a postMessage.
    Routing (`decodePool.ts` `pickSlot`): a whole tier passes its manifest `bytes` as a cost
    hint, and a job goes to the slot holding the fewest bytes of large jobs (≥ 2 MB), then the
    fewest pending — so tiles never queue behind mid's decode while the other slot is free, and
    with r5 and mid both in flight they queue behind r5. With no large job in flight it is the
    plain least-pending choice.
  - **A failed whole tier is retried gently** (`data/wholeTiers.ts`; owner's ruling
    2026-12-02): its own values in `retryPolicy.ts` (`WHOLE_TIER_*`: 2 attempts per burst —
    the first try and one retry after the 2 s backoff — then a 5 min rest), not the tiles'
    (3 per burst, 30 s rest: a dead mid cost 51 attempts of up to 31 MB in 10 min; now 4).
    A spent burst starts afresh at once when the user moves the map and the new view still
    wants the tier — "moved" is a change of `tierPlan.ts` `planMoveKey` (the re-cull bucket
    of the planned view: once per sixth of the screen, not per drag pixel; null under
    auto-rotate, so rotation alone never counts). It always waits out its backoff within a
    burst (each attempt re-downloads the whole file) and is only asked for while
    `wholeTiersFor` still wants it. One `console.error` per burst (the tier below keeps
    the screen: a fault the user sees), and `DataStatus` says "Retrying …" in a burst and
    "Couldn’t load … · will retry when you move the map" once it is spent — never
    "Loading" for ever.
  - **H3 indices travel packed.** An H3 index is a 64-bit integer whose canonical string is
    its lowercase hex — always 15 digits (mode-1 sets bit 59). So the column is a
    `BigUint64Array` (transferable, 16 MB for the mid tier vs ~80 MB of JS strings) and the
    string is built only for cells that reach `getHexagon`, bounded by the 120 k render cap
    and memoized per cell. Verified: 2,090,083 real indices across r4/r6/r8 round-trip
    `BigInt('0x'+s).toString(16) === s` with **0 mismatches**, all exactly 15 hex chars.
    The r8 tile merge is now a typed-array `set()` instead of a per-cell string copy.
- **Globe** — the shaded relief (below) over the whole sphere, with the Natural Earth 110 m land
  outline; until it is held, and if it fails, the flat placeholder: dark ocean sphere
  (`SimpleMeshLayer`, CARTESIAN) + the Natural Earth land fill and outline. **Lighting is view-attached and matte** (`lib/lighting.ts`, owner 2026-11-30: "it's
  like shiny. I want it to look more real"): ambient 0.72 + a headlight 0.28 from the camera
  (along −c, c = [sin λ·cos φ, −cos λ·cos φ, sin φ], the view centre in GlobeView common space)
  + a grazing north-west rim 0.14 along (ê − n̂)/√2, horizontal at the view centre. Columns and
  the ocean sphere carry `MATTE_MATERIAL` (ambient 1, diffuse 1, no specular). A top at the view
  centre therefore multiplies its colour by exactly 1 — the legend — anywhere on Earth (≤ 1.04
  anywhere on the visible hemisphere); sides and the limb darken the same way for every place.
  The old world-fixed sun (ambient 1.05 + directional 1.1, material ambient 0.7 / diffuse 0.5 /
  specular) drew the same density at 0.735× the legend over Europe and clipped to white over
  Japan, and deck's default sphere material put a grey glare blob on the sea
  (`scripts/qa/lighting_qa.mjs` measures all three). One `LightingEffect` for the session: deck
  reads each light's `direction` on every draw, so `Globe.tsx` rewrites the two arrays in place
  from a store subscription on every camera write. The relief and night-lights `BitmapLayer`s are unlit.
- **Limb shading** (owner 2026-12-03, "Globe realism": lit flat edge to edge the globe read as
  a disc with a glow). Every basemap layer — the relief, its detail cells, the night lights, the
  flat sphere and the land layer — multiplies its colour by `1 − s·0.45·(1 − μ)^1.5`
  (`lib/limbShade.ts`), μ the cosine between the surface normal and the direction to the eye
  (1 under the camera, 0 on the limb; minimum factor 0.55 in sRGB value). A `LayerExtension`
  (`layers/limbShadeExtension.ts`) computes it per fragment from the common-space position and
  `project.cameraPosition`, so it is view-attached and independent of a layer's mesh or texture:
  a detail cell shades exactly like the globe relief under it. The strength `s` is 1 while the
  whole limb is on screen and a smoothstep in zoom to exactly 0 where the limb leaves the canvas
  corners (radius = half the diagonal, `limbFadeZooms`) — continuous in zoom, and at city zooms
  the render is the unshaded one to the bit. The columns are not shaded by it (tops = legend);
  the sphere's own headlight term stays, so on the flat placeholder the ocean takes both. At the
  hero (1280×800 and 390×844) land in the outer tenth of the disc is ~35 % below the centre's
  mean luminance, against 11–14 % *above* it without (the desert centre is darker than the rim lands) (`scripts/qa/limb_qa.mjs`).
- **Shaded-relief basemap** (decided 2026-11-30, owner: "more real … a shape that is more
  authentic … mimicking a DTM or DEM model"; default on, no toggle of its own, not in the share
  URL). **Baked shaded relief, not displaced geometry**: column height is the density channel,
  so real relief under the columns would add elevation to the encoding — the globe stays a
  sphere and the terrain is a picture of terrain. Source: AWS Terrain Tiles (Mapzen/Tilezen
  `joerd`), Terrarium, the 256 zoom-4 tiles — GMTED2010 on land, ETOPO1 at sea (every tile's
  `x-amz-meta-x-imagery-sources` names only those), public domain, credited in the footer while
  shown (ETOPO1/NOAA, GMTED2010/USGS, "Mapzen" as the joerd attribution document asks). Encoded
  by `scripts/texture/encode_relief.py` (tile hashes in `relief_tiles.sha256`; the 18 MB of
  tiles are not committed) into `public/basemap/relief-{4096,2048}.jpg` (~910 kB / ~270 kB,
  JPEG q92 4:4:4): Mercator → equirectangular with an area filter; the caps beyond ±85.05°
  (where Mercator ends) filled with the last row, low-passed, relaxed to its median (Arctic sea
  floor, Antarctic ice); σ 1 px Gaussian; multidirectional hillshade lit from the north-west
  (315° ×0.5, 270°, 360° ×0.25, altitude 45°; ×20 land / ×8 sea; applied as exp(1.8·s) on land,
  exp(2.0·s) at sea since 2026-12-02) — the same side as the scene's
  rim light, and drawn unlit so it is the only light on the texture; a value-only blue-grey base
  (no hypsometric hue), shade composed in linear light. Land/sea is the DEM's zero contour
  (wrong for land below sea level — the Caspian depression, the Dead Sea, Qattara — and for
  lakes above it, which read as flat land).
  - **Data > basemap, with a margin.** Max relative luminance ≤ 0.050 and p99.9 ≤ 0.047 on the
    decoded files — 0.050 is the ceiling the columns' colour floor is derived from (above), so
    it may go down, never up, without the floor following; land ≥ 0.0145 and sea ≤ 0.0135 away
    from the coast, so the coast is always a positive tone step; the 0 m shelf colour (12,28,50)
    is itself Y 0.0114, and the sea is held under 0.0125 for dither and JPEG headroom. Louder
    since 2026-12-02 (the owner's "okay"): land p5–p95 Y 0.0173–0.0396 (was 0.0135–0.0230), sea
    0.0026–0.0115 (was 0.0039–0.0075) on the 4096 file; a block whose JPEG ringing overshoots
    0.050 has its land contrast squeezed by the encoder's correction pass.
    `encode_relief.py --check` asserts these, the antimeridian seam and no stripes at the poles
    (with `--tiles` it asserts land/sea against the DEM's own mask).
  - **Route**: the night lights' 1° `GlobeBitmapLayer` (`layers/nightLayer.ts`
    `buildReliefLayer`, id `earth-relief`). In relief mode the sphere and the land fill are
    hidden; the outline stays and fades out between zoom 6 and 7 (`lib/basemap.ts`
    `landLineOpacity`), where the 110 m line visibly misses the relief's coast. Only the bitmap
    shown is in the stack — switching to night lights drops the relief layer (and its GPU
    texture), and back; both decoded ImageBitmaps are kept, so switching costs no request.
  - **After the data.** Nothing under `basemap/` is fetched until deck.gl has drawn a frame
    with the population layer and the browser has gone idle once (`Globe.tsx` `onAfterRender`
    → `requestIdleCallback` → the store's `painted` event, `lib/basemap.ts`). A relief failure is
    a `console.warn` and leaves the flat basemap — nothing the user asked for is missing; the
    next switch back from night lights retries it.
  - **A detail level at city zoom** (owner 2026-12-03: at z ≥ 7 the 4096 px relief was a blocky
    blur over Cairo). Measured before choosing: the globe texture is ~9.8 km a texel, ~32 screen
    px at zoom 8. One 8192×4096 image would halve that for 128 MB decoded (170 MB mipmapped on
    the GPU, and over MAX_TEXTURE_SIZE on 4096-limit devices); 16384×8192 is 512 MB. So **per-view
    cells**: 10° × 10°, 512 px (~2.2 km a texel, ~7 px at zoom 8, 1 MB decoded each), encoded by
    `encode_relief.py --detail` from the zoom-6 Terrain Tiles (GMTED2010 + ETOPO1 only — every
    one of the 2,560 tiles' `x-amz-meta-x-imagery-sources` names nothing else, so the credit is
    unchanged; hashes in `relief_tiles_z6.sha256`, the 161 MB of tiles not committed) with the
    same recipe and the same `--check` bounds, plus seams between cells and a georeference
    against the globe texture. Only the 370 cells holding land between 60° S and 80° N are
    written (`public/basemap/relief-detail/`, ~13.1 MB, ≤ 75 kB each, listed in its
    `index.json`); the open sea, Antarctica and the Arctic keep the globe texture, and so does
    most of Greenland: ETOPO1 is the *bed* model, and where a zoom-6 tile is ETOPO1-only over the
    ice sheet it holds bedrock near or below sea level, so the cell drew the ice cap as sea. A cell
    whose land / sea on 1° blocks contradicts the globe texture's, or whose 1° block tone sits
    more than 12 levels off it, is not written (7 cells, all Greenland). Measured on the 370
    against the globe texture: cell mean tone |offset| p95 0.92, max 3.60 levels; worst 1° block
    max 9.9 (the Karakoram — sharper relief shades darker); mean step where a cell meets the globe
    texture p95 1.26, max 2.69 levels — `--check` bounds them at 5, 12 and 3.
    `lib/reliefDetail.ts` decides, `data/useReliefDetail.ts` does: nothing below zoom 6.5, off
    the relief (so never before the overview has painted and the relief is held), or on a device
    whose MAX_TEXTURE_SIZE is under 512; else the index once, then the cells the view shows
    (nearest first, ≤ 12), each a plain whole GET. Held cells are drawn from zoom 5.5 (no pop at
    6.5 on a zoom-out), at most 12 are held (13 for one arrival on a canvas showing ≥ 12 cells: the least recently wanted out of
    view evicted first, then in view but outside the nearest 12 — never one of those);
    a cell's layer leaves the stack (and deck frees its GPU texture) when it leaves the view. A
    failed cell or index is a `console.warn`, the globe relief stays there, and it is not asked
    again this session. Each cell is a `GlobeBitmapLayer` over its bounds on the same 1° grid —
    its vertices are the globe mesh's to the bit, so drawn after it, it wins the `less-equal`
    depth test with no z-fighting and no offset. Proof: `reliefDetail.test.ts`,
    `globeBitmapMesh.test.ts`, `encode_relief.py --check`, `basemap_qa.mjs --only detail,detailfail`.
  - Not checked here: how the detail cells (~2.2 km a texel) read at r8 zoom on a real GPU, and
    the cost of their uploads (1 MB each) during a pan.
- **Night-lights basemap** (decided 2026-11-23; `Controls` toggle, key `N`, off by default — it
  replaces the relief while on — not in the share URL). NASA Black Marble (GIBS layer `VIIRS_Black_Marble`, the 2016 VIIRS composite,
  public domain, credited in the footer while on screen), encoded by
  `scripts/texture/encode_black_marble.py` (provenance, WMS request and source sha256 in its
  header) into `public/basemap/black-marble-{4096,2048}.jpg` (429 kB / 121 kB; the 5 MB source
  PNG is not committed).
  - **Route: a `BitmapLayer` over [-180, -90, 180, 90], not a texture on the sphere.** The
    `SimpleMeshLayer` sphere is built about +Y in luma's frame while GlobeView's north is +Z, and
    its UVs run from the north pole down — a texture there needs a rotation and a v-flip to be
    proven; BitmapLayer is georeferenced by its bounds through the same lng/lat → globe
    projection the columns use, unlit, mipmapped. One change: BitmapLayer tessellates at the
    viewport's `resolution`, 10° on a GlobeView, and each 10° facet is a chord up to ~48 km
    under the sphere the columns stand on — seen off-nadir at an r8 zoom that parallax moved
    the lights tens of km from their columns. `layers/nightLayer.ts` subclasses it with a 1°
    mesh (`lib/globeBitmapMesh.ts`, deck's own vertex layout, ≤ 0.5 km sag; closed at the
    antimeridian and the poles, unit-tested against deck's `createMesh` and `GlobeViewport`).
    In night mode the sphere and the land fill are hidden (the fill would cover the lights;
    they stay in the stack so the way back re-fetches nothing) and the night layer is the
    only basemap layer drawn, so it cannot z-fight the sphere; it sits under the columns
    because it is below the true surface they stand on. Off, the stack is exactly the old one.
  - **Data > basemap, as a number.** No texture pixel is brighter than the Inferno ramp's
    midpoint, (186, 57, 83), relative luminance 0.140 (`lib/basemap.ts`
    `INFERNO_MID_LUMINANCE`). Baked into the texture, not applied at draw time (desaturation
    raises a blue pixel's luminance; a tint would darken the land too): a knee-and-shoulder
    curve on luminance in linear light — untouched up to Y 0.04, so the curve leaves the
    land/ice tone (Y 0.035) and the sea as they were (0.62 % of pixels change; the JPEG
    encoding then moves them by ~1 level on average and up to 40 next to lights, as measured
    in tick 14's review), then compressed smoothly toward 0.11, hue kept — and a JPEG ringing pass that scales down the lights of any 16×16
    block whose decoded pixels overshoot 0.9 × 0.140. City lights end up a dull amber
    (~110, 97, 89) that never competes with the yellow top of the ramp.
  - **Lazy and sized to the GPU.** Nothing is requested until the toggle is first turned on
    (`lib/basemap.ts` state machine, per texture: idle → loading → ready | failed; a failure
    returns to the relief, un-presses the toggle and says so; the next "on" retries). The file is the
    largest that fits `device.limits.maxTextureDimension2D` — 4096×2048, or 2048×1024 where
    MAX_TEXTURE_SIZE is WebGL 2's minimum 2048 — fetched whole, decoded with
    `createImageBitmap`, and kept, so later toggles cost no request. The layer is dropped when
    off (deck frees the ~45 MB mipmapped GPU texture); the ImageBitmap (~32 MB) stays.
  - Proof: `scripts/qa/basemap_qa.mjs` (headless; pixel identity off/on/off, georeferencing of
    both textures at six column-free places against mirror / flip / offset textures, the
    rendered and decoded luminance bound, the network assertions — no basemap fetch before the
    overview has painted — both failure paths, a 2048 MAX_TEXTURE_SIZE).
- **Interaction performance** (panning was the user-felt cost — most of it was paid *per
  pointer event* during a drag, invisible to a synthetic `setViewState` benchmark):
  - **Picking off while dragging** — a `pickable` layer re-renders the picking buffer on every
    `pointermove`; an `isDragging` store flag (set from `onInteractionStateChange`) drops
    `pickable` during a drag, so a pan no longer double-draws the whole scene. Hover resumes on release.
  - **Render-buffer cap** — `useDevicePixels ≤ 1.5`; on HiDPI the dark scene is fill-rate bound
    while panning and the cap is visually lossless here.
  - **Instancing — tried and reverted.** `highPrecision: false` (instanced `ColumnLayer`) was
    cheaper in verts but gave every hexagon prism the same face orientation; under the fixed
    directional sun on the `_GlobeView` that produced an N-fold radial "star" of shading across the
    sphere. It was also perf-neutral at overview, so the population layer stays on the per-cell
    polygon path (`highPrecision: 'auto'`, which on a `_GlobeView` always resolves to it — varied
    faces, no star). The pan wins above (picking-skip, DPR cap) carry it.
  - **Boundary cache** — that per-cell path paid `cellToBoundary` three times per cell
    (`PolygonLayer._getPaths`, then the polygon tesselator's sizing + fill passes) on every
    re-cull, though adjacent cull windows share ~97 % of their cells. `layers/populationLayer.ts`
    now renders the `PolygonLayer` that `H3HexagonLayer` rendered, without the wrapper: same
    class, bit-identical geometry, same forwarded props (all asserted in
    `populationLayer.test.ts`). One thing had to be compensated: deck.gl's default depth bias
    (`getPolygonOffset` = `-layerIndex × 100`) counts every layer in the tree, composites
    included, so dropping the wrapper level lowered the fill's `layerIndex` by 1 and a few
    near-coplanar column slivers lost the depth test to the land fill. The layer's
    `getPolygonOffset` uses `layerIndex + 1`, restoring the old offset exactly (pinned by a test
    against deck's own `layerIndexResolver` on both trees; revisit if the tree shape changes).
    Its `getPolygon` is served from a bounded LRU (`lib/h3Boundary.ts`): keyed on the packed 64-bit index
    as two uint32 words (survives r8 tile merges, shared across tiers), flat typed storage, hard cap
    2^18 cells ≈ 32 MB, fresh plain-array output (a small `Float64Array` costs ~0.8 µs to allocate in
    V8). Geometry is held bit-identical to deck.gl's `h3ToPolygon` + `flattenPolygon`, cold and warm.
    Repeat-cull boundary cost on the mid tier dropped 11–15× (`scripts/bench/boundary_bench.mjs`).
  - **Cull window = the real footprint** (replaced the zoom-only cap, whose `min(60, 180/2^zoom)`
    radius matched neither the canvas nor the latitude: at zoom 5.5 on 1280×800 it drew a disc
    about half as wide as the screen at the equator and over-selected ~3× at 70° N).
    `lib/footprint.ts` is a closed form of deck.gl's `GlobeViewport` (eye on the radius through
    the view center at `1 + 1.5·π·H·cos lat / (256·2^zoom)` globe radii, focal length 1.5·H px,
    latitude clamped to ±85.0511°; held to the viewport's own project/unproject within 0.01 px
    in `footprint.test.ts`). On screen = in front of the horizon (`u·c ≥ 1/k`) and projected
    inside the canvas. **Key**: tier, canvas W×H, zoom in steps of 1/8, view center in Web
    Mercator steps of 1/6 of the canvas's shorter side — Mercator because GlobeView scales
    the view center exactly like it, so one step is the same share of the screen at every
    latitude. **Window** (a function of the key alone): the union of the footprints of every
    view on the key — sampled bucket centers at the bucket's lowest zoom (a footprint only
    shrinks as zoom rises), their boundaries mapped into one perspective chart at the bucket
    center and bounded there (the canvas rectangle grown by the measured drift), cut by a cap
    of (center distance + footprint reach), +1 % slack. The rectangle, not a circle: a cap
    around a 16:10 canvas is ~3× its area. Test: under the cap, every cell deck.gl draws for
    any view sharing the key is kept (lat 0–85, zoom 3.6–10, three canvases, poles,
    antimeridian), and the selection is ≤ 2.5× the on-screen count. The zoom step went from
    0.25 to 1/8 for that bound: at the r5 entry over mid-latitudes the footprint's area grows
    1.8× across a 0.25 zoom step (its corners sit near the limb). When the window holds more
    than the cap (each part capped by an O(n) quickselect on population, `topKByPopulation`),
    what is kept is a function of the key alone: the on-screen cells of the key's reference
    view (the bucket's center at its zoom) first, then the margin nearest that screen, so
    every view on the key draws the same cells whichever triggered the cull (it used to be the
    triggering view's screen, and a neighbour on the key missed 3–7 % of its own). Tier
    selection now makes the window fit the cap by construction (above), so this path is a
    safety net the committed data never reaches (`tierFit.test.ts`, the bench's `--scan`). Per cell the test
    is three dot products on cached float32 unit vectors (12 B/cell: 24 MB for mid, 4.7 MB for
    r5, built once per tier object on its first cull, ~50 ms for mid) — no per-cell trig;
    a re-cull of mid costs about what the old cap did (`scripts/bench/cull_bench.mjs`).
  - **Idle tile prefetch** — after the visible tiles merge, a `requestIdleCallback` warms the ring
    of parents around them into the LRU cache (no publish, so no rebuild), with visible-protecting
    eviction — so panning reveals ready tiles instead of falling back.
  - **Next tier warmed in idle time** (owner 2026-12-03, "Smoother tier changes"; `lib/tierWarm.ts`,
    `layers/useTierWarm.ts`). A culled tier's first frame used to pay its unit vectors, the cull,
    a `cellToBoundary` for every culled cell the boundary cache lacked and the container — ~350 ms
    of JS in one task at the r5 → mid threshold headless (`scripts/qa/tier_warm.mjs`). The camera
    zooms about the view centre, so while the zoom is within 0.5 below the next tier's threshold
    the swap's cull key is known (the centre at the threshold zoom), and the same work runs ahead
    as resumable steps (`lod.ts` `cullSteps`, `columnGeometry.ts` / `cellDensity.ts` `…Steps`,
    `populationLayer.ts` `warmColumnsSteps` — the one-shot functions drain the same generators, so
    the result is the same value for value, `tierWarm.test.ts`) in `requestIdleCallback` slices of
    ≤ 8 ms (250 ms timeout). The layer hook draws the warmed cull only for exactly its data object
    and key; a pan to another window, leaving the margin or a new tile merge drops it. Only data
    already decoded is warmed — no request is made for it — so a tiled tier is warmed only when its
    published tiles cover the threshold view (a re-entry); its first entry, whose tiles are fetched
    once its band is reached, is not. One slot: at most one tier's cull for one window and its
    container (≤ ~20 MB at the 120 k cap). The swap frame still uploads, and on a real GPU that
    upload is unmeasured.
  - **What is under the pointer comes from a pick** (tick 38, the keyboard readout). On `_GlobeView`
    the columns are drawn a few px away from where the JS `viewport.project()` puts the same lng/lat:
    measured headless on SwiftShader (a real GPU is unmeasured) at 26° N 80.5° E, (−0.9, −4.3) px at zoom 9 and (−1.9, −7.9) px at zoom 10 — a
    roughly constant ~0.5 km on the ground, the same with the columns flattened (elevationScale 0),
    of the opposite sign at 55.75° N (+2.4 px, z10) — so not column parallax and not our geometry
    (held equal to the stock tesselator, `columnGeometry.test.ts`); most likely the precision of the
    shader's globe projection, which varies by GPU. A cell is ~6–12 px across from zoom 9, so
    `latLngToCell(view centre)` named the drawn cell at only 3–5 of 16 nearby views at r8 (9/16 at
    r7 z7.6, 16/16 at mid z6.5; at r4 z1.7 too, over Tokyo, it named another cell). Anything
    that must name the cell the picture shows under the reticle or pointer comes from a deck.gl pick
    (`Globe.tsx` keyboard readout: one `pickObject` at the canvas centre per settle, resolved by the
    layer's own hover path, `populationLayer.ts` `pickedHoverInfo`; `scripts/qa/keyboard_cell.mjs`).

## 5. Deploy

- Vite `base` = `/world-population-globe/` (prod) / `/` (dev); data fetched via `import.meta.env.BASE_URL`.
- GitHub Actions: **CI** (tsc + ESLint + build) and **Pages deploy** (`actions/deploy-pages`).
- No secrets — the flat basemap is self-rendered, the relief and night-lights textures are
  committed static files; all data is open + static.

## 6. Scale roadmap

1. ✅ **r8 deep zoom** (Sprint 2) — r8 tiled into an H3-parent pyramid, streamed per-viewport.
2. Sub-tile frustum culling + tile prefetch on pan; optional migration of tiles to a CDN/release
   asset if the in-repo set outgrows GitHub Pages (currently 502 MB, within limits).
3. Time-series / animation; search + fly-to; bilingual RTL (he/en) UI; share-state URL; PWA offline.
4. Bundle code-splitting (deck.gl is ~1 MB) via dynamic import.
