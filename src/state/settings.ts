/**
 * Persisted user settings (localStorage). Implementation tracked in #6.
 */
export interface Settings {
  a4: number;
  metronome: { bpm: number; beatsPerBar: number; subdivisions: number; accent: boolean };
  tuner: { preset: string };
  tone: { waveform: OscillatorType; frequency: number; gain: number };
}

export const DEFAULT_SETTINGS: Settings = {
  a4: 440,
  metronome: { bpm: 100, beatsPerBar: 4, subdivisions: 1, accent: true },
  tuner: { preset: 'chromatic' },
  tone: { waveform: 'sine', frequency: 440, gain: 0.5 },
};
