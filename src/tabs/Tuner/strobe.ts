/**
 * Strobe maths (#22). Pure and allocation-free so it is unit tested without a canvas.
 *
 * Classic strobe tuners show several bands that each track a different harmonic of the note.
 * Band k moves 2^k times as fast as band 0 for the same error, so the top band shows a
 * fraction of a cent while the bottom band stays readable at 40 cents. All bands stand still
 * when the pitch is spot on. At ±50 cents the fastest band moves about 6 periods per second,
 * well clear of flicker and of aliasing at 60 fps. Positive cents (sharp) drift right, negative (flat) drift left.
 */

/** One band per octave: speed multipliers 1, 2, 4. */
export const BAND_COUNT = 3;
/** Stripe period in CSS px (one light + one dark stripe). */
export const STRIPE_PERIOD = 30;
/** Base band speed: stripe periods per second per cent of error. */
export const CYCLES_PER_SEC_PER_CENT = 0.03;
/** Below this error (cents) the bands hold perfectly still. */
export const STILL_CENTS = 0.7;
/** Time constant (ms) of the speed easing, so a new reading speeds up or slows down smoothly. */
export const SPEED_TAU_MS = 90;

export interface StrobeState {
  /** Current eased base speed in periods/s (signed). */
  speed: number;
  /** Phase of band 0 in periods, wrapped to [0, 1). */
  phase: number;
}

export const newStrobeState = (): StrobeState => ({ speed: 0, phase: 0 });

/** Target base speed in periods/s for an error in cents (null = no reading, so still). */
export function baseSpeed(cents: number | null): number {
  if (cents === null || !Number.isFinite(cents)) return 0;
  const mag = Math.abs(cents);
  if (mag <= STILL_CENTS) return 0;
  // The dead zone is subtracted so the speed grows from zero instead of jumping at its edge.
  const v = (Math.min(mag, 50) - STILL_CENTS) * CYCLES_PER_SEC_PER_CENT;
  return cents < 0 ? -v : v;
}

/** Phase of `band` in periods, wrapped to [0, 1), for the state's base phase. */
export function bandPhase(state: StrobeState, band: number): number {
  const p = (state.phase * 2 ** band) % 1;
  return p < 0 ? p + 1 : p;
}

/**
 * Advance the state by `dtMs`. `cents` is the smoothed reading, `live` is false while the
 * signal gate is closed (the bands then ease to a stop and hold). Mutates `state`.
 */
export function stepStrobe(state: StrobeState, cents: number | null, live: boolean, dtMs: number): void {
  const dtClamped = Math.max(0, Math.min(dtMs, 100)); // a stalled frame must not teleport the bands
  const target = live ? baseSpeed(cents) : 0;
  const k = 1 - Math.exp(-dtClamped / SPEED_TAU_MS);
  state.speed += (target - state.speed) * k;
  if (target === 0 && Math.abs(state.speed) < 1e-4) state.speed = 0;
  // Wrapping band 0 at 1 keeps every 2^k band continuous because 2^k is an integer.
  let p = (state.phase + (state.speed * dtClamped) / 1000) % 1;
  if (p < 0) p += 1;
  state.phase = p;
}

/**
 * Reduced motion: no drift. The bands sit at a fixed offset proportional to the error
 * (±50 cents = ±half a period), so the pattern lines up with the centre mark only when in tune.
 * Returns the offset in periods in [−0.5, 0.5].
 */
export function staticOffset(cents: number | null): number {
  if (cents === null || !Number.isFinite(cents)) return 0;
  return (Math.max(-50, Math.min(50, cents)) / 50) * 0.5;
}

/** Text equivalent for assistive tech, e.g. "+12 cents, sharp". */
export function strobeLabel(cents: number | null, inTune: boolean): string {
  if (cents === null) return 'Strobe display, no note detected';
  if (inTune) return 'Strobe display, in tune';
  const r = Math.round(cents);
  const n = Math.abs(r);
  return `Strobe display, ${r > 0 ? '+' : r < 0 ? '−' : ''}${n} cent${n === 1 ? '' : 's'}, ${cents < 0 ? 'flat' : 'sharp'}`;
}

/** Fills `out` with [y, height] pairs for `count` stacked bands in a canvas of `height` px (no allocation). */
export function bandLayout(height: number, out: Float64Array, count = BAND_COUNT, gap = 6): void {
  const h = Math.max(0, (height - gap * (count - 1)) / count);
  for (let i = 0; i < count; i++) {
    out[i * 2] = i * (h + gap);
    out[i * 2 + 1] = h;
  }
}
