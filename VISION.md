# VISION — world-population-globe

A "Google Earth"-feel 3D globe where all 8.03 billion people are visible as extruded H3
columns — from a planet-scale hero view down to city blocks ≈ 0.9 km across (r4 → r5 → r6 → r7 → r8, each
tier switching on where its cells are ~3 px across; zoom −1 to 10) — served entirely as
static files. The portfolio thesis: production-grade GeoAI engineering (LOD pyramids,
in-browser columnar reads, truthful cartography) with zero backend.

**Live:** https://zeevmala.github.io/world-population-globe/

## Constraints (non-negotiable)

- **Static-only.** GitHub Pages + CDN; no backend, no API keys, no paid services.
- **Open data, attributed.** Kontur Population (CC-BY 4.0) credited in the UI; MIT code.
- **Truthful cartography.** Perceptually uniform ramp (Inferno), `log1p` over **people/km²**
  on one domain shared by every LOD tier, no fabricated class breaks,
  data > labels > basemap. The colour uses the ramp from a floor upward — no column is darker
  than the land it stands on, every column is opaque, and the terrain shows only between the
  columns (the owner's ruling, 2026-12-01/02); height uses the full ramp position.
- **Bounded render cost.** Any zoom renders ≤ 120 k culled cells/frame regardless of the
  33 M-cell dataset.
- **Fast first paint.** Small entry chunk (~220 KB, gzip 70 KB — of which React + ReactDOM
  is roughly two-thirds), deck.gl lazy-loaded, overview tier ≈ 1.2 MB. It was 64 KB gzip
  before the accessible HUD (keyboard driver, shortcuts dialog, zoom ladder, first-run cue)
  landed; the dialog and the cue are themselves lazy, since neither paints on arrival.

## What done looks like

- A visitor lands on a readable rotating globe in seconds, searches any place, flies there,
  and reads real population density at r8 (cells ≈ 0.9 km across) — with zero console errors.
- Any view is shareable as a URL hash deep-link and unfurls with a proper OG card.
- Every change ships through the verifier chain green:
  `npm run verify` → CI → Pages deploy → `verify-live`.

## Out of scope (decided)

- Server-side rendering or any dynamic API.
