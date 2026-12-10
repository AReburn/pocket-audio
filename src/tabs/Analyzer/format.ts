/** Text formatting for the Analyzer readouts (#29). Pure; uses a real minus sign (U+2212). */
import { formatNote, frequencyToNote } from '../../dsp/notes';

const MINUS = '−';

/** Dominant frequency: `'82.4 Hz'`, `'1000.2 Hz'`, `'12346 Hz'`. */
export function formatHz(hz: number): string {
  return `${hz.toFixed(hz < 10_000 ? 1 : 0)} Hz`;
}

/** Compact frequency for the cursor: `'82.4 Hz'`, `'440 Hz'`, `'1.25 kHz'`, `'12.5 kHz'`. */
export function formatHzShort(hz: number): string {
  if (hz < 100) return `${hz.toFixed(1)} Hz`;
  if (hz < 1000) return `${hz.toFixed(0)} Hz`;
  return `${(hz / 1000).toFixed(hz < 10_000 ? 2 : 1)} kHz`;
}

/** Level with one decimal: `'−23.4 dB'`; `unit` defaults to `'dB'`. */
export function formatDb(db: number, unit = 'dB'): string {
  const text = Math.abs(db).toFixed(1);
  const sign = db < 0 && text !== '0.0' ? MINUS : '';
  return unit ? `${sign}${text} ${unit}` : `${sign}${text}`;
}

/** Like `formatDb`, but levels at or below `floorDb` read `'< −120 dB'`. */
export function formatDbAbove(db: number, floorDb: number, unit = 'dB'): string {
  return db > floorDb ? formatDb(db, unit) : `< ${formatDb(floorDb, unit).replace('.0 ', ' ')}`;
}

/** Nearest note and deviation: `{ note: 'A4', cents: '+3 ¢' }`. */
export function formatNoteReading(hz: number, a4: number): { note: string; cents: string } {
  const reading = frequencyToNote(hz, a4);
  const c = Math.round(reading.cents);
  const cents = c > 0 ? `+${c} ¢` : c < 0 ? `${MINUS}${-c} ¢` : '0 ¢';
  return { note: formatNote(reading.midi), cents };
}

/** Milliseconds without trailing zeros: `'0'`, `'0.2'`, `'2.5'`, `'50'`. */
export function formatMs(ms: number): string {
  return String(Number(ms.toFixed(2)));
}

/** A scope range as a fraction of full scale: `'1'`, `'0.5'`, `'0.02'`. */
export function formatRange(range: number): string {
  return String(Number(range.toPrecision(2)));
}

/**
 * A-weighted level: with a calibration offset (> 0) an estimated sound level `'62.4 dB(A)'`, otherwise the
 * uncalibrated level relative to full scale `'−38.4 dBFS(A)'`. Levels at the floor read `'< …'`.
 */
export function formatLevelA(dbfsA: number, offsetDb: number, floorDbfs: number): string {
  return offsetDb > 0
    ? formatDbAbove(dbfsA + offsetDb, floorDbfs + offsetDb, 'dB(A)')
    : formatDbAbove(dbfsA, floorDbfs, 'dBFS(A)');
}
