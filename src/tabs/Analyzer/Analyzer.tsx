/**
 * Analyzer tab (M6): live log-frequency spectrum of the microphone with peak
 * hold (#28).
 *
 * Signal path: mic source → AnalyserNode (fftSize 8192, Blackman window
 * built in). Nothing is connected to the speakers. The mic is held only while
 * listening and is released when the tab is left (`useMic` unmounts).
 *
 * Views: only the spectrum exists today. `VIEWS` and `DRAW` are keyed by view
 * id so another view (an oscilloscope, #30) can be added without restructuring;
 * the view picker appears once there is more than one.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { resumeAudio } from '../../audio/context';
import { useMic } from '../../audio/mic';
import { useSetting } from '../../state/settings';
import { AudioPrompt, MicNotice, Segmented, useCanvas, type CanvasFrame, type SegmentedOption } from '../../ui';
import { FFT_SIZE, SMOOTHING, SpectrumEngine } from './engine';
import { GridCache, drawSpectrum } from './spectrumView';
import './Analyzer.css';

type AnalyzerView = 'spectrum';

const VIEWS: readonly SegmentedOption<AnalyzerView>[] = [{ value: 'spectrum', label: 'Spectrum' }];

interface ViewState {
  engine: SpectrumEngine;
  grid: GridCache;
  peakHold: boolean;
}

const DRAW: Record<AnalyzerView, (frame: CanvasFrame, s: ViewState) => void> = {
  spectrum: (frame, s) => drawSpectrum(frame, s.engine, s.grid, { peakHold: s.peakHold, cursorHz: null, cursorDb: 0 }),
};

const RESOLUTIONS: readonly SegmentedOption<number>[] = [
  { value: 3, label: '1/3', ariaLabel: '1/3 octave' },
  { value: 6, label: '1/6', ariaLabel: '1/6 octave' },
  { value: 12, label: '1/12', ariaLabel: '1/12 octave' },
  { value: 24, label: '1/24', ariaLabel: '1/24 octave' },
];

export function Analyzer() {
  const [bandsPerOctave, setBandsPerOctave] = useSetting('analyzer.bandsPerOctave');
  const [peakHold, setPeakHold] = useSetting('analyzer.peakHold');
  const [view, setView] = useState<AnalyzerView>('spectrum');
  const [listening, setListening] = useState(false);
  const mic = useMic(listening);

  const engine = useMemo(() => new SpectrumEngine(bandsPerOctave), []);
  const grid = useMemo(() => new GridCache(), []);
  engine.setBandsPerOctave(bandsPerOctave);

  // Mic → analyser. The analyser has no outputs: nothing reaches the speakers.
  const source = mic.source;
  useEffect(() => {
    if (!source) return;
    const analyser = source.context.createAnalyser();
    analyser.fftSize = FFT_SIZE;
    analyser.smoothingTimeConstant = SMOOTHING;
    source.connect(analyser);
    engine.attach(analyser);
    return () => {
      engine.detach();
      try {
        source.disconnect(analyser);
      } catch {
        // Already disconnected when the mic handle was stopped first.
      }
    };
  }, [source]);

  const state: ViewState = { engine, grid, peakHold };
  const canvas = useCanvas(
    (frame) => {
      engine.update(frame.dt);
      DRAW[view](frame, state);
    },
    { animate: !!source },
  );

  const toggle = () => {
    // Resume inside the tap: iOS only starts audio from a user gesture.
    if (!listening) void resumeAudio().catch(() => {});
    setListening(!listening);
  };

  return (
    <section class="analyzer">
      <header class="an-header">
        <h1>Analyzer</h1>
        <button type="button" class="button an-start" aria-pressed={listening} onClick={toggle}>
          {!listening ? 'Start' : mic.status === 'requesting' ? 'Starting…' : 'Stop'}
        </button>
      </header>

      <AudioPrompt />
      {mic.error && <MicNotice error={mic.error} onRetry={mic.retry} />}

      {VIEWS.length > 1 && <Segmented label="View" hideLabel options={VIEWS} value={view} onChange={setView} />}

      <canvas
        ref={canvas}
        class="an-graph"
        role="img"
        aria-label="Spectrum: frequency from 20 Hz to 20 kHz on a log scale, level from −120 to 0 dB"
      />

      <div class="an-controls">
        <Segmented label="Resolution (octave)" options={RESOLUTIONS} value={bandsPerOctave} onChange={setBandsPerOctave} />
        <button type="button" class="button an-toggle" aria-pressed={peakHold} onClick={() => setPeakHold(!peakHold)}>
          Peak hold
        </button>
      </div>
    </section>
  );
}
