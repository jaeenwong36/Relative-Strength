/**
 * tabActivity.js
 * --------------
 * Tabs stay mounted after their first visit (see App.jsx), so a refresh that is
 * still running keeps its state and updates the tab even while it is hidden.
 * This tells a tab whether it is the one on screen.
 *
 *   useTabActive()       → true when this tab is the visible one
 *   useOnActivate(fn)    → runs fn each time the tab is switched BACK to (not on first
 *                          mount — the data hook's own mount effect covers that). Used
 *                          to refetch cached data that other tabs' refreshes may have
 *                          changed, which is what remounting used to do for free.
 */

import { createContext, useContext, useEffect, useRef } from 'react'

export const TabActiveContext = createContext(true)

export const useTabActive = () => useContext(TabActiveContext)

export function useOnActivate(fn) {
  const active    = useTabActive()
  const wasActive = useRef(active)
  useEffect(() => {
    if (active && !wasActive.current) fn()
    wasActive.current = active
  }, [active, fn])
}
