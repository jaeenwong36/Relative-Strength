/**
 * PanelEdges.jsx
 * --------------
 * Drag handles on the left/right edge of the main panel (the content area, not the header). The panel width lives in the
 * --panel-w CSS variable on `rootRef` (App.jsx reads it through shellWidth), so a drag
 * only touches that variable — no React re-render of the tabs per pointermove. The width
 * is committed (localStorage + App state) on release. Resizing is symmetric (the panel stays
 * centered), so the dragged edge follows the cursor. Double-click resets to full width.
 */
import { useRef } from 'react'
import { MIN_W, panelWidthVar, savePanelWidth } from '../lib/panelWidth'

export function PanelEdges({ rootRef, panelRef, onCommit }) {
  const drag = useRef(null)

  const setVar = (value) => rootRef.current?.style.setProperty('--panel-w', value)

  function commit(px) {
    setVar(panelWidthVar(px))
    savePanelWidth(px)
    onCommit(px)
  }

  function onPointerDown(side) {
    return (e) => {
      if (e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { side, startX: e.clientX, startW: panelRef.current.offsetWidth }
      document.body.classList.add('resizing-panel')
    }
  }

  function onPointerMove(e) {
    const d = drag.current
    if (!d) return
    const dx = (e.clientX - d.startX) * (d.side === 'right' ? 1 : -1)
    const w = Math.min(Math.max(d.startW + 2 * dx, MIN_W), window.innerWidth)
    d.w = w
    setVar(`${w}px`)
  }

  function onPointerUp() {
    const d = drag.current
    drag.current = null
    document.body.classList.remove('resizing-panel')
    if (!d || d.w == null) return
    const full = d.w >= window.innerWidth - 4
    commit(full ? null : d.w)
  }

  function reset() { commit(null) }

  // Rendered inside <main> (position: relative), so each handle spans the content height only —
  // never the header. The visible line shows only on hover / while dragging.
  const handle = (side) => (
    <div
      onPointerDown={onPointerDown(side)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={reset}
      title="Drag to resize · double-click for full width"
      className={`group absolute inset-y-0 ${side === 'left' ? 'left-0' : 'right-0'} z-10 hidden md:block w-3 cursor-col-resize touch-none`}
    >
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors duration-150 group-hover:bg-blue-500/60 group-active:bg-blue-500" />
    </div>
  )

  return (
    <>
      {handle('left')}
      {handle('right')}
    </>
  )
}
