/**
 * Tuner tab (M4): chromatic needle tuner with A4 calibration.
 *
 * mic (useMic) → pitch AudioWorklet (~30 readings/s) → PitchTracker (gate + smoothing)
 * → toReading (nearest note, against the A4 setting) → display.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { getAudioContext, resumeAudio, useAudioState } from '../../audio/context';
import { listenStatus, pausedMessage, type ListenStatus } from '../../audio/interruptions';
import { useMic } from '../../audio/mic';
import { startPitchDetector, type PitchDetector, type PitchDetectorMode } from '../../audio/worklets/pitchDetector';
import { useSetting } from '../../state/settings';
import { AudioPrompt, Disclosure, MicNotice, StatusNote, Stepper } from '../../ui';
import { useTabScope, useWakeLock } from '../lifecycle';
import { Needle } from './Needle';
import { formatCents, formatHz, toReading, type TunerReading } from './reading';
import { PitchTracker, type TrackedPitch } from './tracker';
import './Tuner.css';

/** The A4 range offered here (#20). The stored setting accepts 400–480 so other tabs can share it. */
const A4_MIN = 415;
const A4_MAX = 466;

export function Tuner() {
  const scope = useTabScope();
  const [a4, setA4] = useSetting('a4');
  const [a4Open, setA4Open] = useState(false);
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
  const reading = run === 'live' && pitch ? toReading(pitch, a4) : null;
  const status = STATUS[run];

  return (
    <section class="screen tuner">
      <div class="screen-body">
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

        <Display reading={reading} status={status}>
          <Disclosure
            class="tuner-ref"
            open={a4Open}
            controls="tuner-a4-panel"
            label={`A4 reference ${a4} Hz`}
            onToggle={() => setA4Open((o) => !o)}
          >
            A4 {a4} Hz
          </Disclosure>
        </Display>

        {a4Open && (
          <div class="inline-field tuner-a4" id="tuner-a4-panel">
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
        )}

      </div>

      <div class="screen-action">
        {/* The label says what a tap does (Start/Stop), so no aria-pressed on top of it. */}
        <button type="button" class={`primary-button${run !== 'off' ? ' running' : ''}`} onClick={toggle}>
          {run !== 'off' ? 'Stop' : 'Start tuner'}
        </button>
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

/** Note, cents, frequency and gauge. The gauge is the swappable part (needle now, strobe later). */
function Display({
  reading,
  status,
  children,
}: {
  reading: TunerReading | null;
  status: string;
  children?: ComponentChildren;
}) {
  const r = reading;
  const flat = r !== null && r.cents < 0;
  const cls = ['tuner-display', r && !r.live && 'held', r?.inTune && 'in-tune'].filter(Boolean).join(' ');
  const announce = r ? `${r.name}${r.octave}, ${r.inTune ? 'in tune' : flat ? 'flat' : 'sharp'}` : '';
  return (
    <div class={cls}>
      <Needle cents={r ? r.cents : null} inTune={r?.inTune ?? false} live={r?.live ?? true} />
      <p class={r ? 'tuner-note' : 'tuner-note empty'} data-testid="tuner-note">
        {r ? (
          <>
            {r.name[0]}
            {r.name.length > 1 && <span class="tuner-acc">{r.name.slice(1)}</span>}
            <span class="tuner-octave">{r.octave}</span>
          </>
        ) : (
          <span class="visually-hidden">No reading</span>
        )}
      </p>
      <div class="tuner-readout">
        <p class="tuner-cents" data-testid="tuner-cents">
          {r ? formatCents(r.cents) : ' '}
        </p>
        <p class="tuner-freq">
          {r ? formatHz(r.frequency) : status || ' '}
        </p>
      </div>
      {children}
      <p class="visually-hidden" aria-live="polite">
        {announce}
      </p>
    </div>
  );
}
