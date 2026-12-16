import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getAudioContext, resumeAudio } from '../../audio/context';
import { useStopOnInterruption } from '../../audio/interruptions';
import { formatNote, frequencyToNote, midiOctave, noteToFrequency, NOTE_NAMES, pitchClass } from '../../dsp/notes';
import { useSetting } from '../../state/settings';
import { AudioPrompt, Segmented, Slider, StatusNote, Stepper } from '../../ui';
import { navigate } from '../index';
import { useTabScope, useWakeLock } from '../lifecycle';
import { ToneEngine } from './engine';
import {
  formatSweepHz,
  NOISE_LABELS,
  SWEEP_MAX_HZ,
  SWEEP_MAX_SEC,
  SWEEP_MIN_HZ,
  SWEEP_MIN_SEC,
  type NoiseColor,
  type SweepPosition,
} from './generators';
import { NumberField } from './NumberField';
import {
  CENTS_MAX,
  DRONE_MAX,
  DRONE_MIN,
  DRONE_OCTAVE_MAX,
  DRONE_OCTAVE_MIN,
  droneNotes,
  droneSpec,
  formatCents,
  formatHz,
  hzToNoteEntry,
  MAX_HZ,
  MIN_HZ,
  noteEntryHz,
  noiseSpec,
  noteFromParts,
  OCTAVE_MAX,
  OCTAVE_MIN,
  sweepSpec,
  toneSpec,
  volumeToGain,
  WAVEFORMS,
  type EngineSpec,
} from './sound';
import './tone.css';

/**
 * One picker for what the tab plays (#35): a tone set by Hz, a tone set by
 * note, or the drone. It replaces the separate Tone/Drone and "Set by"
 * switches, which cost a row and made the tab scroll on an iPhone. The stored
 * settings are unchanged (`tone.mode` plus `tone.entry`).
 */
type View = 'hz' | 'note' | 'drone' | 'sweep' | 'noise';
/**
 * The test signals (#26) extend the same picker: Hz | Note | Drone are the tone
 * sources (`tone.signal` = 'tone'), Sweep and Noise are the other two signals.
 * It stays one header row, so the note and drone screens keep fitting on a phone.
 */
const VIEW_OPTIONS = [
  { value: 'hz', label: 'Hz' },
  { value: 'note', label: 'Note' },
  { value: 'drone', label: 'Drone' },
  { value: 'sweep', label: 'Sweep' },
  { value: 'noise', label: 'Noise' },
] as const;

const NOISE_OPTIONS = [
  { value: 'white', label: 'White' },
  { value: 'pink', label: 'Pink' },
] as const satisfies readonly { value: NoiseColor; label: string }[];

/** How often the sweep readout is refreshed from the audio clock. */
const SWEEP_POLL_MS = 50;

const TIMBRE_OPTIONS = [
  { value: 'warm', label: 'Warm' },
  { value: 'sine', label: 'Sine' },
] as const;

const PITCH_OPTIONS = NOTE_NAMES.map((name, pc) => ({ value: pc, label: name }));

const clampInt = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function Tone() {
  const scope = useTabScope();
  const [a4] = useSetting('a4'); // read-only here: the Tuner tab owns the A4 control
  const [mode, setMode] = useSetting('tone.mode');
  const [waveform, setWaveform] = useSetting('tone.waveform');
  const [frequency, setFrequency] = useSetting('tone.frequency');
  const [volume, setVolume] = useSetting('tone.gain');
  const [entry, setEntry] = useSetting('tone.entry');
  const [note, setNote] = useSetting('tone.note');
  const [cents, setCents] = useSetting('tone.cents');
  const [drone, setDrone] = useSetting('tone.drone');
  const [signal, setSignal] = useSetting('tone.signal');
  const [sweep, setSweep] = useSetting('tone.sweep');
  const [noise, setNoise] = useSetting('tone.noise');
  const [playing, setPlaying] = useState(false);
  useWakeLock(playing);
  // Interruptions (#34): stop, never restart by itself; see src/audio/interruptions.ts.
  const interrupted = useStopOnInterruption(playing, () => setPlaying(false));

  // In note entry the note is the source of truth (so it follows A4); otherwise the frequency is.
  const toneHz = entry === 'note' ? noteEntryHz(note, cents, a4) : frequency;

  const spec: EngineSpec = useMemo(
    () => ({
      gain: volumeToGain(volume),
      source:
        signal === 'sweep'
          ? sweepSpec(sweep)
          : signal === 'noise'
            ? noiseSpec(noise)
            : mode === 'drone'
              ? droneSpec(drone, a4)
              : toneSpec(waveform, toneHz),
    }),
    [volume, signal, sweep, noise, mode, drone, a4, waveform, toneHz],
  );

  // One engine per play; it lives until Stop or until the tab is left (unmount runs the cleanup).
  const engine = useRef<ToneEngine | null>(null);
  const latestSpec = useRef(spec);
  latestSpec.current = spec;
  useEffect(() => {
    if (!playing) return;
    const e = new ToneEngine(getAudioContext(), scope.output(), latestSpec.current);
    engine.current = e;
    return () => {
      e.stop();
      engine.current = null;
    };
  }, [playing, scope]);
  useEffect(() => engine.current?.update(spec), [spec]);

  // Sweep readout: ask the audio clock where the sweep is; a one-shot sweep stops the tab when it ends.
  const [position, setPosition] = useState<SweepPosition | null>(null);
  useEffect(() => {
    if (!playing || signal !== 'sweep') return;
    const id = setInterval(() => {
      const p = engine.current?.sweepPosition() ?? null;
      setPosition(p);
      if (p?.done) setPlaying(false);
    }, SWEEP_POLL_MS);
    return () => {
      clearInterval(id);
      setPosition(null);
    };
  }, [playing, signal]);

  const toggle = () => {
    if (playing) return setPlaying(false);
    // Start right away while the context resumes. If the browser refuses, show Play again; <AudioPrompt /> offers a retry.
    resumeAudio().catch(() => scope.active && setPlaying(false));
    setPlaying(true);
  };

  const changeView = (next: View) => {
    if (next === 'sweep' || next === 'noise') return setSignal(next);
    setSignal('tone');
    if (next === 'drone') return setMode('drone');
    setMode('tone');
    if (next === entry) return;
    if (next === 'note') {
      const n = hzToNoteEntry(frequency, a4);
      setNote(n.note);
      setCents(n.cents);
    } else {
      setFrequency(Math.round(toneHz * 100) / 100);
    }
    setEntry(next);
  };

  const setRoot = (root: number) => setDrone((d) => ({ ...d, root: clampInt(root, DRONE_MIN, DRONE_MAX) }));

  const sweepNow = sweepSpec(sweep);
  let readoutHz: number;
  let readoutNote: string;
  let readoutText: string | null = null;
  if (signal === 'sweep') {
    readoutHz = playing && position ? position.hz : sweepNow.from;
    const range = `${formatSweepHz(sweepNow.from)} → ${formatSweepHz(sweepNow.to)}`;
    readoutNote =
      playing && position ? `${range} · ${position.elapsed.toFixed(1)} / ${sweepNow.seconds} s` : `${range} · ${sweepNow.seconds} s`;
  } else if (signal === 'noise') {
    readoutHz = 0;
    readoutText = NOISE_LABELS[noise].label;
    readoutNote = NOISE_LABELS[noise].note;
  } else if (mode === 'drone') {
    readoutHz = noteToFrequency(drone.root, a4);
    readoutNote = droneNotes(drone)
      .map((n) => formatNote(n))
      .join(' + ');
  } else {
    readoutHz = toneHz;
    const r = entry === 'note' ? { midi: note, cents } : frequencyToNote(toneHz, a4);
    readoutNote = `${formatNote(r.midi)} ${formatCents(r.cents)}`;
  }

  return (
    <section class="screen tone">
      <div class="tone-top">
        <button type="button" class="button tone-back" aria-label="Back to Analyzer" onClick={() => navigate('analyzer')}>
          ‹
        </button>
        <Segmented
          class="tone-mode"
          label="Signal"
          hideLabel
          options={VIEW_OPTIONS}
          value={signal === 'tone' ? (mode === 'drone' ? 'drone' : entry) : signal}
          onChange={changeView}
        />
      </div>
      <div class="screen-body">
        <AudioPrompt />
        <StatusNote message={interrupted ? 'Stopped because audio was interrupted. Tap Play to play again.' : null} />

        <div class="tone-readout">
          <div class="tone-hz" data-testid="tone-hz">{readoutText ?? formatHz(readoutHz)}</div>
          <div class="tone-note" data-testid="tone-note">{readoutNote}</div>
          {signal === 'sweep' && (
            <div class="tone-progress" aria-hidden="true">
              <div
                class="tone-progress-fill"
                style={{ width: `${playing && position ? (position.elapsed / sweepNow.seconds) * 100 : 0}%` }}
              />
            </div>
          )}
        </div>

        <Slider
          label="Volume"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={setVolume}
          format={(v) => `${Math.round(v * 100)}%`}
        />

        {signal === 'sweep' ? (
          <>
            <div class="tone-pair">
              <NumberField
                label="From (Hz)"
                min={SWEEP_MIN_HZ}
                max={SWEEP_MAX_HZ}
                value={sweep.from}
                format={(v) => v.toFixed(2)}
                onCommit={(from) => setSweep((s) => ({ ...s, from }))}
              />
              <NumberField
                label="To (Hz)"
                min={SWEEP_MIN_HZ}
                max={SWEEP_MAX_HZ}
                value={sweep.to}
                format={(v) => v.toFixed(2)}
                onCommit={(to) => setSweep((s) => ({ ...s, to }))}
              />
            </div>
            <div class="tone-pair">
              <Stepper
                class="compact"
                label="Duration"
                min={SWEEP_MIN_SEC}
                max={SWEEP_MAX_SEC}
                largeStep={10}
                value={sweep.seconds}
                onChange={(seconds) => setSweep((s) => ({ ...s, seconds }))}
                format={(v) => `${v} s`}
              />
              <button
                type="button"
                class="toggle-button"
                aria-pressed={sweep.loop}
                onClick={() => setSweep((s) => ({ ...s, loop: !s.loop }))}
              >
                Loop
              </button>
            </div>
          </>
        ) : signal === 'noise' ? (
          <Segmented label="Colour" options={NOISE_OPTIONS} value={noise} onChange={setNoise} />
        ) : mode === 'tone' ? (
          <>
            <Segmented label="Waveform" options={WAVEFORMS} value={waveform} onChange={setWaveform} />
            {entry === 'hz' ? (
              <>
                <Slider
                  label="Frequency"
                  scale="log"
                  min={MIN_HZ}
                  max={MAX_HZ}
                  step={0.1}
                  value={frequency}
                  onChange={setFrequency}
                  format={formatHz}
                  hideValue
                />
                <NumberField
                  label="Frequency (Hz)"
                  unit="Hz"
                  min={MIN_HZ}
                  max={MAX_HZ}
                  value={frequency}
                  format={(v) => v.toFixed(2)}
                  onCommit={setFrequency}
                />
              </>
            ) : (
              <>
                <Segmented
                  class="tone-notes"
                  label="Note"
                  options={PITCH_OPTIONS}
                  value={pitchClass(note)}
                  onChange={(pc) => setNote(noteFromParts(pc, midiOctave(note)))}
                />
                <div class="tone-pair">
                  <Stepper
                    class="compact"
                    label="Octave"
                    min={OCTAVE_MIN}
                    max={OCTAVE_MAX}
                    value={midiOctave(note)}
                    onChange={(oct) => setNote(noteFromParts(pitchClass(note), oct))}
                  />
                  <Stepper
                    class="compact"
                    label="Fine tune"
                    min={-CENTS_MAX}
                    max={CENTS_MAX}
                    largeStep={10}
                    value={cents}
                    onChange={setCents}
                    format={formatCents}
                  />
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <Segmented
              class="tone-notes"
              label="Root"
              options={PITCH_OPTIONS}
              value={pitchClass(drone.root)}
              onChange={(pc) => setRoot((midiOctave(drone.root) + 1) * 12 + pc)}
            />
            <div class="tone-pair">
              <Stepper
                class="compact"
                label="Octave"
                min={DRONE_OCTAVE_MIN}
                max={DRONE_OCTAVE_MAX}
                value={midiOctave(drone.root)}
                onChange={(oct) => setRoot((oct + 1) * 12 + pitchClass(drone.root))}
              />
              <Segmented
                label="Timbre"
                options={TIMBRE_OPTIONS}
                value={drone.timbre}
                onChange={(timbre) => setDrone((d) => ({ ...d, timbre }))}
              />
            </div>
            <div class="tone-toggles" role="group" aria-label="Intervals">
              <button
                type="button"
                class="toggle-button"
                aria-pressed={drone.fifth}
                onClick={() => setDrone((d) => ({ ...d, fifth: !d.fifth }))}
              >
                + Fifth
              </button>
              <button
                type="button"
                class="toggle-button"
                aria-pressed={drone.octave}
                onClick={() => setDrone((d) => ({ ...d, octave: !d.octave }))}
              >
                + Octave
              </button>
            </div>
          </>
        )}

        <p class="tone-hint">
          {signal === 'sweep'
            ? 'Logarithmic sine sweep · equal time per octave'
            : signal === 'noise'
              ? 'White and pink play at the same loudness · looped'
              : `A4 = ${a4} Hz (set in Tuner)${mode === 'drone' ? ' · pure 3:2 fifth' : ''}`}
        </p>
      </div>

      <div class="screen-action">
        <button type="button" class={`primary-button${playing ? ' running' : ''}`} onClick={toggle}>
          {playing ? 'Stop' : 'Play'}
        </button>
      </div>
    </section>
  );
}
