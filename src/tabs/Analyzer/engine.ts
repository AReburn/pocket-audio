/**
 * Per-frame analysis for the Analyzer tab: reads an AnalyserNode into reusable
 * buffers and derives band levels, peak hold, the dominant peak and the input
 * level. All buffers are allocated up front (or when the resolution changes),
 * so `update()` allocates nothing and can run at 60 fps.
 */
import {
  BLACKMAN_SINE_CORRECTION_DB,
  FLOOR_DB,
  bandLevels,
  dominantPeak,
  logBands,
  logPosition,
  mapBands,
  peakHold,
  type BandMap,
  type LogBand,
  type SpectralPeak,
} from '../../dsp/fft';
import { measureLevel, toDb, type Level } from '../../dsp/level';
import { aWeightPowerGains, spectrumLevelDb } from '../../dsp/weighting';
import { TIME_STEPS_MS, createTriggerResult, findTrigger, pickRange, pickTimeScale } from '../../dsp/scope';

/** 8192 points: 5.9 Hz bins at 48 kHz, a 171 ms window (#28). */
export const FFT_SIZE = 8192;
/**
 * AnalyserNode averages each new magnitude with the previous one by this
 * factor (per read, i.e. per animation frame). The long 8192-point window is
 * already steady, so a light 0.5 removes flicker without smearing attacks.
 */
export const SMOOTHING = 0.5;

export const MIN_HZ = 20;
export const MAX_HZ = 20_000;
/** dB axis of the display, relative to a full-scale sine. */
export const MIN_DB = -120;
export const MAX_DB = 0;
/** Peak-hold trace fall rate. */
export const PEAK_DECAY_DB_PER_SEC = 12;
/** Level-meter peak indicator fall rate. */
export const METER_PEAK_DECAY_DB_PER_SEC = 20;
/** Spectral peaks below this level don't count as a dominant frequency. */
export const DOMINANT_THRESHOLD_DB = -90;
/** Keep showing the last dominant frequency this long after the signal drops. */
export const DOMINANT_HOLD_MS = 1500;
/** Floor for the meter readings in dBFS. */
export const METER_FLOOR_DB = -100;

/** What the scope view draws: where the triggered window starts, how long it is and the auto scales. */
export interface ScopeFrame {
  /** First sample of the window (the trigger, or 0 without one). */
  index: number;
  /** Samples in the window. */
  window: number;
  /** Waveform midpoint, drawn on the centre line. */
  centre: number;
  /** Indices into `TIME_STEPS_MS` and `RANGE_STEPS`. */
  timeStep: number;
  rangeStep: number;
  /** A rising zero-crossing was found (otherwise the buffer is drawn free-running). */
  triggered: boolean;
}

/** Longest frame step used for decay, so a resumed tab doesn't drop peaks in one jump. */
const MAX_DT_MS = 100;

export class SpectrumEngine {
  bands: readonly LogBand[] = [];
  /** Log-axis position (0..1) of each band's centre, low edge and high edge. */
  center = new Float32Array(0);
  low = new Float32Array(0);
  high = new Float32Array(0);
  /** Current band levels and peak hold, dB re full-scale sine. */
  levels = new Float32Array(0);
  peaks = new Float32Array(0);

  /** Last dominant peak; valid while `hasDominant`. */
  readonly dominant: SpectralPeak = { hz: 0, db: FLOOR_DB };
  hasDominant = false;
  /** Input level in dBFS: RMS, instantaneous peak and the falling peak indicator. */
  rmsDb = METER_FLOOR_DB;
  peakDb = METER_FLOOR_DB;
  heldPeakDb = METER_FLOOR_DB;
  /** A-weighted level in dBFS, from the spectrum (#32); not calibrated, see `calibrationDb` in the tab. */
  dbaDb = METER_FLOOR_DB;
  /** True while an analyser is attached. */
  running = false;
  /** Latest time-domain frame (`FFT_SIZE` samples) and the scope window within it. */
  samples = new Float32Array(FFT_SIZE);
  readonly scope: ScopeFrame = { index: 0, window: 0, centre: 0, timeStep: -1, rangeStep: -1, triggered: false };

  private bandsPerOctave = 0;
  private analyser: AnalyserNode | null = null;
  private map: BandMap | null = null;
  private spectrum = new Float32Array(FFT_SIZE / 2);
  private trigger = createTriggerResult();
  private aGains = new Float32Array(FFT_SIZE / 2);
  private aGainsKey = '';
  private level: Level = { rms: 0, peak: 0 };
  private found: SpectralPeak = { hz: 0, db: 0 };
  private sinceDominantMs = Infinity;

  constructor(bandsPerOctave: number) {
    this.setBandsPerOctave(bandsPerOctave);
  }

  setBandsPerOctave(n: number): void {
    if (n === this.bandsPerOctave) return;
    this.bandsPerOctave = n;
    this.bands = logBands(MIN_HZ, MAX_HZ, n);
    const count = this.bands.length;
    this.center = new Float32Array(count);
    this.low = new Float32Array(count);
    this.high = new Float32Array(count);
    this.bands.forEach((b, i) => {
      this.center[i] = logPosition(b.centerHz, MIN_HZ, MAX_HZ);
      this.low[i] = logPosition(b.lowHz, MIN_HZ, MAX_HZ);
      this.high[i] = logPosition(b.highHz, MIN_HZ, MAX_HZ);
    });
    this.levels = new Float32Array(count).fill(FLOOR_DB);
    this.peaks = new Float32Array(count).fill(FLOOR_DB);
    this.remap();
  }

  /** Start reading from `analyser` (fftSize must be FFT_SIZE). */
  attach(analyser: AnalyserNode): void {
    this.analyser = analyser;
    this.running = true;
    this.remap();
  }

  /** Stop reading and clear the display. */
  detach(): void {
    this.analyser = null;
    this.running = false;
    this.map = null;
    this.reset();
  }

  /** Clear levels, peaks and readouts. */
  reset(): void {
    this.levels.fill(FLOOR_DB);
    this.peaks.fill(FLOOR_DB);
    this.hasDominant = false;
    this.sinceDominantMs = Infinity;
    this.rmsDb = this.peakDb = this.heldPeakDb = this.dbaDb = METER_FLOOR_DB;
    this.scope.timeStep = this.scope.rangeStep = -1;
    this.scope.window = 0;
    this.scope.triggered = false;
  }

  /** Read the analyser and update everything. `dtMs` is the time since the previous frame. */
  update(dtMs: number): void {
    const analyser = this.analyser;
    if (!analyser || !this.map) return;
    const dt = Math.min(Math.max(dtMs, 0), MAX_DT_MS);

    const spectrum = this.spectrum;
    analyser.getFloatFrequencyData(spectrum);
    for (let k = 0; k < spectrum.length; k++) spectrum[k]! += BLACKMAN_SINE_CORRECTION_DB;
    this.dbaDb = spectrumLevelDb(spectrum, this.aGains, METER_FLOOR_DB);
    bandLevels(spectrum, this.map, 'max', this.levels);
    peakHold(this.peaks, this.levels, (PEAK_DECAY_DB_PER_SEC * dt) / 1000, this.peaks);

    const sampleRate = analyser.context.sampleRate;
    const peak = dominantPeak(spectrum, sampleRate, MIN_HZ, MAX_HZ, DOMINANT_THRESHOLD_DB, this.found);
    if (peak) {
      this.dominant.hz = peak.hz;
      this.dominant.db = peak.db;
      this.hasDominant = true;
      this.sinceDominantMs = 0;
    } else {
      this.sinceDominantMs += dt;
      if (this.sinceDominantMs > DOMINANT_HOLD_MS) this.hasDominant = false;
    }

    analyser.getFloatTimeDomainData(this.samples);
    measureLevel(this.samples, this.level);
    this.rmsDb = toDb(this.level.rms, METER_FLOOR_DB);
    this.peakDb = toDb(this.level.peak, METER_FLOOR_DB);
    this.heldPeakDb = Math.max(this.peakDb, this.heldPeakDb - (METER_PEAK_DECAY_DB_PER_SEC * dt) / 1000, METER_FLOOR_DB);
    this.updateScope(sampleRate);
  }

  /** Trigger on the time-domain frame and pick the scope's window and vertical range (#30). */
  private updateScope(sampleRate: number): void {
    const samples = this.samples;
    const scope = this.scope;
    const msToSamples = (ms: number) => Math.round((ms * sampleRate) / 1000);
    const widest = msToSamples(TIME_STEPS_MS[TIME_STEPS_MS.length - 1]!);
    // Leave room after the trigger for the widest window (but always search the first half).
    const limit = Math.max(samples.length >> 1, samples.length - widest);
    const t = findTrigger(samples, limit, undefined, this.trigger);
    scope.triggered = t.index >= 0;
    scope.index = scope.triggered ? t.index : 0;
    scope.centre = t.centre;
    scope.timeStep = pickTimeScale((t.period * 1000) / sampleRate, scope.timeStep);
    scope.rangeStep = pickRange(t.amplitude, scope.rangeStep);
    scope.window = Math.min(msToSamples(TIME_STEPS_MS[scope.timeStep]!), samples.length - scope.index);
  }

  private remap(): void {
    if (!this.analyser) return;
    this.map = mapBands(this.bands, this.analyser.context.sampleRate, this.analyser.fftSize);
    if (this.spectrum.length !== this.analyser.frequencyBinCount) this.spectrum = new Float32Array(this.analyser.frequencyBinCount);
    // A-weighting per bin, rebuilt only when the sample rate or size changes.
    const key = `${this.analyser.context.sampleRate}/${this.analyser.frequencyBinCount}`;
    if (key !== this.aGainsKey) {
      if (this.aGains.length !== this.analyser.frequencyBinCount) this.aGains = new Float32Array(this.analyser.frequencyBinCount);
      aWeightPowerGains(this.aGains.length, this.analyser.context.sampleRate, this.aGains);
      this.aGainsKey = key;
    }
    if (this.samples.length !== this.analyser.fftSize) this.samples = new Float32Array(this.analyser.fftSize);
  }
}
