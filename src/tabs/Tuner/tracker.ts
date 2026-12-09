/**
 * Noise gate and smoothing between raw detector readings (~30/s) and the
 * display (#19). Pure, so it is unit tested with synthetic readings.
 *
 * - Gate: a reading counts only if it has a pitch, clarity ≥ `minClarity` and
 *   RMS ≥ `minRms`. Otherwise the display holds the last note; after
 *   `holdMs` without a valid reading it is marked not `live` (shown dimmed).
 * - Smoothing (in log-frequency, so it's the same in cents at any pitch):
 *   a trimmed mean of the last `windowSize` readings (lowest and highest
 *   dropped) removes single-frame glitches and averages jitter, then an
 *   exponential moving average steadies the needle.
 * - A jump of more than `jumpCents` (a new note, or an octave glitch) is only
 *   followed once a second reading agrees with it within `confirmMs`; the
 *   smoothing then restarts from the new note so it snaps there immediately.
 */
import type { PitchReading } from '../../audio/worklets/pitch-protocol';

export interface TrackerOptions {
  minClarity?: number;
  minRms?: number;
  windowSize?: number;
  /** EMA weight of each new window average, 0..1 (1 = no smoothing). */
  smoothing?: number;
  jumpCents?: number;
  confirmMs?: number;
  holdMs?: number;
}

export interface TrackedPitch {
  /** Smoothed frequency in Hz. */
  frequency: number;
  /** False once no valid reading has arrived for `holdMs` (the display is holding). */
  live: boolean;
}

export const DEFAULT_TRACKER_OPTIONS: Required<TrackerOptions> = {
  minClarity: 0.8, // steady tones read ≥ 0.95; decaying or partly-voiced frames still count, noise stays < 0.5
  minRms: 0.002, // ≈ −54 dBFS: quieter than a decaying string worth reading, louder than a quiet room
  windowSize: 5,
  smoothing: 0.5,
  jumpCents: 40,
  confirmMs: 1000,
  holdMs: 300,
};

/** Frequency ↔ fractional semitones (A4 = 440 → 69). The display applies the A4 reference; smoothing doesn't need it. */
const toSemis = (hz: number) => 69 + 12 * Math.log2(hz / 440);
const toHz = (semis: number) => 440 * 2 ** ((semis - 69) / 12);

/** Mean without the lowest and highest value: drops a one-frame glitch like a median, but also averages jitter. */
function trimmedMean(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const kept = s.length >= 3 ? s.slice(1, -1) : s;
  return kept.reduce((sum, v) => sum + v, 0) / kept.length;
}

export class PitchTracker {
  private readonly o: Required<TrackerOptions>;
  private window: number[] = [];
  private smoothed = 0;
  private lastValid = -Infinity;
  private pending: { semis: number; at: number } | null = null;
  private state: TrackedPitch | null = null;

  constructor(options: TrackerOptions = {}) {
    this.o = { ...DEFAULT_TRACKER_OPTIONS, ...options };
  }

  /** Current display state; null until the first valid reading. */
  get current(): TrackedPitch | null {
    return this.state;
  }

  /** Feed one detector reading at time `now` (ms). Returns the same object when nothing visible changed. */
  push(reading: PitchReading, now: number): TrackedPitch | null {
    const o = this.o;
    const valid =
      reading.frequency !== null &&
      reading.frequency > 0 &&
      reading.clarity >= o.minClarity &&
      reading.rms >= o.minRms;
    if (!valid) return this.idle(now);

    const semis = toSemis(reading.frequency!);
    if (this.window.length === 0) {
      this.restart(semis);
    } else if (Math.abs(semis - trimmedMean(this.window)) * 100 > o.jumpCents) {
      const p = this.pending;
      if (p && Math.abs(semis - p.semis) * 100 <= o.jumpCents && now - p.at <= o.confirmMs) {
        this.restart(semis);
      } else {
        this.pending = { semis, at: now };
        return this.idle(now);
      }
    } else {
      this.pending = null;
      this.window.push(semis);
      if (this.window.length > o.windowSize) this.window.shift();
      this.smoothed += o.smoothing * (trimmedMean(this.window) - this.smoothed);
    }
    this.lastValid = now;
    return (this.state = { frequency: toHz(this.smoothed), live: true });
  }

  /** Forget everything (e.g. when listening stops). */
  reset(): void {
    this.window = [];
    this.pending = null;
    this.lastValid = -Infinity;
    this.state = null;
  }

  private restart(semis: number) {
    this.window = [semis];
    this.smoothed = semis;
    this.pending = null;
  }

  private idle(now: number): TrackedPitch | null {
    if (this.state?.live && now - this.lastValid > this.o.holdMs) this.state = { ...this.state, live: false };
    return this.state;
  }
}
