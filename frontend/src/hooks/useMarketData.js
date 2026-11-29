/**
 * useMarketData.js
 * ----------------
 * React hook that fetches live quote + sparkline + performance data from the backend.
 * Fetches once on mount; subsequent updates are triggered by the manual Refresh button.
 *
 * Calls:  GET {API_BASE}/api/market-data
 * Where API_BASE comes from the VITE_API_URL env variable (see frontend/.env).
 */

import { useState, useEffect, useCallback } from 'react'
import { useOnActivate } from '../lib/tabActivity'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

export const US_INDICES    = ['SPY', 'QQQ', 'DIA', 'IWM', 'RSP', '^GSPC']
export const INTERNATIONAL = ['^HSI', 'EWJ', 'EWG', 'EWU', 'EEM', 'FXI']
export const COMMODITIES   = ['CL=F', 'GC=F', 'SI=F', 'PL=F', 'HG=F', 'NG=F']
export const CRYPTO        = ['BTC-USD', 'ETH-USD', 'SOL-USD']
export const VOL_DOLLAR    = ['^VIX', 'DXY']
export const RATES         = ['^IRX', '^TNX', '^TYX']
export const BONDS         = ['TLT', 'HYG']

export function useMarketData() {
  const [quotes,      setQuotes]      = useState({})
  const [sparklines,  setSparklines]  = useState({})
  const [loading,     setLoading]     = useState(true)
  const [error,       setError]       = useState(null)
  const [lastUpdated, setLastUpdated] = useState(null)

  const refresh = useCallback(async () => {
    try {
      setError(null)
      const res = await fetch(`${API_BASE}/api/market-data`)

      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? `Server error ${res.status}`)
      }

      const { data, fetchedAt, stale, error: serverErr } = await res.json()
      if (!data) throw new Error(serverErr ?? 'Empty response from server')

      const newQuotes     = {}
      const newSparklines = {}

      Object.values(data).forEach((item) => {
        const sym = item.symbol
        newQuotes[sym] = {
          symbol:        sym,
          name:          item.name,
          price:         item.price,
          change:        item.change,
          changePercent: item.changePercent,
          prevClose:     item.prevClose,
          perf1d:        item.perf1d  ?? null,
          perf1w:        item.perf1w  ?? null,
          perfYtd:       item.perfYtd ?? null,
        }
        newSparklines[sym] = item.sparkline ?? []
      })

      setQuotes(newQuotes)
      setSparklines(newSparklines)
      setLastUpdated(new Date(fetchedAt))

      if (stale && serverErr) setError(`Using cached data — ${serverErr}`)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh()
  }, [refresh])
  useOnActivate(refresh)   // fresh quotes when the tab is switched back to

  return {
    quotes, sparklines, loading, error, refresh, lastUpdated,
    US_INDICES, INTERNATIONAL, COMMODITIES, CRYPTO, VOL_DOLLAR, RATES, BONDS,
  }
}

