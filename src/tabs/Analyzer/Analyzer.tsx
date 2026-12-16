/**
 * Analyzer tab (M6): live log-frequency spectrum of the microphone with peak
 * hold (#28), the dominant frequency as a note, a relative level meter and a
 * tap-to-read cursor (#29).
 *
 * Signal path: mic source → AnalyserNode (fftSize 8192, Blackman window
 * built in) → gain 0 → tab bus. The muted connection only keeps Safari
 * pulling the analyser (WebKit may stop updating an AnalyserNode with no
 * outputs); nothing is audible. Same pattern as the Tuner's worklet. The mic
 * is held only while listening and is released when the tab is left.
 *
 * Interruptions (#34): while audio or the mic is interrupted the display
 * pauses (blank, "Paused") and carries on by itself; if the mic track ends it
 * drops to stopped. See src/audio/interruptions.ts.
 *
 * Freeze (#31): holds the whole display (graph, readouts, meter) while the
 * microphone stays open, so unfreezing is instant and doesn't prompt or
 * restart anything; the analyser just isn't read until then. The frozen frame
 * can be saved as a PNG (see capture.ts); it is rendered as soon as the frame
 * freezes, so the tap on "Save image" can open the share sheet immediately.
 *
 * The canvas loop reads the analyser once per frame; readouts are signals
 * updated ~10×/s, bound straight into the JSX, so the component itself does
 * not re-render while running.
 *
 * Views: the spectrum and the oscilloscope (#30), chosen with the view picker
 * and remembered. `VIEWS` and `DRAW` are keyed by view id. Both views read the
 * same per-frame engine state, so the readouts and meter work in either.
 */
import { useComputed, useSignal } from '@preact/signals';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { resumeAudio, useAudioState } from '../../audio/context';
import { listenStatus, pausedMessage } from '../../audio/interruptions';
import { useMic } from '../../audio/mic';
import { levelAtFrequency, logFrequency, logPosition } from '../../dsp/fft';
import { useSetting } from '../../state/settings';
import { navigate } from '../index';
import { AudioPrompt, Disclosure, MicNotice, Segmented, StatusNote, Stepper, clamp, useCanvas, type CanvasFrame, type SegmentedOption } from '../../ui';
import { FFT_SIZE, MAX_HZ, METER_FLOOR_DB, MIN_DB, MIN_HZ, SMOOTHING, SpectrumEngine } from './engine';
import { TIME_STEPS_MS, RANGE_STEPS } from '../../dsp/scope';
import { browserSaveEnv, canvasToBlob, captureFilename, renderCapture, saveImage, type CaptureInfo } from './capture';
import { formatDb, formatDbAbove, formatHz, formatHzShort, formatLevelA, formatMs, formatNoteReading, formatRange } from './format';
import { ScopeGrid, drawScope } from './scopeView';
import { GridCache, drawSpectrum, plotArea, type SpectrumOverlay } from './spectrumView';
import { useTabScope, useWakeLock } from '../lifecycle';
import './Analyzer.css';

type AnalyzerView = 'spectrum' | 'scope';

const VIEWS: readonly SegmentedOption<AnalyzerView>[] = [
  { value: 'spectrum', label: 'Spectrum' },
  { value: 'scope', label: 'Scope' },
];

interface ViewState extends SpectrumOverlay {
  engine: SpectrumEngine;
  grid: GridCache;
  scopeGrid: ScopeGrid;
}

const DRAW: Record<AnalyzerView, (frame: CanvasFrame, s: ViewState) => void> = {
  spectrum: (frame, s) => drawSpectrum(frame, s.engine, s.grid, s),
  scope: (frame, s) => drawScope(frame, s.engine, s.scopeGrid),
};

const GRAPH_LABELS: Record<AnalyzerView, string> = {
  spectrum: 'Spectrum, 20 Hz to 20 kHz on a log scale, −120 to 0 dB. Tap, or use the arrow keys, to read a point.',
  scope: 'Oscilloscope: the microphone waveform, triggered on a rising zero-crossing. The time and level scales adjust automatically.',
};

const RESOLUTIONS: readonly SegmentedOption<number>[] = [
  { value: 3, label: '1/3', ariaLabel: '1/3 octave' },
  { value: 6, label: '1/6', ariaLabel: '1/6 octave' },
  { value: 12, label: '1/12', ariaLabel: '1/12 octave' },
  { value: 24, label: '1/24', ariaLabel: '1/24 octave' },
];

/** How often the text readouts and meter update, in ms. */
const PUBLISH_MS = 100;
/** Meter scale, dBFS. */
const METER_MIN_DB = -60;
const METER_TICKS = [-60, -40, -20, 0];
/** Arrow keys move the cursor by 1/24 octave (1/3 octave with Shift). */
const KEY_STEP_OCTAVES = 1 / 24;
const NONE = '—';
const MAX_CALIBRATION_DB = 160;

const meterFraction = (db: number) => clamp((db - METER_MIN_DB) / -METER_MIN_DB, 0, 1);

interface Drag {
  id: number;
  startX: number;
  moved: boolean;
  /** The press started on the existing cursor: a tap there clears it. */
  clear: boolean;
}

export function Analyzer() {
  const [a4] = useSetting('a4'); // shared concert pitch; read-only here
  const [bandsPerOctave, setBandsPerOctave] = useSetting('analyzer.bandsPerOctave');
  const [peakHold, setPeakHold] = useSetting('analyzer.peakHold');
  const [view, setView] = useSetting('analyzer.view');
  const [calibrationDb, setCalibrationDb] = useSetting('analyzer.calibrationDb');
  const [listening, setListening] = useState(false);
  const [cursorHz, setCursorHz] = useState<number | null>(null);
  const [frozen, setFrozen] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [refText, setRefText] = useState('');
  const [calNote, setCalNote] = useState('');
  const scope = useTabScope();
  const mic = useMic(listening);
  const run = listenStatus(listening, mic, useAudioState());
  useWakeLock(run !== 'off');

  const engine = useMemo(() => new SpectrumEngine(bandsPerOctave), []);
  engine.setBandsPerOctave(bandsPerOctave);
  // Mutable per-frame state, reused so drawing allocates nothing.
  const viewState = useMemo<ViewState>(
    () => ({ engine, grid: new GridCache(), scopeGrid: new ScopeGrid(), peakHold, cursorHz: null, cursorDb: 0 }),
    [],
  );
  viewState.peakHold = peakHold;
  viewState.cursorHz = cursorHz;

  const dominantHz = useSignal(NONE);
  const dominantNote = useSignal('');
  const dominantCents = useSignal('');
  const rmsText = useSignal(NONE);
  const peakText = useSignal(NONE);
  const dbaText = useSignal(NONE);
  const cursorText = useSignal('');
  /** Nothing to show in the level section until there are readings. */
  const levelsHidden = useSignal(true);
  /** True while the dominant frequency has a value; the note column and its A4 caption follow it. */
  const hasNote = useSignal(false);
  // Derived from signals, so binding them below doesn't re-render the component on every reading.
  const noReading = useComputed(() => dominantHz.value === NONE);
  const hzClass = useComputed(() => (noReading.value ? 'an-hz empty' : 'an-hz'));
  const a4Class = useComputed(() => (hasNote.value ? 'an-label an-a4' : 'an-label an-a4 idle'));
  const noteClass = useComputed(() => (hasNote.value ? 'an-note' : 'an-note idle'));
  const noReadingText = useComputed(() => (noReading.value ? 'No reading' : ''));
  const meter = useRef<HTMLDivElement>(null);
  const rmsBar = useRef<HTMLDivElement>(null);
  const peakTick = useRef<HTMLDivElement>(null);
  const lastPublish = useRef(-Infinity);
  /** When the canvas last drew; the level readouts keep going on a timer if it stops (scrolled out of view). */
  const lastFrame = useRef(-Infinity);

  // Mic → analyser → gain 0 → tab bus: silent, but keeps WebKit pulling the analyser.
  const source = mic.source;
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  useEffect(() => {
    if (!source) return;
    const ctx = source.context;
    const node = ctx.createAnalyser();
    node.fftSize = FFT_SIZE;
    node.smoothingTimeConstant = SMOOTHING;
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(node);
    node.connect(mute).connect(scope.output());
    setAnalyser(node);
    return () => {
      setAnalyser(null);
      try {
        source.disconnect(node);
      } catch {
        // Already disconnected when the mic handle was stopped first.
      }
      node.disconnect();
      mute.disconnect();
    };
  }, [source]);

  // Read it only while live: a suspended context leaves a frozen spectrum that would look current.
  const live = run === 'live' && analyser !== null;
  useEffect(() => {
    if (!live || !analyser) return;
    engine.attach(analyser);
    return () => engine.detach();
  }, [analyser, live]);

  const publish = () => {
    const on = engine.running;
    if (on && engine.hasDominant && engine.dominant.hz > 0) {
      const { note, cents } = formatNoteReading(engine.dominant.hz, a4);
      dominantHz.value = formatHz(engine.dominant.hz);
      dominantNote.value = note;
      dominantCents.value = cents;
      hasNote.value = true;
    } else {
      hasNote.value = false;
      dominantHz.value = NONE;
      dominantNote.value = '';
      dominantCents.value = '';
    }
    levelsHidden.value = !on;
    rmsText.value = on ? formatDbAbove(engine.rmsDb, METER_FLOOR_DB, 'dBFS') : NONE;
    peakText.value = on ? formatDbAbove(engine.heldPeakDb, METER_FLOOR_DB, 'dBFS') : NONE;
    dbaText.value = on ? formatLevelA(engine.dbaDb, calibrationDb, METER_FLOOR_DB) : NONE;
    meter.current?.setAttribute('aria-valuenow', on ? engine.rmsDb.toFixed(1) : String(METER_MIN_DB));
    meter.current?.setAttribute('aria-valuetext', on ? `RMS ${rmsText.value}, peak ${peakText.value}` : 'Off');
    // The bar is a fixed green→red gradient; a cover shrinking from the right reveals it up to the RMS level.
    if (rmsBar.current) rmsBar.current.style.transform = `scaleX(${on ? 1 - meterFraction(engine.rmsDb) : 1})`;
    if (peakTick.current) peakTick.current.style.transform = `translateX(${on ? meterFraction(engine.heldPeakDb) * 100 : 0}%)`;
    const c = viewState.cursorHz;
    const sc = engine.scope;
    cursorText.value =
      view === 'scope'
        ? on && sc.timeStep >= 0
          ? `${formatMs(TIME_STEPS_MS[sc.timeStep]!)} ms across · ±${formatRange(RANGE_STEPS[sc.rangeStep]!)} full scale · ${sc.triggered ? 'triggered' : 'no trigger'}`
          : 'Waveform appears when listening'
        : c === null
          ? 'Tap the graph to read a frequency and level'
          : on
            ? `${formatHzShort(c)} · ${formatDbAbove(viewState.cursorDb, MIN_DB)}`
            : formatHzShort(c);
  };

  const canvas = useCanvas(
    (frame) => {
      lastFrame.current = frame.time;
      if (!frozen) engine.update(frame.dt);
      const c = viewState.cursorHz;
      viewState.cursorDb = c === null ? 0 : levelAtFrequency(engine.levels, engine.bands, c);
      DRAW[view](frame, viewState);
      // Static draws (not listening, or a cursor change) publish right away.
      if (frame.dt === 0 || frame.time - lastPublish.current >= PUBLISH_MS) {
        lastPublish.current = frame.time;
        publish();
      }
    },
    { animate: live && !frozen },
  );

  // useCanvas pauses its loop while the canvas is scrolled out of view, but the meter and the dB(A) level
  // sit further down the screen, so keep them updating (without drawing) in that case.
  const publishRef = useRef(publish);
  publishRef.current = publish;
  useEffect(() => {
    if (!live || frozen) return;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      if (document.visibilityState !== 'visible' || now - lastFrame.current < 3 * PUBLISH_MS) return last = now;
      engine.update(now - last);
      last = now;
      publishRef.current();
    }, PUBLISH_MS);
    return () => clearInterval(id);
  }, [live, frozen]);

  // Freeze only makes sense while listening: stopping, or an interruption, ends it.
  useEffect(() => {
    if (!live) setFrozen(false);
  }, [live]);

  // The PNG of the frozen frame, rendered as soon as the frame freezes (and again when the cursor,
  // view or peak-hold trace changes). Save then has the blob ready and can call share() inside the tap.
  const frozenAt = useRef(new Date());
  const image = useRef<{ blob: Blob | null; pending: Promise<Blob | null> | null }>({ blob: null, pending: null });
  useEffect(() => {
    image.current = { blob: null, pending: null };
    setSaveNote(null);
    const el = canvas.current;
    if (!frozen || !el) return;
    publish(); // the text signals match the frozen frame
    const rect = el.getBoundingClientRect();
    const info: CaptureInfo = {
      title: `Pocket Audio · ${view === 'scope' ? 'Scope' : 'Spectrum'}`,
      when: frozenAt.current,
      lines: captureLines(),
    };
    const state: ViewState = { ...viewState, grid: new GridCache(), scopeGrid: new ScopeGrid() };
    const cur = image.current;
    let ok = true;
    cur.pending = canvasToBlob(renderCapture((frame) => DRAW[view](frame, state), rect.width, rect.height, info))
      .then((blob) => (ok ? (cur.blob = blob) : null))
      .catch(() => null);
    return () => {
      ok = false;
    };
  }, [frozen, view, cursorHz, peakHold, calibrationDb]);

  /** Readouts for the exported image, taken from what is on screen. */
  const captureLines = () => {
    const lines: string[] = [];
    if (dominantHz.value !== NONE) lines.push(`Dominant frequency: ${dominantHz.value}   ${dominantNote.value} ${dominantCents.value}`.trimEnd());
    else lines.push('Dominant frequency: none');
    lines.push(`Level: RMS ${rmsText.value} · Peak ${peakText.value}`);
    lines.push(
      `A-weighted: ${dbaText.value} (${calibrationDb > 0 ? `estimate, offset +${calibrationDb} dB` : 'uncalibrated estimate'})`,
    );
    if (view === 'scope') lines.push(`Scope: ${cursorText.value}`);
    else {
      if (cursorHz !== null) lines.push(`Cursor: ${cursorText.value}`);
      lines.push(`Bands: 1/${bandsPerOctave} octave${peakHold ? ', peak hold' : ''}`);
    }
    return lines;
  };

  /** Calibrate against a reference meter: pick the offset that makes the estimate read what it reads. */
  const matchReference = () => {
    const ref = Number(refText.trim().replace(',', '.'));
    if (refText.trim() === '' || !Number.isFinite(ref)) return setCalNote('Enter the level your reference meter shows, in dB(A).');
    if (!engine.running || engine.dbaDb <= METER_FLOOR_DB) return setCalNote('Start the analyzer with the sound playing, then try again.');
    const offset = Math.round(ref - engine.dbaDb);
    if (offset < 1 || offset > MAX_CALIBRATION_DB) return setCalNote(`That reading needs an offset of ${offset} dB, outside 1 to ${MAX_CALIBRATION_DB}.`);
    setCalibrationDb(offset);
    setCalNote(`Offset set to +${offset} dB.`);
  };

  const toggleFreeze = () => {
    if (!frozen) frozenAt.current = new Date();
    setFrozen(!frozen);
  };

  const save = () => {
    const name = captureFilename(view, frozenAt.current);
    const { blob, pending } = image.current;
    const finish = (b: Blob | null) => {
      if (!b) return setSaveNote("Couldn't make the image.");
      void saveImage(b, name, browserSaveEnv()).then((r) => setSaveNote(r === 'downloaded' ? 'Image downloaded.' : null));
    };
    // With the blob ready, saveImage starts the share sheet synchronously inside this tap.
    if (blob) finish(blob);
    else void (pending ?? Promise.resolve(null)).then(finish);
  };

  const toggle = () => {
    if (run !== 'off') return setListening(false);
    // Resume inside the tap: iOS only starts audio from a user gesture.
    void resumeAudio().catch(() => {});
    if (listening) mic.retry(); // the mic failed or ended: open it again
    else setListening(true);
  };

  // Tap or drag on the graph to place the read-out cursor; tap it again to clear it.
  const drag = useRef<Drag | null>(null);
  const hzAt = (el: HTMLElement, clientX: number) => {
    const r = el.getBoundingClientRect();
    const p = plotArea(r.width, r.height);
    return logFrequency(clamp((clientX - r.left - p.left) / p.width, 0, 1), MIN_HZ, MAX_HZ);
  };
  const onPointerDown = (e: PointerEvent) => {
    if (view !== 'spectrum') return;
    const el = e.currentTarget as HTMLCanvasElement;
    const r = el.getBoundingClientRect();
    const p = plotArea(r.width, r.height);
    const cx = cursorHz === null ? null : r.left + p.left + logPosition(cursorHz, MIN_HZ, MAX_HZ) * p.width;
    const onCursor = cx !== null && Math.abs(e.clientX - cx) < 16;
    drag.current = { id: e.pointerId, startX: e.clientX, moved: false, clear: onCursor };
    el.setPointerCapture?.(e.pointerId);
    if (!onCursor) setCursorHz(hzAt(el, e.clientX));
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.abs(e.clientX - d.startX) > 4) d.moved = true;
    if (d.moved) setCursorHz(hzAt(e.currentTarget as HTMLElement, e.clientX));
  };
  const onPointerUp = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (d.clear && !d.moved) setCursorHz(null);
    drag.current = null;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (view !== 'spectrum') return;
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (dir) {
      const step = e.shiftKey ? 1 / 3 : KEY_STEP_OCTAVES;
      setCursorHz((hz) => clamp((hz ?? 1000) * 2 ** (dir * step), MIN_HZ, MAX_HZ));
    } else if (e.key === 'Escape' && cursorHz !== null) {
      setCursorHz(null);
    } else return;
    e.preventDefault();
  };

  return (
    <section class="screen analyzer">
      <div class="screen-body">
        <AudioPrompt />
        <StatusNote message={run === 'paused' ? pausedMessage(mic.muted) : saveNote} />
        {mic.error && <MicNotice error={mic.error} onRetry={mic.retry} />}

        <div class="an-readout">
          <div class="an-label">Dominant frequency</div>
          <div class={a4Class}>
            A4 = {a4} Hz
          </div>
          <div class={hzClass}>
            <span data-testid="dominant-hz">{dominantHz}</span>
            <span class="visually-hidden">{noReadingText}</span>
          </div>
          <div class={noteClass}>
            <span class="an-note-name" data-testid="dominant-note">
              {dominantNote}
            </span>
            <span class="an-cents">{dominantCents}</span>
          </div>
        </div>

        <div class="an-viewbar">
          <Segmented class="an-view" label="View" hideLabel options={VIEWS} value={view} onChange={setView} />
          <button type="button" class="toggle-button an-freeze" aria-pressed={frozen} hidden={!live && !frozen} onClick={toggleFreeze}>
            Freeze
          </button>
        </div>

        <div>
          <canvas
            ref={canvas}
            class={`an-graph${frozen ? ' frozen' : ''}`}
            role="img"
            tabIndex={view === 'spectrum' ? 0 : undefined}
            aria-label={GRAPH_LABELS[view]}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => (drag.current = null)}
            onKeyDown={onKeyDown}
          />
          <div class="an-under">
            <p class="an-cursor" data-testid="cursor-readout">
              {cursorText}
            </p>
            {frozen && (
              <button type="button" class="button an-save" aria-label="Save image" onClick={save}>
                Save
              </button>
            )}
          </div>
        </div>

        <div class="an-level" hidden={levelsHidden}>
          <div class="an-level-head">
            <span class="an-label">Level</span>
            <span class="an-level-values">
              RMS <b>{rmsText}</b> · Peak <b>{peakText}</b>
            </span>
          </div>
          <div
            ref={meter}
            class="an-meter"
            role="meter"
            aria-label="Input level, dBFS"
            aria-valuemin={METER_MIN_DB}
            aria-valuemax={0}
          >
            <div ref={rmsBar} class="an-meter-cover" />
            <div ref={peakTick} class="an-meter-peak" />
          </div>
          <div class="an-meter-scale" aria-hidden="true">
            {METER_TICKS.map((db) => (
              <span key={db}>{db === 0 ? '0 dBFS' : formatDb(db, '').replace('.0', '')}</span>
            ))}
          </div>
          <div class="an-dba" role="group" aria-label="A-weighted level estimate">
            <span class="an-label">A-weighted estimate</span>
            <span class="an-dba-value">
              <span class="an-dba-tag" data-testid="dba-caption">
                {calibrationDb > 0 ? `dB(A) · +${calibrationDb} dB offset` : 'dBFS · uncalibrated'}
              </span>
              <span data-testid="dba-value">{dbaText}</span>
            </span>
          </div>
        </div>

        <div class="an-more">
          <Disclosure class="an-more-toggle" open={moreOpen} controls="an-more-body" onToggle={() => setMoreOpen(!moreOpen)}>
            More
          </Disclosure>
          {moreOpen && (
            <div id="an-more-body" class="an-more-body">
              <button type="button" class="button an-tone-link" onClick={() => navigate('tone')}>
                Tone generator <span aria-hidden="true">›</span>
              </button>
              {view === 'spectrum' && (
                <div class="an-controls">
                  <Segmented
                    label="Resolution (octave)"
                    options={RESOLUTIONS}
                    value={bandsPerOctave}
                    onChange={setBandsPerOctave}
                    disabled={frozen}
                  />
                  <button type="button" class="toggle-button an-toggle" aria-pressed={peakHold} onClick={() => setPeakHold(!peakHold)}>
                    Peak hold
                  </button>
                </div>
              )}
              <h2 class="an-more-title">dB(A) calibration</h2>
              <p class="an-caption">
                The A-weighted level is an estimate: dBFS is relative to digital full scale, not sound pressure, so it reads dB(A) only
                once you set an offset below. Hold a reference sound level meter beside the phone and play a steady sound. Enter its dB(A) reading below, or adjust the
                offset until the A-weighted level above matches. Phone microphones differ and may adjust their own gain, so the result stays
                an estimate.
              </p>
              <Stepper
                label="Calibration offset"
                value={calibrationDb}
                onChange={(v) => {
                  setCalibrationDb(v);
                  setCalNote('');
                }}
                min={0}
                max={MAX_CALIBRATION_DB}
                step={1}
                largeStep={10}
                format={(v) => (v === 0 ? 'Off' : `+${v} dB`)}
                ariaValueText={(v) => (v === 0 ? 'Off, uncalibrated' : `plus ${v} decibels`)}
              />
              <div class="an-ref">
                <label class="an-ref-field">
                  <span class="control-label">Reference meter reads</span>
                  <span class="an-ref-row">
                    <input
                      class="an-input"
                      type="text"
                      inputMode="decimal"
                      enterKeyHint="done"
                      autoComplete="off"
                      spellcheck={false}
                      placeholder="e.g. 62"
                      value={refText}
                      onInput={(e) => setRefText(e.currentTarget.value)}
                      onKeyDown={(e) => e.key === 'Enter' && matchReference()}
                    />
                    <span class="an-unit">dB(A)</span>
                  </span>
                </label>
                <button type="button" class="button" onClick={matchReference}>
                  Set offset
                </button>
              </div>
              <p class="an-caption" role="status" data-testid="calibration-note">
                {calNote}
              </p>
            </div>
          )}
        </div>
      </div>

      <div class="screen-action">
        <button type="button" class={`primary-button${run !== 'off' ? ' running' : ''}`} onClick={toggle}>
          {run === 'off' ? 'Start' : run === 'starting' ? 'Starting…' : 'Stop'}
        </button>
      </div>
    </section>
  );
}
