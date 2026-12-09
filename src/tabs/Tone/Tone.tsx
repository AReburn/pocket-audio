import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getAudioContext, resumeAudio } from '../../audio/context';
import { formatNote, frequencyToNote } from '../../dsp/notes';
import { useSetting } from '../../state/settings';
import { AudioPrompt, Segmented, Slider } from '../../ui';
import { useTabScope } from '../lifecycle';
import { ToneEngine } from './engine';
import { NumberField } from './NumberField';
import { formatHz, MAX_HZ, MIN_HZ, toneSpec, volumeToGain, WAVEFORMS, type EngineSpec } from './sound';
import './tone.css';

const formatCents = (c: number) => `${c < 0 ? '−' : '+'}${Math.abs(Math.round(c))}¢`;

export function Tone() {
  const scope = useTabScope();
  const [a4] = useSetting('a4'); // read-only here: the Tuner tab owns the A4 control
  const [waveform, setWaveform] = useSetting('tone.waveform');
  const [frequency, setFrequency] = useSetting('tone.frequency');
  const [volume, setVolume] = useSetting('tone.gain');
  const [playing, setPlaying] = useState(false);

  const spec: EngineSpec = useMemo(
    () => ({ gain: volumeToGain(volume), source: toneSpec(waveform, frequency) }),
    [volume, waveform, frequency],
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

  const note = frequencyToNote(frequency, a4);

  return (
    <section class="tone">
      <h1 class="tone-title">Tone</h1>
      <AudioPrompt />

      <div class="tone-readout">
        <div class="tone-hz" data-testid="tone-hz">{formatHz(frequency)}</div>
        <div class="tone-note" data-testid="tone-note">
          {formatNote(note.midi)} {formatCents(note.cents)}
        </div>
      </div>

      <button type="button" class={`tone-play${playing ? ' is-playing' : ''}`} onClick={toggle}>
        {playing ? 'Stop' : 'Play'}
      </button>

      <Segmented label="Waveform" options={WAVEFORMS} value={waveform} onChange={setWaveform} />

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
