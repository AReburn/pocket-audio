import { describe, expect, it } from 'vitest';
import { centsBetween, noteNameToFrequency } from '../../src/dsp/notes';
import { detectPitch } from '../../src/dsp/pitch';
import { CHROMATIC, presetById } from '../../src/tabs/Tuner/presets';
import { IN_TUNE_CENTS, formatCents, formatHz, toReading } from '../../src/tabs/Tuner/reading';
import { PitchTracker } from '../../src/tabs/Tuner/tracker';
import { harmonics, noise } from '../helpers/signals';

const FRAME_MS = 1000 / 30;
const tone = (frequency: number, clarity = 0.98, rms = 0.1) => ({ frequency, clarity, rms });
const silence = { frequency: null, clarity: 0, rms: 0.0005 };

/** Push readings 1/30 s apart; returns the tracker and the time of the last one. */
function feed(readings: Parameters<PitchTracker['push']>[0][], tracker = new PitchTracker(), start = 0) {
  let t = start;
  for (const r of readings) {
    tracker.push(r, t);
    t += FRAME_MS;
  }
  return { tracker, t };
}

describe('PitchTracker: noise gate', () => {
  it('shows nothing until a clear, loud enough reading arrives', () => {
    const tr = new PitchTracker();
    expect(tr.push(silence, 0)).toBeNull();
    expect(tr.push(tone(196, 0.6), 33)).toBeNull(); // unclear
    expect(tr.push(tone(196, 0.98, 0.0005), 66)).toBeNull(); // too quiet
    expect(tr.push(tone(196), 100)?.frequency).toBeCloseTo(196, 6);
  });

  it('holds the last note through silence and noise, then marks it not live', () => {
    const { tracker, t } = feed(Array(10).fill(tone(196)));
    const held = tracker.current!;
    expect(held.live).toBe(true);
    expect(tracker.push(silence, t)).toBe(held); // same object: nothing to re-render
    expect(tracker.push({ frequency: 1234, clarity: 0.3, rms: 0.2 }, t + 100)).toBe(held);
    const later = tracker.push(silence, t + 400)!;
    expect(later.live).toBe(false);
    expect(later.frequency).toBe(held.frequency);
  });

  it('gates real detector output: noise frames never move the display', () => {
    const tr = new PitchTracker();
    for (let seed = 1; seed <= 30; seed++) tr.push(detectPitch(noise(2048, 0.3, seed), 48_000), seed * FRAME_MS);
    expect(tr.current).toBeNull();
    const f = noteNameToFrequency('D3')!;
    tr.push(detectPitch(harmonics(f, [0.4, 1, 0.7, 0.5], 48_000, 2048), 48_000), 1100);
    expect(Math.abs(centsBetween(tr.current!.frequency, f))).toBeLessThan(0.5);
  });
});

describe('PitchTracker: smoothing', () => {
  it('converges exactly on a steady tone', () => {
    const { tracker } = feed(Array(20).fill(tone(440)));
    expect(tracker.current!.frequency).toBeCloseTo(440, 9);
  });

  it('removes single-frame glitches', () => {
    const cents = [0, 3, -2, 25, 1, -1, 2, -30, 0, 1].map((c) => tone(440 * 2 ** (c / 1200)));
    const tr = new PitchTracker();
    let worst = 0;
    cents.forEach((r, i) => {
      tr.push(r, i * FRAME_MS);
      if (i >= 4) worst = Math.max(worst, Math.abs(centsBetween(tr.current!.frequency, 440)));
    });
    expect(worst).toBeLessThan(4);
  });

  it('steadies jitter to well under the ±3 cent in-tune window', () => {
    // ±4 cents of alternating jitter around A4.
    const { tracker } = feed(Array.from({ length: 30 }, (_, i) => tone(440 * 2 ** ((i % 2 ? 4 : -4) / 1200))));
    expect(Math.abs(centsBetween(tracker.current!.frequency, 440))).toBeLessThan(1);
  });

  it('follows a string being tuned up with ~100 ms of lag and settles quickly', () => {
    // A fast glide (60 cents/s) up to the target, then steady.
    const at = (c: number) => tone(196 * 2 ** (c / 1200));
    const tr = new PitchTracker();
    let maxLag = 0;
    for (let i = 0; i <= 15; i++) {
      tr.push(at(-30 + i * 2), i * FRAME_MS);
      if (i >= 5) maxLag = Math.max(maxLag, -30 + i * 2 - centsBetween(tr.current!.frequency, 196));
    }
    expect(maxLag).toBeLessThan(7); // ≤ ~3.5 frames behind at 2 cents/frame
    for (let i = 16; i < 22; i++) tr.push(at(0), i * FRAME_MS); // 200 ms steady
    expect(Math.abs(centsBetween(tr.current!.frequency, 196))).toBeLessThan(0.5);
  });

  it('ignores a one-off octave glitch but follows a new note once confirmed', () => {
    const { tracker, t } = feed(Array(10).fill(tone(196)));
    tracker.push(tone(392), t); // octave glitch
    expect(tracker.current!.frequency).toBeCloseTo(196, 6);
    tracker.push(tone(196), t + FRAME_MS);
    tracker.push(tone(293.66), t + 2 * FRAME_MS); // a new note (D4)…
    expect(tracker.current!.frequency).toBeCloseTo(196, 6);
    tracker.push(tone(293.7), t + 3 * FRAME_MS); // …confirmed: snaps straight there, no slow slide
    expect(Math.abs(centsBetween(tracker.current!.frequency, 293.7))).toBeLessThan(0.01);
  });

  it('confirms a new note across a gap, but not after too long', () => {
    const { tracker, t } = feed(Array(10).fill(tone(196)));
    tracker.push(tone(440), t);
    tracker.push(silence, t + 200);
    tracker.push(tone(440), t + 500);
    expect(tracker.current!.frequency).toBeCloseTo(440, 6);
    tracker.push(tone(220), t + 600);
    tracker.push(tone(220), t + 2000);
    expect(tracker.current!.frequency).toBeCloseTo(440, 6);
  });

  it('starts over after reset', () => {
    const { tracker } = feed(Array(5).fill(tone(196)));
    tracker.reset();
    expect(tracker.current).toBeNull();
    expect(tracker.push(tone(82.41), 0)?.frequency).toBeCloseTo(82.41, 6);
  });
});

describe('toReading', () => {
  it('shows the nearest note chromatically, with cents and its target', () => {
    const r = toReading({ frequency: 440 * 2 ** (12 / 1200), live: true }, CHROMATIC, 440);
    expect(r).toMatchObject({ name: 'A', octave: 4, targetHz: 440, inTune: false, live: true, string: null, heard: 'A4' });
    expect(r.cents).toBeCloseTo(12, 6);
  });

  it(`is in tune within ±${IN_TUNE_CENTS} cents`, () => {
    const at = (c: number) => toReading({ frequency: 196 * 2 ** (c / 1200), live: true }, CHROMATIC, 440).inTune;
    expect([at(0), at(2.9), at(-3), at(3.1), at(-4)]).toEqual([true, true, true, false, false]);
  });

  it('uses the A4 calibration', () => {
    const r = toReading({ frequency: 442, live: true }, CHROMATIC, 442);
    expect(r.name).toBe('A');
    expect(r.cents).toBeCloseTo(0, 9);
    expect(toReading({ frequency: 440, live: true }, CHROMATIC, 442).cents).toBeCloseTo(-7.85, 2);
    expect(toReading({ frequency: 415, live: true }, CHROMATIC, 415).heard).toBe('A4'); // baroque pitch
  });

  it('targets the nearest string of a preset, even when far off', () => {
    const openG = presetById('banjo-open-g');
    const r = toReading({ frequency: noteNameToFrequency('C#3')!, live: true }, openG, 440);
    expect(r).toMatchObject({ name: 'D', octave: 3, heard: 'C♯3', inTune: false });
    expect(r.string!.string.number).toBe(4);
    expect(r.cents).toBeCloseTo(-100, 6);
  });
});

describe('formatting', () => {
  it('formats cents with a sign and rounds to whole cents', () => {
    expect([formatCents(3.4), formatCents(-12.6), formatCents(0.4), formatCents(-0.4)]).toEqual(['+3 ¢', '−13 ¢', '0 ¢', '0 ¢']);
  });

  it('shows an extra decimal for low frequencies', () => {
    expect([formatHz(41.2034), formatHz(392.04)]).toEqual(['41.20 Hz', '392.0 Hz']);
  });
});
