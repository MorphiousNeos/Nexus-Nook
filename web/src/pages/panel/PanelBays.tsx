import { useState, type ReactNode } from 'react'
import { useSession } from '../../SessionContext'
import type { Availability, Ship } from '../../services/types'
import {
  AVAILABILITY_LABEL,
  ROLE_LABEL,
  daysUntilInsuranceLapse,
} from '../../services/fleetInsights'
import { activeContracts, contractName, formatAuec } from '../../services/haulingInsights'
import {
  EXEC_PHASE_STYLE,
  formatCountdown,
  isLightLit,
  useExecTimer,
} from '../../services/execTimer'
import {
  defaultChecklist,
  flightElapsed,
  primeAudio,
  timerRemaining,
  timerState,
  uid,
  type ChecklistItem,
  type PanelPrefs,
  type PanelTimer,
} from '../../services/panelStore'

type Update = (fn: (prev: PanelPrefs) => PanelPrefs) => void

/* ------------------------------------------------------------------ frame -- */

/**
 * One bay of the panel. Corner brackets and a stencilled caption give the
 * panel its own instrument look, distinct from the app's rounded cards, while
 * staying on the Nook palette (brand violet for identity, accent cyan for
 * anything live).
 */
export function Bay({
  code,
  title,
  live,
  action,
  children,
  className = '',
}: {
  code: string
  title: string
  live?: boolean
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={`nn-bay relative flex min-h-0 flex-col border border-line bg-hull-900/80 p-3 sm:p-4 ${className}`}
    >
      <span aria-hidden className="nn-bay-corner nn-bay-tl" />
      <span aria-hidden className="nn-bay-corner nn-bay-tr" />
      <span aria-hidden className="nn-bay-corner nn-bay-bl" />
      <span aria-hidden className="nn-bay-corner nn-bay-br" />
      <header className="mb-3 flex items-center gap-2">
        <span className="rounded-sm bg-brand-900/60 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-widest text-brand-200">
          {code}
        </span>
        <h2 className="font-display text-xs font-semibold uppercase tracking-[0.2em] text-hull-200">
          {title}
        </h2>
        {live && (
          <span
            aria-label="Live"
            className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-400 motion-reduce:animate-none"
          />
        )}
        <span aria-hidden className="h-px flex-1 bg-line-subtle" />
        {action}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </section>
  )
}

/** Large touch key. Every control on the panel is at least 44px tall. */
export function Key({
  children,
  onClick,
  tone = 'default',
  active,
  disabled,
  className = '',
  label,
}: {
  children: ReactNode
  onClick?: () => void
  tone?: 'default' | 'brand' | 'accent' | 'positive' | 'caution' | 'danger'
  active?: boolean
  disabled?: boolean
  className?: string
  label?: string
}) {
  const tones: Record<string, string> = {
    default: active
      ? 'border-hull-400 bg-hull-700 text-hull-100'
      : 'border-line-strong bg-hull-800 text-hull-300 hover:bg-hull-700',
    brand: active
      ? 'border-brand-400 bg-brand-700 text-white shadow-glow-brand'
      : 'border-brand-700/70 bg-brand-950/60 text-brand-200 hover:bg-brand-900/70',
    accent: active
      ? 'border-accent-300 bg-accent-700 text-white shadow-glow-accent'
      : 'border-accent-700/70 bg-accent-950/60 text-accent-200 hover:bg-accent-950',
    positive: active
      ? 'border-positive-400 bg-positive-700 text-white'
      : 'border-positive-700/70 bg-positive-950/60 text-positive-300 hover:bg-positive-900/50',
    caution: active
      ? 'border-caution-400 bg-caution-900 text-caution-300'
      : 'border-caution-900 bg-caution-950/60 text-caution-300 hover:bg-caution-900/50',
    danger: active
      ? 'border-danger-400 bg-danger-800 text-white'
      : 'border-danger-900 bg-danger-950/60 text-danger-300 hover:bg-danger-900/50',
  }
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      aria-label={label}
      className={`nn-key min-h-[44px] select-none border px-3 py-2 font-mono text-xs font-semibold uppercase tracking-wider transition duration-snap ease-ui active:translate-y-px active:brightness-125 disabled:cursor-not-allowed disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${tones[tone]} ${className}`}
    >
      {children}
    </button>
  )
}

function Readout({ label, value, tone = 'text-hull-100' }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <p className="font-mono text-[10px] uppercase tracking-widest text-hull-500">{label}</p>
      <p className={`truncate font-mono text-sm ${tone}`}>{value}</p>
    </div>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-sm text-hull-500">{children}</p>
}

/* ------------------------------------------------------------------- ship -- */

const AVAILABILITY_ORDER: Availability[] = ['ready', 'stored', 'claiming', 'maintenance']
const AVAILABILITY_TONE: Record<Availability, 'positive' | 'default' | 'caution' | 'danger'> = {
  ready: 'positive',
  stored: 'default',
  claiming: 'caution',
  maintenance: 'danger',
}

function insuranceText(ship: Ship, now: number): { text: string; tone: string } {
  if (ship.insurance.type === 'lti') return { text: 'LTI', tone: 'text-positive-300' }
  if (ship.insurance.type === 'none') return { text: 'None', tone: 'text-hull-400' }
  const days = daysUntilInsuranceLapse(ship, now)
  if (days === null) return { text: 'Timed', tone: 'text-hull-300' }
  if (days <= 0) return { text: 'Lapsed', tone: 'text-danger-300' }
  return { text: `${days}d left`, tone: days <= 14 ? 'text-caution-300' : 'text-hull-200' }
}

export function ShipBay({ ship, ships, onPick, now }: {
  ship: Ship | undefined
  ships: Ship[]
  onPick: (id: string) => void
  now: number
}) {
  const { updateShip } = useSession()
  const [busy, setBusy] = useState(false)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Bay
      code="01"
      title="Ship"
      action={
        ships.length > 1 ? (
          <select
            aria-label="Choose ship"
            value={ship?.id ?? ''}
            onChange={(e) => onPick(e.target.value)}
            className="min-h-[36px] max-w-[11rem] truncate border border-line-strong bg-hull-950 px-2 font-mono text-xs text-hull-200 focus:border-brand-500 focus:outline-none"
          >
            {ships.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name || s.model}
              </option>
            ))}
          </select>
        ) : undefined
      }
    >
      {!ship ? (
        <Empty>
          Add a ship on the Fleet page and it shows up here. Owned and loaner hulls can be picked.
        </Empty>
      ) : (
        <div className="space-y-3">
          <div>
            <p className="font-display text-xl font-semibold leading-tight text-hull-100 sm:text-2xl">
              {ship.name || ship.model}
            </p>
            <p className="font-mono text-xs uppercase tracking-wider text-hull-400">
              {[ship.manufacturer, ship.model].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Readout label="Role" value={ROLE_LABEL[ship.configurationRole] ?? '—'} />
            <Readout label="Insurance" {...(() => {
              const i = insuranceText(ship, now)
              return { value: i.text, tone: i.tone }
            })()} />
            <Readout
              label="Last flown"
              value={ship.lastFlownAt ? new Date(ship.lastFlownAt).toLocaleDateString() : '—'}
            />
          </div>
          <div>
            <p className="mb-1.5 font-mono text-[10px] uppercase tracking-widest text-hull-500">
              Status
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {AVAILABILITY_ORDER.map((a) => (
                <Key
                  key={a}
                  tone={AVAILABILITY_TONE[a]}
                  active={ship.availability === a}
                  disabled={busy}
                  onClick={() => run(() => updateShip(ship.id, { availability: a }))}
                >
                  {AVAILABILITY_LABEL[a]}
                </Key>
              ))}
            </div>
          </div>
          <Key
            tone="brand"
            className="w-full"
            disabled={busy}
            onClick={() => run(() => updateShip(ship.id, { lastFlownAt: new Date().toISOString() }))}
          >
            Log flight today
          </Key>
        </div>
      )}
    </Bay>
  )
}

/* ----------------------------------------------------------------- timers -- */

const PRESETS_MIN = [1, 5, 10, 15, 30, 60]

function TimerRow({ timer, now, update }: { timer: PanelTimer; now: number; update: Update }) {
  const [editing, setEditing] = useState(false)
  const state = timerState(timer, now)
  const remaining = timerRemaining(timer, now)
  const progress = timer.durationMs > 0 ? 1 - remaining / timer.durationMs : 0

  const patch = (p: Partial<PanelTimer>) =>
    update((prev) => ({
      ...prev,
      timers: prev.timers.map((t) => (t.id === timer.id ? { ...t, ...p } : t)),
    }))

  const start = () => {
    primeAudio()
    patch({ endsAt: Date.now() + remaining, pausedRemainingMs: undefined, alerted: false })
  }
  const pause = () => patch({ endsAt: undefined, pausedRemainingMs: remaining })
  const reset = () => patch({ endsAt: undefined, pausedRemainingMs: undefined, alerted: false })

  const color =
    state === 'done'
      ? 'text-caution-300 animate-pulse motion-reduce:animate-none'
      : state === 'running'
        ? 'text-accent-300'
        : 'text-hull-200'

  return (
    <div className="border border-line-subtle bg-hull-950/60 p-2.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setEditing((e) => !e)}
          className="min-h-[32px] min-w-0 flex-1 truncate text-left font-mono text-[11px] uppercase tracking-widest text-hull-400 hover:text-hull-200"
          aria-expanded={editing}
        >
          {timer.label} <span className="text-hull-600">· {Math.round(timer.durationMs / 60_000)}m</span>
        </button>
        <span className={`font-mono text-2xl tabular-nums sm:text-3xl ${color}`}>
          {state === 'done' ? '00:00' : formatCountdown(remaining)}
        </span>
      </div>
      <div className="my-2 h-1 bg-hull-800" aria-hidden>
        <div
          className={`h-full ${state === 'done' ? 'bg-caution-400' : 'bg-accent-400'} transition-[width] duration-ui`}
          style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
        />
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {state === 'running' ? (
          <Key tone="accent" active onClick={pause}>Pause</Key>
        ) : (
          <Key tone="accent" onClick={state === 'done' ? reset : start}>
            {state === 'done' ? 'Clear' : state === 'paused' ? 'Resume' : 'Start'}
          </Key>
        )}
        <Key onClick={reset} disabled={state === 'idle'}>Reset</Key>
      </div>
      {editing && (
        <div className="mt-2 space-y-2 border-t border-line-subtle pt-2">
          <input
            aria-label="Timer name"
            value={timer.label}
            maxLength={24}
            onChange={(e) => patch({ label: e.target.value })}
            className="min-h-[40px] w-full border border-line-strong bg-hull-950 px-2 font-mono text-sm text-hull-100 focus:border-brand-500 focus:outline-none"
          />
          <div className="grid grid-cols-3 gap-1.5">
            {PRESETS_MIN.map((m) => (
              <Key
                key={m}
                active={timer.durationMs === m * 60_000}
                onClick={() =>
                  patch({
                    durationMs: m * 60_000,
                    endsAt: undefined,
                    pausedRemainingMs: undefined,
                    alerted: false,
                  })
                }
              >
                {m}m
              </Key>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function TimersBay({ prefs, now, update }: { prefs: PanelPrefs; now: number; update: Update }) {
  const flightOn = prefs.flightStartedAt !== undefined
  const elapsed = flightElapsed(prefs, now)

  const toggleFlight = () =>
    update((prev) =>
      prev.flightStartedAt !== undefined
        ? { ...prev, flightStartedAt: undefined, flightBankedMs: flightElapsed(prev, Date.now()) }
        : { ...prev, flightStartedAt: Date.now() },
    )

  return (
    <Bay code="02" title="Timers" live={prefs.timers.some((t) => timerState(t, now) === 'running') || flightOn}>
      <div className="space-y-2">
        <div className="flex items-center gap-2 border border-brand-900 bg-brand-950/30 p-2.5">
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[10px] uppercase tracking-widest text-brand-300">Flight clock</p>
            <p className="font-mono text-2xl tabular-nums text-hull-100">{formatCountdown(elapsed)}</p>
          </div>
          <Key tone="brand" active={flightOn} onClick={toggleFlight}>
            {flightOn ? 'Stop' : 'Start'}
          </Key>
          <Key
            disabled={flightOn || elapsed === 0}
            onClick={() => update((prev) => ({ ...prev, flightBankedMs: 0 }))}
          >
            Zero
          </Key>
        </div>
        {prefs.timers.map((t) => (
          <TimerRow key={t.id} timer={t} now={now} update={update} />
        ))}
        <p className="text-[11px] text-hull-500">Tap a timer's name to rename it or change its length.</p>
      </div>
    </Bay>
  )
}

/* ----------------------------------------------------------------- hangar -- */

export function HangarBay() {
  const { info, source } = useExecTimer()
  const style = info ? EXEC_PHASE_STYLE[info.phase] : null
  const tone =
    info?.phase === 'open' ? 'text-positive-300' : info?.phase === 'charging' ? 'text-danger-300' : 'text-hull-300'

  return (
    <Bay code="03" title="Exec hangar" live={!!info}>
      {!info || !style ? (
        <Empty>
          No timing yet. Calibrate it on the Servers page when you can see the hangar lights, or wait for
          community reports to load.
        </Empty>
      ) : (
        <div className="space-y-2">
          <div className="flex items-end justify-between gap-2">
            <div>
              <p className={`font-display text-lg font-semibold tracking-widest ${tone}`}>{style.label}</p>
              <p className="font-mono text-[11px] uppercase tracking-wider text-hull-500">{style.short}</p>
            </div>
            <p className="font-mono text-3xl tabular-nums text-hull-100">{formatCountdown(info.msToNext)}</p>
          </div>
          <div className="flex gap-1.5" aria-label={`${info.lights} of 5 lights lit`}>
            {Array.from({ length: 5 }, (_, i) => (
              <span
                key={i}
                className={`h-3 flex-1 border ${
                  isLightLit(info, i)
                    ? 'border-positive-400 bg-positive-500 shadow-[0_0_10px_rgba(16,185,129,0.6)]'
                    : info.phase === 'charging'
                      ? 'border-danger-800 bg-danger-900'
                      : 'border-line bg-hull-800'
                }`}
              />
            ))}
          </div>
          <p className="text-[11px] text-hull-500">
            {source === 'local' ? 'Using your own calibration.' : 'Using Nook community reports.'} Estimated from the
            known cycle, not read from the game.
          </p>
        </div>
      )}
    </Bay>
  )
}

/* -------------------------------------------------------------- checklist -- */

export function ChecklistBay({ ship, prefs, update }: { ship: Ship | undefined; prefs: PanelPrefs; update: Update }) {
  const key = ship?.id ?? '_default'
  const items = prefs.checklists[key] ?? null
  const list = items ?? defaultChecklist()
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)

  const save = (next: ChecklistItem[]) =>
    update((prev) => ({ ...prev, checklists: { ...prev.checklists, [key]: next } }))

  const done = list.filter((i) => i.done).length

  return (
    <Bay
      code="04"
      title="Pre-flight"
      action={
        <span className="font-mono text-xs tabular-nums text-hull-400">
          {done}/{list.length}
        </span>
      }
    >
      <div className="space-y-1.5">
        {list.map((item) => (
          <div key={item.id} className="flex items-stretch gap-1.5">
            <button
              type="button"
              onClick={() => save(list.map((i) => (i.id === item.id ? { ...i, done: !i.done } : i)))}
              aria-pressed={item.done}
              className={`flex min-h-[44px] flex-1 items-center gap-3 border px-3 text-left text-sm transition duration-snap ease-ui ${
                item.done
                  ? 'border-positive-700/70 bg-positive-950/50 text-positive-300'
                  : 'border-line-strong bg-hull-950/60 text-hull-200 hover:bg-hull-800'
              }`}
            >
              <span
                aria-hidden
                className={`grid h-5 w-5 shrink-0 place-items-center border font-mono text-xs ${
                  item.done ? 'border-positive-400 bg-positive-600 text-white' : 'border-hull-500'
                }`}
              >
                {item.done ? '✓' : ''}
              </span>
              <span className={item.done ? 'line-through decoration-positive-700' : ''}>{item.text}</span>
            </button>
            {editing && (
              <Key
                tone="danger"
                label={`Remove ${item.text}`}
                onClick={() => save(list.filter((i) => i.id !== item.id))}
              >
                ✕
              </Key>
            )}
          </div>
        ))}
        {list.length === 0 && <Empty>No steps yet. Add your own below.</Empty>}
        {editing && (
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault()
              const text = draft.trim()
              if (!text) return
              save([...list, { id: uid(), text, done: false }])
              setDraft('')
            }}
          >
            <input
              aria-label="New step"
              value={draft}
              maxLength={60}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="New step"
              className="min-h-[44px] min-w-0 flex-1 border border-line-strong bg-hull-950 px-3 text-sm text-hull-100 placeholder-hull-600 focus:border-brand-500 focus:outline-none"
            />
            <Key tone="brand" disabled={!draft.trim()}>Add</Key>
          </form>
        )}
        <div className="grid grid-cols-2 gap-1.5 pt-1">
          <Key onClick={() => save(list.map((i) => ({ ...i, done: false })))} disabled={done === 0}>
            Reset all
          </Key>
          <Key tone="brand" active={editing} onClick={() => setEditing((e) => !e)}>
            {editing ? 'Done editing' : 'Edit steps'}
          </Key>
        </div>
      </div>
    </Bay>
  )
}

/* ---------------------------------------------------------------- hauling -- */

export function HaulBay() {
  const { state, updateHauling } = useSession()
  const [busy, setBusy] = useState(false)
  const contracts = activeContracts(state?.hauling ?? [])
  const contract = contracts.find((c) => (c.stops ?? []).some((s) => !s.done))
  const stops = contract?.stops ?? []
  const next = stops.find((s) => !s.done)
  const doneCount = stops.filter((s) => s.done).length

  const markDone = async () => {
    if (!contract || !next) return
    setBusy(true)
    try {
      await updateHauling(contract.id, {
        stops: stops.map((s) => (s.id === next.id ? { ...s, done: true } : s)),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Bay code="05" title="Next stop">
      {!contract || !next ? (
        <Empty>No open hauling stops. Add a contract on the Hauling page to see your next stop here.</Empty>
      ) : (
        <div className="space-y-2">
          <p className="truncate font-mono text-[11px] uppercase tracking-widest text-hull-500">
            {contractName(contract)} · stop {doneCount + 1} of {stops.length}
          </p>
          <div className="flex items-center gap-3">
            <span
              className={`border px-2 py-1 font-mono text-xs font-semibold uppercase tracking-widest ${
                next.kind === 'pickup'
                  ? 'border-accent-700 bg-accent-950/60 text-accent-200'
                  : 'border-brand-700 bg-brand-950/60 text-brand-200'
              }`}
            >
              {next.kind === 'pickup' ? 'Pick up' : 'Drop off'}
            </span>
            <p className="min-w-0 truncate font-display text-lg font-semibold text-hull-100">
              {next.location || 'Unnamed location'}
            </p>
          </div>
          <p className="font-mono text-sm text-hull-300">
            {next.scu} SCU {next.commodity ? `· ${next.commodity}` : ''}
          </p>
          {contract.reward ? (
            <p className="font-mono text-xs text-hull-500">Contract pays {formatAuec(contract.reward)}</p>
          ) : null}
          <Key tone="positive" className="w-full" disabled={busy} onClick={markDone}>
            Stop done
          </Key>
        </div>
      )}
    </Bay>
  )
}

/* -------------------------------------------------------------------- ops -- */

export function OpsBay() {
  const { state } = useSession()
  const open = (state?.opsSessions ?? []).filter((s) => !s.closed)
  const session = open[0]

  if (!session) {
    return (
      <Bay code="06" title="Crew op">
        <Empty>No open crew op. Start one on the Mining Ops page to track the take and splits here.</Empty>
      </Bay>
    )
  }

  const entries = Array.isArray(session.entries) ? session.entries : []
  const crew = Array.isArray(session.crew) ? session.crew : []
  const income = entries.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0)
  const costs = entries.filter((e) => e.amount < 0).reduce((a, e) => a + e.amount, 0)
  const net = income + costs
  const totalShares = crew.reduce((a, c) => a + (Number.isFinite(c.shares) ? c.shares : 0), 0)
  const perShare = totalShares > 0 ? net / totalShares : 0

  return (
    <Bay code="06" title="Crew op">
      <div className="space-y-2">
        <p className="truncate font-display text-base font-semibold text-hull-100">{session.name || 'Untitled op'}</p>
        <div className="grid grid-cols-2 gap-2">
          <Readout label="Income" value={formatAuec(income)} tone="text-positive-300" />
          <Readout label="Costs" value={formatAuec(Math.abs(costs))} tone="text-danger-300" />
          <Readout label="Net" value={formatAuec(net)} />
          <Readout label={`Per share (${crew.length} crew)`} value={formatAuec(perShare)} tone="text-accent-300" />
        </div>
        {open.length > 1 && (
          <p className="text-[11px] text-hull-500">Showing the first of {open.length} open ops.</p>
        )}
      </div>
    </Bay>
  )
}

/* ------------------------------------------------------------------ notes -- */

export function NotesBay({ prefs, update }: { prefs: PanelPrefs; update: Update }) {
  return (
    <Bay
      code="07"
      title="Scratchpad"
      action={
        prefs.notes ? (
          <button
            type="button"
            onClick={() => update((prev) => ({ ...prev, notes: '' }))}
            className="min-h-[32px] px-2 font-mono text-[11px] uppercase tracking-widest text-hull-500 hover:text-danger-300"
          >
            Clear
          </button>
        ) : undefined
      }
    >
      <textarea
        aria-label="Scratchpad"
        value={prefs.notes}
        onChange={(e) => update((prev) => ({ ...prev, notes: e.target.value }))}
        placeholder="Coordinates, contract numbers, who's on comms…"
        className="h-full min-h-[8rem] w-full resize-none border border-line-subtle bg-hull-950/60 p-3 font-mono text-sm text-hull-100 placeholder-hull-600 focus:border-brand-500 focus:outline-none"
      />
    </Bay>
  )
}
