import { describe, expect, it } from 'vitest';
import {
  RANGE_STEPS,
  SILENCE_AMPLITUDE,
  TIME_STEPS_MS,
  createTriggerResult,
  findTrigger,
  pickRange,
  pickTimeScale,
} from '../../src/dsp/scope';
import { mix, noise, sine } from '../helpers/signals';

const SR = 48_000;

describe('findTrigger', () => {
  it('triggers on a rising zero-crossing of a sine', () => {
    const s = sine(500, SR, 8192, 0.5, 1.2);
    const r = findTrigger(s);
    expect(r.index).toBeGreaterThan(0);
    expect(s[r.index - 1]!).toBeLessThan(0);
    expect(s[r.index]!).toBeGreaterThanOrEqual(0);
    expect(Math.abs(r.period - SR / 500)).toBeLessThanOrEqual(1);
    expect(r.amplitude).toBeCloseTo(0.5, 2);
  });

  it('ignores a DC offset', () => {
    const s = sine(500, SR, 8192, 0.3).map((v) => v + 0.2);
    const r = findTrigger(s);
    expect(r.index).toBeGreaterThanOrEqual(0);
    expect(r.centre).toBeCloseTo(0.2, 2);
    expect(s[r.index]!).toBeGreaterThanOrEqual(0.2 - 1e-6);
  });

  it('does not trigger on a falling edge or without having dipped below', () => {
    expect(findTrigger(new Float32Array(8192).fill(0.5)).index).toBe(-1);
    const falling = Float32Array.from({ length: 100 }, (_, i) => (i < 50 ? 0.5 : -0.5));
    expect(findTrigger(falling).index).toBe(-1);
  });

  it('respects the search limit', () => {
    const s = sine(100, SR, 8192, 0.5, Math.PI); // first rising crossing is a full cycle in
    const free = findTrigger(s);
    expect(free.index).toBeGreaterThan(100);
    expect(findTrigger(s, 100).index).toBe(-1);
  });

  it('lands on the same waveform phase in successive noisy frames', () => {
    const freq = 440;
    const period = SR / freq;
    const total = 8192 + 40_000;
    const long = mix(sine(freq, SR, total, 0.5), noise(total, 0.04, 9));
    const phases: number[] = [];
    const out = createTriggerResult();
    for (let start = 0; start < 40_000; start += 1237) {
      const frame = long.subarray(start, start + 8192);
      const r = findTrigger(frame, 6000, undefined, out);
      expect(r.index).toBeGreaterThanOrEqual(0);
      // Position of the trigger within the sine's cycle, in samples.
      phases.push((((start + r.index) % period) + period) % period);
    }
    // Compare around the cycle (a phase just under `period` is just before 0).
    const dev = phases.map((ph) => ((ph - phases[0]! + period * 1.5) % period) - period / 2);
    const spread = Math.max(...dev) - Math.min(...dev);
    expect(spread).toBeLessThan(3); // a few samples of ~109 per cycle: no stray crossings from noise
  });

  it('does not flicker on silence or near-silence', () => {
    const out = createTriggerResult();
    expect(findTrigger(new Float32Array(8192), undefined, undefined, out).index).toBe(-1);
    for (let seed = 1; seed <= 20; seed++) {
      const hiss = noise(8192, SILENCE_AMPLITUDE * 0.8, seed);
      expect(findTrigger(hiss, undefined, undefined, out).index).toBe(-1);
    }
  });

  it('reuses the result object', () => {
    const out = createTriggerResult();
    expect(findTrigger(sine(500, SR, 4096, 0.5), 3000, undefined, out)).toBe(out);
  });
});

describe('auto scales', () => {
  it('picks a window of about 2.5 periods', () => {
    expect(TIME_STEPS_MS[pickTimeScale(1000 / 440, -1)]).toBe(10); // 440 Hz: 5.7 ms ideal
    expect(TIME_STEPS_MS[pickTimeScale(1000 / 100, -1)]).toBe(50); // 25 ms ideal
    expect(TIME_STEPS_MS[pickTimeScale(1000 / 10_000, -1)]).toBe(1);
    expect(TIME_STEPS_MS[pickTimeScale(1000 / 20, -1)]).toBe(50); // clamps
  });

  it('keeps the previous scale while the pitch wobbles, and an unknown period keeps it too', () => {
    const prev = pickTimeScale(1000 / 440, -1);
    for (const hz of [400, 420, 440, 460, 480, 500]) expect(pickTimeScale(1000 / hz, prev)).toBe(prev);
    expect(pickTimeScale(0, prev)).toBe(prev);
    expect(pickTimeScale(1000 / 880, prev)).not.toBe(prev); // an octave up does change it
  });

  it('picks a vertical range that fits, grows at once, shrinks lazily', () => {
    expect(RANGE_STEPS[pickRange(0.18, -1)]).toBe(0.2);
    expect(RANGE_STEPS[pickRange(0.9, -1)]).toBe(1);
    const prev = pickRange(0.18, -1);
    expect(pickRange(0.1, prev)).toBe(prev); // 0.1 is still above 40 % of 0.2
    expect(RANGE_STEPS[pickRange(0.3, prev)]).toBe(0.5); // grows immediately
    expect(RANGE_STEPS[pickRange(0.05, prev)]).toBe(0.1); // shrinks below 40 %, leaving 10 % headroom
    expect(pickRange(0, prev)).toBe(prev); // silence keeps it
  });
});
