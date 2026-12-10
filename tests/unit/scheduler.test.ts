import { describe, expect, it } from 'vitest';
import {
  advance,
  createCursor,
  createScheduler,
  popDue,
  retime,
  tickLength,
  type Beat,
  type SchedulerOptions,
  type TimerFactory,
} from '../../src/audio/scheduler';

/** A fake AudioContext clock plus a timer the test fires by hand. */
function harness(opts: Partial<SchedulerOptions> = {}) {
  const clock = { currentTime: 0 };
  const beats: Beat[] = [];
  const handedOutAt: number[] = [];
  let tick: (() => void) | null = null;
  const intervals: number[] = [];
  const timer: TimerFactory = (ms, fn) => {
    intervals.push(ms);
    tick = fn;
    return () => {
      if (tick === fn) tick = null;
    };
  };
  const scheduler = createScheduler(
    clock,
    { bpm: 120, beatsPerBar: 4, subdivisions: 1, onBeat: (b) => (beats.push(b), handedOutAt.push(clock.currentTime)), ...opts },
    timer,
  );
  /** Advance the clock in timer steps of `stepMs` (+ optional jitter) and fire the timer. */
  const run = (seconds: number, stepMs = 25, jitter: () => number = () => 0) => {
    const end = clock.currentTime + seconds;
    while (clock.currentTime < end) {
      clock.currentTime += (stepMs + jitter()) / 1000;
      tick?.();
    }
  };
  return { clock, beats, handedOutAt, scheduler, run, intervals, isTicking: () => tick !== null };
}

/** Deterministic PRNG in [0, 1). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const gaps = (beats: Beat[]) => beats.slice(1).map((b, i) => b.time - beats[i]!.time);

describe('advance (pure)', () => {
  it('returns the ticks in [from, until) and continues where it left off', () => {
    const c0 = createCursor(1, { bpm: 120, beatsPerBar: 3, subdivisions: 1 });
    const a = advance(c0, 1, 2.2);
    expect(a.beats.map((b) => [b.time, b.index, b.bar])).toEqual([
      [1, 0, 0],
      [1.5, 1, 0],
      [2, 2, 0],
    ]);
    const b = advance(a.cursor, 2.2, 3.01);
    expect(b.beats.map((x) => [x.time, x.index, x.bar])).toEqual([
      [2.5, 0, 1],
      [3, 1, 1],
    ]);
  });

  it('numbers subdivisions within each beat', () => {
    const { beats } = advance(createCursor(0, { bpm: 60, beatsPerBar: 2, subdivisions: 3 }), 0, 2);
    expect(beats.map((b) => `${b.index}.${b.sub}`)).toEqual(['0.0', '0.1', '0.2', '1.0', '1.1', '1.2']);
    expect(beats[1]!.time).toBeCloseTo(1 / 3, 12);
  });

  it('skips ticks that are already late instead of playing them late, keeping the phase', () => {
    const c = advance(createCursor(0, { bpm: 120, beatsPerBar: 4, subdivisions: 1 }), 0, 0.1).cursor;
    const { beats } = advance(c, 1.2, 1.3); // starved from 0.1 to 1.2
    expect(beats).toEqual([]);
    const next = advance(advance(c, 1.2, 1.3).cursor, 1.3, 1.6).beats;
    expect(next).toEqual([{ time: 1.5, index: 3, sub: 0, bar: 0, bpm: 120, muted: false }]);
  });
});

describe('retime (pure)', () => {
  const meter = { bpm: 120, beatsPerBar: 4, subdivisions: 1 };

  it('changes tempo from the last tick, keeping the bar position', () => {
    const { cursor } = advance(createCursor(0, meter), 0, 1.1); // ticks 0, 0.5, 1.0
    const slower = retime(cursor, { bpm: 60 }, 1.05);
    const { beats } = advance(slower, 1.1, 4.1);
    expect(beats.map((b) => [b.time, b.index])).toEqual([
      [2, 3],
      [3, 0],
      [4, 1],
    ]);
  });

  it('never schedules a tempo change in the past', () => {
    const { cursor } = advance(createCursor(0, { ...meter, bpm: 20 }), 0, 0.1); // tick at 0, next at 3
    const faster = retime(cursor, { bpm: 300 }, 1); // 0 + 0.2 is already past
    expect(advance(faster, 1, 1.1).beats[0]!.time).toBe(1);
  });

  it('keeps the start time if the tempo changes before the first tick', () => {
    const c = retime(createCursor(5, meter), { bpm: 90 }, 4.96);
    expect(advance(c, 4.96, 5.7).beats.map((b) => b.time)).toEqual([5, 5 + 60 / 90]);
  });

  it('applies new subdivisions at the next beat so the current beat stays even', () => {
    const c = advance(createCursor(0, { ...meter, subdivisions: 2 }), 0, 0.3).cursor; // 0 (0.0), 0.25 (0.1)
    const mid = advance(c, 0.3, 0.4).cursor; // nothing new yet: next is 0.5 (1.0)
    const changed = retime(mid, { subdivisions: 4 }, 0.4);
    const { beats } = advance(changed, 0.4, 1.01);
    expect(beats.map((b) => [b.time, b.index, b.sub])).toEqual([
      [0.5, 1, 0],
      [0.625, 1, 1],
      [0.75, 1, 2],
      [0.875, 1, 3],
      [1, 2, 0],
    ]);
    // Mid-beat: the change waits for the beat boundary.
    const midBeat = advance(createCursor(0, { ...meter, subdivisions: 2 }), 0, 0.1).cursor; // next: 0.25 (0.1)
    const waits = advance(retime(midBeat, { subdivisions: 3 }, 0.1), 0.1, 0.9).beats;
    expect(waits.map((b) => `${b.index}.${b.sub}`)).toEqual(['0.1', '1.0', '1.1', '1.2']);
    expect(waits.map((b) => b.time)).toEqual([0.25, 0.5, 0.5 + 1 / 6, 0.5 + 2 / 6]);
  });

  it('wraps to a new bar when the bar gets shorter', () => {
    const c = advance(createCursor(0, meter), 0, 1.6).cursor; // beats 0..3, next is bar 1 beat 0
    const c2 = advance(retime(c, { beatsPerBar: 4 }, 1.6), 1.6, 2.6).cursor; // next is beat 2 of bar 1
    const short = retime(c2, { beatsPerBar: 2 }, 2.6);
    const { beats } = advance(short, 2.6, 3.6);
    expect(beats.map((b) => [b.time, b.index, b.bar])).toEqual([
      [3, 0, 2],
      [3.5, 1, 2],
    ]);
  });
});

describe('createScheduler', () => {
  it('wakes every 25 ms and only hands out ticks within the next 100 ms', () => {
    const h = harness({ bpm: 300, subdivisions: 4 }); // a tick every 50 ms
    h.scheduler.start();
    h.run(10);
    expect(h.intervals).toEqual([25]);
    expect(tickLength({ bpm: 300, beatsPerBar: 4, subdivisions: 4 })).toBe(0.05);
    const lead = h.beats.map((b, i) => b.time - h.handedOutAt[i]!);
    expect(Math.min(...lead)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...lead)).toBeLessThan(0.1);
    gaps(h.beats).forEach((x) => expect(x).toBeCloseTo(0.05, 9));
    expect(h.beats.at(-1)!.time).toBeGreaterThan(10);
  });

  it('stays within 1 ms of the ideal grid after 10 minutes at 120 BPM with a jittery timer', () => {
    const h = harness();
    const jitter = rng(42);
    h.scheduler.start();
    const start = h.beats[0]!.time;
    h.run(600, 25, () => jitter() * 50); // the timer fires 25–75 ms apart
    h.scheduler.stop();

    const expected = Math.floor((h.clock.currentTime + 0.1 - start) / 0.5);
    expect(h.beats.length).toBeGreaterThanOrEqual(1200);
    expect(Math.abs(h.beats.length - expected)).toBeLessThanOrEqual(1);
    let worst = 0;
    h.beats.forEach((b, k) => {
      worst = Math.max(worst, Math.abs(b.time - (start + k * 0.5)));
      expect(b.index).toBe(k % 4);
    });
    expect(worst).toBeLessThan(0.001);
    // Every beat was handed out, none twice.
    expect(new Set(h.beats.map((b) => b.time)).size).toBe(h.beats.length);
  });

  it('stays on the grid for 10 minutes with an awkward tempo and subdivisions', () => {
    const h = harness({ bpm: 133, beatsPerBar: 7, subdivisions: 3 });
    const jitter = rng(7);
    h.scheduler.start();
    const start = h.beats[0]!.time;
    h.run(600, 25, () => jitter() * 40);
    const tick = 60 / 133 / 3;
    let worst = 0;
    h.beats.forEach((b, k) => (worst = Math.max(worst, Math.abs(b.time - (start + k * tick)))));
    expect(worst).toBeLessThan(0.001);
    expect(h.beats.length).toBeGreaterThan(600 / tick - 2);
  });

  it('starts shortly after start(), without waiting for the timer', () => {
    const h = harness();
    h.clock.currentTime = 10;
    h.scheduler.start();
    expect(h.beats).toEqual([{ time: 10.05, index: 0, sub: 0, bar: 0, bpm: 120, muted: false }]);
    expect(h.scheduler.running).toBe(true);
    h.scheduler.start(); // idempotent
    expect(h.beats).toHaveLength(1);
  });

  it('changes BPM live without a hiccup', () => {
    const h = harness();
    h.scheduler.start();
    h.run(2.01);
    const before = h.beats.length;
    h.scheduler.update({ bpm: 90 });
    h.run(4);
    const g = gaps(h.beats);
    g.slice(0, before - 1).forEach((x) => expect(x).toBeCloseTo(0.5, 9));
    g.slice(before - 1).forEach((x) => expect(x).toBeCloseTo(60 / 90, 9));
    // The bar count carries on through the change.
    h.beats.forEach((b, k) => expect(b.index).toBe(k % 4));
  });

  it('changes beats per bar and subdivisions live', () => {
    const h = harness();
    h.scheduler.start();
    h.run(1.02); // beats 0–2 at .05, .55, 1.05 handed out; next would be beat 3 at 1.55
    h.scheduler.update({ beatsPerBar: 3, subdivisions: 2 });
    h.run(2);
    const labels = h.beats.map((b) => `${b.bar}:${b.index}.${b.sub}`);
    // Beat 3 no longer exists, so 1.55 starts bar 1, already with two subdivisions.
    expect(labels.slice(0, 8)).toEqual(['0:0.0', '0:1.0', '0:2.0', '1:0.0', '1:0.1', '1:1.0', '1:1.1', '1:2.0']);
    expect(h.beats[3]!.time).toBeCloseTo(1.55, 9);
    gaps(h.beats.slice(3)).forEach((x) => expect(x).toBeCloseTo(0.25, 9));
  });

  it('stops handing out beats and stops its timer on stop()', () => {
    const h = harness();
    h.scheduler.start();
    h.run(1);
    h.scheduler.stop();
    const n = h.beats.length;
    expect(h.isTicking()).toBe(false);
    expect(h.scheduler.running).toBe(false);
    h.run(1);
    expect(h.beats).toHaveLength(n);
    h.scheduler.update({ bpm: 200 }); // no-op while stopped, used on the next start
    expect(h.beats).toHaveLength(n);
    h.scheduler.start();
    h.run(0.5);
    gaps(h.beats.slice(n)).forEach((x) => expect(x).toBeCloseTo(0.3, 9));
  });
});

describe('popDue', () => {
  it('removes and returns the beats that are due, oldest first', () => {
    const q: Beat[] = [0.1, 0.2, 0.3].map((time, index) => ({ time, index, sub: 0, bar: 0, bpm: 120, muted: false }));
    expect(popDue(q, 0.05)).toEqual([]);
    expect(popDue(q, 0.25).map((b) => b.time)).toEqual([0.1, 0.2]);
    expect(q.map((b) => b.time)).toEqual([0.3]);
    expect(popDue(q, 0.3).map((b) => b.time)).toEqual([0.3]);
    expect(popDue(q, 2)).toEqual([]);
  });
});
