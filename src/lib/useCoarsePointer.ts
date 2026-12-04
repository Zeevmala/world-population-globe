import { useEffect, useState } from 'react'
import { COARSE_POINTER_QUERY } from './touchLayout'

const coarse = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(COARSE_POINTER_QUERY).matches
    : false

/** True on a touch layout (`(pointer: coarse)`); follows a change (a tablet docked to a mouse). */
export function useCoarsePointer(): boolean {
  const [touch, setTouch] = useState(coarse)
  useEffect(() => {
    const mq = window.matchMedia(COARSE_POINTER_QUERY)
    const onChange = () => setTouch(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return touch
}
