/**
 * Oscilloscope maths for the Analyzer's scope view (#30). Pure functions, no
 * Web Audio or DOM; per-frame functions write into a caller-supplied `out`
 * so they allocate nothing at 60 fps.
 *
 * Trigger: the first rising zero-crossing, with hysteresis. The trigger is
 * "armed" once the signal has been below `centre − h`, and fires at the first
 * sample at or above `centre`, so noise riding on the signal can't cause
 * extra crossings. `centre` is the midpoint of the frame's extremes (so a DC
 * offset doesn't move the trigger) and `h` is a fraction of its amplitude.
 * Frames quieter than `SILENCE_AMPLITUDE` never trigger, so room noise or
 * silence draws a steady trace instead of flickering between random phases.
 */

export interface TriggerResult {
  /** Index of the triggering sample, or -1 when there is none. */
  index: number;
  /** Samples between this crossing and the next, or 0 when unknown. */
  period: number;
  /** Midpoint of the frame's extremes. */
  centre: number;
  /** Half the frame's peak-to-peak range. */
  amplitude: number;
}

export function createTriggerResult(): TriggerResult {
  return { index: -1, period: 0, centre: 0, amplitude: 0 };
}

/** Below this amplitude (−50 dBFS) a frame counts as silence and never triggers. */
export const SILENCE_AMPLITUDE = 0.003;
/** Hysteresis as a fraction of the amplitude: the signal must dip this far below the centre to re-arm. */
export const HYSTERESIS = 0.25;

/**
 * Find the first rising zero-crossing at an index below `limit` (so the caller
 * keeps room to draw after it) and the distance to the next one.
 * Always fills `out`; `out.index` is -1 when nothing triggers.
 */
export function findTrigger(
  samples: ArrayLike<number>,
  limit: number = samples.length,
  hysteresis: number = HYSTERESIS,
  out: TriggerResult = createTriggerResult(),
): TriggerResult {
  const n = samples.length;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = samples[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  out.index = -1;
  out.period = 0;
  out.centre = n ? (max + min) / 2 : 0;
  out.amplitude = n ? (max - min) / 2 : 0;
  if (out.amplitude < SILENCE_AMPLITUDE) return out;

  const centre = out.centre;
  const arm = centre - out.amplitude * hysteresis;
  let armed = false;
  let first = -1;
  for (let i = 0; i < n; i++) {
    const v = samples[i]!;
    if (v < arm) armed = true;
    else if (armed && v >= centre) {
      if (first < 0) {
        if (i >= limit) return out;
        first = i;
        out.index = i;
      } else {
        out.period = i - first;
        return out;
      }
      armed = false;
    }
  }
  return out;
}

/** Window lengths the scope picks from, in milliseconds. */
export const TIME_STEPS_MS: readonly number[] = [1, 2, 5, 10, 20, 50];
/** Full-scale ranges (± amplitude) the scope picks from. */
export const RANGE_STEPS: readonly number[] = [1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
/** A window shows about this many periods of the signal. */
export const PERIODS_PER_WINDOW = 2.5;

/**
 * Auto time scale: the index into `TIME_STEPS_MS` that shows about
 * `PERIODS_PER_WINDOW` periods. `prev` is kept while it is still within
 * 0.6–2.2 × the ideal, so the scale doesn't jump when the pitch wobbles.
 * An unknown period (0) keeps `prev`.
 */
export function pickTimeScale(periodMs: number, prev: number): number {
  const last = TIME_STEPS_MS.length - 1;
  if (!(periodMs > 0)) return prev >= 0 ? prev : 3;
  const ideal = periodMs * PERIODS_PER_WINDOW;
  if (prev >= 0) {
    const step = TIME_STEPS_MS[prev]!;
    if (step >= ideal * 0.6 && step <= ideal * 2.2) return prev;
  }
  for (let i = 0; i < last; i++) if (TIME_STEPS_MS[i]! >= ideal) return i;
  return last;
}

/**
 * Auto vertical range: the index into `RANGE_STEPS` that fits `amplitude`.
 * Grows at once when the trace would clip, shrinks only once it fills less
 * than 40 % of the range. Silence keeps `prev`.
 */
export function pickRange(amplitude: number, prev: number): number {
  if (amplitude < SILENCE_AMPLITUDE) return prev >= 0 ? prev : 0;
  const last = RANGE_STEPS.length - 1;
  let fit = 0;
  while (fit < last && RANGE_STEPS[fit + 1]! >= amplitude * 1.1) fit++;
  if (prev < 0) return fit;
  if (fit < prev) return fit; // prev would clip: use the bigger range at once
  return amplitude < RANGE_STEPS[prev]! * 0.4 ? fit : prev;
}
