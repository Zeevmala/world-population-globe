import { limbRadiusPx } from '../lib/footprint'
import { useGlobeStore } from '../store/useGlobeStore'

/**
 * Screen-space atmosphere: a thin cool-blue rim just outside the globe's projected limb.
 * Pure CSS — zero GPU cost. GlobeView keeps the disc centered on the canvas, so one
 * center-anchored radial gradient tracks it; the radius is the limb GlobeViewport
 * actually projects (`footprint.ts` `limbRadiusPx`: absolute pixels from the canvas
 * height, zoom and latitude — not a share of the window), read off the store's canvas.
 *
 * It is painted BEHIND the transparent globe canvas, like `Starfield` (`App.tsx`), so the
 * opaque sphere and every column on it cover it: it can never tint a column. Once the
 * limb leaves the screen at city scale every stop is off-screen and it draws nothing.
 */
export function Atmosphere() {
  // A number selector: an auto-spin (longitude only) does not re-render this.
  const r = useGlobeStore((s) => limbRadiusPx(s.viewState.zoom, s.viewState.latitude, s.canvas))
  const background =
    'radial-gradient(circle at 50% 50%,' +
    ' transparent 0,' +
    ` transparent ${r.toFixed(1)}px,` +
    ` rgba(120,165,225,0.22) ${(r * 1.005).toFixed(1)}px,` +
    ` rgba(120,165,225,0.06) ${(r * 1.03).toFixed(1)}px,` +
    ` rgba(120,165,225,0) ${(r * 1.1).toFixed(1)}px)`

  return <div className="pointer-events-none absolute inset-0 z-0" style={{ background }} aria-hidden="true" />
}
