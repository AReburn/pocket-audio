/** Tempo math, including tap tempo (#13). Pure functions, no DOM. */

export const MIN_BPM = 20;
export const MAX_BPM = 300;

/** Taps further apart than this start a new measurement. */
export const TAP_RESET_MS = 2000;
/** At most this many recent taps are averaged. */
export const TAP_WINDOW = 8;
/** Intervals further than this fraction from the median are ignored as outliers. */
export const TAP_TOLERANCE = 0.25;

export function bpmToInterval(bpm: number): number {
  return 60 / bpm;
}

export function clampBpm(bpm: number): number {
  return Math.min(MAX_BPM, Math.max(MIN_BPM, bpm));
}

function median(sorted: number[]): number {
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The taps that belong to the current measurement: the last `TAP_WINDOW`
 * taps since the most recent pause longer than `TAP_RESET_MS`. A tap that is
 * not after the previous one (clock reset) also starts over.
 */
export function currentTaps(tapTimesMs: readonly number[]): number[] {
  let start = tapTimesMs.length - 1;
  while (start > 0) {
    const gap = tapTimesMs[start]! - tapTimesMs[start - 1]!;
    if (!(gap > 0 && gap <= TAP_RESET_MS)) break;
    start--;
  }
  return tapTimesMs.slice(Math.max(start, tapTimesMs.length - TAP_WINDOW));
}

/**
 * Average BPM from recent tap timestamps (ms, oldest first), or null with
 * fewer than two taps in the current measurement.
 *
 * - Uses up to the last 8 taps; a pause of more than 2 s starts over.
 * - Rejects outliers: intervals more than 25 % away from the median (a missed
 *   or doubled tap). With only two intervals that disagree, the newer one wins.
 * - Clamped to 20–300 BPM.
 *
 * The first estimate comes after two taps and settles as more arrive.
 */
export function tapTempo(tapTimesMs: number[]): number | null {
  const taps = currentTaps(tapTimesMs);
  if (taps.length < 2) return null;
  const intervals = taps.slice(1).map((t, i) => t - taps[i]!);
  const latest = intervals[intervals.length - 1]!;
  const ref = intervals.length < 3 ? latest : median([...intervals].sort((a, b) => a - b));
  const kept = intervals.filter((i) => Math.abs(i - ref) <= ref * TAP_TOLERANCE);
  const mean = kept.length > 0 ? kept.reduce((s, i) => s + i, 0) / kept.length : latest;
  return clampBpm(60_000 / mean);
}
