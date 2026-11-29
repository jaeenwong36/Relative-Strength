/**
 * useCommentary.js
 * ----------------
 * Commentary journal + freshness (GET on mount) and on-demand generation.
 *
 * Calls:  GET  {API_BASE}/api/commentary
 *         POST {API_BASE}/api/commentary/generate   body { staleOverride }
 */

import { useState, useEffect, useCallback } from 'react'
import { useOnActivate } from '../lib/tabActivity'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

export function useCommentary() {
  const [journal,      setJournal]      = useState([])
  const [freshness,    setFreshness]    = useState(null)
  const [labels,       setLabels]       = useState({})
  const [journalError, setJournalError] = useState(null)
  const [loading,      setLoading]      = useState(true)
  const [generating,   setGenerating]   = useState(false)
  const [error,        setError]        = useState(null)

  const load = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const res = await fetch(`${API_BASE}/api/commentary`)
      if (!res.ok) throw new Error(`Server error ${res.status}`)
      const body = await res.json()
      setJournal(body.journal ?? [])
      setFreshness(body.freshness ?? null)
      setLabels(body.labels ?? {})
      setJournalError(body.journalError ?? null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  const generate = useCallback(async ({ staleOverride = false } = {}) => {
    try {
      setGenerating(true)
      setError(null)
      const res = await fetch(`${API_BASE}/api/commentary/generate`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ staleOverride }),
      })
      const body = await res.json().catch(() => ({}))
      if (body.freshness) setFreshness(body.freshness)
      if (!res.ok) throw new Error(body.error ?? `Server error ${res.status}`)
      setJournal((j) => [body, ...j])
      return body
    } catch (err) {
      setError(err.message)
      return null
    } finally {
      setGenerating(false)
    }
  }, [])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load() }, [load])
  useOnActivate(load)   // freshness + journal re-read when the tab is switched back to (a running Generate keeps its state)

  return { journal, freshness, labels, journalError, loading, generating, error, load, generate }
}
