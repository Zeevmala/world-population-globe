# deck.gl on `_GlobeView` — what the library does that the docs do not say

Read this before touching `src/layers/**`, `src/components/Globe.tsx`, lighting, picking, the
camera or anything that reads deck.gl internals. The locked decisions are in
[`docs/architecture.md`](../docs/architecture.md); the invariants (no `FlyToInterpolator`, no
`around`-anchored zoom) in `CLAUDE.md`. Each entry here was paid for in a tick. Format:
[README.md](README.md).

## Geometry and layers

### `SolidPolygonLayer` fed binary data is a supported deck 9.3 path
- kind: sourced
- evidence: `node_modules/@deck.gl/core/dist/utils/tesselator.js`,
  `node_modules/@deck.gl/core/dist/lib/attribute/data-column.js`,
  `node_modules/@deck.gl/core/dist/lib/layer.js` (`_setModelAttributes`); the app's use in
  `src/layers/populationLayer.ts`
- check: `src/layers/populationLayer.test.ts`
- verified: 2026-12-04

`data.attributes.getPolygon = {value: Float64Array, size: 2}` with `_normalize: false` and
`attributes.indices`; the size-2 accessor overrides the attribute's size 3; the tesselator
adds `vertexPositions` to `data.attributes`; `DataColumn.getBounds()` returns null for it.

### A precomputed triangulation is valid only for strictly convex CCW hexagons in [lng, lat]; the pole cells go to earcut
- kind: measured
- evidence: `src/lib/columnGeometry.test.ts`, "leaves the pole cells, which are not convex in
  [lng, lat], to earcut" (r4 `84f2939ffffffff`, the south-pole cell); tick 20's checker fuzzed
  1.92 M real hexagons with no counterexample among the convex ones
- check: `src/lib/columnGeometry.test.ts`
- verified: 2026-12-04

The H3 cells that contain a pole wrap every longitude and earcut triangulates them
differently from a 7-vertex template. Any shortcut on the tesselator is held to the stock one
on pole and antimeridian cells.

### deck internals (`PolygonTesselator`, `getSurfaceIndices`, `h3-utils`) are reachable only by filesystem path
- kind: measured
- evidence: `node -e "console.log(require('./node_modules/@deck.gl/layers/package.json').exports)"`
  → only `"."`
- check: none
- verified: 2026-12-04

Tests and benches can import them via `node_modules/...`; app code cannot cleanly. An item
that names a deck internal must plan for that.

## Lighting and shading

### Lighting a globe: light vectors are normalized once, mutating a light in place works, land and bitmaps are unlit
- kind: sourced
- evidence: `node_modules/@deck.gl/core/dist/shaderlib/project/project.glsl.js` (common space
  is c·256, `project_globe_`; extruded top normals radial via `project_normal`, LNGLAT side
  normals skip that rotation); `.../effects/lighting/directional-light.js`
  (`getProjectedLight` returns `this`); `.../effects/lighting/lighting-effect.js`
  (`_getLights` runs per layer per draw); `node_modules/@luma.gl/core/dist/portable/uniform-block.js`
  (`_setUniform` copies and compares by value)
- check: `src/lib/lighting.test.ts` ("writes in place, so the light objects deck.gl holds keep
  their arrays")
- verified: 2026-12-04

The phong light vector is `-directionalLight.direction`, normalized only at construction.
Land (unextruded) and `BitmapLayer` are unlit, so only the columns respond to a light.

### Fragment hooks carry no position, and in GLOBE mode `project.commonOrigin` is 0 and `project.cameraPosition` is absolute
- kind: measured
- evidence: deck 9.3 `FragmentGeometry` is `{uv}` and the `project` uniforms are vertex-only;
  `node_modules/@deck.gl/core/dist/shaderlib/project/viewport-uniforms.js` `getOffsetOrigin`
  (`case PROJECTION_MODE.GLOBE: offsetMode = false`); `src/layers/limbShadeExtension.ts`
- check: `src/lib/limbShade.test.ts` ("agrees with deck.gl GlobeViewport"); `node scripts/qa/limb_qa.mjs`
- verified: 2026-12-04

A per-fragment effect on the globe passes varyings from `vs:DECKGL_FILTER_GL_POSITION`. Both
the position and the camera are absolute on the globe; a deck upgrade that changed either would
silently change the limb shading, which is what the test above pins.

### The population layer carries no shader extension; `lighting_qa` measures column tops only at zoom 5
- kind: measured
- evidence: `src/layers/populationLayer.ts` (no `extensions` prop); `scripts/qa/lighting_qa.mjs`
  header ("tops — At zoom 5 over each PLACE")
- check: `node scripts/qa/lighting_qa.mjs` (headless, not in the gate)
- verified: 2026-12-04

So `lighting_qa` cannot catch a hero-zoom effect leaking onto the columns; the guarantee that
the limb shading never touches them is that `population` has no extension. Tick 34's checker
confirmed population-only frames identical with the shading on and off.

## Picking and projection

### What is under the pointer or the reticle comes from a pick, never from `viewport.project()` / `unproject()`
- kind: measured
- evidence: tick 38 (`specs/TODO.md`, Done note "Keyboard route to a cell's value"): on
  `_GlobeView` the drawn columns sit ~0.5 km on the ground from JS `viewport.project()` (the px
  offset doubles per zoom level, its sign varies by place, unchanged with `elevationScale` 0,
  our geometry equal to the stock tesselator), so from ~z9 the geographic cell is usually a
  neighbour of the drawn one. Measured on SwiftShader only
- check: `node scripts/qa/keyboard_cell.mjs` (keyboard vs real hover at 13 places; headless,
  not in the gate)
- verified: 2026-12-04

The maker's own check of one deep-zoom place (Delhi z8.4) agreed by luck; the checker's
16-views-per-zoom agreement table found the defect. Test a picture-matching rule at many
places per zoom.

### A pick near the limb can hit a far-side column that sticks up past the horizon — pick well inside the disc
- kind: measured
- evidence: tick 27's report (`git log -p knowledge/INBOX.md`, "tick 27"): a 1280 hero centred on
  25° E returned a Florida cell, `8444a13ffffffff` (r4)
- check: none
- verified: 2026-12-04

A "tap a populated cell" step should pick at a distance < 0.8 r from the disc's centre.

### GlobeView's limb radius is in absolute pixels, set by canvas height, zoom and latitude
- kind: measured
- evidence: `src/lib/footprint.ts` `limbRadiusPx`
- check: `src/lib/footprint.test.ts` (holds it to deck)
- verified: 2026-12-04

Use it for anything sizing a screen-space overlay to the globe (the atmosphere, the hero).

## The camera and the controller

### The auto-rotate rAF writes the controlled `viewState` every frame and overrides a controller transition
- kind: measured
- evidence: tick 30's maker (`git log -p knowledge/INBOX.md`, "tick 30"; the item is the Done
  note "Cap move-triggered whole-tier retries; zoom stops auto-rotate"): a wheel zoom on a spinning globe did not change the zoom at all (1.657 →
  1.657) until the spin was stopped on `isZooming`
- check: `src/lib/autoRotate.test.ts`
- verified: 2026-12-04

Anything that animates the camera must stop the spin first, or the spin wins.

### A +/− click is a flight: `zoomBy` sets `flyTarget` (`zoomOnly`) and stops the spin in the store
- kind: measured
- evidence: `src/store/useGlobeStore.ts` `zoomBy` → `src/lib/autoRotate.ts` `zoomNudge`
  (`autoRotate: false`, `flyTarget: {…, zoomOnly: true}`); `src/lib/lod.ts` `streamView`
  doc comment
- check: `src/lib/flight.test.ts` ("a zoom nudge never uncovers…")
- verified: 2026-12-04

A button nudge raises no controller interaction state, so it stops the spin itself, as
`flyTo` does. Any per-flight rule runs on every +/− click too, where the camera starts inside
the tier on screen; an item that says "while `flyTarget` is set" must say whether nudges are
meant.

### Nothing on a drag ends a flight; the tween writes the camera every frame until t = 1
- kind: measured
- evidence: `src/components/Globe.tsx`, the fly-to effect (`landed` only at t = 1, under
  reduced motion, or on unmount) and `onInteractionStateChange` (sets dragging and stops the
  spin only)
- check: none
- verified: 2026-12-04

A drag during a search flight is overridden. A flight ends when its target is replaced or
cleared (a newer `flyTo`, unmount), not when the user grabs the globe.

### deck's event root is a Tab stop unless the app removes it
- kind: sourced
- evidence: `node_modules/mjolnir.js/dist/inputs/key-input.js` (`KeyInput`, `tabIndex: 0`);
  the controller's `keyboard` defaults to true (`controller.js`); `src/components/Globe.tsx`
  (`CONTROLLER.keyboard: false`; `onLoad` sets `.deck-events-root` to `tabIndex = -1`; the
  globe's Tab stop is the application wrapper)
- check: none
- verified: 2026-12-04
