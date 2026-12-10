import { describe, expect, it } from 'vitest';
import { advance, createCursor } from '../../src/audio/scheduler';
import { clickEnvelope, voiceFor, VOICES } from '../../src/tabs/Metronome/sounds';
import { SUBDIVISIONS } from '../../src/tabs/Metronome/Metronome';

describe('subdivisions (#14)', () => {
  it('offers 1, 2, 3 and 4 per beat, each with a spoken label', () => {
    expect(SUBDIVISIONS.map((s) => s.value)).toEqual([1, 2, 3, 4]);
    SUBDIVISIONS.forEach((s) => expect(s.ariaLabel).toMatch(/per beat/));
  });

  for (const n of [1, 2, 3, 4]) {
    it(`${n} per beat: ${n} evenly spaced ticks per beat, accent only on beat 1, subdivisions quieter`, () => {
      const { beats } = advance(createCursor(0, { bpm: 120, beatsPerBar: 3, subdivisions: n }), 0, 3); // two bars
      expect(beats).toHaveLength(2 * 3 * n);
      beats.forEach((b, k) => expect(b.time).toBeCloseTo((k * 0.5) / n, 9));
      const voices = beats.map((b) => voiceFor(b, true));
      expect(voices.filter((v) => v === 'accent')).toHaveLength(2); // one per bar
      beats.forEach((b, k) => {
        if (b.index === 0 && b.sub === 0) expect(voices[k]).toBe('accent');
        else if (b.sub === 0) expect(voices[k]).toBe('beat');
        else expect(voices[k]).toBe('sub');
      });
      for (const v of voices.filter((x) => x === 'sub')) {
        expect(clickEnvelope(v).peak).toBeLessThan(clickEnvelope('beat').peak);
      }
    });
  }

  it('the subdivision voice is clearly quieter than the beat voice', () => {
    expect(VOICES.sub.peak).toBeLessThanOrEqual(VOICES.beat.peak * 0.6);
  });
});
