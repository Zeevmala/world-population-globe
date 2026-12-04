import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import DeckGL from '@deck.gl/react'
import type { DeckGLRef } from '@deck.gl/react'
import {
  _GlobeView as GlobeView,
  AmbientLight,
  DirectionalLight,
  LightingEffect,
} from '@deck.gl/core'
import type { GlobeViewState, HoverInfo } from '../types'
import { useGlobeStore } from '../store/useGlobeStore'
import { useGlobeLayers } from '../layers/useGlobeLayers'
import { useGlobeData } from '../data/useGlobeData'
import { useTileStreaming } from '../data/useTileStreaming'
import { useBasemapTexture } from '../data/useBasemapTexture'
import { useReliefDetail } from '../data/useReliefDetail'
import { useReducedMotion } from '../lib/useReducedMotion'
import { FLIGHT_MS, flightTween } from '../lib/flight'
import { stopsAutoRotate } from '../lib/autoRotate'
import type { InteractionState } from '../lib/autoRotate'
import { formatHash } from '../lib/urlState'
import { ANNOUNCE_SETTLE_MS, announceAllowed, centreAnnouncement, centreReady, drawnTier, settleReadout } from '../lib/centreCell'
import { pickedHoverInfo } from '../layers/populationLayer'
import { AMBIENT_INTENSITY, HEADLIGHT_INTENSITY, RIM_INTENSITY, aimLights } from '../lib/lighting'
import { parseBenchFlag } from '../bench/flag'
import { BENCH_DEPS } from '../bench/deps'

const GLOBE_VIEW = new GlobeView({ id: 'globe' })

// View-attached, matte lighting (`lib/lighting.ts`): ambient + a headlight from the camera +
// a grazing north-west rim, re-aimed at the view centre whenever the camera moves, so a
// column top at the centre shows the legend's colour wherever on Earth it stands. One
// effect for the session: deck.gl reads each light's `direction` on every draw
// (`LightingEffect.getShaderModuleProps`), so the arrays are rewritten in place and a new
// effect is never needed (a new one would also make deck re-run `_setEffects`).
const HEADLIGHT = new DirectionalLight({ color: [255, 255, 255], intensity: HEADLIGHT_INTENSITY, direction: [0, 1, 0] })
const RIM = new DirectionalLight({ color: [255, 255, 255], intensity: RIM_INTENSITY, direction: [1, 0, 0] })
const LIGHTING = new LightingEffect({
  ambient: new AmbientLight({ color: [255, 255, 255], intensity: AMBIENT_INTENSITY }),
  headlight: HEADLIGHT,
  rim: RIM,
})
const aimAt = ({ longitude, latitude }: GlobeViewState) =>
  aimLights(longitude, latitude, HEADLIGHT.direction, RIM.direction)

/**
 * Run once the browser is idle (bounded, so a busy page still gets there), else on the next task
 * — Safari has no `requestIdleCallback`.
 */
function whenIdle(fn: () => void): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 2000 })
  else setTimeout(fn, 0)
}

// `keyboard: false`: the camera keys have one handler, `KeyboardShortcuts` (`lib/keyboardNav.ts`) —
// deck.gl's controller would otherwise also take arrows and +/− on its focused event root.
const CONTROLLER = { inertia: 300, scrollZoom: { smooth: true } as const, keyboard: false }

/**
 * The keyboard route to a cell's value: while the globe holds keyboard focus, the cell DRAWN under
 * the centre reticle — one deck.gl pick at the canvas centre, resolved by the layer's own hover path
 * (`populationLayer.ts` `pickedHoverInfo`) — once the view has held still for ANNOUNCE_SETTLE_MS;
 * never during the idle spin, a flight or a drag, never for a pointer user (`lib/centreCell.ts`).
 * The picked cell also fills the hover readout panel, for a sighted keyboard user, and an empty pick
 * that is announced as "No population here" empties it (`settleReadout`: the two never disagree);
 * that readout goes when the view moves or focus leaves, and a pointer hover simply replaces it.
 * Returns the live region's text; '' when focus leaves, so coming back announces again.
 */
function useCentreAnnouncement(keyboardFocus: boolean, deckRef: RefObject<DeckGLRef | null>): string {
  const [text, setText] = useState('')
  /** The readout this hook put in the panel (cleared only while it is still the one shown). */
  const shown = useRef<HoverInfo | null>(null)
  const viewState = useGlobeStore((s) => s.viewState)
  const activeLod = useGlobeStore((s) => s.activeLod)
  const data = useGlobeStore((s) => s.data)
  const tiles = useGlobeStore((s) => s.tiles)
  const autoRotate = useGlobeStore((s) => s.autoRotate)
  const flying = useGlobeStore((s) => s.flyTarget !== null)
  const dragging = useGlobeStore((s) => s.isDragging)
  const clearShown = () => {
    const s = useGlobeStore.getState()
    if (shown.current && s.hover === shown.current) s.setHover(null)
    shown.current = null
  }
  // The keyboard readout names the cell under the reticle: it goes as soon as the view moves.
  useEffect(clearShown, [viewState])
  useEffect(() => {
    if (!announceAllowed({ keyboardFocus, autoRotate, flying, dragging })) return
    const t = setTimeout(() => {
      const deck = deckRef.current?.deck
      if (!deck) return
      const s = useGlobeStore.getState()
      // One pick per settle, never per frame: what is drawn there, as a pointer hover would see it.
      const picked = pickedHoverInfo(
        deck.pickObject({ x: s.canvas.width / 2, y: s.canvas.height / 2, layerIds: ['population'] }),
      )
      const msg = centreAnnouncement(picked, centreReady(s.viewState, drawnTier(s.activeLod, s.data, s.tiles)))
      if (msg === null) return
      setText(msg)
      // The panel says what the live region says: the picked cell, or nothing (`settleReadout`).
      const readout = settleReadout(picked, msg)
      if (readout !== undefined) {
        shown.current = readout
        s.setHover(readout)
      }
    }, ANNOUNCE_SETTLE_MS)
    return () => clearTimeout(t)
  }, [keyboardFocus, autoRotate, flying, dragging, viewState, activeLod, data, tiles, deckRef])
  // Focus gone: empty the live region (through a timer, so no cascading render) and the readout.
  useEffect(() => {
    if (keyboardFocus) return
    clearShown()
    const t = setTimeout(() => setText(''), 0)
    return () => clearTimeout(t)
  }, [keyboardFocus])
  return text
}

// Adaptive device-pixel ratio. While the globe is in motion (drag / spin / fly) it's
// fill-rate bound, so cap the buffer at 1.5× CSS px to protect the frame budget. Once
// motion settles, render at up to 2× for a crisp resting image. The debounce on the
// way *up* avoids reallocating the drawing buffer during rapid input.
const MOTION_PIXEL_RATIO = 1.5
const STILL_PIXEL_RATIO = 2
const SETTLE_MS = 200

export function Globe() {
  useGlobeData()
  useTileStreaming()
  const layers = useGlobeLayers()
  const viewState = useGlobeStore((s) => s.viewState)
  const setViewState = useGlobeStore((s) => s.setViewState)
  const autoRotate = useGlobeStore((s) => s.autoRotate)
  const setAutoRotate = useGlobeStore((s) => s.setAutoRotate)
  const setDragging = useGlobeStore((s) => s.setDragging)
  const isDragging = useGlobeStore((s) => s.isDragging)
  const rotateBy = useGlobeStore((s) => s.rotateBy)
  const flyTarget = useGlobeStore((s) => s.flyTarget)
  const setCanvas = useGlobeStore((s) => s.setCanvas)
  const landed = useGlobeStore((s) => s.landed)
  const reducedMotion = useReducedMotion()
  const [flying, setFlying] = useState(false)
  const [sharp, setSharp] = useState(false)
  // The GPU's texture-size limit picks the basemap files (`lib/basemap.ts` `basemapTextureFor`).
  const [maxTextureSize, setMaxTextureSize] = useState<number | null>(null)
  useBasemapTexture(maxTextureSize)
  // The relief's sharper cells at zoom ≥ 6.5, once the relief is on screen (`lib/reliefDetail.ts`).
  useReliefDetail(maxTextureSize)
  // The basemap textures wait for the data: nothing under `basemap/` is fetched until a frame
  // with the population layer in it has been drawn and the browser has gone idle once.
  const basemapPainted = useGlobeStore((s) => s.basemapPainted)
  const populationDrawn = layers.some((l) => l.id === 'population')
  const paintedRef = useRef(false)
  // The globe as one focusable control (`role="application"`, below); keyboard focus only —
  // a pointer focuses deck's event root inside it, never this element.
  const rootRef = useRef<HTMLDivElement>(null)
  const deckRef = useRef<DeckGLRef | null>(null)
  const [keyboardFocus, setKeyboardFocus] = useState(false)
  const announcement = useCentreAnnouncement(keyboardFocus, deckRef)

  // `?bench=gpu` (`npm run bench:gpu`) starts the GPU benchmark: its runner is a chunk of its
  // own, fetched only under the flag, and borrows the render path through `BENCH_DEPS`
  // (`bench/deps.ts` says why). Once per page.
  useEffect(() => {
    const bench = parseBenchFlag(location.search)
    if (bench) void import('../bench/gpuBench').then((m) => m.startGpuBenchOnce(bench, BENCH_DEPS))
  }, [])

  // Re-aim the lights on every camera write, synchronously in the store update — before
  // deck.gl draws the frame that view state produces, whichever path wrote it (drag,
  // spin, tween, deep link).
  useEffect(() => {
    aimAt(useGlobeStore.getState().viewState)
    return useGlobeStore.subscribe((s, prev) => {
      if (s.viewState !== prev.viewState) aimAt(s.viewState)
    })
  }, [])

  useEffect(() => {
    if (!autoRotate) return
    let raf = 0
    let last = performance.now()
    const tick = (t: number) => {
      rotateBy((t - last) * 0.004)
      last = t
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [autoRotate, rotateBy])

  // Animated fly-to: ease the camera from the current view to `flyTarget` over the
  // target's duration (~1.6 s for a search flight, ~0.4 s for a zoom nudge).
  // A manual rAF tween (like auto-rotate above) is used instead of deck's
  // FlyToInterpolator, which assumes Web Mercator and misbehaves on GlobeView. Under
  // reduced-motion we jump straight to the target instead of tweening.
  useEffect(() => {
    if (!flyTarget) return
    // The tween itself is pure (`lib/flight.ts`), shared with the tile streams' plan for the
    // landing view and the flight simulation. A zoom nudge (+/- button, keyboard) is not
    // `moving`: it must not write the centre back each frame — that would freeze the idle
    // spin for the tween's duration and fight the rotation rAF for the camera.
    const tween = flightTween(useGlobeStore.getState().viewState, flyTarget)
    const write = (t: number) => {
      const live = useGlobeStore.getState().viewState
      const at = tween.at(t)
      setViewState({
        ...live,
        longitude: tween.moving ? at.longitude : live.longitude,
        latitude: tween.moving ? at.latitude : live.latitude,
        zoom: at.zoom,
      })
    }

    if (reducedMotion) {
      write(1)
      landed(flyTarget.id)
      return
    }

    const DURATION = flyTarget.durationMs ?? FLIGHT_MS

    let raf = 0
    let started = false
    const t0 = performance.now()
    const tick = (now: number) => {
      if (!started) {
        started = true
        setFlying(true) // in the rAF callback, not the effect body (cascading-render lint)
      }
      const t = Math.min(1, (now - t0) / DURATION)
      write(t)
      if (t < 1) raf = requestAnimationFrame(tick)
      else {
        setFlying(false)
        // The loader and tile streams plan for the destination while `flyTarget` is set.
        landed(flyTarget.id)
      }
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      setFlying(false)
    }
  }, [flyTarget, setViewState, reducedMotion, landed])

  // Unmounting mid-flight: the tween will never land, so clear its target — the loader and the
  // tile streams plan for `flyTarget` while it is set. (Not in the tween effect's cleanup:
  // that also runs when a newer flight replaces the target, and on StrictMode's re-run.)
  useEffect(
    () => () => {
      const pending = useGlobeStore.getState().flyTarget
      if (pending) landed(pending.id)
    },
    [landed],
  )

  // Render crisp at rest, soft while moving. Drop to the motion cap ~immediately when a
  // drag / spin / flight starts; raise to the still cap only after motion settles. Both
  // writes go through a timer (not the effect body) to avoid cascading-render churn.
  useEffect(() => {
    const inMotion = isDragging || autoRotate || flying
    const t = setTimeout(() => setSharp(!inMotion), inMotion ? 0 : SETTLE_MS)
    return () => clearTimeout(t)
  }, [isDragging, autoRotate, flying])

  // Sync the camera to the URL hash (debounced) so a reload restores the view and
  // "Share" yields a deep-link. Skipped while idly auto-spinning (no URL churn);
  // `replaceState` keeps the back-stack clean.
  useEffect(() => {
    if (autoRotate) return
    const t = setTimeout(() => {
      history.replaceState(null, '', formatHash(viewState))
    }, 400)
    return () => clearTimeout(t)
  }, [viewState, autoRotate])

  return (
    <>
      {/* The globe as ONE labelled, focusable control. `application`: its keys (arrows, +/−) are
          the app's, and a screen reader in browse mode would otherwise take the arrows for reading
          — focusing an `application` puts NVDA / JAWS in focus mode, so they reach
          `KeyboardShortcuts`. Nothing readable lives inside it (the canvas is opaque to assistive
          tech); the cell's value is read out through the live region below. deck.gl's own event
          root is taken out of the tab order on load, so this is the globe's one Tab stop. */}
      <div
        ref={rootRef}
        role="application"
        aria-roledescription="globe"
        aria-label="World population globe"
        aria-describedby="globe-keys"
        tabIndex={0}
        className="globe-focus absolute inset-0"
        onFocus={(e) => {
          if (e.target === e.currentTarget) setKeyboardFocus(e.currentTarget.matches(':focus-visible'))
        }}
        onBlur={(e) => {
          if (e.target === e.currentTarget) setKeyboardFocus(false)
        }}
      >
        <DeckGL
          ref={(r: DeckGLRef | null) => {
            deckRef.current = r
            // Dev-only debug handle (mirrors `__globe`): lets QA tooling inspect the
            // live deck instance (active sublayers, metrics) without a UI.
            if (import.meta.env.DEV) {
              ;(globalThis as unknown as { __deck?: unknown }).__deck = r?.deck ?? undefined
            }
          }}
          views={GLOBE_VIEW}
          viewState={viewState}
          controller={CONTROLLER}
          useDevicePixels={Math.min(
            window.devicePixelRatio || 1,
            sharp ? STILL_PIXEL_RATIO : MOTION_PIXEL_RATIO,
          )}
          onViewStateChange={(e) => setViewState(e.viewState as unknown as GlobeViewState)}
          // The viewport cull keeps what this canvas shows, so its size is part of the cull key.
          onResize={({ width, height }) => setCanvas(width, height)}
          onDeviceInitialized={(device) => setMaxTextureSize(device.limits.maxTextureDimension2D)}
          // deck.gl's input layer (mjolnir.js) makes its event root a Tab stop with no name; the
          // control above is the globe's Tab stop. Still focusable by a click (tabindex −1).
          onLoad={() => {
            const events = rootRef.current?.querySelector<HTMLElement>('.deck-events-root')
            if (events) events.tabIndex = -1
          }}
          onAfterRender={() => {
            if (!populationDrawn || paintedRef.current) return
            paintedRef.current = true
            whenIdle(basemapPainted)
          }}
          onInteractionStateChange={(s: InteractionState) => {
            setDragging(!!s.isDragging)
            // A drag or a wheel / pinch zoom stops the idle spin (`lib/autoRotate.ts`).
            if (autoRotate && stopsAutoRotate(s)) setAutoRotate(false)
          }}
          effects={[LIGHTING]}
          layers={layers}
        />
        {/* The centre reticle: shown only while the control above has keyboard focus
            (`.globe-focus:focus-visible`, index.css); the announced cell is the one under it. */}
        <svg className="globe-reticle" width="44" height="44" viewBox="-22 -22 44 44" aria-hidden="true">
          <path d="M0 -20V-8M0 8V20M-20 0H-8M8 0H20" />
          <path d="M0 -20V-8M0 8V20M-20 0H-8M8 0H20" />
        </svg>
      </div>
      <p id="globe-keys" className="sr-only">
        Arrow keys pan, plus and minus zoom. The value of the cell at the centre is read out when the
        view stops moving. Press R to stop the rotation.
      </p>
      <p role="status" aria-live="polite" className="sr-only" data-globe-readout="">
        {announcement}
      </p>
    </>
  )
}
