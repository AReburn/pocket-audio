import { describe, expect, it } from 'vitest';
import { formatDb, formatDbAbove, formatHz, formatHzShort, formatLevelA, formatMs, formatNoteReading, formatRange } from '../../src/tabs/Analyzer/format';

describe('Analyzer readout formatting', () => {
  it('formats the dominant frequency with 0.1 Hz resolution', () => {
    expect(formatHz(82.4069)).toBe('82.4 Hz');
    expect(formatHz(1000.24)).toBe('1000.2 Hz');
    expect(formatHz(12_345.6)).toBe('12346 Hz');
  });

  it('formats cursor frequencies compactly', () => {
    expect(formatHzShort(41.2)).toBe('41.2 Hz');
    expect(formatHzShort(440.4)).toBe('440 Hz');
    expect(formatHzShort(1250)).toBe('1.25 kHz');
    expect(formatHzShort(12_500)).toBe('12.5 kHz');
  });

  it('uses a real minus sign and no "−0.0"', () => {
    expect(formatDb(-23.44)).toBe('−23.4 dB');
    expect(formatDb(-0.01, 'dBFS')).toBe('0.0 dBFS');
    expect(formatDb(3)).toBe('3.0 dB');
    expect(formatDb(-60, '')).toBe('−60.0');
  });

  it('shows levels at the floor as "below"', () => {
    expect(formatDbAbove(-171.5, -120)).toBe('< −120 dB');
    expect(formatDbAbove(-100, -100, 'dBFS')).toBe('< −100 dBFS');
    expect(formatDbAbove(-42.06, -120)).toBe('−42.1 dB');
  });

  it('names the nearest note and cents using the given A4', () => {
    expect(formatNoteReading(440, 440)).toEqual({ note: 'A4', cents: '0 ¢' });
    expect(formatNoteReading(442, 440)).toEqual({ note: 'A4', cents: '+8 ¢' });
    expect(formatNoteReading(440, 442)).toEqual({ note: 'A4', cents: '−8 ¢' });
    expect(formatNoteReading(261.63, 440)).toEqual({ note: 'C4', cents: '0 ¢' });
  });

  it('formats scope scales without trailing zeros', () => {
    expect(formatMs(0)).toBe('0');
    expect(formatMs(0.2)).toBe('0.2');
    expect(formatMs(2.5)).toBe('2.5');
    expect(formatMs(50)).toBe('50');
    expect(formatRange(1)).toBe('1');
    expect(formatRange(0.5)).toBe('0.5');
    expect(formatRange(0.02)).toBe('0.02');
  });

  it('formats the A-weighted level as dBFS(A) until an offset is set, then as dB(A)', () => {
    expect(formatLevelA(-38.44, 0, -100)).toBe('−38.4 dBFS(A)');
    expect(formatLevelA(-38.44, 100, -100)).toBe('61.6 dB(A)');
    expect(formatLevelA(-100, 0, -100)).toBe('< −100 dBFS(A)');
    expect(formatLevelA(-100, 100, -100)).toBe('< 0 dB(A)');
  });
});
