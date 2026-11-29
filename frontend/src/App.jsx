/**
 * App.jsx  —  Root component
 * --------------------------
 * Renders the sticky tab bar and the tab panels. A tab mounts the first time it is
 * visited and then STAYS mounted (hidden when inactive), so a refresh that is still
 * running keeps its loading state and updates the tab even while you are on another
 * tab. All market data fetching happens inside the individual tab components; each
 * learns whether it is on screen from TabActiveContext (see lib/tabActivity.js).
 */
import { useState, useEffect, useRef } from 'react'
import { TabActiveContext } from './lib/tabActivity'
import { MarketTape }        from './components/MarketTape'
import { SessionDot }        from './components/SessionDot'
import { Landing }           from './components/Landing'
import { PanelEdges }        from './components/PanelEdges'
import { loadPanelWidth, panelWidthVar } from './lib/panelWidth'
import { useMarketSession, SESSION_LABELS } from './hooks/useMarketSession'
import { MacroOverview }     from './components/tabs/MacroOverview'
import { ThemeTracker }      from './components/tabs/ThemeTracker'
import { SectorRS }          from './components/tabs/SectorRS'
import { Universe }          from './components/tabs/Universe'
import { Movers }            from './components/tabs/Movers'
import { BreadthIndicators } from './components/tabs/BreadthIndicators'
import { MySetups }          from './components/tabs/MySetups'
import { Commentary }        from './components/tabs/Commentary'

const TABS = [
  { id: 'theme-tracker', label: 'Theme Tracker',     component: ThemeTracker      },
  { id: 'sector-rs',     label: 'Sector Strength',   component: SectorRS          },
  { id: 'universe',      label: 'Universe',          component: Universe          },
  { id: 'movers',        label: 'Movers',            component: Movers            },
  { id: 'macro-overview',label: 'Macro Overview',    component: MacroOverview     },
  { id: 'commentary',    label: 'Commentary',        component: Commentary        },
  { id: 'breadth',       label: 'Breadth Indicators',component: BreadthIndicators },
  { id: 'my-setups',     label: 'Trade Log',         component: MySetups          },
]

// Tabs that fill the window and have draggable side edges; the rest keep the 1800px shell.
const RESIZABLE_TABS = new Set(['theme-tracker', 'sector-rs', 'universe', 'movers'])
const FIXED_SHELL_W = '1800px'

// Landing fade-out length — keep in sync with .landing in index.css
const LEAVE_MS = 480

// Session label color — dot styling itself lives in SessionDot.jsx
const SESSION_TEXT = {
  open:   'text-emerald-400',
  pre:    'text-amber-400',
  post:   'text-amber-400',
  closed: 'text-gray-500',
}

export default function App() {
  // landing → leaving (dashboard mounted underneath, landing fading out) → app
  const [stage, setStage] = useState('landing')
  const [activeTab, setActiveTab] = useState('macro-overview')
  const [visited, setVisited] = useState(() => new Set(['macro-overview']))   // tabs opened so far stay mounted
  const [panelW, setPanelW] = useState(loadPanelWidth)   // px, or null = full width
  const rootRef  = useRef(null)
  const panelRef = useRef(null)
  const session = useMarketSession()

  const openTab = (id) => {
    setActiveTab(id)
    setVisited((v) => (v.has(id) ? v : new Set(v).add(id)))
  }

  // A modal left open in the tab we're leaving keeps its page-scroll lock; release it so other tabs still scroll.
  useEffect(() => { document.body.style.overflow = '' }, [activeTab])

  useEffect(() => {
    if (stage !== 'leaving') return
    const t = setTimeout(() => setStage('app'), LEAVE_MS)
    return () => clearTimeout(t)
  }, [stage])

  const enterApp = () => {
    if (stage !== 'landing') return
    setActiveTab('macro-overview')
    setStage('leaving')
  }

  // Only the tab content follows --panel-w (see PanelEdges for the drag); the header stays locked.
  const resizable = RESIZABLE_TABS.has(activeTab)
  const shellWidth  = 'w-[min(var(--panel-w),100%)]'
  const headerWidth = 'w-full'   // locked edge to edge; only the content below resizes

  const dashboard = (
    <div
      ref={rootRef}
      className="min-h-screen bg-gray-900 text-white"
      style={{ '--panel-w': resizable ? panelWidthVar(panelW) : FIXED_SHELL_W }}
    >
      {/* Sticky header: market tape + brand bar + tab nav */}
      <header className="sticky top-0 z-20 bg-gray-900/95 backdrop-blur-sm border-b border-gray-800">
        <div className="animate-settle-in" style={{ animationDelay: '80ms' }}>
          <MarketTape shellWidth={headerWidth} />
        </div>
        <div className={`${headerWidth} mx-auto px-4 sm:px-6`}>
          {/* Brand bar */}
          <div className="animate-settle-in flex items-center justify-between py-3" style={{ animationDelay: '140ms' }}>
            <div className="flex items-center gap-2.5">
              <SessionDot session={session} />
              <span className="text-lg font-extrabold tracking-tight text-white">Market Dashboard</span>
            </div>
            <div className="flex items-center gap-3">
              <span className={`text-[10px] font-semibold uppercase tracking-widest ${SESSION_TEXT[session]}`}>
                {SESSION_LABELS[session]}
              </span>
              <span className="text-gray-700 select-none">·</span>
              <span className="text-xs text-gray-500">
                {new Date().toLocaleDateString('en-US', {
                  weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
                })}
              </span>
            </div>
          </div>

          {/* Tab bar */}
          <nav className="animate-settle-in flex overflow-x-auto -mb-px" style={{ animationDelay: '200ms' }}>
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => openTab(tab.id)}
                className={`shrink-0 px-4 py-2.5 text-sm border-b-2 rounded-t-md transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'border-blue-500 text-white bg-gray-800 font-semibold'
                    : 'border-transparent text-gray-500 font-medium hover:text-gray-300 hover:border-gray-600 hover:bg-gray-800/30'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {/* Tab content: visited tabs stay mounted, only the active one is shown */}
      <main
        ref={panelRef}
        className={`relative animate-settle-in ${shellWidth} mx-auto px-4 sm:px-6 py-6`}
        style={{ animationDelay: '260ms', '--settle-from': '8px' }}
      >
        {resizable && <PanelEdges rootRef={rootRef} panelRef={panelRef} onCommit={setPanelW} />}
        {TABS.filter((t) => visited.has(t.id)).map(({ id, component: Tab }) => (
          <div key={id} hidden={id !== activeTab} className="animate-tab-in">
            <TabActiveContext.Provider value={id === activeTab}>
              <Tab />
            </TabActiveContext.Provider>
          </div>
        ))}
      </main>
    </div>
  )

  // Landing keeps one position in this tree so it never remounts (and re-samples its ticker
  // background) when the stage flips from landing to leaving.
  return (
    <>
      {stage !== 'landing' && dashboard}
      {stage !== 'app' && <Landing leaving={stage === 'leaving'} onGetStarted={enterApp} />}
    </>
  )
}
