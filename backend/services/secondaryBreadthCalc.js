// Pure rules for the Stockbee history: which past years are still needed, and how they join up.

const YEARS_BACK = 5   // the longest view; the sheet's layout is only consistent back to 2014

/** Past years not downloaded yet, e.g. ['2014', '2015']. `latestDate` is YYYY-MM-DD. */
export function missingYears(have, latestDate) {
  const latest = Number(latestDate?.slice(0, 4))
  const years = []
  for (let y = latest - YEARS_BACK; y < latest; y++) if (!have.includes(String(y))) years.push(String(y))
  return years
}

/**
 * Archive ({ year: rows }) plus this year's rows, oldest first, one row per date.
 * Each year tab also carries a few days of the year before; only its own year is taken.
 */
export function mergeHistory(archive, current) {
  const byDate = new Map()
  for (const [year, rows] of Object.entries(archive)) {
    for (const r of rows) if (r.date.startsWith(`${year}-`)) byDate.set(r.date, r)
  }
  for (const r of current) if (/^\d{4}-\d{2}-\d{2}$/.test(r.date)) byDate.set(r.date, r)
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}
