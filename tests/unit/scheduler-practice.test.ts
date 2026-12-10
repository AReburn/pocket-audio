import { describe, expect, it } from 'vitest';
import {
  advance,
  createCursor,
  createScheduler,
  retime,
  type Beat,
  type SchedulerOptions,
  type TimerFactory,
} from '../../src/audio/scheduler';
import { isBarMuted, isTickMuted, steppedTempo, tempoAtBar } from '../../src/audio/scheduler-practice';

const meter = { bpm: 120, beatsPerBar: 4, subdivisions: 1 };

describe('muted beats (pure helpers)', () => {
  it('a tick is muted when its beat is muted or its bar is silent', () => {
    const p = { muted: [1, 3], gap: { play: 1, mute: 1 } };
    expect(isTickMuted(0, 0, p)).toBe(false);
    expect(isTickMuted(1, 0, p)).toBe(true);
    expect(isTickMuted(0, 1, p)).toBe(true); // silent bar
    expect(isTickMuted(1, 1, { ...p, gap: null })).toBe(true);
    expect(isTickMuted(0, 1, { ...p, gap: null })).toBe(false);
  });
});

describe('gap trainer (pure helpers)', () => {
  it('plays N bars and mutes M bars, counted from bar 0', () => {
    const gap = { play: 2, mute: 3 };
    const silent = Array.from({ length: 12 }, (_, bar) => isBarMuted(bar, gap));
    expect(silent).toEqual([false, false, true, true, true, false, false, true, true, true, false, false]);
  });

  it('is off without a gap and never divides by zero', () => {
    expect(isBarMuted(5, null)).toBe(false);
    expect(isBarMuted(5, { play: 0, mute: 0 })).toBe(false);
    expect(isBarMuted(5, { play: 3, mute: 0 })).toBe(false);
  });
});

describe('speed trainer (pure helpers)', () => {
  const speed = { step: 5, bars: 4, target: 112 };

  it('steps up and stops at the target', () => {
    expect(steppedTempo(100, speed)).toBe(105);
    expect(steppedTempo(110, speed)).toBe(112); // clamped, not 115
    expect(steppedTempo(112, speed)).toBe(112);
    expect(steppedTempo(150, speed)).toBe(150); // already above the target: no change, never slows down
  });

  it('gives the tempo of each bar of an uninterrupted run', () => {
    const at = (bar: number) => tempoAtBar(100, bar, speed);
    expect([0, 3, 4, 7, 8, 11, 12, 400].map(at)).toEqual([100, 100, 105, 105, 110, 110, 112, 112]);
    expect(tempoAtBar(100, 50, null)).toBe(100);
  });
});

describe('advance with muted beats', () => {
  it('flags every tick of a muted beat, subdivisions included, in every bar', () => {
    const c = createCursor(0, { bpm: 60, beatsPerBar: 3, subdivisions: 2, muted: [1] });
    const { beats } = advance(c, 0, 6); // two bars
    expect(beats).toHaveLength(12);
    beats.forEach((b) => expect(b.muted).toBe(b.index === 1));
  });

  it('applies a change of muted beats from the next tick on', () => {
    const c = advance(createCursor(0, meter), 0, 1.1).cursor; // ticks 0, 0.5, 1.0 handed out
    const { beats } = advance(retime(c, { muted: [0, 2] }, 1.1), 1.1, 3.1);
    expect(beats.map((b) => [b.index, b.muted])).toEqual([
      [3, false],
      [0, true],
      [1, false],
      [2, true],
    ]);
  });

  it('ignores muted beats beyond the bar length', () => {
    const { beats } = advance(createCursor(0, { ...meter, beatsPerBar: 2, muted: [3] }), 0, 2);
    beats.forEach((b) => expect(b.muted).toBe(false));
  });
});

describe('advance with the gap trainer', () => {
  it('mutes whole bars on a fixed grid: play 2, mute 1', () => {
    const c = createCursor(0, { bpm: 120, beatsPerBar: 2, subdivisions: 1, gap: { play: 2, mute: 1 } });
    const { beats } = advance(c, 0, 5.99); // 12 beats = 6 bars
    expect(beats.map((b) => b.muted)).toEqual(
      [false, false, false, false, true, true, false, false, false, false, true, true].map(Boolean),
    );
    // The grid is not disturbed by the silent bars.
    beats.forEach((b, k) => expect(b.time).toBeCloseTo(k * 0.5, 12));
  });

  it('can be turned on and off while running, keeping the bar count', () => {
    const c = advance(createCursor(0, { bpm: 120, beatsPerBar: 2, subdivisions: 1 }), 0, 1.9).cursor; // bars 0, 1 done
    const on = advance(retime(c, { gap: { play: 1, mute: 1 } }, 1.9), 1.9, 3.9); // bars 2 (play) and 3 (mute)
    expect(on.beats.map((b) => [b.bar, b.muted])).toEqual([
      [2, false],
      [2, false],
      [3, true],
      [3, true],
    ]);
    const off = advance(retime(on.cursor, { gap: null }, 3.9), 3.9, 5.1);
    expect(off.beats.every((b) => !b.muted)).toBe(true);
  });
});

describe('advance with the speed trainer', () => {
  const opts = { bpm: 120, beatsPerBar: 2, subdivisions: 1, speed: { step: 30, bars: 2, target: 180 } };

  it('raises the tempo exactly on the bar boundary, then holds the target', () => {
    const { beats } = advance(createCursor(0, opts), 0, 12);
    // Bars 0-1: 120 BPM (0.5 s). Bars 2-3: 150 (0.4 s). Bars 4+: 180 (1/3 s), target reached.
    const expected: [number, number][] = [];
    let t = 0;
    for (let bar = 0; bar < 12; bar++) {
      const bpm = tempoAtBar(120, bar, opts.speed);
      for (let i = 0; i < 2; i++, t += 60 / bpm) expected.push([t, bpm]);
    }
    expect(beats.length).toBeGreaterThanOrEqual(expected.length);
    beats.slice(0, expected.length).forEach((b, k) => {
      expect(b.time).toBeCloseTo(expected[k]![0], 9);
      expect(b.bpm).toBe(expected[k]![1]);
    });
    expect(beats.slice(0, 4).map((b) => b.bpm)).toEqual([120, 120, 120, 120]);
    expect(beats.slice(4, 8).map((b) => b.bpm)).toEqual([150, 150, 150, 150]);
    expect(new Set(beats.slice(8).map((b) => b.bpm))).toEqual(new Set([180]));
  });

  it('scales subdivisions with the new tempo and never changes tempo mid-bar', () => {
    const c = createCursor(0, { ...opts, subdivisions: 2, speed: { step: 60, bars: 1, target: 240 } });
    const { beats } = advance(c, 0, 4);
    const bars = [0, 1, 2].map((bar) => beats.filter((b) => b.bar === bar));
    expect(bars.map((b) => new Set(b.map((x) => x.bpm)).size)).toEqual([1, 1, 1]);
    expect(bars[0]![1]!.time - bars[0]![0]!.time).toBeCloseTo(60 / 120 / 2, 9);
    expect(bars[1]![1]!.time - bars[1]![0]!.time).toBeCloseTo(60 / 180 / 2, 9);
    expect(bars[2]![1]!.time - bars[2]![0]!.time).toBeCloseTo(60 / 240 / 2, 9);
  });

  it('does nothing when the start tempo is at or above the target', () => {
    const { beats } = advance(createCursor(0, { ...opts, bpm: 200 }), 0, 10);
    expect(new Set(beats.map((b) => b.bpm))).toEqual(new Set([200]));
  });

  it('restarts the bar count when the tempo is set by hand, and ignores unchanged tempos', () => {
    const c = advance(createCursor(0, opts), 0, 1.1).cursor; // bar 0 done, bar 1 in progress at 120
    const kept = retime(c, { bpm: 120 }, 1.1);
    expect(kept.speedBars).toBe(c.speedBars);
    const manual = retime(c, { bpm: 100 }, 1.1);
    expect(manual.speedBars).toBe(0);
    const { beats } = advance(manual, 1.1, 20);
    // The rest of bar 1 and bar 2 play at 100 (two bars counted since the change), then it steps to 130.
    expect(beats.slice(0, 3).map((b) => b.bpm)).toEqual([100, 100, 100]);
    expect(beats.find((b) => b.bpm !== 100)!.bpm).toBe(130);
  });

  it('does not restart the count when only the speed settings change', () => {
    const c = advance(createCursor(0, opts), 0, 1.1).cursor; // bar 0 done, bar 1 started
    const same = retime(c, { speed: { ...opts.speed, target: 200 } }, 2.1);
    expect(same.speedBars).toBe(c.speedBars);
    expect(same.bpm).toBe(c.bpm);
  });

  it('steps on a bar boundary reached by shortening the bar', () => {
    const c = createCursor(0, { ...opts, beatsPerBar: 4, speed: { step: 30, bars: 1, target: 180 } });
    const mid = advance(c, 0, 1.1).cursor; // beats 0-2 at 0.5 s; next is beat 3
    expect(mid.index).toBe(3);
    const short = retime(mid, { beatsPerBar: 3 }, 1.6); // beat 3 no longer exists: a new bar starts
    expect(short.bar).toBe(1);
    expect(short.bpm).toBe(150);
  });
});

// ---------------------------------------------------------------------------
// Whole scheduler, fake clock

function harness(opts: Partial<SchedulerOptions> = {}) {
  const clock = { currentTime: 0 };
  const beats: Beat[] = [];
  let tick: (() => void) | null = null;
  const timer: TimerFactory = (_ms, fn) => {
    tick = fn;
    return () => void (tick = null);
  };
  const scheduler = createScheduler(clock, { ...meter, onBeat: (b) => beats.push(b), ...opts }, timer);
  const run = (seconds: number, stepMs = 25, jitter: () => number = () => 0) => {
    const end = clock.currentTime + seconds;
    while (clock.currentTime < end) {
      clock.currentTime += (stepMs + jitter()) / 1000;
      tick?.();
    }
  };
  return { clock, beats, scheduler, run };
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('createScheduler with practice settings', () => {
  it('stays on the ideal grid for 10 minutes with muted beats, a gap trainer and a speed ramp', () => {
    const speed = { step: 7, bars: 5, target: 171 };
    const h = harness({ bpm: 90, beatsPerBar: 5, subdivisions: 2, muted: [2], gap: { play: 3, mute: 2 }, speed });
    const jitter = rng(99);
    h.scheduler.start();
    const start = h.beats[0]!.time;
    h.run(600, 25, () => jitter() * 40);
    h.scheduler.stop();

    // Ideal times, computed independently: bar by bar, tick by tick.
    let t = start;
    let worst = 0;
    let k = 0;
    for (let bar = 0; k < h.beats.length; bar++) {
      const bpm = tempoAtBar(90, bar, speed);
      for (let beat = 0; beat < 5; beat++) {
        for (let sub = 0; sub < 2; sub++, t += 60 / bpm / 2) {
          const b = h.beats[k++];
          if (!b) break;
          worst = Math.max(worst, Math.abs(b.time - t));
          expect(b.bar).toBe(bar);
          expect(b.index).toBe(beat);
          expect(b.sub).toBe(sub);
          expect(b.bpm).toBe(bpm);
          expect(b.muted).toBe(beat === 2 || bar % 5 >= 3);
        }
      }
    }
    expect(worst).toBeLessThan(0.001);
    expect(h.beats.at(-1)!.bpm).toBe(171); // the ramp finished and held
    expect(h.beats.length).toBeGreaterThan(1500);
  });

  it('keeps the 10-minute grid with only the speed ramp, tick for tick, no skipped or doubled ticks', () => {
    const speed = { step: 1, bars: 1, target: 300 };
    const h = harness({ bpm: 60, beatsPerBar: 1, subdivisions: 1, speed });
    h.scheduler.start();
    h.run(600);
    // Bar n lasts 60 / (60 + n) s; the ticks are one per bar.
    let t = h.beats[0]!.time;
    h.beats.forEach((b, n) => {
      expect(b.time).toBeCloseTo(t, 9);
      expect(b.bpm).toBe(Math.min(300, 60 + n));
      t += 60 / b.bpm;
    });
    expect(new Set(h.beats.map((b) => b.time)).size).toBe(h.beats.length);
  });

  it('applies muted beats, the gap trainer and the speed trainer live through update()', () => {
    const h = harness({ bpm: 120, beatsPerBar: 2 });
    h.scheduler.start();
    h.run(1.02);
    expect(h.beats.every((b) => !b.muted)).toBe(true);
    h.scheduler.update({ muted: [1] });
    h.run(1.5);
    const after = h.beats.filter((b) => b.time > 1.3);
    expect(after.length).toBeGreaterThan(0);
    after.forEach((b) => expect(b.muted).toBe(b.index === 1));
    h.scheduler.update({ muted: [], gap: { play: 1, mute: 1 } });
    h.run(3);
    const gapped = h.beats.filter((b) => b.time > 3);
    expect(gapped.some((b) => b.muted)).toBe(true);
    gapped.forEach((b) => expect(b.muted).toBe(b.bar % 2 === 1));
    h.scheduler.update({ gap: null, speed: { step: 60, bars: 1, target: 240 } });
    h.run(4);
    expect(Math.max(...h.beats.map((b) => b.bpm))).toBe(240);
  });

  it('starts every run from the set tempo and bar 0, after a ramp', () => {
    const h = harness({ bpm: 100, beatsPerBar: 1, speed: { step: 50, bars: 1, target: 200 } });
    h.scheduler.start();
    h.run(3);
    expect(h.beats.at(-1)!.bpm).toBe(200);
    h.scheduler.stop();
    h.beats.length = 0;
    h.scheduler.start();
    expect(h.beats[0]).toMatchObject({ bpm: 100, bar: 0, index: 0 });
  });
});
