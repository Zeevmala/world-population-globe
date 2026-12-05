# knowledge/INBOX — flags waiting to be curated

Append-only during a tick. The orchestrator copies each `KNOWLEDGE:` entry from the
maker's report and the checker's verdict here verbatim, and the owner's rulings in their
own words (`.claude/commands/factory.md`, step 7 and "The owner's rulings"). Nothing here
is a rule yet: an entry becomes one only when a curation pass moves it into a note, with
its evidence re-checked ([README.md](README.md)). A curated entry is deleted from this
file in the commit that adds it to the note.

```
### <YYYY-MM-DD> · tick <n> · <item title>
- [missing|wrong|stale] (maker|checker) <topic> — <what misled the agent, or what it had
  to find out> — evidence: <command, file and heading, commit or URL>
  suggest: <the correction, if the agent had one>
- [owner] <YYYY-MM-DD> "<the ruling, in the owner's words>" — context: <what it was about>
```

## Waiting

The curation pass of 2026-12-04 moved every other entry into a note (index:
[README.md](README.md)); the owner's rulings are in [owner-rulings.md](owner-rulings.md),
retired entries are listed in [superseded.md](superseded.md), and the full text of every
removed entry is in `git log -p -- knowledge/INBOX.md`. Each entry below stayed, with the
reason under it.

### 2026-11-24 · seeded from the records of ticks 1–14 (not raised by an agent at the time)

- [missing] (checker) the checker cannot see the orchestrator's headless runs — in tick 8
  the only reason for a FAIL was that three headless checks the item required had been run
  by the orchestrator, and the reviewer is handed the item text only —
  evidence: `specs/TODO.md`, Done note "Re-band on on-screen cell size" ("returned FAIL for
  one reason only"); `.claude/commands/factory.md`, "One tick" step 4
  suggest: hand the checker the gate's summary block and the output of any headless script
  the item names, as evidence only — not the maker's report. This changes the loop contract,
  so it is an owner decision, not a curation edit.
  *(Left by the 2026-12-04 curation pass: Its suggestion changes the loop contract (.claude/commands/factory.md) — README: that is an OWNER DECISION line in the Backlog, which this pass may not write; the fact itself is already the entry "It is handed the item text only…" in verification-limits.md.)*

### 2026-11-24 · curation pass · `knowledge/verification-limits.md` · second review

- [wrong] (checker) render gate / failed requests — Chromium's own "Failed to load
  resource: net::ERR_FAILED" (and HTTP 4xx/5xx) reaches Playwright's `page.on('console')`
  as type `error` for main-thread fetches, not for Worker fetches, so `render_qa.mjs` fails
  on any failed main-thread request. The previous curation pass treated the opposite as
  established — evidence: scratch probe with the repo's playwright-core and
  `findChromium()`; `render_qa.mjs` `page.on('console')`; `useTileStreaming.ts` `streamFor`
  `console.error`
  suggest: "A failed request from a Worker (tile and tier decode) is only a warning; a
  failed main-thread request (manifest, tile index, a lazy chunk, an inline-fallback
  decode) fails the gate through Chromium's own console error."
  *(Orchestrator's note: the first review said the reverse, from reading the
  `requestfailed` handler alone. The entry was withdrawn from the note. It should return
  only with a committed probe as its `check:` — one that aborts a main-thread request and
  a Worker request in a gate run and asserts which turns it red.)*
  *(Left by the 2026-12-04 curation pass: Awaits a committed probe as its check: (orchestrator's note on the entry); two reviews disagreed — not verifiable by reading.)*
- [missing] (orchestrator) what a scheduled run's "succeeded" status means — recollection
  of this session, not a record: the factory schedule fired on 2026-09-02, the runs that
  finished were recorded as succeeded, and none left a branch or a pull request. A draft
  entry was withdrawn because nothing in the repository recorded it before this change, and
  details of the recollection do not match what the repository does record (commit
  `eb353753` documents the schedule as running since 2026-08-30) — evidence:
  `PROJECT_STATE.md`, Sprint 8 "What the review found" (the outcome only: nothing landed
  after 2026-09-02)
  suggest: when a schedule is next registered, fire it once by hand, record the run's
  status next to `git ls-remote --heads origin <branch>`, and write the entry from that.
  *(Left by the 2026-12-04 curation pass: A recollection nothing in the repository records; the entry itself says the draft was withdrawn for that reason.)*

### 2026-11-30 · tick 16 · Factory eval scorecard — `npm run eval`

- [owner] 2026-11-30 open — the loop contract's "a second FAIL → BLOCKED, stop". In tick 16
  the orchestrator sent a single narrow finding back a second time instead of blocking
  (`specs/TODO.md`, Done note of tick 16). Not ruled on: should the contract allow a
  third pass when every other criterion is met and the remaining finding is one defect
  with a stated fix, or should it have stopped?
  *(Left by the 2026-12-04 curation pass: Open question to the owner, not ruled: .claude/commands/factory.md still says a second FAIL → BLOCKED; tick 16 Done note records the deviation.)*

### 2026-12-01 · tick 21 · Stream a flight's destination from take-off

- [wrong] (checker 2) `docs/architecture.md` §3b, the new "Serving any key other than the
  camera's…" paragraph — with uncached destination tiles the old `settled` set is kept
  while loading, so the departure tier drops when the camera pans off it, not at take-off,
  and the fallback is the whole tier (mid), since r7 does not stream in flight —
  evidence: `useTileStreaming.ts` `serve`, the `put({...prev, status:'loading'})` branch;
  checker 2's scratch `probe.mjs` / `probe2.mjs`
  suggest: "during a search flight the tier on screen stops streaming; once the camera pans
  off its tiles the nearest loaded whole tier draws until the destination's merge covers
  the camera".
  *(Left by the 2026-12-04 curation pass: Not re-verified: `serve` has changed since (loadingTileSet, the take-off tier of tick 36); whether the §3b paragraph is still wrong needs a new probe, not a reading.)*

### 2026-12-04 · tick 33 · sharper relief at city zoom

- [missing] The permission classifier refuses makers `npm run gate -- --skip-render`; a
  maker runs eslint / vitest / tsc / vite build one by one and the orchestrator runs the gate.
  *(Left by the 2026-12-04 curation pass: Harness permission behaviour: this pass may not run the gate to probe it, and the maker prompt (.claude/agents/factory-implementer.md) tells makers to run that command — the two disagree; needs the orchestrator's observation.)*

### 2026-12-04 · tick 38 · keyboard route to a cell's value

- [missing] Whole-tier H3 columns are not sorted (overview, mid unsorted; tiles in load
  order): a lookup by H3 is a linear scan, 10–17 ms for a full miss on mid in Node.
  *(Left by the 2026-12-04 curation pass: Found wrong at HEAD: overview and mid are strictly descending by H3 index and r5 strictly ascending (probe 2026-12-04, hyparquet over the committed files); the r8 tiles are descending except 269 with two runs. The lookup-cost figure is unverified.)*

### 2026-12-03 · tick 30 · Move-triggered retry gap; zoom stops auto-rotate

- [missing] deck.gl controller interaction flags: wheel → `isZooming` (+ `isPanning`),
  drag → `isDragging`, pinch → `isDragging + isZooming`, inertia → `isPanning` alone
  (`@deck.gl/core` `controller.js` `_onWheel`, `_onPinchStart`, `_onPanEnd`).
  check: `src/lib/autoRotate.test.ts`.
  *(Withdrawn to the inbox by the 2026-12-04 curation pass: curated twice and found false twice by two checkers. Read from `node_modules/@deck.gl/core/dist/controllers/controller.js`: wheel `isZooming` + `isPanning`; `_onPanStart` / `_onPinchStart` `isDragging` alone; pan `isDragging` + `isPanning`; `_onPinch` `isDragging` + `isPanning` / `isZooming` (= `touchZoom`); drag inertia `isPanning` alone, PINCH inertia (`_onPinchEnd`) `isPanning` + `isZooming`; `globe-controller.js` forces `dragRotate` / `touchRotate` off, so no `isRotating` on the globe. Needs a committed probe or a quoted handler, not a third paraphrase.)*

### 2026-12-04 · tick 40 · Curate the knowledge inbox

- [missing] A curator paraphrasing a library handler got it wrong twice in a row (the
  entry above); 61 of 63 spot-checked entries were right. An entry about a third-party
  handler quotes the handler or names a probe.
- [missing] The item's Accept (b) said a wrong entry "is withdrawn to the inbox"; the loop
  contract's "second FAIL → BLOCKED" stashed the whole 172-entry pass for one entry
  (commit 7f80a3ca). The owner unblocked it on 2026-12-05. For a curation pass the two
  rules disagree on what a FAIL means.
- [owner] 2026-12-05 "Okay. So insert what's not shipped yet." — context: the reply to
  the BLOCKED report on this item; taken as the go-ahead to unblock and land it.
- [missing] r7 tiles are mostly ascending by H3 (checker probe 2026-12-04); a binary
  search works per whole tier, but merged tile sets are in load order.
