/** Pure numeric helpers shared by Stepper and Slider (unit tested). */

export type Scale = 'linear' | 'log';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function decimals(step: number): number {
  const s = String(step);
  const e = s.indexOf('e-');
  if (e >= 0) return Number(s.slice(e + 2));
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

/** Round to the nearest multiple of `step` from `min`, clamp, and strip float noise (0.1 + 0.2 → 0.3). */
export function snap(value: number, min: number, max: number, step: number): number {
  if (!(step > 0)) return clamp(value, min, max);
  const snapped = min + Math.round((value - min) / step) * step;
  const fixed = Number(snapped.toFixed(Math.max(decimals(step), decimals(min))));
  // Snapping can land just past max when (max - min) isn't a multiple of step.
  return clamp(fixed > max ? fixed - step : fixed, min, max);
}

/** Position 0..1 along the track for `value`. Log scale requires min > 0. */
export function valueToFraction(value: number, min: number, max: number, scale: Scale = 'linear'): number {
  if (max === min) return 0;
  const v = clamp(value, min, max);
  const f = scale === 'log' ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
  return clamp(f, 0, 1);
}

/** Inverse of `valueToFraction` (not snapped). */
export function fractionToValue(fraction: number, min: number, max: number, scale: Scale = 'linear'): number {
  const f = clamp(fraction, 0, 1);
  return scale === 'log' ? min * (max / min) ** f : min + f * (max - min);
}

export interface RangeKeyOptions {
  min: number;
  max: number;
  step: number;
  /** Step for PageUp/PageDown (and Shift+Arrow). */
  largeStep: number;
  scale?: Scale;
}

/**
 * New value for a key press on a slider/spinbutton, or null if the key isn't
 * handled. Linear: arrows move by `step`, PageUp/Down by `largeStep`.
 * Log: arrows move 1% of the track and PageUp/Down 10%, snapped to `step`.
 */
export function valueForKey(key: string, shift: boolean, value: number, o: RangeKeyOptions): number | null {
  let dir = 0;
  let large = shift;
  switch (key) {
    case 'ArrowUp':
    case 'ArrowRight':
      dir = 1;
      break;
    case 'ArrowDown':
    case 'ArrowLeft':
      dir = -1;
      break;
    case 'PageUp':
      dir = 1;
      large = true;
      break;
    case 'PageDown':
      dir = -1;
      large = true;
      break;
    case 'Home':
      return o.min;
    case 'End':
      return o.max;
    default:
      return null;
  }
  if (o.scale === 'log') {
    const f = valueToFraction(value, o.min, o.max, 'log') + dir * (large ? 0.1 : 0.01);
    const next = snap(fractionToValue(f, o.min, o.max, 'log'), o.min, o.max, o.step);
    // Guarantee movement even when snapping would round back to the same value.
    return next === value ? snap(value + dir * o.step, o.min, o.max, o.step) : next;
  }
  return snap(value + dir * (large ? o.largeStep : o.step), o.min, o.max, o.step);
}
