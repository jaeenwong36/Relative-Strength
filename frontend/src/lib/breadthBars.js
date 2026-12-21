// Turns daily Stockbee rows into day / week / month bars.

// Bars each view shows: a year of days, two years of weeks, five years of months.
const SPAN = { '1D': 252, '1W': 104, '1M': 60 }
export const BAR_SIZES = Object.keys(SPAN)

// Counts of that day's events add up over a bar. Everything else is already a running total,
// ratio or percentage, so a bar shows where it ended.
const SUMMED = ['up4Today', 'down4Today']

function barKey(date, size) {
  if (size === '1M') return date.slice(0, 7)
  if (size === '1W') {
    const d = new Date(`${date}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))   // the week's Monday
    return d.toISOString().slice(0, 10)
  }
  return date
}

/** `rows`: [{ date, perf }] oldest first. Returns [{ date: last day in the bar, ...values }]. */
export function toBars(rows, size) {
  const bars = []
  let key = null
  for (const { date, perf } of rows) {
    const next = barKey(date, size)
    if (next !== key) { bars.push({}); key = next }
    const bar = bars[bars.length - 1]
    bar.date = date
    for (const [k, v] of Object.entries(perf)) {
      if (v == null) bar[k] ??= null
      else bar[k] = SUMMED.includes(k) ? (bar[k] ?? 0) + v : v
    }
  }
  return bars
}

export const viewBars = (rows, size) => toBars(rows, size).slice(-SPAN[size])
