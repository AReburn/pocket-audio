/**
 * Practice features of the metronome scheduler (#15): muted beats, the gap
 * trainer and the speed trainer. Pure functions, unit tested; `scheduler.ts`
 * applies them while it hands out ticks.
 *
 * - Muted beats: a beat index in `muted` is silent in every bar, together with
 *   its subdivisions. The tick is still handed out (flagged `muted`) so the
 *   screen keeps counting.
 * - Gap trainer: bars are counted from the start; the first `play` bars of every
 *   `play + mute` bars sound, the rest are silent.
 * - Speed trainer: after every `bars` bars the tempo goes up by `step` BPM, never
 *   beyond `target`. Starting at or above the target changes nothing.
 */
export interface GapTrainer {
  /** Bars that sound. */
  play: number;
  /** Bars that are silent after them. */
  mute: number;
}

export interface SpeedTrainer {
  /** BPM added at each step. */
  step: number;
  /** Bars between steps. */
  bars: number;
  /** Tempo the ramp stops at. */
  target: number;
}

export interface Practice {
  /** Beat indices (0-based) that are silent. */
  muted: readonly number[];
  gap: GapTrainer | null;
  speed: SpeedTrainer | null;
}

export const NO_PRACTICE: Practice = { muted: [], gap: null, speed: null };

/** True if bar `bar` (0-based, counted from Start) is a silent bar of the gap trainer. */
export function isBarMuted(bar: number, gap: GapTrainer | null): boolean {
  if (!gap) return false;
  const cycle = gap.play + gap.mute;
  if (!(cycle > 0) || !(gap.mute > 0)) return false;
  return bar % cycle >= gap.play;
}

/** True if a tick on beat `index` of bar `bar` is silent. */
export function isTickMuted(index: number, bar: number, practice: Pick<Practice, 'muted' | 'gap'>): boolean {
  return practice.muted.includes(index) || isBarMuted(bar, practice.gap);
}

/** The tempo after one speed-trainer step from `bpm`. */
export function steppedTempo(bpm: number, speed: SpeedTrainer): number {
  return bpm >= speed.target ? bpm : Math.min(speed.target, bpm + speed.step);
}

/**
 * Tempo of bar `bar` for a run that started at `startBpm` with no manual
 * tempo changes. Handy for display and for tests of the scheduler.
 */
export function tempoAtBar(startBpm: number, bar: number, speed: SpeedTrainer | null): number {
  if (!speed || !(speed.bars > 0)) return startBpm;
  let bpm = startBpm;
  for (let steps = Math.floor(bar / speed.bars); steps > 0 && bpm < speed.target; steps--) bpm = steppedTempo(bpm, speed);
  return bpm;
}
