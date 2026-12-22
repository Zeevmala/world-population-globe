#!/usr/bin/env bash
# Evals: what "works" means for this project, measured, so the project manager can gate a release
# on numbers instead of impressions. The factory runs the default branch's copy of this file daily
# (pm.yml) on a read-only runner; unattended build runs cannot edit it, so the loop never grades
# itself. Every line records one check into $EVALS_OUT; see the factory's evals/README.md.
#
# Run it yourself:  FACTORY_EVALS=../factory/evals bash .factory/evals.sh && node ../factory/evals/bin/evals-report.mjs
#
# Check ids start with a department: dev, qa, data, geo, design, site, pm.
# --kind regression (default) must keep passing; --kind capability is a target you are climbing.
# Everything here is offline: no network, no secrets. Not here: qa:render and qa:basemap (they need
# the repo's own headless Chromium setup; ci.yml runs the render gate), check:freshness and
# verify:live (network).
set -uo pipefail
E="${FACTORY_EVALS:-../factory/evals}/bin"
EVALS_OUT="$(realpath -m "${EVALS_OUT:-.factory-run/evals.json}")"
export EVALS_OUT
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR=.   # monorepo: the folder that holds package.json, e.g. apps/web
rm -f "$EVALS_OUT"
cd "$APP_DIR" || { echo "evals: no folder $APP_DIR" >&2; exit 0; }
export CI=true

# Build once (tsc -b && vite build); the size budget and the page check read the output.
node "$E/run-check.mjs" --id dev.build -- npm run build
node "$E/run-check.mjs" --id dev.lint -- npm run lint

# The project's own regression suites.
# Unit tests: LOD + cull, tier selection and the 120 k cap bound, density, scales, tiles, H3 column, deep-links.
node "$E/run-check.mjs" --id qa.unit-tests -- npm test
# specs/TODO.md is the factory's work queue; a malformed queue halts or misleads it.
node "$E/run-check.mjs" --id qa.queue-lint -- npm run queue -- lint
# The tier thresholds' guarantee: no re-cull window at a tier's threshold holds more than 120,000
# real H3 cells (h3-js count at the 12 pentagons, where cells are smallest).
node "$E/run-check.mjs" --id qa.cull-window-cap -- node scripts/bench/h3_window_count.mjs --quick

# The project's own scorecard (scripts/eval, `npm run eval`, arriving with PR #4): exit 1 when a
# deterministic parameter scores lower than the committed evals/scorecard.json. Offline, ~4.5 min.
# Inactive until that script is on the default branch.
if [ -f scripts/eval/eval.mjs ] && [ -f evals/scorecard.json ]; then
  node "$E/run-check.mjs" --id qa.scorecard -- npm run eval -- --offline --check
fi

# Tier totals: every tier sums to 8,031,924,025 (r4) / 8,031,924,024 (r5-r8), exact cell and tile
# counts, H3 parent roll-ups, CRS bounds and the 100 MB per-file Pages limit, over all committed tiles.
node "$E/run-check.mjs" --id data.tier-totals -- npm run verify:data

# Provenance of the population data: the manifest the app reads carries source, release date,
# licence and attribution, docs/data.md names the source and licence, and a rebuild command exists.
missing="$(node -e '
  const fs = require("fs");
  const m = JSON.parse(fs.readFileSync("public/data/manifest.json", "utf8"));
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  const doc = fs.readFileSync("docs/data.md", "utf8");
  const miss = ["source", "dataDate", "license", "attribution", "generatedAt"].filter((k) => !m[k]);
  if (m.license && !doc.includes(m.license)) miss.push("licence in docs/data.md");
  if (!doc.includes("Kontur")) miss.push("source in docs/data.md");
  if (!pkg.scripts?.data || !pkg.scripts?.["data:tiles"]) miss.push("npm run data / data:tiles");
  console.log(miss.join(", "));
')"
release="$(node -p 'require("./public/data/manifest.json").dataDate')"
if [ -z "$missing" ]; then
  node "$E/record.mjs" --id data.provenance-population --status pass --value 0 --threshold "0 missing" \
    --evidence "manifest.json: Kontur Population $release, CC-BY 4.0, attribution, generatedAt; docs/data.md; npm run data + data:tiles"
else
  node "$E/record.mjs" --id data.provenance-population --status fail --value "$(awk -F', ' '{print NF}' <<<"$missing")" \
    --threshold "0 missing" --evidence "missing: $missing"
fi

# Provenance of the two non-population layers the app ships: public/data/land.geojson (the land
# outline) and public/basemap/*.jpg (the night-lights texture). Each needs its source, licence,
# a version or date, and a rebuild command written down. A target: the land outline has no
# version and no script that rebuilds it yet.
gaps=()
grep -q "Natural Earth" README.md docs/data.md || gaps+=("land: source")
grep -qi "public domain" README.md || gaps+=("land: licence")
grep -Eq "Natural Earth[^.]*(v[0-9]|[0-9]{4})" README.md docs/*.md || gaps+=("land: version or date")
grep -rlq "land\.geojson" pipeline scripts --include='*.py' --include='*.mjs' --exclude-dir=qa || gaps+=("land: rebuild script")
grep -q "Black Marble" docs/architecture.md || gaps+=("basemap: source")
grep -qi "public domain" docs/architecture.md || gaps+=("basemap: licence")
grep -Eq "Black Marble[^.]*[0-9]{4}" docs/architecture.md || gaps+=("basemap: date")
[ -f scripts/texture/encode_black_marble.py ] || gaps+=("basemap: rebuild script")
if [ "${#gaps[@]}" -eq 0 ]; then
  node "$E/record.mjs" --id data.provenance-basemaps --kind capability --status pass --value 0 --threshold "0 gaps" \
    --evidence "land.geojson: Natural Earth, public domain, versioned, rebuild script; basemap: NASA Black Marble, public domain, dated, encode_black_marble.py"
else
  node "$E/record.mjs" --id data.provenance-basemaps --kind capability --status fail --value "${#gaps[@]}" --threshold "0 gaps" \
    --evidence "gaps: $(IFS=';'; echo "${gaps[*]}")"
fi

# Geometry of the land outline the globe draws (Natural Earth 110 m, CRS84): whole world.
node "$E/geo-check.mjs" --id geo.land --file public/data/land.geojson --bbox -180,-90,180,90 --min-features 100

# Every population cell's stored lng/lat sits at its own H3 cell, in every tier (44 M cells). The
# client culls on lng/lat but draws the hexagon from the H3 index, so a wrong centroid drops a cell
# from view. Catches a lat/lon swap, EPSG:3857 metres leaking through and antimeridian averaging.
cells="$(node "$HERE/evals-centroids.mjs" public/data)"
read -r rows off swapped invalid tiers examples < <(node -e '
  const r = JSON.parse(process.argv[1]);
  const s = (x) => x.replace(/ /g, "_");
  console.log(r.rows, r.off, r.swapped, r.invalid, s(r.tiers.join(";")), s(r.examples.join(";") || "none"));
' "$cells")
bad=$((off + invalid))
node "$E/record.mjs" --id geo.cell-centroids --status "$([ "$bad" -eq 0 ] && echo pass || echo fail)" --value "$bad" \
  --threshold "0 cells farther than 1.5 cell widths from their H3 center" \
  --evidence "$rows cells; off/total by tier: ${tiers//_/ }; swapped lat/lon: $swapped; invalid H3: $invalid; e.g. ${examples//_/ }"

# What a visitor downloads before the globe draws (app JS + CSS, gzip). Measured 2026-12-13 at
# 371.3 kB; the budget is that plus ~20 %. Lower it as you trim.
[ -d dist ] && node "$E/budget-check.mjs" --id site.bundle-budget --dir dist --ext .js,.css --max-kb 450

# The whole built site against GitHub Pages' 1 GB published-site limit (public/data is most of it).
if [ -d dist ]; then
  mb=$(( $(du -sb dist | cut -f1) / 1000000 ))
  node "$E/record.mjs" --id site.pages-size --status "$([ "$mb" -lt 1000 ] && echo pass || echo fail)" --value "$mb" \
    --threshold "< 1000 MB" --evidence "dist/ is $mb MB ($(find dist -type f | wc -l) files)"
fi

# The page draws at phone and desktop size, with no console errors and no serious accessibility violation.
# vite.config.ts builds with base /world-population-globe/ (the GitHub Pages subpath); the deck.gl
# globe is the page's one <canvas>.
# If the tool stops before it records (e.g. no browser binary for Playwright), record skip, which the
# release gate reads as unknown, rather than leave the Design checks out of the file.
if [ -d dist ] && ! node "$E/page-check.mjs" --dir dist --base /world-population-globe/ --prefix design.home --wait-for canvas; then
  for n in console-clean a11y map-visible; do
    node "$E/record.mjs" --id "design.home.$n" --status skip --evidence "page-check.mjs stopped before recording (see the run log)"
  done
fi

# The owner's scenarios: the app driven with a fixed seed, clock and position (factory evals/DRIVE.md).
# The same build and base as the page check above; Nominatim is answered from .factory/scenarios/fixtures.
[ -d dist ] && [ -d .factory/scenarios ] && node "$E/drive.mjs" --dir dist --base /world-population-globe/ --scenarios .factory/scenarios --repeat 2

exit 0
