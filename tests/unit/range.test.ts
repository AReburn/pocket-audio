import { describe, expect, it } from 'vitest';
import { clamp, fractionToValue, snap, valueForKey, valueToFraction } from '../../src/ui/range';

describe('range helpers', () => {
  it('clamps', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
  });

  it('snaps to step from min without float noise', () => {
    expect(snap(0.1 + 0.2, 0, 1, 0.1)).toBe(0.3);
    expect(snap(7, 1, 20, 2)).toBe(7);
    expect(snap(8, 1, 20, 2)).toBe(9); // multiples of 2 from 1, round half up
    expect(snap(10, 0, 10, 3)).toBe(9); // never past max
    expect(snap(-4, 0, 10, 1)).toBe(0);
    expect(snap(440.04, 20, 20000, 0.1)).toBe(440);
  });

  it('converts between value and track fraction, linear and log', () => {
    expect(valueToFraction(50, 0, 100)).toBe(0.5);
    expect(fractionToValue(0.25, 0, 100)).toBe(25);
    expect(valueToFraction(632.4555, 20, 20000, 'log')).toBeCloseTo(0.5, 4);
    expect(fractionToValue(0.5, 20, 20000, 'log')).toBeCloseTo(632.4555, 3);
    expect(fractionToValue(2, 0, 100)).toBe(100);
    expect(valueToFraction(5, 5, 5)).toBe(0);
  });

  const lin = { min: 20, max: 300, step: 1, largeStep: 10 };

  it('maps keys to values (linear)', () => {
    expect(valueForKey('ArrowUp', false, 100, lin)).toBe(101);
    expect(valueForKey('ArrowRight', false, 100, lin)).toBe(101);
    expect(valueForKey('ArrowDown', false, 100, lin)).toBe(99);
    expect(valueForKey('ArrowLeft', true, 100, lin)).toBe(90);
    expect(valueForKey('PageUp', false, 295, lin)).toBe(300);
    expect(valueForKey('PageDown', false, 100, lin)).toBe(90);
    expect(valueForKey('Home', false, 100, lin)).toBe(20);
    expect(valueForKey('End', false, 100, lin)).toBe(300);
    expect(valueForKey('a', false, 100, lin)).toBeNull();
  });

  it('maps keys to values (log) and always moves', () => {
    const log = { min: 20, max: 20000, step: 1, largeStep: 10, scale: 'log' as const };
    const up = valueForKey('ArrowUp', false, 1000, log)!;
    expect(up).toBeGreaterThan(1000);
    expect(up).toBeLessThan(1100);
    expect(valueForKey('PageUp', false, 1000, log)!).toBeGreaterThan(up);
    expect(valueForKey('ArrowUp', false, 20, log)).toBeGreaterThan(20);
  });
});
