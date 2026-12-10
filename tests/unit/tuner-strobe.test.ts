import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, mergeWithDefaults } from '../../src/state/settings';
import {
  BAND_COUNT,
  STILL_CENTS,
  baseSpeed,
  bandLayout,
  bandPhase,
  newStrobeState,
  staticOffset,
  stepStrobe,
  strobeLabel,
} from '../../src/tabs/Tuner/strobe';

/** Run `ms` of 60 fps frames. */
function run(state = newStrobeState(), cents: number | null, live: boolean, ms: number) {
  for (let t = 0; t < ms; t += 1000 / 60) stepStrobe(state, cents, live, 1000 / 60);
  return state;
}

describe('baseSpeed', () => {
  it('is zero when in tune or without a reading', () => {
    expect(baseSpeed(0)).toBe(0);
    expect(baseSpeed(STILL_CENTS)).toBe(0);
    expect(baseSpeed(-STILL_CENTS)).toBe(0);
    expect(baseSpeed(null)).toBe(0);
    expect(baseSpeed(Number.NaN)).toBe(0);
  });

  it('is proportional to the error beyond the dead zone, signed, and symmetric', () => {
    const a = baseSpeed(10);
    const b = baseSpeed(20);
    expect(a).toBeGreaterThan(0);
    expect(b - a).toBeCloseTo(baseSpeed(30) - b, 9); // linear
    expect(baseSpeed(-10)).toBe(-a);
  });

  it('saturates at ±50 cents', () => {
    expect(baseSpeed(80)).toBe(baseSpeed(50));
    expect(baseSpeed(-300)).toBe(baseSpeed(-50));
  });
});

describe('speed range', () => {
  it('keeps the fastest band under 8 periods/s at full deflection', () => {
    expect(Math.abs(baseSpeed(50)) * 2 ** (BAND_COUNT - 1)).toBeLessThan(8);
  });
});

describe('stepStrobe', () => {
  it('drifts right when sharp and left when flat', () => {
    const sharp = run(undefined, 20, true, 100);
    expect(sharp.speed).toBeGreaterThan(0);
    const flat = run(undefined, -20, true, 100);
    expect(flat.speed).toBeLessThan(0);
  });

  it('settles to the target speed and moves further the larger the error', () => {
    const small = run(undefined, 5, true, 1000);
    const large = run(undefined, 25, true, 1000);
    expect(small.speed).toBeCloseTo(baseSpeed(5), 3);
    expect(large.speed).toBeCloseTo(baseSpeed(25), 3);
    expect(large.speed).toBeGreaterThan(small.speed * 4);
  });

  it('stands completely still when in tune', () => {
    const s = run(undefined, 20, true, 1000);
    run(s, 0, true, 2000);
    expect(s.speed).toBe(0);
    const phase = s.phase;
    run(s, 0.2, true, 1000);
    expect(s.phase).toBe(phase);
  });

  it('holds still (eases to a stop) when the gate closes, keeping its position', () => {
    const s = run(undefined, 30, true, 500);
    run(s, 30, false, 2000);
    expect(s.speed).toBe(0);
    const phase = s.phase;
    run(s, 30, false, 500);
    expect(s.phase).toBe(phase);
  });

  it('keeps the phase wrapped in [0, 1) in both directions', () => {
    for (const c of [45, -45]) {
      const s = run(undefined, c, true, 5000);
      expect(s.phase).toBeGreaterThanOrEqual(0);
      expect(s.phase).toBeLessThan(1);
    }
  });

  it('does not jump after a stalled frame', () => {
    const s = run(undefined, 20, true, 500);
    const before = s.phase;
    stepStrobe(s, 20, true, 60_000);
    const moved = (s.phase - before + 1) % 1;
    expect(moved).toBeLessThan(0.2);
  });
});

describe('bandPhase', () => {
  it('multiplies by 2^band and wraps', () => {
    const s = { speed: 0, phase: 0.3 };
    expect(bandPhase(s, 0)).toBeCloseTo(0.3);
    expect(bandPhase(s, 1)).toBeCloseTo(0.6);
    expect(bandPhase(s, 2)).toBeCloseTo(0.2);
  });
});

describe('staticOffset (reduced motion)', () => {
  it('is zero in tune, proportional otherwise, and never more than half a period', () => {
    expect(staticOffset(0)).toBe(0);
    expect(staticOffset(null)).toBe(0);
    expect(staticOffset(25)).toBeCloseTo(0.25);
    expect(staticOffset(-25)).toBeCloseTo(-0.25);
    expect(staticOffset(200)).toBe(0.5);
  });
});

describe('strobeLabel', () => {
  it('gives a text equivalent', () => {
    expect(strobeLabel(12, false)).toBe('Strobe display, +12 cents, sharp');
    expect(strobeLabel(-1, false)).toBe('Strobe display, −1 cent, flat');
    expect(strobeLabel(1.2, true)).toBe('Strobe display, in tune');
    expect(strobeLabel(null, false)).toBe('Strobe display, no note detected');
  });
});

describe('bandLayout', () => {
  it('stacks the bands with gaps inside the height, without allocating', () => {
    const out = new Float64Array(BAND_COUNT * 2);
    bandLayout(120, out, BAND_COUNT, 6);
    const h = (120 - 12) / 3;
    expect(Array.from(out)).toEqual([0, h, h + 6, h, 2 * (h + 6), h]);
    expect(out[4]! + out[5]!).toBeCloseTo(120);
  });
});

describe('tuner.view setting', () => {
  it('defaults to the needle and rejects unknown values', () => {
    expect(DEFAULT_SETTINGS.tuner.view).toBe('needle');
    expect(mergeWithDefaults({ tuner: { view: 'strobe' } }, DEFAULT_SETTINGS).tuner.view).toBe('strobe');
    expect(mergeWithDefaults({ tuner: { view: 'radar' } }, DEFAULT_SETTINGS).tuner.view).toBe('needle');
    // Settings saved before the strobe existed still load.
    expect(mergeWithDefaults({ tuner: { preset: 'banjo-open-g' } }, DEFAULT_SETTINGS).tuner).toEqual({
      preset: 'banjo-open-g',
      view: 'needle',
    });
  });
});
