// At most `max` tasks at once. Card charts go through this: a whole grid asking at once rate-limits
// Yahoo, and fills the browser's six connections so other requests (the trade log) stall behind them.
export function createQueue(max) {
  let live = 0
  const waiting = []

  function next() {
    while (live < max && waiting.length) {
      const { task, resolve, reject } = waiting.shift()
      live++
      Promise.resolve().then(task).then(resolve, reject).finally(() => { live--; next() })
    }
  }

  return (task) => new Promise((resolve, reject) => {
    waiting.push({ task, resolve, reject })
    next()
  })
}

export const chartQueue = createQueue(4)
