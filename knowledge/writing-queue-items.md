# Writing a queue item — what wrong premises have cost

Read this before writing or rewriting an item in `specs/TODO.md`. The loop contract and the
item format are in `specs/TODO.md` itself and `.claude/commands/factory.md`, "Writing a queue
item"; this note is the evidence for why an item's facts must be checked before it is queued.
Format: [README.md](README.md).

### Check an item's premise against the tree and a measurement before it is queued
- kind: measured
- evidence: tick 4 — the pole-cull item asked for the longitude span scaled by 1/cos(lat), but
  the visible ground also shrinks toward the poles and on a wide canvas the screen reaches far
  past the window; it was written before GlobeView's projection had been measured
  (`specs/TODO.md`, Done note "Pole-aware viewport cull", "The item's premise was only half
  right"); tick 38 — "looked up by H3 index of the view centre — no GPU picking needed" was wrong
  on `_GlobeView` ([globe-and-deck.md](globe-and-deck.md)); tick 39 — part 3 (`lighting_qa`'s
  OCEAN capture on the flat basemap) was already done at HEAD in `bf7e71ec` (Done note of tick 39)
- check: none
- verified: 2026-12-04

### A number or colour in an item is quoted from the constant, or as measured — with how, on which commit, and over all of the data
- kind: measured
- evidence: tick 16 — the centroid bracket "4 r8" came from a sampled audit; a full scan gave 9
  (commit `4b9dd5a7`); tick 16 — the tooltip bracket 0.506 missed r5's pentagon
  ([pipeline-and-data.md](pipeline-and-data.md)); tick 17 — "ocean (8,17,31)" was a rendered
  pixel, the constant is `OCEAN` in `src/layers/useGlobeLayers.ts`; tick 18 — the premise
  colours predated tick 17's lighting change; tick 26 — "t0 ≈ 0.30" (0.321 with the 0.005 margin);
  tick 31 — "20.4" was plain Inferno, not the floored ramp; tick 35 — "~230 ms of JS" at mid
  entry measured 336–390 ms headless
- check: none
- verified: 2026-12-04

Each of these cost the maker a round of finding out what the item meant. Write the command
that produced the number next to it, so the maker can reproduce it first.

### An Accept criterion must not contradict the item's own change list, and must define what it measures
- kind: measured
- evidence: tick 27 (Done note "Phone layout pass…"): "bottom stack ≤ 150 px tall with the relief
  credit shown" contradicted the change that moved the credit inside "About the data"; "stack"
  could be read as panel extent (143 px) or distance from the screen edge (155 px)
- check: none
- verified: 2026-12-04

Write it as, for example, "with the relief basemap loaded, its credit reachable on the panel"
and "top of the topmost panel to the bottom of the lowest".

### Quote UI copy as the app produces it — a true-width label from `cellWidthLabel`, the readout's area — never a nominal size
- kind: measured
- evidence: tick 29's item quoted "3 km detail", which `src/lib/cellSize.test.ts` rejects
  ([hud-and-copy.md](hud-and-copy.md)); tick 38's item called the readout's value "true cell
  width" where it shows the exact area (`src/lib/cellReadout.ts`)
- check: `src/lib/cellSize.test.ts`
- verified: 2026-12-04

### An item that asks for captures for the owner must say how they reach the owner — `scripts/qa/out/` is gitignored
- kind: measured
- evidence: `.gitignore` (`scripts/qa/out/`)
- check: none
- verified: 2026-12-04

### Other wording traps, each recorded where it applies
- kind: measured
- evidence: "while `flyTarget` is set" also covers +/− nudges ([globe-and-deck.md](globe-and-deck.md));
  "warm the tier" must say first entry or re-entry ([lod-and-streaming.md](lod-and-streaming.md));
  "strictly monotonic" needs a step count or a rounding slack, and a colour endpoint needs codec
  headroom ([basemap-and-colour.md](basemap-and-colour.md)); a cull example must name a tier above
  the cap ([lod-and-streaming.md](lod-and-streaming.md)); a layout claim must name the pointer
  type ([hud-and-copy.md](hud-and-copy.md))
- check: none
- verified: 2026-12-04
