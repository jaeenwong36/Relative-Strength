// Cached data behind the Macro Overview tab. RSP's daily bars are the benchmark for every "1M / RSP";
// the rest is what other tabs already cache, plus the checklist. Nothing here starts a data pull.
import { useCallback, useEffect, useState } from 'react'
import { useOnActivate } from '../lib/tabActivity'
import { chartQueue } from '../lib/fetchQueue'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

const SOURCES = {
  checks:    '/api/market-checks',
  themes:    '/api/theme-tracker',
  sectors:   '/api/sector-rs',
  breadth:   '/api/secondary-breadth',
  maBreadth: '/api/ma-breadth',
}

export function useMacroData() {
  const [rspBars, setRspBars] = useState(undefined)   // undefined = loading, null = Yahoo gave nothing
  const [data, setData] = useState({})   // null = failed or nothing cached; missing = still loading

  const reload = useCallback(() => {
    chartQueue(() => fetch(`${API_BASE}/api/chart-data?symbol=RSP&interval=1d&period=3mo`).then((r) => r.json()))
      .then((body) => (Array.isArray(body.data) && body.data.length ? body.data : null))
      .catch(() => null)
      .then((bars) => setRspBars((old) => bars ?? old ?? null))   // a failed refetch keeps the bars we had

    for (const [key, path] of Object.entries(SOURCES)) {
      fetch(`${API_BASE}${path}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
        .then((body) => setData((d) => ({ ...d, [key]: body })))
    }
  }, [])

  useEffect(() => { reload() }, [reload])
  useOnActivate(reload)

  const cached = (body) => (body === undefined ? undefined : body?.data ?? null)

  return {
    rspBars,
    checks:    data.checks,
    themes:    cached(data.themes),
    sectors:   cached(data.sectors),
    breadth:   data.breadth,
    maBreadth: data.maBreadth,
    reload,
  }
}
