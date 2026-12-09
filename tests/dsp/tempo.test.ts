import { describe, expect, it } from 'vitest';
import { bpmToInterval, clampBpm, currentTaps, MAX_BPM, MIN_BPM, TAP_WINDOW, tapTempo } from '../../src/dsp/tempo';
import { noise } from '../helpers/signals';

/** `count` tap times at `bpm`, starting at `start` ms, with optional per-tap jitter (ms). */
function taps(bpm: number, count: number, start = 1000, jitter?: Float32Array): number[] {
  const step = 60_000 / bpm;
  return Array.from({ length: count }, (_, i) => start + i * step + (jitter?.[i] ?? 0));
}

describe('tempo', () => {
  it('converts BPM to seconds per beat', () => {
    expect(bpmToInterval(60)).toBe(1);
    expect(bpmToInterval(120)).toBe(0.5);
  });

  it('clamps BPM to 20–300', () => {
    expect(clampBpm(5)).toBe(MIN_BPM);
    expect(clampBpm(1000)).toBe(MAX_BPM);
    expect(clampBpm(133)).toBe(133);
  });
});

describe('tapTempo', () => {
  it('needs at least two taps', () => {
    expect(tapTempo([])).toBeNull();
    expect(tapTempo([1234])).toBeNull();
    expect(tapTempo([0, 500])).toBeCloseTo(120, 9);
  });

  it('measures steady taps exactly', () => {
    for (const bpm of [40, 60, 96, 120, 180, 240]) expect(tapTempo(taps(bpm, 8))).toBeCloseTo(bpm, 6);
  });

  it('averages human timing jitter', () => {
    const jitter = noise(8, 20, 3); // ±20 ms per tap
    const bpm = tapTempo(taps(100, 8, 1000, jitter))!;
    expect(Math.abs(bpm - 100)).toBeLessThan(1.5);
  });

  it('uses only the last 8 taps, so it follows a new tempo', () => {
    const slow = taps(80, 10, 0);
    const fast = taps(140, TAP_WINDOW, slow.at(-1)! + 60_000 / 140);
    expect(tapTempo([...slow, ...fast])).toBeCloseTo(140, 6);
    expect(currentTaps([...slow, ...fast])).toEqual(fast);
  });

  it('resets after 2 s without a tap', () => {
    const old = taps(200, 6, 0);
    const fresh = taps(60, 3, old.at(-1)! + 2500);
    expect(currentTaps([...old, ...fresh])).toEqual(fresh);
    expect(tapTempo([...old, ...fresh])).toBeCloseTo(60, 6);
    // One tap after the pause is a new start, not a 2.5 s interval.
    expect(tapTempo([...old, old.at(-1)! + 2500])).toBeNull();
    // Exactly 2 s still counts as the same measurement (30 BPM).
    expect(tapTempo([0, 2000])).toBeCloseTo(30, 9);
  });

  it('starts over if the clock goes backwards', () => {
    expect(currentTaps([5000, 5500, 100, 600])).toEqual([100, 600]);
  });

  it('rejects a missed tap and a double tap', () => {
    const t = taps(120, 8, 0); // 500 ms apart
    const missed = [...t.slice(0, 4), ...t.slice(5)]; // one 1000 ms gap
    expect(tapTempo(missed)).toBeCloseTo(120, 6);
    const doubled = [...t.slice(0, 5), t[4]! + 40, ...t.slice(5)].sort((a, b) => a - b); // a 40 ms bounce
    // The 40 ms interval is dropped; only the slightly short one after it (460 ms) still counts.
    expect(Math.abs(tapTempo(doubled)! - 120)).toBeLessThan(2);
  });

  it('with only two disagreeing intervals, trusts the newer one', () => {
    expect(tapTempo([0, 1000, 1500])).toBeCloseTo(120, 9);
    expect(tapTempo([0, 500, 1010])).toBeCloseTo(60_000 / 505, 9); // close enough: averaged
  });

  it('clamps to 20–300 BPM', () => {
    expect(tapTempo(taps(400, 8))).toBe(MAX_BPM);
    expect(tapTempo([0, 100, 200])).toBe(MAX_BPM);
    // The slowest tappable tempo is 30 BPM (2 s apart); slower taps reset instead.
    expect(tapTempo(taps(25, 4))).toBeNull();
  });
});
