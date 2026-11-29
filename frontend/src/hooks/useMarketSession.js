/**
 * useMarketSession.js
 * -------------------
 * Returns the current US equity session — 'open' | 'pre' | 'post' | 'closed' —
 * computed from the wall clock in America/New_York, refreshed every minute.
 * Weekday-only; does not know about exchange holidays.
 */

import { useState, useEffect } from 'react'

function getSession() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(new Date())

  const get = (type) => parts.find((p) => p.type === type)?.value
  const weekday = get('weekday')
  const mins = parseInt(get('hour'), 10) * 60 + parseInt(get('minute'), 10)

  if (weekday === 'Sat' || weekday === 'Sun') return 'closed'
  if (mins >= 570 && mins < 960)  return 'open'   //  9:30 – 16:00 ET
  if (mins >= 240 && mins < 570)  return 'pre'    //  4:00 –  9:30 ET
  if (mins >= 960 && mins < 1200) return 'post'   // 16:00 – 20:00 ET
  return 'closed'
}

export const SESSION_LABELS = {
  open:   'Market Open',
  pre:    'Pre-Market',
  post:   'After Hours',
  closed: 'Market Closed',
}

export function useMarketSession() {
  const [session, setSession] = useState(getSession)

  useEffect(() => {
    const id = setInterval(() => setSession(getSession()), 60_000)
    return () => clearInterval(id)
  }, [])

  return session
}
