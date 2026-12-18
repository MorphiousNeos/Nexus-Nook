// Ship Panel: device-local state.
//
// The panel is meant to sit on a tablet or phone beside the player's rig.
// Anything that belongs to the account (ships, hauling, ops) comes from the
// session store as usual. What lives here is the panel's own furniture —
// timers, checklists, the scratchpad, display preferences — which only make
// sense on the device the panel is running on, so they stay in localStorage
// and never touch the API.
//
// Nothing in this file reads from, or pretends to read from, the game.

import { useCallback, useEffect, useState } from 'react'

export const PANEL_KEY = 'nexus-nook:panel:v1'

export interface PanelTimer {
  id: string
  label: string
  /** Length the timer resets to. */
  durationMs: number
  /** Epoch ms the countdown hits zero. Set only while running. */
  endsAt?: number
  /** Time left when paused. Absent means "reset to full duration". */
  pausedRemainingMs?: number
  /** True once the zero alert has fired, so it fires once per run. */
  alerted?: boolean
}

export interface ChecklistItem {
  id: string
  text: string
  done: boolean
}

export interface PanelPrefs {
  /** Ship the panel is set up for. Falls back to the primary hull. */
  shipId?: string
  timers: PanelTimer[]
  /** Pre-flight checklists, one per ship id ("_default" before a ship exists). */
  checklists: Record<string, ChecklistItem[]>
  notes: string
  /** Red, dimmed display for flying in a dark room. */
  night: boolean
  /** Epoch ms the flight clock started, or undefined when stopped. */
  flightStartedAt?: number
  /** Time banked on the flight clock before the current run. */
  flightBankedMs: number
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

const MIN = 60_000

/** Generic starting steps. Every line is the player's to rename or delete. */
export function defaultChecklist(): ChecklistItem[] {
  return [
    'Power on',
    'Engines on',
    'Doors and ramp closed',
    'Request departure',
    'Set quantum destination',
  ].map((text) => ({ id: uid(), text, done: false }))
}

export function defaultTimers(): PanelTimer[] {
  return [
    { id: uid(), label: 'Timer A', durationMs: 5 * MIN },
    { id: uid(), label: 'Timer B', durationMs: 15 * MIN },
    { id: uid(), label: 'Timer C', durationMs: 30 * MIN },
  ]
}

function defaults(): PanelPrefs {
  return {
    timers: defaultTimers(),
    checklists: {},
    notes: '',
    night: false,
    flightBankedMs: 0,
  }
}

/** The blob is user-editable storage: accept only what has the right shape. */
function sanitize(raw: unknown): PanelPrefs {
  const base = defaults()
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Partial<PanelPrefs>
  const timers = Array.isArray(r.timers)
    ? r.timers.filter(
        (t): t is PanelTimer =>
          !!t &&
          typeof t.id === 'string' &&
          typeof t.label === 'string' &&
          typeof t.durationMs === 'number' &&
          Number.isFinite(t.durationMs) &&
          t.durationMs > 0,
      )
    : base.timers
  const checklists: Record<string, ChecklistItem[]> = {}
  if (r.checklists && typeof r.checklists === 'object') {
    for (const [key, list] of Object.entries(r.checklists)) {
      if (!Array.isArray(list)) continue
      checklists[key] = list.filter(
        (i): i is ChecklistItem =>
          !!i && typeof i.id === 'string' && typeof i.text === 'string',
      ).map((i) => ({ ...i, done: Boolean(i.done) }))
    }
  }
  return {
    shipId: typeof r.shipId === 'string' ? r.shipId : undefined,
    timers: timers.length ? timers : base.timers,
    checklists,
    notes: typeof r.notes === 'string' ? r.notes : '',
    night: Boolean(r.night),
    flightStartedAt:
      typeof r.flightStartedAt === 'number' && Number.isFinite(r.flightStartedAt)
        ? r.flightStartedAt
        : undefined,
    flightBankedMs:
      typeof r.flightBankedMs === 'number' && Number.isFinite(r.flightBankedMs)
        ? Math.max(0, r.flightBankedMs)
        : 0,
  }
}

function read(): PanelPrefs {
  try {
    const raw = localStorage.getItem(PANEL_KEY)
    return sanitize(raw ? JSON.parse(raw) : null)
  } catch {
    return defaults()
  }
}

function write(prefs: PanelPrefs): void {
  try {
    localStorage.setItem(PANEL_KEY, JSON.stringify(prefs))
  } catch {
    /* storage unavailable: the panel still works for this visit */
  }
}

/** Panel preferences with write-through persistence. */
export function usePanelPrefs() {
  const [prefs, setPrefs] = useState<PanelPrefs>(read)

  useEffect(() => {
    write(prefs)
  }, [prefs])

  const update = useCallback((fn: (prev: PanelPrefs) => PanelPrefs) => {
    setPrefs((prev) => fn(prev))
  }, [])

  return { prefs, update }
}

/** Re-render on an interval; the panel's clocks all share one tick. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}

/* ------------------------------------------------------------ timer math -- */

export function timerRemaining(t: PanelTimer, now: number): number {
  if (t.endsAt !== undefined) return Math.max(0, t.endsAt - now)
  if (t.pausedRemainingMs !== undefined) return t.pausedRemainingMs
  return t.durationMs
}

export function timerState(t: PanelTimer, now: number): 'idle' | 'running' | 'paused' | 'done' {
  if (t.endsAt !== undefined) return t.endsAt <= now ? 'done' : 'running'
  if (t.pausedRemainingMs !== undefined) return 'paused'
  return 'idle'
}

export function flightElapsed(prefs: PanelPrefs, now: number): number {
  const running = prefs.flightStartedAt !== undefined ? now - prefs.flightStartedAt : 0
  return prefs.flightBankedMs + Math.max(0, running)
}

/* --------------------------------------------------------------- alerts -- */

let audio: AudioContext | null = null

/**
 * Browsers only allow sound after a tap, so this is called from the Start
 * button to unlock audio before the alert ever needs it.
 */
export function primeAudio(): void {
  try {
    if (!audio) {
      const Ctx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Ctx) audio = new Ctx()
    }
    void audio?.resume()
  } catch {
    /* no audio on this device */
  }
}

/** Three short tones and a buzz where the device supports it. */
export function sounding(): void {
  try {
    navigator.vibrate?.([180, 90, 180, 90, 180])
  } catch {
    /* vibration unsupported */
  }
  if (!audio) return
  const start = audio.currentTime
  for (let i = 0; i < 3; i++) {
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.type = 'triangle'
    osc.frequency.value = i === 2 ? 1320 : 880
    const t0 = start + i * 0.22
    gain.gain.setValueAtTime(0.0001, t0)
    gain.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18)
    osc.connect(gain).connect(audio.destination)
    osc.start(t0)
    osc.stop(t0 + 0.2)
  }
}

/* ------------------------------------------------------- device controls -- */

/** Keep the screen on while the panel is up (Screen Wake Lock API). */
export function useWakeLock() {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator
  const [wanted, setWanted] = useState(false)
  const [active, setActive] = useState(false)

  useEffect(() => {
    if (!supported || !wanted) return
    let sentinel: WakeLockSentinel | null = null
    let cancelled = false

    const acquire = async () => {
      try {
        sentinel = await navigator.wakeLock.request('screen')
        if (cancelled) {
          void sentinel.release()
          return
        }
        setActive(true)
        sentinel.addEventListener('release', () => setActive(false))
      } catch {
        setActive(false)
      }
    }
    // The lock drops whenever the tab is hidden; take it back on return.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void acquire()
    }

    void acquire()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      void sentinel?.release()
      setActive(false)
    }
  }, [supported, wanted])

  return { supported, wanted, active, toggle: () => setWanted((w) => !w) }
}

export function useFullscreen() {
  const supported =
    typeof document !== 'undefined' && Boolean(document.documentElement.requestFullscreen)
  const [on, setOn] = useState(() => typeof document !== 'undefined' && !!document.fullscreenElement)

  useEffect(() => {
    const onChange = () => setOn(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen?.()
    else void document.documentElement.requestFullscreen?.().catch(() => {})
  }

  return { supported, on, toggle }
}
