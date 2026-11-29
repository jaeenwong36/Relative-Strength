import { useEffect, useRef, useState } from 'react'

/**
 * Returns 'up' | 'down' | null for ~duration ms right after `value` changes
 * for the same `id`. Pass no `id` to disable — this keeps recycled rows
 * (e.g. the Universe tab's virtualized table, which reuses row slots across
 * different symbols as you scroll) from flashing on an identity change that
 * isn't really a value change.
 */
export function useFlash(value, id, duration = 600) {
  const [flash, setFlash] = useState(null)
  const prev = useRef({ id, value })

  useEffect(() => {
    const { id: prevId, value: prevValue } = prev.current
    prev.current = { id, value }
    if (id == null || value == null || prevValue == null || id !== prevId || value === prevValue) return

    setFlash(value > prevValue ? 'up' : 'down')
    const t = setTimeout(() => setFlash(null), duration)
    return () => clearTimeout(t)
  }, [id, value, duration])

  return flash
}
