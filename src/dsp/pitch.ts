/**
 * Monophonic pitch detection (McLeod Pitch Method). Implementation tracked in #17.
 * Pure function so it can run in an AudioWorklet and in unit tests.
 */
export interface PitchResult {
  /** Detected fundamental in Hz, or null if no clear pitch. */
  frequency: number | null;
  /** 0..1 confidence (normalized autocorrelation peak). */
  clarity: number;
}

export function detectPitch(_frame: Float32Array, _sampleRate: number): PitchResult {
  throw new Error('detectPitch not implemented — see #17');
}
