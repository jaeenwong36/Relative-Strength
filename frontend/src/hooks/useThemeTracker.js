/**
 * useThemeTracker.js
 * ------------------
 * Fetches theme tracker data once on mount (file-based cache â€” no polling).
 *
 * Calls:  GET {API_BASE}/api/theme-tracker
 * Returns { data, fetchedAt, cached }
 *
 * setData is exposed so ThemeTracker.jsx can update state from a POST /refresh
 * response without a redundant GET round-trip.
 */

import { useState, useEffect, useCallback } from 'react'
import { useOnActivate } from '../lib/tabActivity'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

export function useThemeTracker() {
  const [data,        setData]        = useState(null)
  const [loading,     setLoading]     = useState(true)
  const [error,       setError]       = useState(null)
  const [lastUpdated, setLastUpdated] = useState(null)

  const refresh = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const res = await fetch(`${API_BASE}/api/theme-tracker`)
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? `Server error ${res.status}`)
      }
      const { data: payload, fetchedAt } = await res.json()
      setData(payload)
      if (fetchedAt) setLastUpdated(new Date(fetchedAt))
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { refresh() }, [refresh])
  useOnActivate(refresh)   // re-read the cached view when the tab is switched back to

  return { data, setData, loading, error, lastUpdated, setLastUpdated, refresh }
}

