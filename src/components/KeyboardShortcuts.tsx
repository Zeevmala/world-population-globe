import { useEffect } from 'react'
import { HERO_CENTER, heroZoom } from '../lib/hero'
import { keyPan, keyViewChange } from '../lib/keyboardNav'
import { useGlobeStore } from '../store/useGlobeStore'

interface KeyboardShortcutsProps {
  onFocusSearch: () => void
  onToggleHelp: () => void
  onShare: () => void
  /** Esc when nothing else claimed it (dialog / search handle their own). */
  onEscape: () => void
  /** A modal owns the screen — camera keys are suppressed while it is up. */
  modalOpen?: boolean
}

/**
 * Global keyboard driver for the globe. Without it the map is mouse-only — a
 * disqualifier for a reference cartographic UI. Everything routes through existing
 * store actions, so keyboard and pointer produce identical camera state.
 */
export function KeyboardShortcuts({
  onFocusSearch,
  onToggleHelp,
  onShare,
  onEscape,
  modalOpen = false,
}: KeyboardShortcutsProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return

      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      const typing =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable
      // Text fields own their own keys, and the focused zoom slider (an <input>) must
      // keep its native arrow semantics — both are excluded by this one guard.
      if (typing) return

      // Behind a modal only dismissal and the help toggle stay live: panning a globe
      // you can't see is disorienting.
      if (modalOpen && e.key !== 'Escape' && e.key !== '?') return

      const store = useGlobeStore.getState()
      const view = store.viewState

      // Camera keys (`lib/keyboardNav.ts`): arrows pan a fraction of the view and stop the idle
      // spin; +/− are the zoom buttons' nudge (`zoomBy`, which stops it too).
      const change = keyViewChange(e.key)
      if (change) {
        e.preventDefault()
        if (change.kind === 'zoom') store.zoomBy(change.delta)
        else useGlobeStore.setState(keyPan(view, change.east, change.north, store.canvas, e.shiftKey))
        return
      }

      switch (e.key) {
        case '/':
          e.preventDefault()
          onFocusSearch()
          return
        case '?':
          e.preventDefault()
          onToggleHelp()
          return
        case 'r':
        case 'R':
          store.toggleAutoRotate()
          return
        case 'h':
        case 'H':
          // Same framing rule the store uses on load, for the canvas as it is now (`lib/hero.ts`).
          store.flyTo(HERO_CENTER.longitude, HERO_CENTER.latitude, heroZoom(store.canvas))
          return
        case 'c':
        case 'C':
          onShare()
          return
        case 'n':
        case 'N':
          store.toggleBasemap()
          return
        case 'Escape':
          onEscape()
          return
        default:
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onFocusSearch, onToggleHelp, onShare, onEscape, modalOpen])

  return null
}
