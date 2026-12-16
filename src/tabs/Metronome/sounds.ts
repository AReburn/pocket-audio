/**
 * Click synthesis for the metronome (#11): one oscillator and a short
 * envelope per click, so there are no samples to download.
 *
 * Pops are avoided by starting every envelope from silence with a short
 * linear attack and ending it with an exponential decay that is finished
 * before the next tick, so clicks never overlap even at 300 BPM with
 * subdivisions.
 */
import type { Beat } from '../../audio/scheduler';
import { isGroupStart } from './grouping';

export type Voice = 'accent' | 'group' | 'beat' | 'sub';

export interface VoiceSpec {
  type: OscillatorType;
  /** Pitch in Hz. */
  freq: number;
  /** Peak gain before the volume control (0–1). */
  peak: number;
  /** Time from peak to silence, in seconds. */
  decay: number;
}

/** Accent: high and loud. Group start (#67): between accent and beat. Beat: medium. Subdivision: lower and quiet. */
export const VOICES: Readonly<Record<Voice, VoiceSpec>> = {
  accent: { type: 'triangle', freq: 1760, peak: 0.9, decay: 0.05 },
  group: { type: 'triangle', freq: 1397, peak: 0.77, decay: 0.045 },
  beat: { type: 'triangle', freq: 1175, peak: 0.65, decay: 0.04 },
  sub: { type: 'triangle', freq: 880, peak: 0.35, decay: 0.025 },
};

/** Attack time in seconds: short enough to sound crisp, long enough not to pop. */
export const ATTACK_SEC = 0.0015;
/** Level the decay ramps down to before the oscillator stops (−80 dB). */
const FLOOR = 1e-4;
/** Shortest decay used when ticks come very fast. */
const MIN_DECAY_SEC = 0.008;

/**
 * Which voice a tick uses. With `beatsPerBar`, the first beat of each group in
 * 6/8 and 7/8 gets the softer group accent; it follows the accent switch.
 */
export function voiceFor(beat: Pick<Beat, 'index' | 'sub'>, accent: boolean, beatsPerBar?: number): Voice {
  if (beat.sub > 0) return 'sub';
  if (!accent) return 'beat';
  if (beat.index === 0) return 'accent';
  return beatsPerBar !== undefined && isGroupStart(beat.index, beatsPerBar) ? 'group' : 'beat';
}

/**
 * Envelope for one click. With `spacing` (seconds until the next tick) the
 * click is shortened so it has died away by 80 % of the gap.
 */
export function clickEnvelope(voice: Voice, spacing = Infinity): { peak: number; attack: number; decay: number; length: number } {
  const v = VOICES[voice];
  const decay = Math.max(MIN_DECAY_SEC, Math.min(v.decay, spacing * 0.8 - ATTACK_SEC));
  return { peak: v.peak, attack: ATTACK_SEC, decay, length: ATTACK_SEC + decay };
}

/** Volume control (0–1) to gain. Squared so the slider feels even to the ear. */
export function volumeToGain(volume: number): number {
  const v = Math.min(1, Math.max(0, volume));
  return v * v;
}

export interface ClickPlayer {
  /** Schedule a click at AudioContext time `time`. `spacing` is the gap to the next tick in seconds. */
  play(voice: Voice, time: number, spacing?: number): void;
  /** Change the volume (0–1) smoothly. */
  setVolume(volume: number): void;
  /** Cancel clicks that haven't started, let the current one ring out, then disconnect. */
  stop(): void;
}

/** Clicks routed through a volume gain into `destination` (the tab's `scope.output()`). */
export function createClickPlayer(ctx: BaseAudioContext, destination: AudioNode, volume: number): ClickPlayer {
  const master = ctx.createGain();
  master.gain.value = volumeToGain(volume);
  master.connect(destination);
  const pending = new Set<{ osc: OscillatorNode; time: number }>();
  let stopped = false;

  return {
    play(voice, time, spacing) {
      if (stopped) return;
      const { type, freq } = VOICES[voice];
      const env = clickEnvelope(voice, spacing);
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(env.peak, time + env.attack);
      gain.gain.exponentialRampToValueAtTime(env.peak * FLOOR, time + env.length);
      gain.gain.setValueAtTime(0, time + env.length);
      osc.connect(gain).connect(master);
      const entry = { osc, time };
      pending.add(entry);
      osc.onended = () => {
        pending.delete(entry);
        gain.disconnect();
      };
      osc.start(time);
      osc.stop(time + env.length + 0.005);
    },
    setVolume(v) {
      master.gain.setTargetAtTime(volumeToGain(v), ctx.currentTime, 0.015);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      const now = ctx.currentTime;
      for (const entry of pending) {
        if (entry.time > now) {
          entry.osc.onended = null;
          entry.osc.stop();
          entry.osc.disconnect();
          pending.delete(entry);
        }
      }
      // The click that is sounding now (≤ 50 ms) finishes, then the voice bus goes away.
      setTimeout(() => master.disconnect(), 150);
    },
  };
}
