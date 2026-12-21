// What a ticker-list refresh changed: the names it added and removed, sorted.
// `prev` / `next` are the lists' `symbols` arrays ([{ symbol, ... }]); `prev` may be null.
export function diffLists(prev, next) {
  const before = new Set((prev ?? []).map((s) => s.symbol))
  const after  = new Set(next.map((s) => s.symbol))
  return {
    added:   [...after].filter((s) => !before.has(s)).sort(),
    removed: [...before].filter((s) => !after.has(s)).sort(),
  }
}
