import { useEffect, useMemo, useRef, useState } from 'react'
import { cameraFor } from '../lib/footprint'
import {
  discRadius,
  extentRing,
  landRings,
  locatorFrame,
  locatorOpacity,
  paintLocator,
  quantize,
  rasterizeLand,
  ringReach,
} from '../lib/locator'
import type { LandMask } from '../lib/locator'
import { useGlobeStore } from '../store/useGlobeStore'

/** Canvas buffer (px): the disc is drawn at 80 CSS px at most, so this is 2× there and 2.5× on a phone. */
const BUFFER_PX = 160
/** SVG user units across the box (= CSS px from `sm` up). */
const BOX = 80
const CENTER = BOX / 2
const RADIUS = discRadius(BUFFER_PX) * (BOX / BUFFER_PX)
/** Land mask resolution: 0.5° cells, finer than a disc pixel anywhere on the 80 px globe. */
const MASK_WIDTH = 720
const MASK_HEIGHT = 360
/** The disc repaints when the view centre moves this far (degrees) — under one disc pixel. */
const CENTER_STEP_DEG = 0.5
/** The extent ring and the fade follow zoom in the cull's own step (`footprint.ts` `ZOOM_STEP`). */
const ZOOM_STEP = 0.125
/** Below this radius (SVG units) the view's extent is drawn as the centre dot alone. */
const MIN_RING = 4

let landMask: Promise<LandMask> | null = null

/**
 * The land outline the globe already draws, rasterized once for the locator. The
 * GeoJsonLayer fetched the same URL at boot, so this is a cache hit, not a second download.
 */
function loadLandMask(): Promise<LandMask> {
  landMask ??= fetch(`${import.meta.env.BASE_URL}data/land.geojson`)
    .then((res) => {
      if (!res.ok) throw new Error(`land outline fetch failed: ${res.status}`)
      return res.json() as Promise<unknown>
    })
    .then((geojson) => rasterizeLand(landRings(geojson), MASK_WIDTH, MASK_HEIGHT))
    .catch((err: unknown) => {
      landMask = null // let the next appearance try again
      throw err
    })
  return landMask
}

const degrees = (value: number, positive: string, negative: string): string =>
  `${Math.abs(Math.round(value))}° ${value >= 0 ? positive : negative}`

/**
 * Corner locator: a small north-up globe centred on the same place as the main view, with
 * the ground the canvas shows outlined on it. It answers "where on Earth is this?" once
 * the planet's own edge has left the screen, and is absent before that — at globe scale
 * the main view already is the answer (`lib/locator.ts` `locatorOpacity`).
 *
 * Inert on purpose: no pointer events, so a drag that starts on it still turns the globe,
 * and no second control for something "Reset view" already does. Drawn on a 2D canvas from
 * the shipped land outline — no second WebGL view, nothing added to the render path.
 * If the outline cannot be loaded the locator stays hidden; the globe is unaffected.
 */
export function Locator() {
  // Quantized selectors: the component re-renders when the picture would change, not per frame.
  const longitude = useGlobeStore((s) => quantize(s.viewState.longitude, CENTER_STEP_DEG))
  const latitude = useGlobeStore((s) => quantize(s.viewState.latitude, CENTER_STEP_DEG))
  const zoom = useGlobeStore((s) => quantize(s.viewState.zoom, ZOOM_STEP))
  const canvas = useGlobeStore((s) => s.canvas)

  const cam = useMemo(() => cameraFor({ longitude, latitude, zoom }, canvas), [longitude, latitude, zoom, canvas])
  const opacity = locatorOpacity(cam)
  const shown = opacity > 0

  const [mask, setMask] = useState<LandMask | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!shown || mask) return
    let live = true
    loadLandMask().then(
      (loaded) => {
        if (live) setMask(loaded)
      },
      () => {
        /* no outline, no locator */
      },
    )
    return () => {
      live = false
    }
  }, [shown, mask])

  useEffect(() => {
    if (!shown || !mask) return
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const image = ctx.createImageData(BUFFER_PX, BUFFER_PX)
    paintLocator(image.data, BUFFER_PX, mask, locatorFrame(longitude, latitude))
    ctx.putImageData(image, 0, 0)
  }, [shown, mask, longitude, latitude])

  if (!shown || !mask) return null

  const ring = extentRing(cam, 6)
  const ringRadius = ringReach(ring) * RADIUS
  const points = ring.map(([x, y]) => `${(CENTER + x * RADIUS).toFixed(2)},${(CENTER + y * RADIUS).toFixed(2)}`).join(' ')

  return (
    <div
      role="img"
      aria-label={`Locator globe: this view is centred near ${degrees(latitude, 'N', 'S')}, ${degrees(longitude, 'E', 'W')}`}
      className="relative h-16 w-16 rounded-full shadow-[0_8px_24px_-14px_rgb(0_0_0_/_0.9)] motion-safe:transition-opacity motion-safe:duration-200 sm:h-20 sm:w-20"
      style={{ opacity }}
    >
      <canvas
        ref={canvasRef}
        width={BUFFER_PX}
        height={BUFFER_PX}
        aria-hidden="true"
        className="absolute inset-0 h-full w-full"
      />
      <svg viewBox={`0 0 ${BOX} ${BOX}`} aria-hidden="true" className="absolute inset-0 h-full w-full">
        <circle cx={CENTER} cy={CENTER} r={RADIUS} fill="none" stroke="rgb(255 255 255 / 0.3)" strokeWidth="1" />
        {ringRadius >= MIN_RING ? (
          <polygon
            points={points}
            fill="rgb(255 255 255 / 0.12)"
            stroke="#fff"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
        ) : null}
        <circle cx={CENTER} cy={CENTER} r="2.25" fill="#fff" stroke="#05070d" strokeWidth="1" />
      </svg>
    </div>
  )
}
