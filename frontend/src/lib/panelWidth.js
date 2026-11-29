// Persisted width of the resizable main panel (see components/PanelEdges.jsx).

const STORAGE_KEY = 'market-dashboard.panel-width'
export const MIN_W = 640

/** Saved px width, or null = full width. */
export function loadPanelWidth() {
  try {
    const n = Number(window.localStorage.getItem(STORAGE_KEY))
    return Number.isFinite(n) && n >= MIN_W ? n : null
  } catch {
    return null
  }
}

export function savePanelWidth(px) {
  try {
    if (px == null) window.localStorage.removeItem(STORAGE_KEY)
    else window.localStorage.setItem(STORAGE_KEY, String(Math.round(px)))
  } catch { /* storage blocked — width just won't persist */ }
}

export const panelWidthVar = (px) => (px == null ? '100%' : `${px}px`)
