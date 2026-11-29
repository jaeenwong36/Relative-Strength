/**
 * SessionDot.jsx
 * --------------
 * Small pinging status dot for the current US equity session (see
 * useMarketSession) — shared between the app header and the Landing nav.
 */

const SESSION_DOT = {
  open:   { ping: true,  dot: 'bg-emerald-500', pingColor: 'bg-emerald-400' },
  pre:    { ping: true,  dot: 'bg-amber-500',   pingColor: 'bg-amber-400'   },
  post:   { ping: true,  dot: 'bg-amber-500',   pingColor: 'bg-amber-400'   },
  closed: { ping: false, dot: 'bg-gray-600',    pingColor: ''               },
}

export function SessionDot({ session }) {
  const dot = SESSION_DOT[session]
  return (
    <span className="relative flex h-2 w-2">
      {dot.ping && (
        <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${dot.pingColor}`} />
      )}
      <span className={`relative inline-flex rounded-full h-2 w-2 ${dot.dot}`} />
    </span>
  )
}
