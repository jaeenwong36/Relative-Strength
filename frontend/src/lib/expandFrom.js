/**
 * expandFrom.js
 * -------------
 * Open/close motion for the data popups (holdings modal, Breadth industry
 * popup): the panel starts as a BLANK box sitting exactly on the strip/card
 * that was clicked, grows into place, then its rows fill in top → bottom.
 * Closing shrinks it back onto that strip (exit the way it entered).
 *
 *   const { panelRef, backdropRef, phase, close } = useExpandFrom(origin, onClose)
 *
 * `origin` is the clicked element's getBoundingClientRect(), or null for a
 * keyboard open — keyboard-initiated actions get a plain fade, never the
 * expansion. Reduced motion also gets the fade. `phase` drives the content:
 * 'expanding' (content hidden) → 'filling' (rows stagger in) → 'done'.
 * Use rowReveal(phase, i) / fillReveal(phase) for the class + delay.
 *
 * WAAPI on transform/opacity only (GPU, no library). Classes live in index.css.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react'

const EASE_DRAWER = 'cubic-bezier(0.32, 0.72, 0, 1)'  // grow into place
const EASE_OUT    = 'cubic-bezier(0.23, 1, 0.32, 1)'  // fades + collapse
const EXPAND_MS   = 320
const COLLAPSE_MS = 200
const STAGGER_MS  = 25
const STAGGER_CAP = 24   // ~a screenful; rows past this land together, off-screen anyway
const ROW_IN_MS   = 200  // must match .animate-row-in

const prefersReduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Transform that maps the panel's real box onto `origin` (transform-origin 0 0). */
function flipTo(origin, panel) {
  const r = panel.getBoundingClientRect()
  return `translate(${origin.left - r.left}px, ${origin.top - r.top}px) scale(${origin.width / r.width}, ${origin.height / r.height})`
}

export function useExpandFrom(origin, onClose) {
  const panelRef    = useRef(null)
  const backdropRef = useRef(null)
  const closing     = useRef(false)
  const [animate]   = useState(() => !!origin && !prefersReduced())
  const [phase, setPhase] = useState(animate ? 'expanding' : 'done')

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    backdropRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EASE_OUT })

    if (!animate) {
      panel.animate(
        [{ opacity: 0, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }],
        { duration: 160, easing: EASE_OUT },
      )
      return
    }
    panel.style.transformOrigin = '0 0'
    const grow = panel.animate(
      [{ transform: flipTo(origin, panel) }, { transform: 'none' }],
      { duration: EXPAND_MS, easing: EASE_DRAWER },
    )
    let t
    grow.onfinish = () => {
      setPhase('filling')
      // Drop the row animation classes once they've played, so re-sorting never replays them.
      t = setTimeout(() => setPhase('done'), STAGGER_CAP * STAGGER_MS + ROW_IN_MS)
    }
    // Cancel, not just detach: StrictMode re-runs this effect, and a still-running grow
    // would make the second run measure the shrunken box and compute a no-op transform.
    return () => { grow.onfinish = null; grow.cancel(); clearTimeout(t) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- open animation runs once, on mount

  const close = useCallback(() => {
    const panel = panelRef.current
    if (closing.current || !panel) return
    closing.current = true
    panel.getAnimations().forEach(a => a.cancel())   // closed mid-open: measure the real box
    backdropRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: COLLAPSE_MS, easing: EASE_OUT, fill: 'forwards' })

    let out
    if (animate) {
      setPhase('expanding')   // blank again while it shrinks
      out = panel.animate(
        [{ transform: 'none', opacity: 1 }, { transform: flipTo(origin, panel), opacity: 0 }],
        { duration: COLLAPSE_MS, easing: EASE_OUT, fill: 'forwards' },
      )
    } else {
      out = panel.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: EASE_OUT, fill: 'forwards' })
    }
    out.onfinish = onClose
  }, [animate, origin, onClose])

  return { panelRef, backdropRef, phase, close }
}

/** Class + delay for row `i` of the popup's list. */
export function rowReveal(phase, i) {
  if (phase === 'expanding') return { className: 'opacity-0' }
  if (phase === 'filling')   return { className: 'animate-row-in', style: { animationDelay: `${Math.min(i, STAGGER_CAP) * STAGGER_MS}ms` } }
  return { className: '' }
}

/** Class for the popup's header / column header: hidden while expanding, fades in first. */
export function fillReveal(phase) {
  return phase === 'expanding' ? 'opacity-0' : phase === 'filling' ? 'animate-fill-in' : ''
}

/** Origin for a click handler: the element's box for a pointer click, null for keyboard (detail === 0). */
export const originOf = (e) => (e.detail ? e.currentTarget.getBoundingClientRect() : null)
