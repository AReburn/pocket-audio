import { describe, expect, it } from 'vitest';
import { detectPitch } from '../../src/dsp/pitch';
import { centsBetween, noteNameToFrequency } from '../../src/dsp/notes';
import { harmonics, mix, noise, rms, sine } from '../helpers/signals';

const FRAME = 2048;
const cents = (hz: number | null, ref: number) => (hz === null ? Number.NaN : centsBetween(hz, ref));

/** Log-spaced test frequencies from `lo` to `hi` (both included), `perOctave` per octave. */
function sweep(lo: number, hi: number, perOctave: number): number[] {
  const out: number[] = [];
  const n = Math.ceil(Math.log2(hi / lo) * perOctave);
  for (let i = 0; i <= n; i++) out.push(lo * (hi / lo) ** (i / n));
  return out;
}

describe('detectPitch: pure sines', () => {
  for (const sampleRate of [48_000, 44_100]) {
    it(`is within ±0.5 cent from 40 Hz to 2 kHz at ${sampleRate} Hz`, () => {
      let worst = 0;
      for (const f of sweep(40, 2000, 24)) {
        for (const phase of [0, 1.3, 2.9, 4.4]) {
          const r = detectPitch(sine(f, sampleRate, FRAME, 0.5, phase), sampleRate);
          const err = Math.abs(cents(r.frequency, f));
          expect(err, `${f.toFixed(2)} Hz, phase ${phase}`).toBeLessThan(0.5);
          expect(r.clarity).toBeGreaterThan(0.95);
          worst = Math.max(worst, err);
        }
      }
      // Measured: ~0.1 cent worst case, near the top of the range where a period is only ~24 samples.
      expect(worst).toBeLessThan(0.2);
    });
  }

  it('reads tuning references exactly', () => {
    for (const name of ['E1', 'A1', 'G2', 'D3', 'G3', 'B3', 'D4', 'G4', 'A4', 'E5', 'C7']) {
      const f = noteNameToFrequency(name)!;
      const r = detectPitch(sine(f, 48_000, FRAME, 0.3), 48_000);
      expect(Math.abs(cents(r.frequency, f)), name).toBeLessThan(0.5);
    }
  });

  it('does not depend on level', () => {
    for (const amp of [1, 0.1, 0.01, 0.001]) {
      const r = detectPitch(sine(220, 48_000, FRAME, amp), 48_000);
      expect(Math.abs(cents(r.frequency, 220))).toBeLessThan(0.5);
    }
  });

  it('ignores a DC offset', () => {
    const s = sine(110, 48_000, FRAME, 0.2).map((v) => v + 0.3);
    expect(Math.abs(cents(detectPitch(s, 48_000).frequency, 110))).toBeLessThan(0.5);
  });

  it('reports the RMS level of the frame', () => {
    const s = sine(440, 48_000, FRAME, 0.5);
    expect(detectPitch(s, 48_000).rms).toBeCloseTo(rms(s), 3);
  });
});

describe('detectPitch: harmonic-rich signals', () => {
  // Relative harmonic amplitudes, fundamental first.
  const spectra: Record<string, number[]> = {
    'weak fundamental, strong 2nd and 3rd': [0.2, 1, 0.9],
    'banjo-like bright pluck': [0.3, 1, 0.8, 0.7, 0.5, 0.4, 0.3],
    'dominant 3rd harmonic': [0.1, 0.5, 1, 0.7, 0.5, 0.3],
    'missing fundamental': [0, 1, 1, 1],
    'sawtooth-like': [1, 1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 6, 1 / 7, 1 / 8],
  };
  const notes = ['E1', 'A1', 'G2', 'D3', 'G3', 'B3', 'D4', 'G4', 'A5'];

  for (const [label, amps] of Object.entries(spectra)) {
    it(`returns the fundamental, not an octave, for a ${label} tone`, () => {
      for (const note of notes) {
        const f = noteNameToFrequency(note)!;
        if (f * amps.length > 20_000) continue;
        const r = detectPitch(harmonics(f, amps, 48_000, FRAME), 48_000);
        expect(Math.abs(cents(r.frequency, f)), `${note} (${f.toFixed(1)} Hz)`).toBeLessThan(0.5);
      }
    });
  }

  it('tracks a noisy string (20 dB SNR) to within 2 cents', () => {
    for (const note of ['D3', 'G3', 'B3', 'D4', 'G4']) {
      const f = noteNameToFrequency(note)!;
      const tone = harmonics(f, [0.4, 1, 0.7, 0.5], 48_000, FRAME);
      const s = mix(tone, noise(FRAME, rms(tone) * 0.1 * Math.sqrt(3), 7));
      const r = detectPitch(s, 48_000);
      expect(Math.abs(cents(r.frequency, f)), note).toBeLessThan(2);
      expect(r.clarity).toBeGreaterThan(0.9);
    }
  });
});

describe('detectPitch: no pitch', () => {
  it('returns null and low clarity for white noise', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const r = detectPitch(noise(FRAME, 0.5, seed), 48_000);
      expect(r.frequency).toBeNull();
      expect(r.clarity).toBeLessThan(0.5);
    }
  });

  it('returns null for silence', () => {
    expect(detectPitch(new Float32Array(FRAME), 48_000)).toEqual({ frequency: null, clarity: 0, rms: 0 });
  });

  it('returns null rather than a subharmonic above the range', () => {
    expect(detectPitch(sine(3500, 48_000, FRAME, 0.5), 48_000).frequency).toBeNull();
  });

  it('returns null below the range instead of guessing', () => {
    expect(detectPitch(sine(25, 48_000, FRAME, 0.5), 48_000).frequency).toBeNull();
  });

  it('honours a custom range', () => {
    const s = sine(440, 48_000, FRAME, 0.5);
    expect(detectPitch(s, 48_000, { maxFrequency: 300 }).frequency).toBeNull();
    expect(detectPitch(s, 48_000, { minFrequency: 100, maxFrequency: 500 }).frequency).toBeCloseTo(440, 1);
  });
});

describe('detectPitch: performance', () => {
  it('analyses a 2048-sample frame well under 2 ms', () => {
    const frames = [sine(41.2, 48_000, FRAME, 0.5), harmonics(196, [0.3, 1, 0.8, 0.5], 48_000, FRAME), noise(FRAME, 0.3)];
    for (let i = 0; i < 50; i++) for (const f of frames) detectPitch(f, 48_000); // warm up the JIT
    const runs = 300;
    const start = performance.now();
    for (let i = 0; i < runs; i++) detectPitch(frames[i % frames.length]!, 48_000);
    const perFrame = (performance.now() - start) / runs;
    // ~0.3 ms in Node on a laptop; a phone is several times slower, and the worklet has a 32 ms budget per frame.
    expect(perFrame).toBeLessThan(1);
  });
});
