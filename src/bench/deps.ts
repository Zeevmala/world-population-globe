/**
 * What the GPU benchmark's runner borrows from the render and data path, handed to it by
 * `Globe` rather than imported by it. A static import from the runner would make the bundler
 * split these modules out of the `Globe` chunk into a shared one (and the store's out of the
 * entry) (rolldown does not reuse a
 * chunk the dynamic importer already loaded), changing a normal load's chunks; passed in,
 * they stay where they are and the runner's chunk holds only the runner.
 */
import { BASE } from '../data/load'
import { decodeTable } from '../data/decodeClient'
import { mergeTiles, tileFiles } from '../data/tileStream'
import { shownBasemap } from '../lib/basemap'
import { cullForView, cullWindowCells } from '../lib/lod'
import { selectParents } from '../lib/tiles'
import { tierEntry, wantedTier } from '../lib/tierBands'
import { useGlobeStore } from '../store/useGlobeStore'

export const BENCH_DEPS = {
  store: useGlobeStore,
  base: BASE,
  decodeTable,
  mergeTiles,
  tileFiles,
  shownBasemap,
  cullForView,
  cullWindowCells,
  selectParents,
  tierEntry,
  wantedTier,
}

export type BenchDeps = typeof BENCH_DEPS
