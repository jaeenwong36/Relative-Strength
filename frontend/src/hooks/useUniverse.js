/**
 * useUniverse.js
 * --------------
 * Drives the Universe tab's TWO separate refreshes:
 *
 *   refreshList  — POST /api/universe/list/refresh        (fast, awaited)
 *   refreshData  — POST /api/universe/data/refresh        (slow background job; poll)
 *   quickRefresh — POST /api/universe/data/quick-refresh  (live-quote overlay, ~30 s, awaited)
 *
 *   GET /api/universe → { data, fetchedAt, status, progress, error,
 *                         list: { count, fetchedAt, status, error } }
 *
 * While the data job is running (status === 'running') we poll GET every few
 * seconds for live progress, stopping once it lands (idle/error).
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { useOnActivate } from '../lib/tabActivity'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'
const POLL_MS  = 5_000

export function useUniverse() {
  const [data,        setData]        = useState(null)
  const [loading,     setLoading]     = useState(true)
  const [error,       setError]       = useState(null)
  const [status,      setStatus]      = useState('idle')      // data job
  const [progress,    setProgress]    = useState({ done: 0, total: 0 })
  const [dataUpdated, setDataUpdated] = useState(null)

  const [listCount,      setListCount]      = useState(0)
  const [listUpdated,    setListUpdated]    = useState(null)
  const [listRefreshing, setListRefreshing] = useState(false)
  const [listChanges,    setListChanges]    = useState(null)   // { added, removed } from the last list refresh

  const [quickRefreshing, setQuickRefreshing] = useState(false)

  const pollRef = useRef(null)

  const applyState = useCallback((body) => {
    if (body.data)      setData(body.data)
    if (body.fetchedAt) setDataUpdated(new Date(body.fetchedAt))
    if (body.status)    setStatus(body.status)
    if (body.progress)  setProgress(body.progress)
    if (body.error)     setError(body.error)
    if (body.list) {
      setListCount(body.list.count ?? 0)
      setListChanges(body.list.changes ?? null)
      if (body.list.fetchedAt) setListUpdated(new Date(body.list.fetchedAt))
    }
  }, [])

  const fetchOnce = useCallback(async () => {
    const res = await fetch(`${API_BASE}/api/universe`)
    if (!res.ok) {
      const b = await res.json().catch(() => ({}))
      throw new Error(b.error ?? `Server error ${res.status}`)
    }
    return res.json()
  }, [])

  const stopPolling = useCallback(() => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
  }, [])

  const startPolling = useCallback(() => {
    stopPolling()
    pollRef.current = setInterval(async () => {
      try {
        const body = await fetchOnce()
        applyState(body)
        if (body.status !== 'running') stopPolling()
      } catch {
        /* transient — keep polling */
      }
    }, POLL_MS)
  }, [fetchOnce, applyState, stopPolling])

  const load = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const body = await fetchOnce()
      applyState(body)
      if (body.status === 'running') startPolling()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [fetchOnce, applyState, startPolling])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    return () => stopPolling()
  }, [load, stopPolling])

  // Back on this tab: re-read the cache (and re-attach to a running job's progress, if any).
  useOnActivate(load)

  // Rebuild the ticker list (fast). Resolves when done.
  const refreshList = useCallback(async () => {
    setListRefreshing(true)
    setError(null)
    try {
      const res  = await fetch(`${API_BASE}/api/universe/list/refresh`, { method: 'POST' })
      const body = await res.json().catch(() => ({}))
      if (body.error) setError(body.error)
      setListCount(body.count ?? 0)
      setListChanges(body.changes ?? null)
      if (body.fetchedAt) setListUpdated(new Date(body.fetchedAt))
    } catch (err) {
      setError(err.message)
    } finally {
      setListRefreshing(false)
    }
  }, [])

  // Live-quote overlay on the cached data (fast, awaited).
  const quickRefresh = useCallback(async () => {
    setQuickRefreshing(true)
    setError(null)
    try {
      const res  = await fetch(`${API_BASE}/api/universe/data/quick-refresh`, { method: 'POST' })
      const body = await res.json().catch(() => ({}))
      if (body.error) setError(body.error)
      else applyState(body)
    } catch (err) {
      setError(err.message)
    } finally {
      setQuickRefreshing(false)
    }
  }, [applyState])

  // Kick off the slow background data pull, then poll until it lands.
  const refreshData = useCallback(async () => {
    setError(null)
    try {
      const res  = await fetch(`${API_BASE}/api/universe/data/refresh`, { method: 'POST' })
      const body = await res.json().catch(() => ({}))
      applyState(body)
      if (body.status === 'running') startPolling()
    } catch (err) {
      setError(err.message)
    }
  }, [applyState, startPolling])

  return {
    data, loading, error,
    status, progress, dataUpdated,
    listCount, listUpdated, listRefreshing, listChanges,
    quickRefreshing,
    refreshList, refreshData, quickRefresh,
  }
}
