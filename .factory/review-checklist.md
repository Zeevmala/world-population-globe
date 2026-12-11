# Review checklist (world-population-globe)

A violation of any item is a blocking finding, except an item that starts with `(observe)`: the reviewer reports those without blocking, and you remove the mark once the weekly digest shows the item is right when it fires.

## Data
- Every LOD tier still sums to about 8.03 billion people, and `npm run verify:data` passes against the committed files.
- `public/data/**` and `public/basemap/*.jpg` are pipeline output. A change to them comes from a change in `pipeline/` or `scripts/texture/`, never a hand edit.
- Every committed file is under 100 MB.
- Kontur source geometry is EPSG:3857 and client centroids are EPSG:4326 with `always_xy`. Any other CRS or axis order is converted at a named boundary.
- The pipeline stays vectorised DuckDB SQL. No Python row loops.
- Parquet over HTTP is fetched whole, never with range reads.

## Rendering
- Height and colour both use `log1p` then Inferno over people per km², from the one shared density domain in `lib/density.ts`. No raw per-cell population, no linear scale on skewed data, no rainbow ramp.
- Column height is continuous in zoom (`lib/scales.ts`). A tier switch changes mesh resolution, never column scale.
- The mid, r7 and r8 render path stays viewport-culled and capped at 120k cells per frame, with typed arrays and non-iterable `{length}` accessors. No per-cell JS objects.
- GlobeView: no `FlyToInterpolator` and no `around`-anchored zoom.
- No basemap pixel is brighter than the Inferno ramp's midpoint, and the basemap is fetched only when its toggle is on.

## Code
- Logic that Node can check ships with a `*.test.ts` beside it; the decision lives in a pure function, not in a hook or worker.
- (observe) Property tests: new or changed code that computes on H3 cells, coordinates or densities has a fast-check test for each invariant it is meant to hold, with a fixed seed.
- The Kontur CC-BY attribution stays in the UI footer.
- No API keys and no backend: the site stays a static GitHub Pages deploy.
- A new dependency is justified in the commit message and does not duplicate one already installed.
