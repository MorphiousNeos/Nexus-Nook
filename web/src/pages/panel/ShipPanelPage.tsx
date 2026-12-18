import { useEffect, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useSession } from '../../SessionContext'
import { operational } from '../../services/fleetInsights'
import {
  sounding,
  timerState,
  useFullscreen,
  useNow,
  usePanelPrefs,
  useWakeLock,
} from '../../services/panelStore'
import {
  ChecklistBay,
  HangarBay,
  HaulBay,
  Key,
  NotesBay,
  OpsBay,
  ShipBay,
  TimersBay,
} from './PanelBays'

/**
 * Ship Panel.
 *
 * A full-screen, touch-first page for a tablet or phone sitting beside the
 * player's rig. It runs outside the app shell — no rail, no bottom bar — so
 * every pixel goes to the bays.
 *
 * Honesty rule: the panel never shows game telemetry, because the Nook cannot
 * read the game. Ship, hauling and ops bays show the player's own Nook
 * records (and their touch keys write back to them). Timers, the checklist
 * and the scratchpad are set by the player and stay on this device.
 */
export default function ShipPanelPage() {
  const { state } = useSession()
  const { prefs, update } = usePanelPrefs()
  const now = useNow(250)
  const wake = useWakeLock()
  const full = useFullscreen()

  const ships = useMemo(() => operational(state?.fleet ?? []), [state?.fleet])
  const ship =
    ships.find((s) => s.id === prefs.shipId) ?? ships.find((s) => s.isPrimary) ?? ships[0]

  // Fire each timer's alert once, the first tick after it reaches zero.
  useEffect(() => {
    const due = prefs.timers.filter((t) => !t.alerted && timerState(t, now) === 'done')
    if (due.length === 0) return
    sounding()
    update((prev) => ({
      ...prev,
      timers: prev.timers.map((t) => (due.some((d) => d.id === t.id) ? { ...t, alerted: true } : t)),
    }))
  }, [now, prefs.timers, update])

  const date = new Date(now)
  const local = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const utc = date.toISOString().slice(11, 16)

  return (
    <div
      className={`nn-panel flex min-h-[100dvh] flex-col landscape:md:h-[100dvh] bg-hull-950 text-hull-100 ${
        prefs.night ? 'nn-panel-night' : ''
      }`}
    >
      {/* Top strip: identity, clocks, device keys. */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-hull-925 px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <img src="./icon.svg" alt="" width={24} height={24} className="h-6 w-6" aria-hidden />
          <div className="min-w-0">
            <p className="font-display text-xs font-semibold uppercase tracking-[0.25em] text-brand-200">
              Ship panel
            </p>
            <p className="truncate font-mono text-[11px] text-hull-400">
              {ship ? ship.name || ship.model : 'No ship selected'}
            </p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-3 font-mono tabular-nums">
          <div className="text-right">
            <p className="text-[9px] uppercase tracking-widest text-hull-500">Local</p>
            <p className="text-lg leading-none text-hull-100">{local}</p>
          </div>
          <div className="text-right">
            <p className="text-[9px] uppercase tracking-widest text-hull-500">UTC</p>
            <p className="text-lg leading-none text-accent-300">{utc}</p>
          </div>
        </div>
        <nav aria-label="Panel controls" className="flex w-full flex-wrap gap-1.5 sm:w-auto">
          <Key
            tone="caution"
            active={prefs.night}
            onClick={() => update((p) => ({ ...p, night: !p.night }))}
            label="Night display"
          >
            Night
          </Key>
          {wake.supported && (
            <Key tone="accent" active={wake.active} onClick={wake.toggle} label="Keep screen awake">
              {wake.active ? 'Awake' : 'Keep awake'}
            </Key>
          )}
          {full.supported && (
            <Key active={full.on} onClick={full.toggle} label="Full screen">
              {full.on ? 'Exit full' : 'Full screen'}
            </Key>
          )}
          <Link
            to="/overview"
            className="nn-key inline-flex min-h-[44px] items-center border border-line-strong bg-hull-800 px-3 font-mono text-xs font-semibold uppercase tracking-wider text-hull-300 hover:bg-hull-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
          >
            Exit
          </Link>
        </nav>
      </header>

      {/* Bays. Landscape tablets get three columns that each scroll on their
          own, so nothing important falls below the fold. Portrait stacks and
          the page scrolls instead. */}
      <main className="grid flex-1 grid-cols-1 gap-2 p-2 sm:grid-cols-2 sm:gap-3 sm:p-3 landscape:md:min-h-0 landscape:md:grid-cols-3 landscape:md:grid-rows-[minmax(0,1fr)_minmax(0,1fr)] landscape:md:overflow-hidden">
        <ShipBay ship={ship} ships={ships} onPick={(id) => update((p) => ({ ...p, shipId: id }))} now={now} />
        <div className="grid min-h-0 grid-cols-1 gap-2 sm:gap-3 landscape:md:row-span-2 landscape:md:grid-rows-[minmax(0,1fr)_auto]">
          <TimersBay prefs={prefs} now={now} update={update} />
          <HangarBay />
        </div>
        <ChecklistBay ship={ship} prefs={prefs} update={update} />
        <HaulBay />
        <div className="grid min-h-0 grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-2 sm:gap-3 landscape:md:col-span-1 landscape:md:grid-cols-1 landscape:md:grid-rows-[auto_minmax(0,1fr)]">
          <OpsBay />
          <NotesBay prefs={prefs} update={update} />
        </div>
      </main>

      <p className="px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-center font-mono text-[10px] uppercase tracking-widest text-hull-600">
        Nothing here is read from the game. Ship, haul and crew data come from your Nook; timers, steps and
        notes stay on this device.
      </p>
    </div>
  )
}
