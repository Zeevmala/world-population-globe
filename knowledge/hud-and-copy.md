# The HUD, its layout and its copy

Read this before touching `src/components/**`, `src/index.css`, `src/lib/hudLayout.ts`,
`legendTicks.ts`, `cellSize.ts`, `cellReadout.ts`, or any measure of contrast or layout.
Format: [README.md](README.md).

## Contrast

### HUD contrast is computed over the ramp's brightest colour, `inferno(1)`, not over the page background
- kind: measured
- evidence: `scripts/eval/measures/ui.mjs` header and `inferno(1)` use; `scripts/eval/hud-contrast.test.mjs`
  (every declared text colour, on the surface it sits on, composited over `inferno(1)`); tick 16:
  the first cut read 6.26:1 against the page where the design review measured 1.8–3.75:1 over
  the data (6.26 → 1.03:1 once composited)
- check: `scripts/eval/hud-contrast.test.mjs`
- verified: 2026-12-04

HUD text sits over the data, so the worst case is the data's brightest colour. A text's
surface is its own `bg-*`, else its container's (`.hud-panel` in `src/index.css`).

### Real HUD contrast cannot be read from `getComputedStyle` under Tailwind v4 — screenshot the backdrop with the text made transparent
- kind: measured
- evidence: Tailwind v4 compiles opacity colours to `color-mix(in oklab, …)` (see the built CSS
  in `dist/assets/*.css`), so an rgba regex over `getComputedStyle(...).color` silently yields
  garbage (tick 24's checker: nonsense 1.06–1.23); injecting `color: transparent !important`
  and screenshotting gives the composited, blurred background
- check: none
- verified: 2026-12-04

Over bright data the blur puts real contrast far above the static model's `inferno(1)` worst
case (tick 24: 8.1 against 4.93:1) — the static model is the conservative bound.

### `.hud-panel`'s `backdrop-filter` makes each panel a stacking context — an absolutely positioned sibling declared before it paints under it
- kind: measured
- evidence: `src/index.css` `.hud-panel` (`backdrop-filter: blur(12px)`); `src/components/Search.tsx`,
  the comment above the search icon ("the input's backdrop blur makes it a stacking context,
  which covered an icon declared before it")
- check: none
- verified: 2026-12-04

## Layout

### The HUD's layout depends on pointer type as well as width and height
- kind: measured
- evidence: `src/index.css` custom variants: `desk` = ≥ 40rem and `(pointer: fine)`, `cramped` =
  ≥ 40rem and ≤ 56rem tall, `roomy` = ≥ 40rem × ≥ 36rem; tick 37's checker found shapes between
  the variants that still fail (touch at 640×900 and 740×360)
- check: `node scripts/qa/hud_layout.mjs` (its own list of canvases only; headless, not in the gate)
- verified: 2026-12-04

Any layout claim must name the pointer type. Headless touch is emulated with a context
created with `hasTouch: true` ([verification-limits.md](verification-limits.md)).

### The legend panel is `LEGEND_PANEL_PX` wide wherever it fits and narrower on a phone under 376 px — so its "no overlap" proof is part Node, part page
- kind: measured
- evidence: `src/lib/hudLayout.ts` (the legend width: W − 80 on a phone narrower than 376 px);
  `src/lib/legendTicks.ts` `LEGEND_PANEL_PX`, `LEGEND_RAMP_PX`; `src/lib/legendTicks.test.ts`
  ("no two label boxes overlap…" at the fixed ramp width; "spans the panel…" restates the constants)
- check: `src/lib/hudLayout.test.ts`, `src/lib/legendTicks.test.ts`
- verified: 2026-12-04

The Node test of tick labels is a check at one ramp width (overlap first appears below a
190 px ramp, per tick 27); only an in-page measurement proves ramp width = panel inner width.
The phone width rule replaced tick 27's legend overlap at 360 px with "About the data" open.

### The zoom ladder's labels sit in a 36 px right-aligned column; anything wider wraps at a space
- kind: measured
- evidence: `src/components/Controls.tsx` `ZoomLadder` (`w-9`); that is why the ladder drops the "≈"
- check: `src/lib/zoomLadder.test.ts`
- verified: 2026-12-04

### On a phone the basemap credit lives inside "About the data"; the Kontur CC-BY row is always visible
- kind: measured
- evidence: `src/components/Attribution.tsx` header comment and the `shown === 'relief'` branch
  (the basemap credit is the panel's second line from `sm` up, inside the disclosure below it)
- check: `npm run qa:basemap` ("relief: Kontur credit and the relief credit shown")
- verified: 2026-12-04

Tick 27's checker judged this adequate (public-domain sources; Mapzen asks for credit, not
always-visible credit). It is a consequence the owner has been shown, not a ruling.

## Copy

### Cell sizes are true widths formatted to two significant figures with at most one decimal — "≈ 0.9 km", not "≈ 0.92 km"
- kind: measured
- evidence: `src/lib/cellSize.ts` `formatWidthKm` doc comment, `cellWidthLabel`
- check: `src/lib/cellSize.test.ts`
- verified: 2026-12-04

### `cellSize.test.ts` rejects any typed-in nominal size naming cells, levels or tiers — in comments too
- kind: measured
- evidence: `src/lib/cellSize.test.ts` `STALE` patterns ("in copy or in comments") and `BARE`
  (code only)
- check: `src/lib/cellSize.test.ts`
- verified: 2026-12-04

Write a size in a comment as the formatter prints it, with its decimals, or name
`cellWidthLabel`; "≈ 17 km cells"-style text fails the suite.

### The cell readout shows density and the cell's exact area — not its width
- kind: measured
- evidence: `src/lib/cellReadout.ts` ("36.1 km² cell — the cell's exact area (h3-js `cellArea`)")
- check: `src/lib/cellReadout.test.ts`
- verified: 2026-12-04
