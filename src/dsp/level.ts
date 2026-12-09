/**
 * Signal level for the analyzer's meter (#29). Pure functions, no Web Audio.
 *
 * Levels are dBFS: 0 dB is a sample value of ±1. They are relative to the
 * device's input gain, not a calibrated sound pressure level.
 */

export interface Level {
  /** Root-mean-square level, linear (a full-scale sine is ≈0.707, i.e. −3 dBFS). */
  rms: number;
  /** Largest absolute sample value, linear. */
  peak: number;
}

/** RMS and peak of a block of samples. Pass `out` to reuse an object per frame. */
export function measureLevel(samples: ArrayLike<number>, out: Level = { rms: 0, peak: 0 }): Level {
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]!;
    sum += v * v;
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
  }
  out.rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
  out.peak = peak;
  return out;
}

/** Linear amplitude to dB, never below `floorDb` (silence is −Infinity otherwise). */
export function toDb(amplitude: number, floorDb = -Infinity): number {
  const db = 20 * Math.log10(amplitude);
  return db > floorDb ? db : floorDb;
}
