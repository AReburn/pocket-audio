/** Tempo math. Implementation tracked in #13. */

export const MIN_BPM = 20;
export const MAX_BPM = 300;

export function bpmToInterval(bpm: number): number {
  return 60 / bpm;
}

/** Average BPM from recent tap timestamps (ms); ignores stale taps and outliers. */
export function tapTempo(_tapTimesMs: number[]): number | null {
  throw new Error('tapTempo not implemented — see #13');
}
