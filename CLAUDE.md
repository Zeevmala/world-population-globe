# CLAUDE.md — operating rules (read every run)

3D world-population globe: deck.gl `_GlobeView` + extruded H3 hexagon columns (a `PolygonLayer`
fed from a boundary cache — `src/layers/populationLayer.ts`) over Kontur
Population (H3, CC-BY 4.0), in-browser SNAPPY Parquet via hyparquet, static GitHub Pages deploy.

Anchor files: [VISION.md](VISION.md) north star · [docs/architecture.md](docs/architecture.md)
locked decisions · [specs/TODO.md](specs/TODO.md) work queue + loop contract ·
[PROMPT.md](PROMPT.md) per-tick iteration prompt · [PROJECT_STATE.md](PROJECT_STATE.md)
sprint history / PM log · [knowledge/](knowledge/README.md) what the work has taught, by
topic (read the notes its index lists before touching those paths). The factory: [`/factory`](.claude/commands/factory.md) orchestrates
a maker ([factory-implementer](.claude/agents/factory-implementer.md)) and a checker
([factory-reviewer](.claude/agents/factory-reviewer.md)) around `npm run gate`.

## Stack

React 19 + TypeScript (strict) + Vite + Tailwind v4 · deck.gl 9 · Zustand · hyparquet
(no wasm) · Python + DuckDB(spatial) pipeline · GitHub Pages (no backend, no API keys).

## Commands

| Command | Role |
|---|---|
| `npm run verify` | **The verifier** — `eslint .` → `vitest run` → `tsc -b && vite build`; exit 0 = green |
| `npm test` | Unit tests (vitest, plain Node, ~20 s) over the pure render logic — LOD + cull, tier selection + the cap bound, density, scales, tiles, H3 column, deep-links |
| `npm run gate` | **The factory gate** — path-scoped: queue lint + `verify` always; `qa:render --quick` if the browser loads what changed; `verify:data` if pipeline/data changed; every changed file < 100 MB |
| `npm run queue -- <status\|next\|lint>` | The one parser of `specs/TODO.md` (first unchecked item, blocked state, format) |
| `npm run check:freshness` | Is the shipped Kontur release still the newest? HEADs the source bucket for every later date, with the shipped release as a positive control (~25 s, needs the network, not part of the gate); exit 0 current · 1 newer · 2 inconclusive |
| `npm run verify:live [url]` | Post-deploy E2E — fetch + parse the deployed manifest/tiers/tile, Σ-pop check |
| `npm run verify:data` | Local data gate — every whole tier + all 2,409 r7 and 12,761 r8 tiles: Σ-pop, counts, CRS bounds, H3 parent roll-ups (tile ↔ parent, r5 ↔ r6, r7 ↔ r8), band contiguity, file sizes |
| `npm run qa:render` | Headless render QA — zoom sweep, frame timing, stall + console-error gate |
| `npm run qa:basemap` | Headless check of the night-lights basemap toggle (~10 min, not part of the gate) — georeference, luminance bound, lazy fetch, failed load, credits |
| `npm run dev` | Vite dev server (http://localhost:5173) |
| `npm run data` / `npm run data:tiles` | Regenerate r4/r6 Parquet + the derived r5 and r7 tiers / r8 tile pyramid (Python + DuckDB; `data:tiles` first — r7 is built from it) |

CI: `.github/workflows/ci.yml` (`verify` + `verify:data` + queue lint). Deploy: `deploy.yml`
(same gates before publishing → Pages → `verify-live` post-deploy gate with 5×15 s
CDN-propagation retries).

## Invariants (violations are P0)

- Every LOD tier sums to ≈ 8.03 B people (r4: 8,031,924,025; r5/r6/r7/r8: 8,031,924,024 —
  r5 / r7 are the exact H3-parent roll-ups of r6 / r8; the r4 difference is float32 rounding in the
  pipeline's `CAST(... AS FLOAT)`, not a data difference); every committed file < 100 MB
  (Pages limit). `npm run verify:data` asserts all of it against the committed files in ~60 s.
- `public/data/**` is pipeline output — never hand-edit; change `pipeline/`, re-run, re-assert.
- `public/basemap/*.jpg` (NASA Black Marble, opt-in night-lights toggle) is the output of
  `scripts/texture/encode_black_marble.py` — never hand-edit; no pixel may be brighter than
  the Inferno ramp's midpoint (data > basemap), and it is fetched only when the toggle is on.
- Kontur source geometry is EPSG:3857; client centroids are EPSG:4326 (`always_xy`).
  The H3 index itself is CRS-free and drives hexagon geometry client-side.
- Parquet over HTTP is fetched **whole**, never range reads — Pages/Fastly gzips `.parquet`
  and ranges apply to the compressed stream (postmortem 2026-06-08 in PROJECT_STATE.md).
- GlobeView quirks: no `FlyToInterpolator` (Web Mercator math), no `around`-anchored zoom —
  center-zoom + time-based rAF tweens only.
- Encoding: `log1p` → Inferno for **both** column height and color, over **people/km²**
  (never raw per-cell population — cell area changes 2,400× between r4 and r8, so
  per-tier population normalization made one place render differently on each side of a
  zoom threshold). One density domain, shared by every tier, derived from the manifest
  (`lib/density.ts`). No linear scaling on right-skewed data, no rainbow ramps.
- Column height is continuous in **zoom**, never stepped per tier (`lib/scales.ts`
  `maxColumnHeightM`) — a tier switch must change mesh resolution, never column scale.
- mid/r7/r8 render path stays viewport-culled + capped (120 k cells/frame); data stays columnar
  typed arrays + deck.gl non-iterable `{length}` accessors — no per-cell JS objects.
- Pipeline is vectorized DuckDB SQL — no Python row loops.

## Conventions

- Conventional commits; `main` auto-deploys; Kontur CC-BY attribution stays in the UI footer.
- Functional React components + hooks; Zustand for state; Tailwind utilities.
- Logic that Node can check ships with a `*.test.ts` beside it. Keep hooks and workers
  thin: the decision goes in a pure function, the test goes on the function.
- The render gate drives the Vite dev server, which reloads on file changes — never edit
  the tree while `npm run gate` / `npm run qa:render` is running, and never run two at once.
- A correction or a ruling the owner gives in a session goes into `knowledge/INBOX.md` at
  once, in their words, as an `[owner]` entry — it is otherwise lost when the session ends.
  Agents doing a queue item flag what was wrong or missing there; they never edit the notes.
- Progress is marked only in `specs/TODO.md` (`[x]` / `BLOCKED:`); sprint-level summaries
  go to `PROJECT_STATE.md`. The agent forgets — the repo doesn't.

## Factory adjustments for this repo

- `public/data/**` and `public/basemap/*.jpg` are committed pipeline output and stay in git. The factory block's rule against committing data files means raw source data and anything outside those paths.
- The factory's gate (`.factory/check.sh`) runs queue lint, `verify` and `verify:data`. `qa:render` needs headless Chromium and stays in `ci.yml`.

<!-- factory:start -->
## Factory

This repo is built by a design-gated factory. Humans approve designs and merge pull requests. Unattended runs build one ticket at a time and give it a first review.

- Approved designs live in `docs/designs/`, indexed by `docs/designs/SITEMAP.md`. A ticket implements one slice of one design and links it.
- EGM artifact directory: docs/designs/drafts
- The gate is `bash .factory/check.sh`.
- Ticket labels: `needs-triage`, `needs-info`, `ready-for-agent`, `agent-in-progress`, `in-review`, `ready-for-human`. Release labels: `pm-report`, `release-ready`, `release-blocked`.

### Brain
Shared context lives in the factory repository's `brain/` (unattended runs get a copy in `.factory-run/brain/`); this project's own is `docs/brain/`.
- Read `brain/FACTS.md`, `brain/PRINCIPLES.md`, `brain/STACK.md` and the playbook for your role before any task, and `docs/brain/DECISIONS.md` and `docs/brain/lessons/` before changing this project. Search the decisions and lessons for the ticket's key terms before you design anything. Unattended runs also get `.factory-run/decisions-current.md` (decisions in force) and `.factory-run/lessons-index.md` (one line per lesson), compiled from these files at the start of the run.
- Never overwrite a brain entry. Add a new dated entry that says what it replaces: `(replaces YYYY-MM-DD)`, plus that entry's opening words when the date has more than one. Replace a shared decision from this project only when the ticket asks for it.
- Always date: entries start with `YYYY-MM-DD`; new lesson files are named `docs/brain/lessons/YYYY-MM-DD-issue-N.md` and start with YAML frontmatter (`date`, `ticket`, `tags`).
- State facts about the owner or the project only if they are in `brain/FACTS.md` or provable from the code. Otherwise leave them out.

### Project manager and evals
- Every factory repo has a project manager (`docs/teams.md`). Once a day it updates the one issue labelled `pm-report`, "Road to production": the next milestone, the release gate from the factory's `brain/playbooks/pm.md` with evidence for each item, the critical path, what is stuck, and at most five questions for the owner. Answer a question in a comment there; the next run reads it. It may file up to three tickets labelled `proposal`; they wait for `ready-for-agent` like any other.
- `.factory/evals.sh` measures what "works" means here (geometry, data, build size, the page at phone and desktop size). Check ids start with a department: `pm`, `dev`, `qa`, `data`, `geo`, `design`, `site`. A `regression` check that fails blocks a release; a `capability` check is a target. When a bug is fixed, add the check that would have caught it. See the factory's `evals/README.md`.
- In a session, the `project-manager` agent in `.claude/agents/` gives the same view on demand.
- Before a design is approved, or a hard-to-reverse decision is made, run the `design-skeptic` agent on it. It appends a "Challenges" section to the design doc; each challenge is resolved there (changed, kept or checked) before approval, and a resolution that sets a rule goes into `docs/brain/DECISIONS.md`.
- Code whose bugs are about order (presence, sync, retries, reconnects, timers) is checked with a model-based test, a manual-clock scenario or a TLA+ spec, picked by the factory's `brain/playbooks/state-machines.md`.
- `.factory/scenarios/` holds scenarios that drive the app (see the factory's `evals/DRIVE.md`). A user-facing change is checked by using the app, not only by unit tests.

### Always
- Write the failing test before the code that makes it pass.
- Run the gate commands and report what they printed before saying anything passes.
- Use the terms in `GLOSSARY.md` for names. Keep changes inside the ticket.

### Ask first
In a session with a person, ask. In an unattended run, write the question to `.factory-run/BLOCKED.md` and stop.
- Adding or upgrading a dependency the design does not name.
- Changing a public interface, a database schema, or a data format.
- Anything the ticket and the design disagree about.

### Never
- Edit `.github/` or `.factory/` from an unattended run.
- Weaken or delete a test, lint rule or type check to get to green.
- Commit credentials, `.env` files, model weights or data files.
- Push to the default branch or merge a pull request.
<!-- factory:end -->
