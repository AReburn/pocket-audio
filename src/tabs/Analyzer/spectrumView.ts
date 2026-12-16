/**
 * Spectrum view drawing (#28). The static grid (gridlines and frequency
 * labels) and the dB labels are rendered once per canvas size into two
 * offscreen canvases and blitted each frame: the grid under the spectrum, the
 * dB labels on top of it with a backing, so bars and peak ticks can't cover
 * them (#35). The spectrum, peak trace and markers are plain path calls, so a
 * frame allocates nothing.
 */
import type { CanvasFrame } from '../../ui';
import { logPosition } from '../../dsp/fft';
import { MAX_DB, MAX_HZ, MIN_DB, MIN_HZ, type SpectrumEngine } from './engine';

/** Colours from styles.css (canvas can't read CSS variables without a style lookup). */
export const COLORS = {
  gridMinor: 'rgba(154, 161, 172, 0.12)',
  gridMajor: 'rgba(154, 161, 172, 0.35)',
  label: '#9aa1ac', // --muted: 6.8:1 on --surface
  labelMajor: '#e8eaed',
  /** Behind the dB labels: --surface, mostly opaque. */
  labelBacking: 'rgba(21, 24, 29, 0.85)',
  fill: 'rgba(74, 222, 128, 0.22)',
  line: '#4ade80',
  peak: '#f59e0b',
  cursor: 'rgba(232, 234, 237, 0.7)',
  dominant: '#e8eaed',
};

export const FONT = '11px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';

/** Margins around the plot area, in CSS px. dB labels sit inside the plot; frequency labels below it. */
export const PAD = { left: 1, right: 1, top: 1, bottom: 16 };

/** Draw bars instead of a line once a band is at least this wide. */
const MIN_BAR_PX = 6;

export interface Plot {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The plot area of a canvas `width` × `height` CSS px. */
export function plotArea(width: number, height: number, out: Plot = { left: 0, top: 0, width: 0, height: 0 }): Plot {
  out.left = PAD.left;
  out.top = PAD.top;
  out.width = Math.max(1, width - PAD.left - PAD.right);
  out.height = Math.max(1, height - PAD.top - PAD.bottom);
  return out;
}

const dbToY = (db: number, p: Plot) => {
  const f = (MAX_DB - db) / (MAX_DB - MIN_DB);
  return p.top + (f < 0 ? 0 : f > 1 ? 1 : f) * p.height;
};

interface FreqLabel {
  hz: number;
  text: string;
  major: boolean;
}

const FREQ_LABELS: readonly FreqLabel[] = [
  { hz: 100, text: '100', major: true },
  { hz: 1000, text: '1k', major: true },
  { hz: 10_000, text: '10k', major: true },
  { hz: 20, text: '20', major: false },
  { hz: 50, text: '50', major: false },
  { hz: 200, text: '200', major: false },
  { hz: 500, text: '500', major: false },
  { hz: 2000, text: '2k', major: false },
  { hz: 5000, text: '5k', major: false },
  { hz: 20_000, text: '20k', major: false },
];

function drawGrid(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const p = plotArea(width, height);
  const x = (hz: number) => p.left + logPosition(hz, MIN_HZ, MAX_HZ) * p.width;
  ctx.clearRect(0, 0, width, height);
  ctx.lineWidth = 1;

  // Vertical lines at 1–9 × each decade; 100 Hz, 1 kHz, 10 kHz stronger.
  for (let decade = 10; decade <= 10_000; decade *= 10) {
    for (let m = 1; m <= 9; m++) {
      const hz = decade * m;
      if (hz < MIN_HZ || hz > MAX_HZ) continue;
      const major = m === 1;
      ctx.strokeStyle = major ? COLORS.gridMajor : COLORS.gridMinor;
      const px = Math.round(x(hz)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(px, p.top);
      ctx.lineTo(px, p.top + p.height);
      ctx.stroke();
    }
  }

  // Horizontal lines every 20 dB (their labels are a separate layer, drawn over the spectrum).
  for (let db = MAX_DB; db >= MIN_DB; db -= 20) {
    const py = Math.round(dbToY(db, p)) + 0.5;
    ctx.strokeStyle = db === MAX_DB || db === MIN_DB ? COLORS.gridMajor : COLORS.gridMinor;
    ctx.beginPath();
    ctx.moveTo(p.left, py);
    ctx.lineTo(p.left + p.width, py);
    ctx.stroke();
  }
  ctx.font = FONT;
  ctx.textAlign = 'left';

  // Frequency labels below the plot: majors first, then the others where they fit.
  ctx.textBaseline = 'bottom';
  const placed = layoutFreqLabels((t) => ctx.measureText(t).width, p);
  for (const l of placed) {
    ctx.fillStyle = l.major ? COLORS.labelMajor : COLORS.label;
    ctx.fillText(l.text, l.x, height - 1);
  }
}

/** Space kept between the outermost axis labels and the plot's border, CSS px. */
export const LABEL_INSET = 4;
/** Minimum gap between two frequency labels, CSS px. */
const LABEL_GAP = 3;

export interface PlacedLabel {
  text: string;
  /** Left edge of the text, CSS px. */
  x: number;
  major: boolean;
}

/**
 * Where the frequency labels go: each is centred on its frequency, then kept `LABEL_INSET` px inside the plot
 * (so "20" and "20k" never touch the border), and dropped if it would crowd one already placed. Majors are placed first.
 */
export function layoutFreqLabels(measure: (text: string) => number, p: Plot): PlacedLabel[] {
  const out: PlacedLabel[] = [];
  const taken: number[] = []; // [start, end, start, end, ...]
  for (const label of FREQ_LABELS) {
    const w = measure(label.text);
    const cx = p.left + logPosition(label.hz, MIN_HZ, MAX_HZ) * p.width;
    const lo = p.left + LABEL_INSET;
    const hi = p.left + p.width - LABEL_INSET - w;
    const start = Math.min(Math.max(cx - w / 2, lo), hi);
    const end = start + w;
    let free = true;
    for (let i = 0; i < taken.length; i += 2) if (start < taken[i + 1]! + LABEL_GAP && end > taken[i]! - LABEL_GAP) free = false;
    if (!free) continue;
    taken.push(start, end);
    out.push({ text: label.text, x: start, major: label.major });
  }
  return out;
}

/** dB labels at the left edge of the plot, each on a small backing so the data under it can't hide it. */
function drawDbLabels(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const p = plotArea(width, height);
  ctx.clearRect(0, 0, width, height);
  ctx.font = FONT;
  ctx.textAlign = 'left';
  // Every label sits just below its line. The bottom edge (MIN_DB) is self-evident and unlabelled: its label
  // would collide with the one above it.
  for (let db = MAX_DB; db > MIN_DB; db -= 20) {
    const py = Math.round(dbToY(db, p)) + 0.5;
    const text = db === MAX_DB ? '0 dB' : `−${-db}`;
    const w = ctx.measureText(text).width;
    ctx.fillStyle = COLORS.labelBacking;
    ctx.fillRect(p.left + 1, py + 1, w + 6, 14);
    ctx.fillStyle = COLORS.label;
    ctx.textBaseline = 'top';
    ctx.fillText(text, p.left + 4, py + 2);
  }
}

/**
 * An offscreen layer, redrawn only when the canvas size, the DPR or `tag`
 * (any number the render function depends on, e.g. a scale) changes.
 */
export class Layer {
  private canvas: HTMLCanvasElement | null = null;
  private w = -1;
  private h = -1;
  private d = -1;
  private t = NaN;

  constructor(private readonly render: (ctx: CanvasRenderingContext2D, width: number, height: number, tag: number) => void) {}

  draw(ctx: CanvasRenderingContext2D, width: number, height: number, dpr: number, tag = 0): void {
    if (width !== this.w || height !== this.h || dpr !== this.d || tag !== this.t) {
      this.canvas ??= document.createElement('canvas');
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      const g = this.canvas.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.render(g, width, height, tag);
      this.w = width;
      this.h = height;
      this.d = dpr;
      this.t = tag;
    }
    if (this.canvas) ctx.drawImage(this.canvas, 0, 0, width, height);
  }
}

/** Offscreen copies of the grid (under the spectrum) and of the dB labels (over it). */
export class GridCache {
  private readonly grid = new Layer(drawGrid);
  private readonly labels = new Layer(drawDbLabels);

  draw(ctx: CanvasRenderingContext2D, width: number, height: number, dpr: number): void {
    this.grid.draw(ctx, width, height, dpr);
  }

  drawLabels(ctx: CanvasRenderingContext2D, width: number, height: number, dpr: number): void {
    this.labels.draw(ctx, width, height, dpr);
  }
}

export interface SpectrumOverlay {
  /** Draw the peak-hold trace. */
  peakHold: boolean;
  /** Cursor frequency in Hz, or null. */
  cursorHz: number | null;
  /** Cursor level in dB (from `levelAtFrequency`), drawn as a dot. */
  cursorDb: number;
}

const plot: Plot = { left: 0, top: 0, width: 0, height: 0 };

/** Draw one frame of the spectrum view. */
export function drawSpectrum(frame: CanvasFrame, engine: SpectrumEngine, grid: GridCache, overlay: SpectrumOverlay): void {
  const { ctx, width, height, dpr } = frame;
  ctx.clearRect(0, 0, width, height);
  grid.draw(ctx, width, height, dpr);
  const p = plotArea(width, height, plot);
  const bottom = p.top + p.height;
  const n = engine.bands.length;

  ctx.save();
  ctx.beginPath();
  ctx.rect(p.left, p.top, p.width, p.height);
  ctx.clip();

  if (engine.running && n > 0) {
    const levels = engine.levels;
    const bars = (engine.high[0]! - engine.low[0]!) * p.width >= MIN_BAR_PX;
    if (bars) {
      ctx.fillStyle = COLORS.fill;
      for (let i = 0; i < n; i++) {
        const x0 = p.left + engine.low[i]! * p.width + 1;
        const w = (engine.high[i]! - engine.low[i]!) * p.width - 2;
        const y = dbToY(levels[i]!, p);
        ctx.fillRect(x0, y, w, bottom - y);
      }
      ctx.fillStyle = COLORS.line;
      for (let i = 0; i < n; i++) {
        const x0 = p.left + engine.low[i]! * p.width + 1;
        const w = (engine.high[i]! - engine.low[i]!) * p.width - 2;
        ctx.fillRect(x0, dbToY(levels[i]!, p) - 1, w, 2);
      }
      if (overlay.peakHold) {
        ctx.fillStyle = COLORS.peak;
        for (let i = 0; i < n; i++) {
          const x0 = p.left + engine.low[i]! * p.width + 1;
          const w = (engine.high[i]! - engine.low[i]!) * p.width - 2;
          ctx.fillRect(x0, dbToY(engine.peaks[i]!, p) - 1, w, 2);
        }
      }
    } else {
      // Filled area under the curve, then the curve itself.
      ctx.beginPath();
      ctx.moveTo(p.left + engine.center[0]! * p.width, bottom);
      for (let i = 0; i < n; i++) ctx.lineTo(p.left + engine.center[i]! * p.width, dbToY(levels[i]!, p));
      ctx.lineTo(p.left + engine.center[n - 1]! * p.width, bottom);
      ctx.closePath();
      ctx.fillStyle = COLORS.fill;
      ctx.fill();

      ctx.lineJoin = 'round';
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = COLORS.line;
      strokeTrace(ctx, engine, levels, p);
      if (overlay.peakHold) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = COLORS.peak;
        strokeTrace(ctx, engine, engine.peaks, p);
      }
    }
  }

  // Dominant peak: a small triangle pointing down at it.
  if (engine.running && engine.hasDominant) {
    const dx = p.left + logPosition(engine.dominant.hz, MIN_HZ, MAX_HZ) * p.width;
    const dy = Math.max(dbToY(engine.dominant.db, p) - 3, p.top + 9);
    ctx.fillStyle = COLORS.dominant;
    ctx.beginPath();
    ctx.moveTo(dx, dy);
    ctx.lineTo(dx - 5, dy - 8);
    ctx.lineTo(dx + 5, dy - 8);
    ctx.closePath();
    ctx.fill();
  }

  if (overlay.cursorHz !== null) {
    const cx = Math.round(p.left + logPosition(overlay.cursorHz, MIN_HZ, MAX_HZ) * p.width) + 0.5;
    ctx.strokeStyle = COLORS.cursor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, p.top);
    ctx.lineTo(cx, bottom);
    ctx.stroke();
    if (engine.running) {
      ctx.fillStyle = COLORS.cursor;
      ctx.beginPath();
      ctx.arc(cx, dbToY(overlay.cursorDb, p), 3.5, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  ctx.restore();
  grid.drawLabels(ctx, width, height, dpr);
}

function strokeTrace(ctx: CanvasRenderingContext2D, engine: SpectrumEngine, values: Float32Array, p: Plot): void {
  ctx.beginPath();
  for (let i = 0; i < values.length; i++) {
    const x = p.left + engine.center[i]! * p.width;
    const y = dbToY(values[i]!, p);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}
