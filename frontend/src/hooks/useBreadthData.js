/**
 * useBreadthData.js
 * -----------------
 * React hook that fetches market breadth data from the backend
 * and re-fetches every 15 minutes (matching backend cache TTL).
 *
 * Calls:  GET {API_BASE}/api/breadth
 */

import { useState, useEffect, useCallback } from 'react'
import { useOnActivate, useTabActive } from '../lib/tabActivity'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

export function useBreadthData() {
  const [data,        setData]        = useState(null)
  const [loading,     setLoading]     = useState(true)
  const [error,       setError]       = useState(null)
  const [lastUpdated, setLastUpdated] = useState(null)

  const refresh = useCallback(async () => {
    try {
      setError(null)
      const res = await fetch(`${API_BASE}/api/breadth`)
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? `Server error ${res.status}`)
      }
      const { data: payload, fetchedAt, stale, error: serverErr } = await res.json()
      if (!payload) throw new Error(serverErr ?? 'Empty response')
      setData(payload)
      setLastUpdated(new Date(fetchedAt))
      if (stale && serverErr) setError(`Using cached data — ${serverErr}`)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { refresh() }, [refresh])
  useOnActivate(refresh)   // fresh read when the tab is switched back to

  // 15-min poll only while this tab is on screen: /api/breadth triggers a yfinance pull
  // (rate-limit sensitive), and the tab now stays mounted while hidden.
  const active = useTabActive()
  useEffect(() => {
    if (!active) return
    const interval = setInterval(refresh, 15 * 60_000)
    return () => clearInterval(interval)
  }, [refresh, active])

  return { data, loading, error, lastUpdated, refresh }
}

