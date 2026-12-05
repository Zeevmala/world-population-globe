# The basemap textures and the colour ramp

Read this before touching `scripts/texture/**`, `public/basemap/**` (encoder output — never
hand-edited), `src/lib/basemap.ts`, `src/lib/colorRamp.ts`, or a headless check that reads
pixels off the globe. The luminance invariants (data > basemap, the 0.050 relief ceiling, the
ramp's floor and greyer low end) are in `CLAUDE.md`; the owner's rulings behind them are in
[owner-rulings.md](owner-rulings.md). Format: [README.md](README.md).

## The relief's source

### AWS Terrain Tiles at zoom 4 are GMTED2010 on land and ETOPO1 (Bed) at sea; the credit is both plus "Mapzen"
- kind: sourced
- evidence: `curl -sI https://s3.amazonaws.com/elevation-tiles-prod/terrarium/4/8/5.png` →
  `x-amz-meta-x-imagery-sources: gmted/…, etopo1/ETOPO1_Bed_g.tif` (read 2026-12-04; tick 18
  read it on all 256 tiles); tilezen/joerd `docs/attribution.md` (read 2026-11-30 by tick 18);
  the credit as shipped: `src/components/Attribution.tsx` header
- check: none
- verified: 2026-12-04

`docs/data.md` has no line for the relief source yet ([known-gaps.md](known-gaps.md)).

### Terrain Tiles do not carry one surface across zooms — never take land/sea or tone from a finer zoom without holding it to the shipped `relief-4096.jpg`
- kind: measured
- evidence: `scripts/texture/encode_relief.py` docstring (the detail level: where a zoom-6 tile
  is ETOPO1-only over an ice sheet — most of Greenland — it holds *bedrock*, while zoom 4 has
  GMTED's ice surface; such cells are left out); the source per tile is the
  `x-amz-meta-x-imagery-sources` header
- check: `python3 -I scripts/texture/encode_relief.py --check` (`check_detail`: class on 1°
  blocks, cell mean, worst block, edge step against `relief-4096.jpg`)
- verified: 2026-12-04

Same credit, different ground: tick 33's maker first reported "GMTED2010 + ETOPO1 only, same as
zoom 4" — right about the credit, wrong about the data.

### Sharper relief shades mountains darker locally — never claim "no tone jump" from per-cell means
- kind: measured
- evidence: `scripts/texture/encode_relief.py` docstring, the detail level's measurements (mean
  tone offset per cell, worst 1° block per cell, edge steps per 1° segment — the block and
  segment figures are an order of magnitude above the cell means)
- check: `encode_relief.py --check` (`check_detail` bounds every block and edge, not only means)
- verified: 2026-12-04

## Encoding against a luminance ceiling

### Give colour endpoints headroom for dither and JPEG — a bound met exactly by the target colour fails after encoding
- kind: measured
- evidence: `scripts/texture/encode_relief.py` docstring step 7 (the flat shelf sits under its
  bound "with ~0.001 to spare for dither and JPEG") and the comment above `SEA_KNEE, SEA_CEIL`
  ("with headroom for dither + JPEG"); tick 18: the item's shelf colour (11,24,42) was Y 0.00892
  against its own "sea ≤ 0.009", with codec noise of about ±0.0012 Y
- check: `encode_relief.py --check` (asserts on the decoded files)
- verified: 2026-12-04

A texture item should give endpoints as "≈" or as bounds that leave that room.

### The encoder's `--check` decodes with Pillow; only `qa:basemap` checks the browser's decoder — re-run it after any re-encode
- kind: measured
- evidence: `scripts/texture/encode_relief.py` `decode` (`Image.open(...)`); tick 26's checker
  found the decoded maximum within ~0.00005 of the 0.050 ceiling; `scripts/qa/basemap_qa.mjs`,
  the check "browser-decoded relief texture: brightest pixel ≤ 0.050"
- check: `npm run qa:basemap` (~20 min, not in the gate)
- verified: 2026-12-04

### The bound-correction loop must squeeze a block's contrast when it rings over the ceiling, not lift the whole block
- kind: measured
- evidence: `scripts/texture/encode_relief.py` `encode_bounded` (the `too_bright` / `squeezed`
  branch and its comment); tick 26's trace (one pixel flipping 0.0136 ↔ 0.0504 each pass under
  the old lift-everything correction)
- check: `encode_relief.py` exits "bound correction did not converge" if it oscillates again
- verified: 2026-12-04

## The colour ramp in code

### `colorRamp.ts` must not import `basemap.ts` — shared colour and basemap constants live in `colorRamp.ts`
- kind: measured
- evidence: `src/lib/basemap.ts` imports `BASEMAP_MAX_LUMINANCE`, `inferno`,
  `relativeLuminance` from `./colorRamp.ts` and computes `INFERNO_MID_LUMINANCE` by calling
  `inferno` at module load; a cycle hits an uninitialised const
- check: none
- verified: 2026-12-04

### An 8-bit ramp cannot rise strictly at fine steps — state the constraint on L* before rounding, and allow one 8-bit level of dip as drawn
- kind: measured
- evidence: `src/lib/colorRamp.test.ts`, "as designed (before 8-bit rounding), L* rises
  strictly at every step of 20,000" and "as drawn (8-bit), luminance rises strictly over 200
  steps; finer, it dips by at most one level of green"; plain Inferno already dipped at
  t ≈ 0.292 before the floor existed
- check: `src/lib/colorRamp.test.ts`
- verified: 2026-12-04

A criterion that says "strictly monotonic" needs a step count or a rounding slack.

### `densityColor` runs once per cell on every re-cull — any colour-space work belongs in a table built at load
- kind: measured
- evidence: `src/lib/colorRamp.ts` `LOW_END_TABLE` (the CIELAB low end, tabulated at module
  load and interpolated per call); tick 31 measured a per-call conversion at ~13× the table's cost
- check: `src/lib/colorRamp.test.ts` (the table against `lowEndReference`)
- verified: 2026-12-04

### `colorRamp.ts` has the CIELAB helpers: `cielab`, `deltaE76`, `densityLab`
- kind: measured
- evidence: `src/lib/colorRamp.ts` exports (the eval's `scripts/eval/measures/ui.mjs` has OKLab only)
- check: none
- verified: 2026-12-04

## Measuring the globe's pixels headlessly

### Classify relief land and sea on an unshaded capture — the encoder's split stops working once anything darkens the basemap
- kind: measured
- evidence: `scripts/qa/limb_qa.mjs` (`LAND_MIN_Y`, the encoder's land bound, applied to the
  unshaded capture); `scripts/texture/encode_relief.py` `LAND_MIN_Y, SEA_MAX_Y`
- check: `node scripts/qa/limb_qa.mjs` (headless, not in the gate)
- verified: 2026-12-04

### At the hero, land near the rim is brighter than at the centre before any shading — measure shading as shaded ÷ unshaded on the same pixels
- kind: measured
- evidence: tick 34 (Sahara centre vs the lands at the rim: the outer tenth of the disc 11–14 %
  brighter unshaded); `scripts/qa/limb_qa.mjs` (captures with the shading held off and on)
- check: `node scripts/qa/limb_qa.mjs`
- verified: 2026-12-04

A ring-vs-centre target alone includes the land itself.

### Count column tops in a screenshot by matching the pixel to the expected colour × the lighting factor, not by raw counts
- kind: measured
- evidence: tick 26's checker: near the limb most top-centre samples are occluded or edge-on;
  62 "darker than ground" by raw count, 0 once pixels were matched to the expected colour
- check: none
- verified: 2026-12-04
