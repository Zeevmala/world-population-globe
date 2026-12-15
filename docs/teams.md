# Teams

Who owns what in this repository. Department ids match the check prefixes in `.factory/evals.sh`
and the release gate in the factory's `brain/playbooks/pm.md`.

| Department | Id | Owns | Release gate items | Where it shows |
|---|---|---|---|---|
| **Project management** | `pm` | The milestone, the release gate, the critical path, the owner's questions | All; signs off release | "Road to production" issue (`pm-report`), `.claude/agents/project-manager.md`, `specs/TODO.md` |
| Development | `dev` | Code, build, tests | Gate, CI | `.factory/check.sh`, `npm run verify`, `.claude/agents/factory-implementer.md`, `dev.*` evals |
| QA | `qa` | Acceptance criteria, regression tests, the review checklist | Regression evals, review queue | `.factory/review-checklist.md`, `.claude/agents/factory-reviewer.md`, `ci.yml` render job (`npm run qa:render`), `qa.*` evals |
| Data | `data` | Kontur source, CC-BY licence and attribution, the `pipeline/` rebuild, freshness | Data provenance | `docs/data.md`, `public/data/manifest.json`, `npm run verify:data`, `npm run check:freshness`, `data.*` evals |
| Spatial | `geo` | CRS (EPSG:3857 source, EPSG:4326 centroids), H3 roll-ups, coordinate order, extents | Spatial | `geo.*` evals, `npm run verify:data` CRS bounds |
| Design | `design` | The globe and the interface: legibility, accessibility, phone and desktop layout | Design | `design.*` evals and screenshots, `docs/designs/` |
| Platform | `site` | GitHub Pages, HTTPS, headers, size budget, the 1 GB Pages and 100 MB file limits | Live | `.github/workflows/deploy.yml`, `npm run verify:live`, `site.*` evals |

The project manager does not build. It reads every department's evidence once a day, keeps the
"Road to production" issue current and asks the owner only what the owner alone can decide.
