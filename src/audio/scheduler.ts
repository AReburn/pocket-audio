/**
 * Look-ahead beat scheduler for the metronome (#10).
 *
 * A coarse timer (in a Worker, so a busy or throttled main thread doesn't
 * starve it) wakes up every ~25 ms and hands the caller every tick that falls
 * within the next ~100 ms of the AudioContext clock. The caller schedules its
 * sound at `beat.time`, so timing comes from the audio hardware, not from the
 * timer. Tick times are computed as `anchor + n * tickLength` rather than by
 * adding intervals, so they never drift.
 *
 * A "tick" is one subdivision step: with `subdivisions: 1` every tick is a
 * beat (`sub === 0`); with 2 there is an off-beat tick (`sub === 1`) between
 * beats, and so on. The pure functions (`createCursor`, `retime`, `advance`)
 * hold all the timing logic and are unit tested with a fake clock;
 * `createScheduler` only wires them to a clock and a timer.
 *
 * Practice features (#15, see `scheduler-practice.ts`): every tick carries a
 * `muted` flag (muted beat or silent gap-trainer bar), and the speed trainer
 * raises the tempo exactly on a bar boundary inside `advance`, so each tick
 * also carries the `bpm` it was scheduled at.
 */
import { isTickMuted, NO_PRACTICE, steppedTempo, type Practice } from './scheduler-practice';
export type { GapTrainer, Practice, SpeedTrainer } from './scheduler-practice';

export interface Beat {
  /** AudioContext time (seconds) at which the beat sounds. */
  time: number;
  /** Beat index within the bar, 0-based. */
  index: number;
  /** Subdivision index within the beat, 0-based. */
  sub: number;
  /** Bars since start, 0-based. */
  bar: number;
  /** Tempo this tick was scheduled at. Differs from the set tempo while the speed trainer ramps. */
  bpm: number;
  /** Silent (muted beat or gap-trainer bar): don't sound it, but it still counts. */
  muted: boolean;
}

export interface Meter {
  bpm: number;
  beatsPerBar: number;
  subdivisions: number;
}

export interface SchedulerOptions extends Meter, Partial<Practice> {
  /** How often the timer wakes up, in ms (default 25). */
  lookaheadMs?: number;
  /** How far ahead of `currentTime` ticks are handed out, in seconds (default 0.1). */
  scheduleAheadSec?: number;
  /** Delay from `start()` to the first beat, in seconds, so it isn't late (default 0.05). */
  startDelaySec?: number;
  /** Called once per tick, ahead of time, in time order. Schedule the sound at `beat.time`. */
  onBeat: (beat: Beat) => void;
}

export interface Scheduler {
  start(): void;
  stop(): void;
  /**
   * Change tempo, meter or practice settings while running. Takes effect from the next tick
   * (subdivisions: next beat). Setting a different `bpm` restarts the speed trainer's bar count.
   */
  update(opts: Partial<Omit<SchedulerOptions, 'onBeat'>>): void;
  readonly running: boolean;
}

export const DEFAULT_LOOKAHEAD_MS = 25;
export const DEFAULT_SCHEDULE_AHEAD_SEC = 0.1;
export const DEFAULT_START_DELAY_SEC = 0.05;

// ---------------------------------------------------------------------------
// Pure timing model

/** Position and grid of the next tick that has not been handed out yet. */
export interface Cursor extends Meter, Practice {
  /** Time of tick `n = 0` of the current grid segment. Re-set on every tempo change. */
  anchor: number;
  /** Ticks since `anchor` of the next tick. */
  n: number;
  /** Beat in bar, subdivision and bar count of the next tick. */
  index: number;
  sub: number;
  bar: number;
  /** Time of the last tick passed (handed out or skipped), or null before the first. */
  last: number | null;
  /** Subdivision change waiting for the next beat boundary. */
  pendingSubdivisions: number | null;
  /** Bars played since the tempo was last set or stepped (speed trainer). */
  speedBars: number;
}

/** Seconds between ticks. */
export function tickLength(m: Meter): number {
  return 60 / m.bpm / m.subdivisions;
}

/** Time of the cursor's next tick. */
export function nextTickTime(c: Cursor): number {
  return c.anchor + c.n * tickLength(c);
}

/** A cursor whose first tick (beat 0 of bar 0) sounds at `time`. */
export function createCursor(time: number, meter: Meter & Partial<Practice>): Cursor {
  const { bpm, beatsPerBar, subdivisions } = meter;
  return {
    bpm,
    beatsPerBar,
    subdivisions,
    ...NO_PRACTICE,
    ...definedPractice(meter),
    anchor: time,
    n: 0,
    index: 0,
    sub: 0,
    bar: 0,
    last: null,
    pendingSubdivisions: null,
    speedBars: 0,
  };
}

/** Only the practice fields that are present (an explicit `undefined` must not override a default). */
function definedPractice(p: Partial<Practice>): Partial<Practice> {
  const out: Partial<Practice> = {};
  if (p.muted !== undefined) out.muted = p.muted;
  if (p.gap !== undefined) out.gap = p.gap;
  if (p.speed !== undefined) out.speed = p.speed;
  return out;
}

/**
 * A bar has just been completed (the cursor is on beat 0 of the next one):
 * count it for the speed trainer and, every `bars` bars, step the tempo from
 * the next tick on. The grid is re-anchored there, so the step is exact.
 */
function completeBar(c: Cursor): void {
  c.bar++;
  const speed = c.speed;
  if (!speed || !(speed.bars > 0)) return;
  if (++c.speedBars < speed.bars) return;
  c.speedBars = 0;
  const bpm = steppedTempo(c.bpm, speed);
  if (bpm === c.bpm) return;
  c.anchor = nextTickTime(c);
  c.n = 0;
  c.bpm = bpm;
}

/** Start a new grid segment at the next tick with a new subdivision count. */
function applySubdivisions(c: Cursor, subdivisions: number): void {
  c.anchor = nextTickTime(c);
  c.n = 0;
  c.subdivisions = subdivisions;
  c.pendingSubdivisions = null;
}

/**
 * Apply a tempo or meter change without a hiccup. The bar position is kept.
 * - bpm: the next tick comes one new tick length after the last one (never
 *   before `now`), so slowing down or speeding up is immediate and smooth.
 * - beatsPerBar: immediate; if the bar is now shorter, the next beat starts a new bar.
 * - subdivisions: from the next beat, so the current beat finishes evenly.
 */
export function retime(c: Cursor, change: Partial<Meter & Practice>, now: number): Cursor {
  const next: Cursor = { ...c, ...definedPractice(change) };
  if (change.bpm !== undefined && change.bpm !== c.bpm) {
    next.bpm = change.bpm;
    next.speedBars = 0; // a manual tempo restarts the speed trainer's count
    if (c.last !== null) {
      next.anchor = Math.max(c.last + tickLength(next), now);
      next.n = 0;
    }
    // Before the first tick the start time stands (n is 0, so the anchor is the start).
  }
  if (change.beatsPerBar !== undefined) {
    next.beatsPerBar = change.beatsPerBar;
    if (next.sub === 0 && next.index >= next.beatsPerBar) {
      next.index = 0;
      completeBar(next);
    }
  }
  if (change.subdivisions !== undefined) {
    if (change.subdivisions === next.subdivisions) next.pendingSubdivisions = null;
    else if (next.sub === 0) applySubdivisions(next, change.subdivisions);
    else next.pendingSubdivisions = change.subdivisions;
  }
  return next;
}

/**
 * Every tick with a time in [from, until), and the cursor after them. Ticks
 * before `from` (the timer was starved for longer than the look-ahead) are
 * skipped rather than played late, keeping the grid's phase.
 */
export function advance(c: Cursor, from: number, until: number): { beats: Beat[]; cursor: Cursor } {
  const cur: Cursor = { ...c };
  const beats: Beat[] = [];
  for (;;) {
    if (cur.sub === 0 && cur.pendingSubdivisions !== null) applySubdivisions(cur, cur.pendingSubdivisions);
    const time = nextTickTime(cur);
    if (time >= until) break;
    if (time >= from) {
      beats.push({
        time,
        index: cur.index,
        sub: cur.sub,
        bar: cur.bar,
        bpm: cur.bpm,
        muted: isTickMuted(cur.index, cur.bar, cur),
      });
    }
    cur.last = time;
    cur.n++;
    if (++cur.sub >= cur.subdivisions) {
      cur.sub = 0;
      if (++cur.index >= cur.beatsPerBar) {
        cur.index = 0;
        completeBar(cur);
      }
    }
  }
  return { beats, cursor: cur };
}

/**
 * Remove the ticks that are due at `now` from the front of a time-ordered
 * queue and return them (oldest first). Used to light the beat indicator when
 * a beat is heard rather than when it was scheduled.
 */
export function popDue(queue: Beat[], now: number): Beat[] {
  let n = 0;
  while (n < queue.length && queue[n]!.time <= now) n++;
  return queue.splice(0, n);
}

/**
 * The AudioContext time that is reaching the speakers right now: `currentTime`
 * minus the output latency. Compare scheduled beat times against this to sync visuals.
 */
export function audibleTime(ctx: BaseAudioContext): number {
  const c = ctx as Partial<AudioContext> & BaseAudioContext;
  const stamp = c.getOutputTimestamp?.();
  if (stamp?.contextTime && stamp.performanceTime && typeof performance !== 'undefined') {
    return stamp.contextTime + Math.max(0, performance.now() - stamp.performanceTime) / 1000;
  }
  return ctx.currentTime - (c.outputLatency || c.baseLatency || 0);
}

// ---------------------------------------------------------------------------
// Timer and wiring

/** Calls `tick` every `intervalMs` until the returned function is called. */
export type TimerFactory = (intervalMs: number, tick: () => void) => () => void;

/** Plain main-thread interval; the fallback where Workers are unavailable. */
export const intervalTimer: TimerFactory = (intervalMs, tick) => {
  const id = setInterval(tick, intervalMs);
  return () => clearInterval(id);
};

/**
 * Interval that runs in a dedicated Worker (`scheduler-worker.ts`). Worker
 * timers keep their rate when the main thread is busy or the page is in the
 * background. Falls back to `intervalTimer` if the Worker can't be created.
 */
export const workerTimer: TimerFactory = (intervalMs, tick) => {
  let worker: Worker;
  try {
    worker = new Worker(new URL('./scheduler-worker.ts', import.meta.url), { type: 'module', name: 'metronome-timer' });
  } catch {
    return intervalTimer(intervalMs, tick);
  }
  let fallback: (() => void) | null = null;
  worker.onmessage = () => tick();
  worker.onerror = () => {
    // Script failed to load (e.g. offline without a cache): keep time on the main thread.
    worker.terminate();
    fallback ??= intervalTimer(intervalMs, tick);
  };
  worker.postMessage({ intervalMs });
  return () => {
    worker.terminate();
    fallback?.();
  };
};

const defaultTimer: TimerFactory = (intervalMs, tick) =>
  typeof Worker === 'undefined' ? intervalTimer(intervalMs, tick) : workerTimer(intervalMs, tick);

/**
 * Create a scheduler on `ctx`'s clock. Nothing runs until `start()`; `stop()`
 * ends the timer (call it from your effect cleanup or `scope.onLeave`).
 * Sounds already handed to `onBeat` are the caller's to cancel.
 */
export function createScheduler(
  ctx: Pick<BaseAudioContext, 'currentTime'>,
  opts: SchedulerOptions,
  timer: TimerFactory = defaultTimer,
): Scheduler {
  const { onBeat } = opts;
  let meter: Meter & Partial<Practice> = {
    bpm: opts.bpm,
    beatsPerBar: opts.beatsPerBar,
    subdivisions: opts.subdivisions,
    ...definedPractice(opts),
  };
  let lookaheadMs = opts.lookaheadMs ?? DEFAULT_LOOKAHEAD_MS;
  let ahead = opts.scheduleAheadSec ?? DEFAULT_SCHEDULE_AHEAD_SEC;
  const startDelay = opts.startDelaySec ?? DEFAULT_START_DELAY_SEC;
  let cursor: Cursor | null = null;
  let cancel: (() => void) | null = null;

  const pump = () => {
    if (!cursor) return;
    const now = ctx.currentTime;
    const result = advance(cursor, now, now + ahead);
    cursor = result.cursor;
    for (const beat of result.beats) onBeat(beat);
  };

  const startTimer = () => {
    cancel?.();
    cancel = timer(lookaheadMs, pump);
  };

  return {
    get running() {
      return cursor !== null;
    },
    start() {
      if (cursor) return;
      cursor = createCursor(ctx.currentTime + startDelay, meter);
      startTimer();
      pump(); // don't wait for the first timer tick
    },
    stop() {
      cancel?.();
      cancel = null;
      cursor = null;
    },
    update(change) {
      const { lookaheadMs: lm, scheduleAheadSec: sa, ...rest } = change;
      const m: Partial<Meter & Practice> = {
        ...(rest.bpm !== undefined && { bpm: rest.bpm }),
        ...(rest.beatsPerBar !== undefined && { beatsPerBar: rest.beatsPerBar }),
        ...(rest.subdivisions !== undefined && { subdivisions: rest.subdivisions }),
        ...definedPractice(rest),
      };
      meter = { ...meter, ...m };
      if (sa !== undefined) ahead = sa;
      if (cursor) {
        cursor = retime(cursor, m, ctx.currentTime);
        if (lm !== undefined && lm !== lookaheadMs) {
          lookaheadMs = lm;
          startTimer();
        }
        pump();
      } else if (lm !== undefined) lookaheadMs = lm;
    },
  };
}
