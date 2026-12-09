/** Spectrum helpers for the analyzer. Implementation tracked in #27. */

export interface LogBand {
  lowHz: number;
  highHz: number;
  centerHz: number;
}

/** Group linear FFT bins into log-spaced bands between minHz and maxHz. */
export function logBands(_minHz: number, _maxHz: number, _bandsPerOctave: number): LogBand[] {
  throw new Error('logBands not implemented — see #27');
}

/** Decaying peak hold: returns new peaks given current levels (dB). */
export function peakHold(_prev: Float32Array, _current: Float32Array, _decayDbPerFrame: number): Float32Array {
  throw new Error('peakHold not implemented — see #27');
}
