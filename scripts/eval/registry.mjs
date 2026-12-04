/**
 * The eval registry: CATEGORIES → PARAMETERS. How to add one: docs/evals.md.
 *
 * A parameter is `measured` (a measure group in `measures/` returns its value from the
 * committed tree) or `judged` (a dated reviewer grade in `evals/judgments.json`). A
 * measured one is `deterministic` (counts, bytes, ratios, simulated time — `--check`
 * compares its score exactly) or `noisy` (wall-clock — a median of ≥ 5 runs, compared
 * with `tolerance`, a relative move in the worse direction). Every category holds at least
 * one parameter that is not noisy.
 *
 * `anchors` are `[value, score]` pairs, values ascending, scored piecewise-linearly and
 * clamped at both ends; `direction` says which way is better and is checked against them.
 * `target` is the value of the next level; `levelUp` the change that gets there.
 * `external: true` marks a parameter that reads state outside the code — the knowledge
 * inbox, the Backlog, the upstream data source, whatever render-gate report is on disk. It is
 * graded like any other, but `--check` reports its moves as "moved, not a regression" and
 * never fails on them.
 * Judged parameters are graded 0–100 directly; their `target` is the next level's score.
 */

export const CATEGORIES = [
  { id: 'render', title: 'Rendering smoothness', means: 'Main-thread JavaScript per re-cull and per tier entry, timed in Node (the GPU side is judged — SwiftShader timings do not transfer).' },
  { id: 'tiling', title: 'Tile streaming', means: 'What the tile stream asks for during a place-search flight, simulated on the committed tile indexes, and how a failed load recovers.' },
  { id: 'data', title: 'Data accuracy', means: 'Integrity of the committed files, position of the stored centroids, the numbers the UI presents, and whether the release is current.' },
  { id: 'carto', title: 'Cartography', means: 'Credits and caveats a map owes its reader, and what the last render-gate captures show; design quality is judged.' },
  { id: 'ux', title: 'UI/UX and accessibility', means: 'Text contrast on the HUD surfaces and the render gate\'s console health; interaction quality is judged.' },
  { id: 'globe', title: 'Globe realism', means: 'Does the globe read as a real planet — terrain, material, atmosphere. Judged only: no Node measure can see it.' },
  { id: 'delivery', title: 'Payload and first paint', means: 'Bytes the first visit downloads before the hero view is complete, from a production build.' },
  { id: 'factory', title: 'Factory health', means: 'The unit suite, the queue, and the knowledge the loop has not yet curated.' },
]

const ms = (v) => `${v.toFixed(0)} ms`
const num = (v) => Math.round(v).toLocaleString('en-US')
const ratio = (d) => (v) => v.toFixed(d)
const kb = (v) => `${v.toFixed(1)} kB`
const mb = (v) => `${v.toFixed(2)} MB`
const pct = (v) => `${v.toFixed(2)} %`
const yesNo = (yes, no) => (v) => (v ? yes : no)

/** `group` names the measure function in eval.mjs that yields the value. */
export const PARAMS = [
  // ---------------------------------------------------------------- render
  {
    id: 'render.geometry_60k_ms', category: 'render', kind: 'measured', group: 'render', noise: 'noisy', tolerance: 0.75,
    title: 'Geometry JS per re-cull, 60 k cells (warm boundary cache)', unit: 'ms', format: ms,
    direction: 'lower', anchors: [[16, 100], [50, 80], [100, 50], [300, 0]], target: 50,
    levelUp: 'Feed SolidPolygonLayer binary attributes built straight from the boundary cache (one 12-index template per hexagon) instead of path rows + the generic tesselator.',
    command: 'npm run eval -- --only=render',
  },
  {
    id: 'render.geometry_120k_ms', category: 'render', kind: 'measured', group: 'render', noise: 'noisy', tolerance: 0.75,
    title: 'Geometry JS per re-cull, 120 k cells (the cap)', unit: 'ms', format: ms,
    direction: 'lower', anchors: [[16, 100], [50, 80], [100, 50], [300, 0]], target: 100,
    levelUp: 'Same change as at 60 k; this is its cost at the 120 k cap.',
    command: 'npm run eval -- --only=render',
  },
  {
    id: 'render.recull_objects', category: 'render', kind: 'measured', group: 'render', noise: 'deterministic',
    title: 'Per-cell JS objects a 120 k re-cull keeps (PolygonLayer._getPaths rows)', unit: 'rows', format: num,
    direction: 'lower', anchors: [[0, 100], [120000, 0]], target: 0,
    levelUp: 'Render the fill sublayer directly (SolidPolygonLayer with binary data) so no stroke-path row is built per cell for a layer that never strokes.',
    command: 'npm run eval -- --only=render',
  },
  {
    id: 'render.tier_entry_mid_ms', category: 'render', kind: 'measured', group: 'render', noise: 'noisy', tolerance: 0.75,
    title: 'Tier-entry JS for mid on 1280×800 (first cull + cold boundaries, worst place)', unit: 'ms', format: ms,
    direction: 'lower', anchors: [[16, 100], [50, 80], [100, 50], [400, 0]], target: 100,
    levelUp: 'Build the tier\'s unit vectors in the decode worker and warm the boundary cache for the entry view before the switch.',
    command: 'npm run eval -- --only=render',
  },
  {
    id: 'render.gpu_smoothness', category: 'render', kind: 'judged',
    title: 'Pan / zoom smoothness on a real GPU across every tier', unit: 'score', target: 80,
    levelUp: 'Grade it on a real machine (frame times at 120 k cells; the tier crossings); see knowledge/verification-limits.md, "Only a real machine can settle these".',
  },

  // ---------------------------------------------------------------- tiling
  {
    id: 'tiling.flight_stream_start_ms', category: 'tiling', kind: 'measured', group: 'tiling', noise: 'deterministic',
    title: 'ms into a 1600 ms search flight before the destination tier streams (worst of Tokyo, Delhi, São Paulo, Cairo)', unit: 'ms', format: ms,
    direction: 'lower', anchors: [[0, 100], [400, 75], [1200, 25], [1600, 0]], target: 400,
    levelUp: 'Let the flight\'s destination tier stream its destination tiles from the start of the tween (they are known: flyTarget), not when the camera enters the band.',
    command: 'npm run eval -- --only=tiling',
  },
  {
    id: 'tiling.flight_overfetch_ratio', category: 'tiling', kind: 'measured', group: 'tiling', noise: 'deterministic',
    title: 'Tiles requested during those flights ÷ tiles their destinations need', unit: '×', format: ratio(2),
    direction: 'lower', anchors: [[1, 100], [1.5, 75], [3, 25], [5, 0]], target: 1.5,
    levelUp: 'During a flight request only the destination view\'s tiles, not each intermediate cull key\'s.',
    command: 'npm run eval -- --only=tiling',
  },
  {
    id: 'tiling.nudge_uncovered_frames', category: 'tiling', kind: 'measured', group: 'tiling', noise: 'deterministic',
    title: 'Frames a +/− zoom nudge leaves the tier on screen not covering the camera (Σ over in, out and into r8 at Tokyo, Delhi, São Paulo, Cairo)', unit: 'frames', format: num,
    direction: 'lower', anchors: [[0, 100], [1, 0]], target: 0,
    levelUp: 'Hold at zero: a stream that serves the tier on screen any key but the camera\'s publishes a smaller settled set at once, and the tier drops to the one below (docs/architecture.md §3b).',
    command: 'npm run eval -- --only=tiling',
  },
  {
    id: 'tiling.whole_tier_retry', category: 'tiling', kind: 'measured', group: 'tiling', noise: 'deterministic',
    title: 'A failed whole tier (r5 / mid) is requested again', unit: 'yes/no', format: yesNo('yes', 'no'),
    direction: 'higher', anchors: [[0, 0], [1, 100]], target: 1,
    levelUp: 'Hold at yes: the probe drives the app\'s WholeTierLoader (src/data/wholeTiers.ts) on a fake clock — a tier that fails once is re-requested at the backoff and loads, a dead one costs one burst per cool-down with one error per burst, and under a continuous pan at most one burst per move gap (src/data/retryPolicy.ts).',
    command: 'npm run eval -- --only=tiling',
  },
  {
    id: 'tiling.perceived_streaming', category: 'tiling', kind: 'judged',
    title: 'Tiles arrive without visible holes or popping in a real browser', unit: 'score', target: 80,
    levelUp: 'Grade a real-browser session: search flights, long pans at r7/r8, a throttled network.',
  },

  // ---------------------------------------------------------------- data
  {
    id: 'data.verify_failures', category: 'data', kind: 'measured', group: 'verifyData', noise: 'deterministic',
    title: '`verify:data` failures (Σ-pop, counts, CRS, roll-ups, sizes)', unit: 'failures', format: num,
    direction: 'lower', anchors: [[0, 100], [1, 0]], target: 0,
    levelUp: 'Hold at zero; any failure is a P0 (CLAUDE.md invariants).',
    command: 'npm run eval -- --only=data --full',
  },
  {
    id: 'data.centroid_off_edge', category: 'data', kind: 'measured', group: 'data', noise: 'deterministic',
    title: 'Cells whose stored lng/lat is more than one cell edge from h3-js cellToLatLng (all tiers)', unit: 'cells', format: num,
    direction: 'lower', anchors: [[0, 100], [10, 70], [100, 0]], target: 0,
    levelUp: 'Derive each cell\'s stored centroid from its H3 index in the pipeline instead of from the reprojected source geometry (the off cells sit on the antimeridian).',
    command: 'npm run eval -- --only=data',
  },
  {
    id: 'data.legend_domain_ratio', category: 'data', kind: 'measured', group: 'data', noise: 'deterministic',
    title: 'Legend domain max ÷ the densest r8 cell by true area', unit: '×', format: ratio(3),
    direction: 'lower', anchors: [[1, 100], [1.05, 90], [1.5, 0]], target: 1.05,
    levelUp: 'Publish the true-area density maximum in the manifest (pipeline: population / h3_cell_area) and derive the domain from it.',
    command: 'npm run eval -- --only=data',
  },
  {
    id: 'data.tooltip_area_ratio', category: 'data', kind: 'measured', group: 'data', noise: 'deterministic',
    title: 'Worst tooltip density factor (the area the tooltip divides by ÷ true area, folded to ≤ 1) over the whole tiers', unit: '×', format: ratio(3),
    direction: 'higher', anchors: [[0.5, 0], [0.8, 50], [0.95, 90], [1, 100]], target: 0.95,
    levelUp: 'Show the hovered cell\'s density over its true area (one h3-js cellArea call at hover time).',
    command: 'npm run eval -- --only=data',
  },
  {
    id: 'data.wpp_max_delta_pct', category: 'data', kind: 'measured', group: 'data', noise: 'deterministic',
    title: 'Max |Δ| of ten island / country box sums on r6 against UN WPP 2022 (mid-2023)', unit: '%', format: pct,
    direction: 'lower', anchors: [[0, 100], [1, 80], [5, 0]], target: 1,
    levelUp: 'Find the cause of the worst place\'s gap (box edge or source); if the source, record it in docs/data.md.',
    command: 'npm run eval -- --only=data',
  },
  {
    id: 'data.freshness', external: true, category: 'data', kind: 'measured', group: 'data', noise: 'deterministic',
    title: 'The shipped Kontur release is the newest (`check:freshness`)', unit: 'current', format: yesNo('current', 'newer exists'),
    direction: 'higher', anchors: [[0, 0], [1, 100]], target: 1,
    levelUp: 'When a newer release appears, re-run the pipeline on it (npm run data:tiles && npm run data).',
    command: 'npm run check:freshness',
  },

  // ---------------------------------------------------------------- carto
  {
    id: 'carto.disclosures', category: 'carto', kind: 'measured', group: 'ui', noise: 'deterministic',
    title: 'Disclosures in the built app: OpenStreetMap credit, modelled-estimate statement, CC-BY', unit: 'of 3', format: (v) => `${v} of 3`,
    direction: 'higher', anchors: [[0, 0], [3, 100]], target: 3,
    levelUp: 'Credit OpenStreetMap / Nominatim beside the search results and say in the info panel that the counts are modelled estimates, not a census.',
    command: 'npm run eval -- --only=carto',
  },
  {
    id: 'carto.capture_nonblank', external: true, category: 'carto', kind: 'measured', group: 'ui', noise: 'deterministic',
    title: 'Render-gate captures that are not blank (last scripts/qa/out/render-qa.json)', unit: 'share', format: ratio(2),
    direction: 'higher', anchors: [[0.5, 0], [1, 100]], target: 1,
    levelUp: 'Run `npm run qa:render` before `npm run eval -- --update` so the pixels are graded.',
    command: 'npm run qa:render && npm run eval -- --only=carto',
  },
  {
    id: 'carto.design', category: 'carto', kind: 'judged',
    title: 'Cartographic design: hierarchy (data > labels > basemap), ramp, legend legibility', unit: 'score', target: 80,
    levelUp: 'Grade against the owner\'s brief ("a cartographic benchmark") with screenshots at each tier.',
  },

  // ---------------------------------------------------------------- ux
  {
    id: 'ux.hud_min_contrast', category: 'ux', kind: 'measured', group: 'ui', noise: 'deterministic',
    title: 'Lowest WCAG contrast of a HUD text colour on its surface, over the ramp\'s brightest colour', unit: ':1', format: (v) => `${v.toFixed(2)}:1`,
    direction: 'higher', anchors: [[1, 0], [3, 30], [4.5, 70], [7, 100]], target: 4.5,
    levelUp: 'Give every HUD text a surface dark enough for ≥ 4.5:1 over the brightest data (a denser panel; a scrim under the credit line), starting with the faintest pair in the detail.',
    command: 'npm run eval -- --only=ux',
  },
  {
    id: 'ux.hud_pairs_below_aa', category: 'ux', kind: 'measured', group: 'ui', noise: 'deterministic',
    title: 'HUD text / surface pairs below WCAG AA (4.5:1) over the ramp\'s brightest colour', unit: 'pairs', format: num,
    direction: 'lower', anchors: [[0, 100], [5, 60], [50, 0]], target: 0,
    levelUp: 'Fix each pair the detail lists.',
    command: 'npm run eval -- --only=ux',
  },
  {
    id: 'ux.render_gate_errors', external: true, category: 'ux', kind: 'measured', group: 'ui', noise: 'deterministic',
    title: 'Console + page errors in the last render-gate report', unit: 'errors', format: num,
    direction: 'lower', anchors: [[0, 100], [1, 0]], target: 0,
    levelUp: 'Run `npm run qa:render` before `npm run eval -- --update` so this is graded; hold at zero.',
    command: 'npm run qa:render && npm run eval -- --only=ux',
  },
  {
    id: 'ux.interaction', category: 'ux', kind: 'judged',
    title: 'Interaction quality: search, controls, keyboard, touch, first-run cue', unit: 'score', target: 80,
    levelUp: 'Grade a real-browser session on desktop and a phone.',
  },
  {
    id: 'ux.accessibility', category: 'ux', kind: 'judged',
    title: 'Accessibility beyond contrast: focus order, labels, reduced motion, screen reader', unit: 'score', target: 80,
    levelUp: 'Grade with a keyboard-only and a screen-reader pass.',
  },

  // ---------------------------------------------------------------- globe
  {
    id: 'globe.terrain_realism', category: 'globe', kind: 'judged',
    title: 'The globe reads as real terrain (an abstract DEM / DTM), not a smooth ball', unit: 'score', target: 70,
    levelUp: 'Owner ruling 2026-11-30 (knowledge/INBOX.md): give the surface relief that reads like a DEM.',
  },
  {
    id: 'globe.surface_material', category: 'globe', kind: 'judged',
    title: 'Surface and column material: matte, not shiny', unit: 'score', target: 70,
    levelUp: 'Owner ruling 2026-11-30: "Now it\'s like shiny" — tone down the specular response.',
  },
  {
    id: 'globe.atmosphere_space', category: 'globe', kind: 'judged',
    title: 'Atmosphere, limb and starfield read as a planet in space', unit: 'score', target: 70,
    levelUp: 'Grade with screenshots at the hero, a continental view and a limb view.',
  },

  // ---------------------------------------------------------------- delivery
  {
    id: 'delivery.entry_gzip_kb', category: 'delivery', kind: 'measured', group: 'delivery', noise: 'deterministic',
    title: 'Entry chunk, gzip', unit: 'kB', format: kb,
    direction: 'lower', anchors: [[50, 100], [70, 80], [100, 40], [150, 0]], target: 70,
    levelUp: 'Back to VISION.md\'s ~70 kB: move what the first paint does not need behind the Globe import.',
    command: 'npm run eval -- --only=delivery',
  },
  {
    id: 'delivery.globe_gzip_kb', category: 'delivery', kind: 'measured', group: 'delivery', noise: 'deterministic',
    title: 'Globe chunk (deck.gl + h3-js + the render path), gzip', unit: 'kB', format: kb,
    direction: 'lower', anchors: [[150, 100], [250, 70], [400, 0]], target: 250,
    levelUp: 'Find what the Globe chunk carries that the hero does not need (a bundle analysis) and split it behind a later import.',
    command: 'npm run eval -- --only=delivery',
  },
  {
    id: 'delivery.overview_mb', category: 'delivery', kind: 'measured', group: 'delivery', noise: 'deterministic',
    title: 'Overview tier file (the hero\'s data)', unit: 'MB', format: mb,
    direction: 'lower', anchors: [[0.5, 100], [1, 80], [3, 0]], target: 1,
    levelUp: 'Find what the overview file spends its bytes on (column sizes in its Parquet metadata) and cut the largest.',
    command: 'npm run eval -- --only=delivery',
  },
  {
    id: 'delivery.hero_total_mb', category: 'delivery', kind: 'measured', group: 'delivery', noise: 'deterministic',
    title: 'Bytes before the hero view is complete (gzip estimate, first visit)', unit: 'MB', format: mb,
    direction: 'lower', anchors: [[1, 100], [2, 70], [5, 0]], target: 1.5,
    levelUp: 'Shrink the two largest items in the detail — the Globe chunk and the overview tier.',
    command: 'npm run eval -- --only=delivery',
  },

  // ---------------------------------------------------------------- factory
  {
    id: 'factory.unit_tests', category: 'factory', kind: 'measured', group: 'suite', noise: 'deterministic',
    title: 'Passing unit tests', unit: 'tests', format: num,
    direction: 'higher', anchors: [[0, 0], [400, 80], [600, 100]], target: 400,
    levelUp: 'Every behaviour a Node test can hold, held by one — extract the decisions still inside hooks (useGlobeData\'s retry, Globe.tsx\'s tween).',
    command: 'npm test',
  },
  {
    id: 'factory.unit_seconds', category: 'factory', kind: 'measured', group: 'suite', noise: 'noisy', tolerance: 1,
    title: 'Unit suite wall-clock', unit: 's', format: (v) => `${v.toFixed(1)} s`,
    direction: 'lower', anchors: [[10, 100], [20, 80], [60, 0]], target: 20,
    levelUp: 'Trim the slow sweeps (specs/TODO.md Backlog: monotonicity sweep, area-model test).',
    command: 'npm run eval -- --only=factory',
  },
  {
    id: 'factory.queue_lint', category: 'factory', kind: 'measured', group: 'factoryStatic', noise: 'deterministic',
    title: '`npm run queue -- lint` problems', unit: 'problems', format: num,
    direction: 'lower', anchors: [[0, 100], [1, 0]], target: 0,
    levelUp: 'Hold at zero.',
    command: 'npm run queue -- lint',
  },
  {
    id: 'factory.inbox_waiting', external: true, category: 'factory', kind: 'measured', group: 'factoryStatic', noise: 'deterministic',
    title: 'Entries waiting in knowledge/INBOX.md', unit: 'entries', format: num,
    direction: 'lower', anchors: [[0, 100], [10, 60], [40, 0]], target: 10,
    levelUp: 'Run a curation pass (knowledge/README.md, "How it is kept").',
    command: 'npm run eval -- --only=factory',
  },
  {
    id: 'factory.real_machine_backlog', external: true, category: 'factory', kind: 'measured', group: 'factoryStatic', noise: 'deterministic',
    title: 'Backlog items marked "to look at on a real machine"', unit: 'items', format: num,
    direction: 'lower', anchors: [[0, 100], [5, 50], [10, 0]], target: 0,
    levelUp: 'The owner looks at them on a real machine and rules (knowledge/verification-limits.md).',
    command: 'npm run eval -- --only=factory',
  },
]

/** Problems with the registry itself (empty when it is consistent). Checked by the tests and at start-up. */
export function registryProblems(categories = CATEGORIES, params = PARAMS, anchorProblems) {
  const problems = []
  const cats = new Set(categories.map((c) => c.id))
  const ids = new Set()
  for (const p of params) {
    if (ids.has(p.id)) problems.push(`${p.id}: duplicate id`)
    ids.add(p.id)
    if (!cats.has(p.category)) problems.push(`${p.id}: unknown category ${p.category}`)
    if (!p.id.startsWith(`${p.category}.`)) problems.push(`${p.id}: id must start with its category`)
    for (const k of ['title', 'unit', 'levelUp']) if (!p[k]) problems.push(`${p.id}: missing ${k}`)
    if (!Number.isFinite(p.target)) problems.push(`${p.id}: target must be a number`)
    if (p.kind === 'measured') {
      for (const k of ['group', 'command', 'format']) if (!p[k]) problems.push(`${p.id}: missing ${k}`)
      for (const msg of anchorProblems(p.anchors, p.direction)) problems.push(`${p.id}: ${msg}`)
      if (p.noise !== 'deterministic' && p.noise !== 'noisy') problems.push(`${p.id}: noise must be deterministic or noisy`)
      if (p.noise === 'noisy' && !(p.tolerance > 0)) problems.push(`${p.id}: a noisy parameter needs a tolerance > 0`)
    } else if (p.kind !== 'judged') problems.push(`${p.id}: kind must be measured or judged`)
  }
  for (const c of categories) {
    const mine = params.filter((p) => p.category === c.id)
    if (!mine.length) problems.push(`${c.id}: no parameters`)
    const measured = mine.filter((p) => p.kind === 'measured')
    if (measured.length && measured.every((p) => p.noise === 'noisy')) problems.push(`${c.id}: a noisy parameter may not be a category's only measure`)
  }
  return problems
}
