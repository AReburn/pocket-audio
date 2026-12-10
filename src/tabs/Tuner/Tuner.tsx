/**
 * Tuner tab (M4): chromatic needle tuner with A4 calibration and instrument presets.
 *
 * mic (useMic) → pitch AudioWorklet (~30 readings/s) → PitchTracker (gate + smoothing)
 * → toReading (nearest note or string, against the A4 setting) → display.
 */
import { useEffect, useState } from 'preact/hooks';
import { getAudioContext, resumeAudio, useAudioState } from '../../audio/context';
import { listenStatus, pausedMessage, type ListenStatus } from '../../audio/interruptions';
import { useMic } from '../../audio/mic';
import { startPitchDetector, type PitchDetector, type PitchDetectorMode } from '../../audio/worklets/pitchDetector';
import { useSetting } from '../../state/settings';
import { AudioPrompt, MicNotice, Segmented, StatusNote, Stepper } from '../../ui';
import { useTabScope, useWakeLock } from '../lifecycle';
import { Needle } from './Needle';
import { Strobe } from './Strobe';
import { PRESETS, presetById, type TunerPreset } from './presets';
import { formatCents, formatHz, toReading, type TunerReading } from './reading';
import { PitchTracker, type TrackedPitch } from './tracker';
import './Tuner.css';

/** The A4 range offered here (#20). The stored setting accepts 400–480 so other tabs can share it. */
const A4_MIN = 415;
const A4_MAX = 466;

export function Tuner() {
  const scope = useTabScope();
  const [a4, setA4] = useSetting('a4');
  const [presetId, setPresetId] = useSetting('tuner.preset');
  const [view, setView] = useSetting('tuner.view');
  const preset = presetById(presetId);
  const [listening, setListening] = useState(false);
  const mic = useMic(listening);
  // Interruptions (#34): pause while audio or the mic is interrupted and carry on by itself;
  // drop to stopped if the mic track ends. See src/audio/interruptions.ts.
  const run = listenStatus(listening, mic, useAudioState());
  useWakeLock(run !== 'off');
  const [pitch, setPitch] = useState<TrackedPitch | null>(null);
  const [mode, setMode] = useState<PitchDetectorMode | null>(null);
  const [failed, setFailed] = useState(false);

  // Mic source → detector. Re-runs when the mic (re)opens; the cleanup runs on Stop and when the tab is left.
  useEffect(() => {
    const source = mic.source;
    if (!source) return;
    const tracker = new PitchTracker();
    let detector: PitchDetector | null = null;
    let cancelled = false;
    startPitchDetector(getAudioContext(), source, scope.output(), (r) => {
      if (!cancelled) setPitch(tracker.push(r, performance.now()));
    }).then(
      (d) => {
        if (cancelled || !scope.active) return d.stop();
        detector = d;
        setMode(d.mode);
      },
      (e: unknown) => {
        console.error('[tuner] pitch detection failed to start', e);
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
      detector?.stop();
      // A reading posted after Stop but before this cleanup must not linger on screen.
      setPitch(null);
      setMode(null);
    };
  }, [mic.source]);

  const toggle = () => {
    if (run !== 'off') {
      setListening(false);
      setFailed(false);
      return;
    }
    void resumeAudio().catch(() => {}); // inside the tap, so iOS lets audio processing start
    if (listening) mic.retry(); // the mic failed or ended: open it again
    else setListening(true);
  };

  // A frozen reading while paused would look live, so show none.
  const reading = run === 'live' && pitch ? toReading(pitch, preset, a4) : null;
  const status = STATUS[run];

  return (
    <section class="screen tuner" aria-labelledby="tuner-title">
      <header class="screen-head">
        <h1 class="screen-title" id="tuner-title">
          Tuner
        </h1>
        <Segmented
          class="tuner-view"
          label="Tuner display"
          hideLabel
          options={[
            { value: 'needle', label: 'Needle' },
            { value: 'strobe', label: 'Strobe' },
          ]}
          value={view}
          onChange={setView}
        />
        <span class="screen-aside tuner-ref">A4 = {a4} Hz</span>
      </header>

      {listening && <AudioPrompt label="Tap to resume the tuner" />}
      <StatusNote message={run === 'paused' ? pausedMessage(mic.muted) : null} />
      {mic.error && <MicNotice error={mic.error} onRetry={mic.retry} />}
      {failed && (
        <div class="notice" role="alert">
          <p class="notice-title">The tuner couldn’t start.</p>
          <p class="notice-help">Try again. If it keeps failing, close and reopen the app.</p>
        </div>
      )}
      {mode === 'analyser' && (
        <p class="tuner-compat">
          The tuner is running in compatibility mode because this browser couldn’t start its audio worklet. It
          still works, but may stutter; updating Safari or iOS usually fixes it.
        </p>
      )}

      <Display reading={reading} status={status} view={view} />
      <Strings preset={preset} reading={reading} />

      {/* The label says what a tap does (Start/Stop), so no aria-pressed on top of it. */}
      <button type="button" class={`primary-button${run !== 'off' ? ' running' : ''}`} onClick={toggle}>
        {run !== 'off' ? 'Stop' : 'Start tuner'}
      </button>

      <div class="tuner-settings">
        <label class="inline-field">
          <span class="control-label">Instrument</span>
          <select class="tuner-select" value={preset.id} onChange={(e) => setPresetId(e.currentTarget.value)}>
            {presetGroups().map(([instrument, presets]) =>
              presets.length === 1 && !presets[0]!.strings.length ? (
                <option key={presets[0]!.id} value={presets[0]!.id}>
                  {instrument}
                </option>
              ) : (
                <optgroup key={instrument} label={instrument}>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {instrument} · {p.tuning} ({p.spelling})
                    </option>
                  ))}
                </optgroup>
              ),
            )}
          </select>
        </label>
        <div class="inline-field tuner-a4">
          <span class="control-label" aria-hidden="true">
            A4
          </span>
          <Stepper
            class="compact"
            label="A4 reference"
            hideLabel
            min={A4_MIN}
            max={A4_MAX}
            step={1}
            value={a4}
            onChange={setA4}
            format={(v) => `${v} Hz`}
          />
          <button
            type="button"
            class="button tuner-a4-reset"
            onClick={() => setA4(440)}
            disabled={a4 === 440}
            aria-label="Reset A4 to 440 Hz"
          >
            440
          </button>
        </div>
      </div>
    </section>
  );
}

const STATUS: Record<ListenStatus, string> = {
  off: 'Tap Start to tune',
  starting: 'Starting the microphone…',
  live: 'Play a note',
  paused: 'Paused',
};

/** Presets grouped by instrument, in list order. */
function presetGroups(): [string, TunerPreset[]][] {
  const groups = new Map<string, TunerPreset[]>();
  for (const p of PRESETS) groups.set(p.instrument, [...(groups.get(p.instrument) ?? []), p]);
  return [...groups];
}

/** Note, cents, frequency and gauge. The gauge is the swappable part (needle or strobe, #22). */
function Display({
  reading,
  status,
  view,
}: {
  reading: TunerReading | null;
  status: string;
  view: 'needle' | 'strobe';
}) {
  const r = reading;
  const flat = r !== null && r.cents < 0;
  const hint = r?.string && Math.abs(r.cents) > 50 ? (flat ? ' · tune up' : ' · tune down') : '';
  const cls = ['tuner-display', r && !r.live && 'held', r?.inTune && 'in-tune'].filter(Boolean).join(' ');
  const gauge = { cents: r ? r.cents : null, inTune: r?.inTune ?? false, live: r?.live ?? true };
  const announce = r
    ? `${r.string ? `String ${r.string.string.number}, ` : ''}${r.name}${r.octave}, ${
        r.inTune ? 'in tune' : flat ? 'flat' : 'sharp'
      }`
    : '';
  return (
    <div class={cls}>
      {view === 'strobe' ? <Strobe {...gauge} /> : <Needle {...gauge} />}
      <p class="tuner-caption">{r?.string ? `String ${r.string.string.number}` : ' '}</p>
      <p class="tuner-note" data-testid="tuner-note">
        {r ? (
          <>
            {r.name[0]}
            {r.name.length > 1 && <span class="tuner-acc">{r.name.slice(1)}</span>}
            <span class="tuner-octave">{r.octave}</span>
          </>
        ) : (
          '–'
        )}
      </p>
      <p class="tuner-cents" data-testid="tuner-cents">
        {r ? `${formatCents(r.cents)}${hint}` : ' '}
      </p>
      <p class="tuner-freq">
        {r ? (r.string ? `Hearing ${r.heard} · ${formatHz(r.frequency)}` : formatHz(r.frequency)) : status || ' '}
      </p>
      <p class="visually-hidden" aria-live="polite">
        {announce}
      </p>
    </div>
  );
}

/** The preset's strings, nearest one highlighted with its cents offset (#21). */
function Strings({ preset, reading }: { preset: TunerPreset; reading: TunerReading | null }) {
  if (!preset.strings.length) return <p class="tuner-strings-hint">Chromatic: shows the nearest note</p>;
  const active = reading?.string?.index ?? -1;
  return (
    <ol class="tuner-strings" aria-label={`${preset.instrument} strings, ${preset.tuning}`}>
      {preset.strings.map((s, i) => {
        const name = s.note.replace(/\d+$/, '').replace('#', '♯').replace('b', '♭');
        const isActive = i === active;
        const cls = ['tuner-string', isActive && 'active', isActive && reading?.inTune && 'in-tune']
          .filter(Boolean)
          .join(' ');
        return (
          <li key={s.number} class={cls} aria-label={`String ${s.number}, ${s.note}`} aria-current={isActive ? 'true' : undefined}>
            <span class="tuner-string-note">
              {name}
              <span class="tuner-octave">{s.note.match(/\d+$/)?.[0]}</span>
            </span>
            <span class="tuner-string-sub">{isActive && reading ? formatCents(reading.cents) : s.number}</span>
          </li>
        );
      })}
    </ol>
  );
}
