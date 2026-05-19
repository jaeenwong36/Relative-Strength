/**
 * refreshRateLimiter.js
 * ---------------------
 * Shared 5-minute cooldown across all data-refresh endpoints.
 * Both sectorRSService and themeTrackerService import this so that
 * refreshing either one blocks the other for the cooldown period.
 */

export const COOLDOWN_MS = 2 * 60_000  // 2 minutes

let lastRefreshAt = 0

export function checkCooldown() {
  const now  = Date.now()
  const wait = COOLDOWN_MS - (now - lastRefreshAt)
  if (wait > 0) {
    return { limited: true, retryAfterSecs: Math.ceil(wait / 1000) }
  }
  return { limited: false, retryAfterSecs: 0 }
}

export function markRefreshed() {
  lastRefreshAt = Date.now()
  return lastRefreshAt
}

export function getLastRefreshedAt() {
  return lastRefreshAt
}
