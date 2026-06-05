/**
 * App.jsx  —  Root component
 * --------------------------
 * Renders the sticky tab bar and swaps the active tab panel.
 * All market data fetching happens inside the individual tab components.
 */
import { useState } from 'react'
import { MacroOverview }     from './components/tabs/MacroOverview'
import { ThemeTracker }      from './components/tabs/ThemeTracker'
import { SectorRS }          from './components/tabs/SectorRS'
import { Universe }          from './components/tabs/Universe'
import { Movers }            from './components/tabs/Movers'
import { BreadthIndicators } from './components/tabs/BreadthIndicators'
import { MySetups }          from './components/tabs/MySetups'

const TABS = [
  { id: 'theme-tracker', label: 'Theme Tracker',     component: ThemeTracker      },
  { id: 'sector-rs',     label: 'Sector Strength',   component: SectorRS          },
  { id: 'universe',      label: 'Universe',          component: Universe          },
  { id: 'movers',        label: 'Movers',            component: Movers            },
  { id: 'macro-overview',label: 'Macro Overview',    component: MacroOverview     },
  { id: 'breadth',       label: 'Breadth Indicators',component: BreadthIndicators },
  { id: 'my-setups',     label: 'Trade Log',         component: MySetups          },
]

export default function App() {
  const [activeTab, setActiveTab] = useState('macro-overview')
  const ActiveComponent = TABS.find((t) => t.id === activeTab)?.component

  // Wide, column-heavy tabs (Universe screener, Trade Log) get a roomier shell.
  const WIDE_TABS = ['universe', 'movers', 'my-setups']
  const shellWidth = WIDE_TABS.includes(activeTab) ? 'max-w-[1800px]' : 'max-w-7xl'

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      {/* Sticky header + tab nav */}
      <header className="sticky top-0 z-20 bg-gray-900/95 backdrop-blur-sm border-b border-gray-800">
        <div className={`${shellWidth} mx-auto px-4 sm:px-6`}>
          {/* Brand bar */}
          <div className="flex items-center justify-between py-3">
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <span className="text-base font-bold tracking-tight text-white">Market Dashboard</span>
            </div>
            <span className="text-xs text-gray-500">
              {new Date().toLocaleDateString('en-US', {
                weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
              })}
            </span>
          </div>

          {/* Tab bar */}
          <nav className="flex overflow-x-auto -mb-px">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'border-blue-500 text-blue-400'
                    : 'border-transparent text-gray-500 hover:text-gray-300 hover:border-gray-600'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {/* Active tab content */}
      <main className={`${shellWidth} mx-auto px-4 sm:px-6 py-6`}>
        {ActiveComponent && <ActiveComponent />}
      </main>
    </div>
  )
}
