/** Synthetic signal generators for DSP unit tests. */

export function sine(freq: number, sampleRate: number, length: number, amplitude = 1, phase = 0): Float32Array {
  const out = new Float32Array(length);
  const w = (2 * Math.PI * freq) / sampleRate;
  for (let i = 0; i < length; i++) out[i] = amplitude * Math.sin(w * i + phase);
  return out;
}

/** Deterministic white noise (mulberry32 PRNG) so tests are reproducible. */
export function noise(length: number, amplitude = 1, seed = 1): Float32Array {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = amplitude * (rand() * 2 - 1);
  return out;
}

/** Sum of harmonics with given relative amplitudes, e.g. a plucked-string approximation. */
export function harmonics(f0: number, amps: number[], sampleRate: number, length: number): Float32Array {
  const out = new Float32Array(length);
  amps.forEach((a, k) => {
    const h = sine(f0 * (k + 1), sampleRate, length, a);
    for (let i = 0; i < length; i++) out[i]! += h[i]!;
  });
  return out;
}

export function mix(...signals: Float32Array[]): Float32Array {
  const len = Math.min(...signals.map((s) => s.length));
  const out = new Float32Array(len);
  for (const s of signals) for (let i = 0; i < len; i++) out[i]! += s[i]!;
  return out;
}

export function rms(signal: Float32Array): number {
  let sum = 0;
  for (const v of signal) sum += v * v;
  return Math.sqrt(sum / signal.length);
}
