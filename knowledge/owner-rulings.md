# The owner's rulings

Read this before an item that touches what the app looks like, how it loads, or how the
factory runs. Every entry is `decided`: the owner's call on a question of judgment, and only
the owner changes it. Each keeps the inbox entry it came from **verbatim** (the quote block),
with its date; the heading is the curator's one-line reading of it. Where a later ruling
answers or narrows an earlier one, both stay and the earlier one says so. Questions put to the
owner that are still open stay in [INBOX.md](INBOX.md). Format: [README.md](README.md).

## Standing brief

### The site is to be the best in the world — a cartographic benchmark, smooth at every zoom, SOTA UX/UI, solid updated data
- kind: decided
- evidence: the owner, 2026-08, in the session that started the continuous factory;
  `PROJECT_STATE.md`, Sprint 7, "User brief" (a paraphrase)
- check: none
- verified: 2026-12-04

> - [owner] 2026-08, verbatim from the session: "this site needs to be the best in the world,
>   a cartographic benchmark … aim for a smooth rendering experience in all zoom levels …
>   SOTA UX\UI … solid updated data" — context: the request that started the continuous
>   factory; `PROJECT_STATE.md`, Sprint 7, paraphrases it as the "User brief". It is the
>   standing answer to "is this good enough to ship".

### The globe must not look shiny — it reads as real terrain (an abstract DEM/DTM); and the factory grades every category of the app against a benchmark
- kind: decided
- evidence: the owner, 2026-11-30, the request that started Sprint 11; it is why
  `npm run eval` and the shaded relief exist (`scripts/eval/registry.mjs`, `globe.*`
  level-up lines; commit `b1b478b4`)
- check: `npm run eval` (the scorecard); `scripts/texture/encode_relief.py --check`
- verified: 2026-12-04

> - [owner] 2026-11-30, verbatim from the session: "Let the software engineering team to
>   perform a thorough code review and see if they can get better results in rendering and
>   tiling, so that the globe would, that the information would appear more smoothly. In
>   addition, let the data team to verify the information presented, and so it is up to date
>   and accurate. Let the design, Carto, UI UX team align with the concurrent cartographic
>   design of the factory, and last but not least, I want the globe to look better. Now it's
>   like shiny. I want it to look more real, to have maybe a shape that is more authentic.
>   meaning that it will be on an abstract level similar or mimicking a DTM or DEM model. try
>   to add to the local factory evaluation eval status to each state or each category of the
>   app. So you can have benchmarks, you can improve. So when you perform the review, grade
>   each of the parameters and see at the end how you can level up those parameters." —
>   context: the request that started Sprint 11. Two rulings in it: (1) the globe must not
>   look shiny — it should read as real terrain, an abstract DEM/DTM; (2) the factory gets a
>   graded evaluation per category of the app, kept as a benchmark to improve against.

## The factory

### A scheduled factory run never pushes to `main`; it works on a branch and merging stays with the owner
- kind: decided
- evidence: commit `eb353753`; `PROJECT_STATE.md`, "Iteration loop"
- check: none
- verified: 2026-12-04

> - [owner] by 2026-08-30 — a scheduled factory run never pushes to `main`; it works on a
>   branch and merging stays with the owner — context: commit `eb353753`; `PROJECT_STATE.md`,
>   "Iteration loop".

### The branch reaches `main` through a pull request; the improvement groups go in the order Globe realism, Smoother tier changes, Phone and keyboard fixes, Housekeeping
- kind: decided
- evidence: the owner's form answers of 2026-12-03, items (1) and (7) below
- check: none
- verified: 2026-12-04

See the full 2026-12-03 entry under "Retries and moves" — it is one inbox entry, kept whole
there.

## The data and its encoding

### Band the LOD tiers by on-screen cell size (a tier starts where its hexagon is ~3 px across) — Option A, not patching the old bands
- kind: decided
- evidence: `specs/TODO.md` Backlog, "DECIDED 2026-11-18"; commit `cd75a71a`
- check: `src/lib/tierBands.test.ts`
- verified: 2026-12-04

> - [owner] 2026-11-18 Option A — band the LOD tiers by on-screen cell size (a tier starts
>   where its hexagon is ~3 px across), not Option B (keep the bands, patch the symptoms) —
>   context: `specs/TODO.md` Backlog, "DECIDED 2026-11-18"; commit `cd75a71a`.

### No cell renders darker than the land it stands on; columns stay opaque; terrain shows only where there are no columns
- kind: decided
- evidence: the owner, 2026-12-01 (verbatim) and its confirmation in a form, 2026-12-02; the
  ramp floor is `RAMP_FLOOR` in `src/lib/colorRamp.ts`
- check: `src/lib/colorRamp.test.ts`, `src/lib/basemap.test.ts`
- verified: 2026-12-04

The 2026-12-01 entry is the owner's words; the orchestrator's reading of item (1) in it was
confirmed on 2026-12-02. Items (2) and (3) are answered by the entries on relief strength and
the phone hero below; (4)–(7) were explained and asked again on 2026-12-03.

> - [owner] 2026-12-01, verbatim: "about my decisions. Low density, no, The shaded relief and
>   the globe vision should be visible only where the population has no columns, so the globe
>   would appear more real. About number 2, okay. Number 3, okay. And 4 through 7, I didn't
>   realize what you want, so we explained them." — context: the seven decisions listed at
>   the end of Sprint 11 (`PROJECT_STATE.md`, "Level-up plan"; `specs/TODO.md` Backlog).
>   The orchestrator's reading, to be confirmed with the owner before it is built:
>   (1) low-density cells — "no" answers "should any cell be allowed to render darker than
>   the land it stands on?"; and columns stay opaque: the relief is seen only where there is
>   no column, never through one (so: a floor on the ramp's dark end, not fading or
>   translucency); (2) relief strength — go louder, toward the encoder's 0.050 ceiling;
>   (3) phone hero — "okay" is ambiguous between the two options and was asked again;
>   (4)–(7) — not ruled on: the owner asked for them to be explained.

> - [owner] 2026-12-02, chosen in a form — sparse cells: "Yes, that's it" to "no cell darker
>   than the land (the darkest become a dim purple), keep every column solid, and show terrain
>   only where there are no columns" — confirms the reading of the 2026-12-01 ruling: a floor
>   on the ramp's dark end, no fading, no translucency.

### The sparse end starts from a lighter, greyer tone so the bottom steps separate — still never darker than the land
- kind: decided
- evidence: the owner's form answers of 2026-12-03, item (4) (full entry under "Retries and
  moves"); `src/lib/colorRamp.ts` `densityColor`
- check: `src/lib/colorRamp.test.ts`
- verified: 2026-12-04

### The relief goes louder, toward the encoder's 0.050 luminance ceiling
- kind: decided
- evidence: the owner, 2026-12-01 (item (2) of the verbatim entry above);
  `scripts/texture/encode_relief.py` docstring, step 7 ("The bands were raised on 2026-12-02")
- check: `python3 -I scripts/texture/encode_relief.py --check`
- verified: 2026-12-04

> - [owner] 2026-12-01 — relief strength: "okay" to making it louder, toward the encoder's
>   0.050 luminance ceiling (see the verbatim entry above).

### The night-lights basemap may use the downloaded NASA Black Marble texture
- kind: decided
- evidence: commit `36ca4bd5`
- check: none
- verified: 2026-12-04

> - [owner] 2026-11-23 permitted downloading the NASA Black Marble texture for the
>   night-lights basemap — context: commit `36ca4bd5`.

## Copy and controls

### Cell sizes are shown as true widths ("≈ 0.9 km cells"), not the provider's side-length names and not the area
- kind: decided
- evidence: the form of 2026-12-02 (the Backlog line it answered is gone); `src/lib/cellSize.ts`
- check: `src/lib/cellSize.test.ts`
- verified: 2026-12-04

> - [owner] 2026-12-02, chosen in a form — the cell-size wording: "True width" ("≈ 0.9 km
>   cells" and so on for each level), not the provider's side-length names and not the area —
>   context: `specs/TODO.md` Backlog, "OWNER DECISION … the cell-size wording".

### Search runs on Enter only — not search-as-you-type against public Nominatim, not a bundled gazetteer; Escape after a dismissed search clears the field
- kind: decided
- evidence: the form of 2026-12-02 (below) and item (5) of 2026-12-03
- check: `src/lib/searchState.test.ts` ("search on Enter only", "Escape in the field")
- verified: 2026-12-04

> - [owner] 2026-12-02, chosen in a form — search: "Search on Enter only", not
>   search-as-you-type against public Nominatim and not a bundled gazetteer — context:
>   `specs/TODO.md` Backlog, "OWNER DECISION … search-as-you-type against public Nominatim".

### The phone hero is the larger disc (≈ 296 px on a 390 px phone, its right edge under the control rail), not the 238 px disc clear of the rail
- kind: decided
- evidence: the form of 2026-12-02; `src/lib/hero.ts`
- check: `src/lib/hero.test.ts`
- verified: 2026-12-04

> - [owner] 2026-12-01 open — the phone hero. Clear of the control rail (238 px disc on
>   390×844, as shipped) or larger and partly under it (≈ 296 px, the item's rule)? —
>   context: `specs/TODO.md`, Done note of tick 19; `HERO_RAIL_CLEARANCE_PX` in
>   `src/lib/hero.ts`.

*(Answered by the next entry. `HERO_RAIL_CLEARANCE_PX` no longer exists at HEAD.)*

> - [owner] 2026-12-02, chosen in a form — the phone hero: "Larger" (≈ 296 px across on a
>   390 px phone; the globe's right edge runs under the buttons), not the shipped 238 px disc.

## Loading, flights and retries

### A search flight downloads only the destination's detail; coarser ground for ~half a second mid-flight is accepted
- kind: decided
- evidence: the form of 2026-12-02; `src/lib/lod.ts` `streamView`; `docs/architecture.md` §3b
- check: `src/lib/flight.test.ts`
- verified: 2026-12-04

> - [owner] 2026-12-01 open — search flights no longer stream the ground they cross, so a
>   flight that starts in a tiled tier shows a whole tier during the pan (mid instead of r7
>   for ~35 frames, Tokyo → Delhi). Keep (fewer requests, the landing arrives sooner) or
>   let the departure tier follow the camera too? — context: `specs/TODO.md`, Done note of
>   tick 21.

*(Answered by the next entry.)*

> - [owner] 2026-12-02, chosen in a form — search flights: "Keep fast landing" (download only
>   the destination's detail; coarser ground for ~half a second mid-flight is accepted).

### A failed whole tier is retried gently — one retry, then a wait of minutes or a map move, at most one move-triggered burst a minute; zooming stops auto-rotate and counts as a move
- kind: decided
- evidence: the forms of 2026-12-02 and 2026-12-03 (items (2), (3)); `src/data/retryPolicy.ts`
  `WHOLE_TIER_MOVE_GAP_MS`; `src/data/wholeTiers.ts`; `src/lib/autoRotate.ts` `stopsAutoRotate`
- check: `src/data/wholeTiers.test.ts`, `src/lib/autoRotate.test.ts`,
  `scripts/eval/core.test.mjs` (`NoMoveGap`)
- verified: 2026-12-04

> - [owner] 2026-12-01 open — the retry cost of a dead whole tier. The shared policy gives at
>   most 3 attempts per ~36 s (51 in 10 min) while the view still wants the tier; if `mid`
>   fails late in its download that is up to ~3 × 31 MB per cycle. A longer cool-down or
>   fewer attempts for whole tiers than for 32 kB tiles? — context: `src/data/retryPolicy.ts`;
>   `specs/TODO.md`, Done note of tick 25.

*(Answered by the next entry.)*

> - [owner] 2026-12-02, chosen in a form — retrying a failed whole tier: "Gentle" (one retry,
>   then wait a few minutes or until the user moves the map), not the tiles' persistent policy.

The 2026-12-03 form answers, one inbox entry kept whole:

> - [owner] 2026-12-03, form answers, verbatim (question → chosen option). Context: the
>   open subjects listed at Sprint 11's close (`specs/TODO.md` Backlog; `PROJECT_STATE.md`
>   addendum 2026-12-02).
>   (1) "All the work is on the branch claude/vibrant-cori-r9sfg2, not on main … How should
>   it get to main?" → "Open a pull request (Recommended)".
>   (2) "How often may moving the map trigger a retry?" → "Once per 60 s (Recommended)" —
>   at most one move-triggered retry burst a minute.
>   (3) "Should zooming [wheel / +/- buttons] stop [auto-rotation] too?" → "Yes, stop it
>   (Recommended)" — and a zoom then counts as a map move for retries.
>   (4) "How should the sparse end look?" → "Greyer low end (Recommended)" — start the ramp
>   from a lighter, less saturated tone so the bottom steps separate again; still never
>   darker than the land; measure and show before/after.
>   (5) "What should Escape do [to the search field after a dismissed search]?" → "Clear the
>   field (Recommended)".
>   (6) The 120 k cell cap → "I'll measure on my PC (Recommended)" — the factory prepares a
>   one-command benchmark (120 k / 200 k / 300 k cells); the owner runs it on a real GPU
>   and the numbers decide the cap.
>   (7) "Which improvement groups should I queue next?" → all four, in this order: "Globe
>   realism, Smoother tier changes, Phone and keyboard fixes, Housekeeping".
>   (8) Thresholds that know the longitude → "Not now (Recommended)" — revisit after the
>   GPU numbers.
>   Not asked, so not ruled: whether a window resize counts as a map move (left as it is:
>   it does not).

**Correction to the last line (tick 30, measured):** at the commit that entry was written,
a window resize *did* count as a map move — `planMoveKey` went through `bucketKey`, whose key
starts with `${width}x${height}`. Tick 30 made the move key canvas-free (`MOVE_KEY_CANVAS`, a
fixed 1280×800, in `src/lib/tierPlan.ts`), so at HEAD it does not. The owner was told in the
session; it is still not ruled. check: `src/lib/tierPlan.test.ts`.

## The cell cap

### The 120 k cell cap is decided by the owner's own GPU numbers (120 k / 200 k / 300 k), from the one-command benchmark `npm run bench:gpu`
- kind: decided
- evidence: item (6) of the 2026-12-03 form answers above; `package.json` `bench:gpu`;
  `specs/TODO.md` Backlog, "OWNER DECISION — the 120 k cell cap"
- check: none until the owner has run it
- verified: 2026-12-04

> - [owner] open — the 120 k cell cap against large canvases. Not ruled on: it needs frame
>   times at 120 k, 200 k and 300 k extruded cells on a real GPU first — context:
>   `specs/TODO.md` Backlog, "OWNER DECISION".

*(Superseded in its "how" by item (6) of 2026-12-03: the owner measures. The cap itself is
still open until those numbers exist.)*
