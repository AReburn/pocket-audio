import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getAudioContext, resumeAudio } from '../../audio/context';
import { formatNote, frequencyToNote, midiOctave, NOTE_NAMES, pitchClass } from '../../dsp/notes';
import { useSetting } from '../../state/settings';
import { AudioPrompt, Segmented, Slider, Stepper } from '../../ui';
import { useTabScope } from '../lifecycle';
import { ToneEngine } from './engine';
import { NumberField } from './NumberField';
import {
  CENTS_MAX,
  formatCents,
  formatHz,
  hzToNoteEntry,
  MAX_HZ,
  MIN_HZ,
  noteEntryHz,
  noteFromParts,
  OCTAVE_MAX,
  OCTAVE_MIN,
  toneSpec,
  volumeToGain,
  WAVEFORMS,
  type EngineSpec,
} from './sound';
import './tone.css';

const ENTRY_OPTIONS = [
  { value: 'hz', label: 'Hz' },
  { value: 'note', label: 'Note' },
] as const;

const PITCH_OPTIONS = NOTE_NAMES.map((name, pc) => ({ value: pc, label: name }));

export function Tone() {
  const scope = useTabScope();
  const [a4] = useSetting('a4'); // read-only here: the Tuner tab owns the A4 control
  const [waveform, setWaveform] = useSetting('tone.waveform');
  const [frequency, setFrequency] = useSetting('tone.frequency');
  const [volume, setVolume] = useSetting('tone.gain');
  const [entry, setEntry] = useSetting('tone.entry');
  const [note, setNote] = useSetting('tone.note');
  const [cents, setCents] = useSetting('tone.cents');
  const [playing, setPlaying] = useState(false);

  // In note entry the note is the source of truth (so it follows A4); otherwise the frequency is.
  const hz = entry === 'note' ? noteEntryHz(note, cents, a4) : frequency;
  const reading = entry === 'note' ? { midi: note, cents } : frequencyToNote(hz, a4);

  const spec: EngineSpec = useMemo(
    () => ({ gain: volumeToGain(volume), source: toneSpec(waveform, hz) }),
    [volume, waveform, hz],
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

  const toggle = () => {
    if (playing) return setPlaying(false);
    // Start right away; the context may still be resuming (or <AudioPrompt /> will ask for a tap).
    resumeAudio().catch(() => {});
    setPlaying(true);
  };

  const changeEntry = (next: 'hz' | 'note') => {
    if (next === 'note') {
      const n = hzToNoteEntry(frequency, a4);
      setNote(n.note);
      setCents(n.cents);
    } else {
      setFrequency(Math.round(hz * 100) / 100);
    }
    setEntry(next);
  };

  return (
    <section class="tone">
      <h1 class="tone-title">Tone</h1>
      <AudioPrompt />

      <div class="tone-readout">
        <div class="tone-hz" data-testid="tone-hz">{formatHz(hz)}</div>
        <div class="tone-note" data-testid="tone-note">
          {formatNote(reading.midi)} {formatCents(reading.cents)}
        </div>
      </div>

      <button type="button" class={`tone-play${playing ? ' is-playing' : ''}`} onClick={toggle}>
        {playing ? 'Stop' : 'Play'}
      </button>

      <Segmented label="Waveform" options={WAVEFORMS} value={waveform} onChange={setWaveform} />
      <Segmented label="Set by" options={ENTRY_OPTIONS} value={entry} onChange={changeEntry} />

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
              label="Octave"
              min={OCTAVE_MIN}
              max={OCTAVE_MAX}
              value={midiOctave(note)}
              onChange={(oct) => setNote(noteFromParts(pitchClass(note), oct))}
            />
            <Stepper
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

      <Slider
        label="Volume"
        min={0}
        max={1}
        step={0.01}
        value={volume}
        onChange={setVolume}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <p class="tone-hint">A4 = {a4} Hz (set in Tuner)</p>
    </section>
  );
}
