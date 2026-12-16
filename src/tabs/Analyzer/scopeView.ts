/**
 * Oscilloscope view drawing (#30). Like the spectrum view, the static grid
 * and the amplitude labels are offscreen layers that are only redrawn when the
 * canvas size or the auto scale changes; a frame is plain path calls over the
 * engine's sample buffer, so it allocates nothing.
 *
 * The trace is the triggered window (`engine.scope`): one polyline through
 * every sample when there are few per pixel, otherwise a min/max envelope per
 * pixel column so fast signals don't alias.
 */
import type { CanvasFrame } from '../../ui';
import { RANGE_STEPS, TIME_STEPS_MS } from '../../dsp/scope';
import type { SpectrumEngine } from './engine';
import { COLORS, FONT, LABEL_INSET, Layer, plotArea, type Plot } from './spectrumView';
import { formatMs, formatRange } from './format';

/** Vertical divisions of the time axis. */
const TIME_DIVS = 5;
const MINUS = '−';

/** Layers are keyed by the two scale indices packed into one number. */
const tagOf = (timeStep: number, rangeStep: number) => Math.max(timeStep, 0) * 16 + Math.max(rangeStep, 0);

function drawGrid(ctx: CanvasRenderingContext2D, width: number, height: number, tag: number): void {
  const timeStep = tag >> 4;
  const p = plotArea(width, height);
  ctx.clearRect(0, 0, width, height);
  ctx.lineWidth = 1;

  // Time divisions.
  for (let i = 0; i <= TIME_DIVS; i++) {
    ctx.strokeStyle = i === 0 || i === TIME_DIVS ? COLORS.gridMajor : COLORS.gridMinor;
    const x = Math.round(p.left + (i / TIME_DIVS) * (p.width - 1)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, p.top);
    ctx.lineTo(x, p.top + p.height);
    ctx.stroke();
  }
  // Amplitude: the centre line and ±½ and ±1 of the range.
  for (let i = 0; i <= 4; i++) {
    ctx.strokeStyle = i === 2 ? COLORS.gridMajor : COLORS.gridMinor;
    const y = Math.round(p.top + (i / 4) * (p.height - 1)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(p.left, y);
    ctx.lineTo(p.left + p.width, y);
    ctx.stroke();
  }

  // Time labels under the plot, edges aligned inward so none is clipped.
  const windowMs = TIME_STEPS_MS[timeStep]!;
  ctx.font = FONT;
  ctx.fillStyle = COLORS.label;
  ctx.textBaseline = 'bottom';
  for (let i = 0; i <= TIME_DIVS; i++) {
    const text = i === TIME_DIVS ? `${formatMs(windowMs)} ms` : formatMs((windowMs * i) / TIME_DIVS);
    ctx.textAlign = i === 0 ? 'left' : i === TIME_DIVS ? 'right' : 'center';
    const x = i === 0 ? p.left + LABEL_INSET : i === TIME_DIVS ? p.left + p.width - LABEL_INSET : p.left + (i / TIME_DIVS) * p.width;
    ctx.fillText(text, x, height - 1);
  }
}

/** Amplitude labels at the left edge of the plot, on a small backing so the trace can't hide them. */
function drawAmplitudeLabels(ctx: CanvasRenderingContext2D, width: number, height: number, tag: number): void {
  const range = RANGE_STEPS[tag & 15]!;
  const p = plotArea(width, height);
  ctx.clearRect(0, 0, width, height);
  ctx.font = FONT;
  ctx.textAlign = 'left';
  for (let i = 0; i <= 4; i++) {
    const level = range * (1 - i / 2);
    const text = i === 2 ? '0' : `${level > 0 ? '+' : MINUS}${formatRange(Math.abs(level))}${i === 0 ? ' FS' : ''}`;
    const y = Math.round(p.top + (i / 4) * (p.height - 1)) + 0.5;
    const w = ctx.measureText(text).width;
    const last = i === 4;
    const top = last ? y - 15 : y + 1;
    ctx.fillStyle = COLORS.labelBacking;
    ctx.fillRect(p.left + 1, top, w + 6, 14);
    ctx.fillStyle = COLORS.label;
    ctx.textBaseline = last ? 'bottom' : 'top';
    ctx.fillText(text, p.left + 4, last ? y - 2 : y + 2);
  }
}

export class ScopeGrid {
  private readonly grid = new Layer(drawGrid);
  private readonly labels = new Layer(drawAmplitudeLabels);

  draw(ctx: CanvasRenderingContext2D, width: number, height: number, dpr: number, timeStep: number, rangeStep: number): void {
    this.grid.draw(ctx, width, height, dpr, tagOf(timeStep, rangeStep));
  }

  drawLabels(ctx: CanvasRenderingContext2D, width: number, height: number, dpr: number, timeStep: number, rangeStep: number): void {
    this.labels.draw(ctx, width, height, dpr, tagOf(timeStep, rangeStep));
  }
}

const plot: Plot = { left: 0, top: 0, width: 0, height: 0 };

/** Draw one frame of the oscilloscope view. */
export function drawScope(frame: CanvasFrame, engine: SpectrumEngine, grid: ScopeGrid): void {
  const { ctx, width, height, dpr } = frame;
  const scope = engine.scope;
  // Before the first frame the scales are unset: show the defaults (10 ms, ±1).
  const timeStep = scope.timeStep < 0 ? 3 : scope.timeStep;
  const rangeStep = scope.rangeStep < 0 ? 0 : scope.rangeStep;
  ctx.clearRect(0, 0, width, height);
  grid.draw(ctx, width, height, dpr, timeStep, rangeStep);
  const p = plotArea(width, height, plot);
  const midY = p.top + p.height / 2;

  ctx.save();
  ctx.beginPath();
  ctx.rect(p.left, p.top, p.width, p.height);
  ctx.clip();

  if (engine.running && scope.window > 1) {
    const samples = engine.samples;
    const first = scope.index;
    const count = scope.window;
    const centre = scope.centre;
    const k = -(p.height / 2) / RANGE_STEPS[rangeStep]!; // px per unit; up is negative y
    const perPx = count / p.width;

    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = COLORS.line;
    ctx.beginPath();
    if (perPx <= 1.5) {
      const dx = p.width / (count - 1);
      for (let i = 0; i < count; i++) {
        const x = p.left + i * dx;
        const y = midY + (samples[first + i]! - centre) * k;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    } else {
      const columns = Math.floor(p.width);
      for (let c = 0; c < columns; c++) {
        const i0 = first + Math.floor(c * perPx);
        const i1 = Math.min(first + Math.floor((c + 1) * perPx), first + count);
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = i0; i < i1; i++) {
          const v = samples[i]!;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        if (lo > hi) continue;
        const x = p.left + c + 0.5;
        if (c === 0) ctx.moveTo(x, midY + (hi - centre) * k);
        else ctx.lineTo(x, midY + (hi - centre) * k);
        ctx.lineTo(x, midY + (lo - centre) * k);
      }
    }
    ctx.stroke();
  }

  // Trigger marker: a small triangle on the centre line at the left edge (the trigger level).
  ctx.fillStyle = scope.triggered && engine.running ? COLORS.peak : COLORS.label;
  ctx.beginPath();
  ctx.moveTo(p.left, midY - 5);
  ctx.lineTo(p.left + 7, midY);
  ctx.lineTo(p.left, midY + 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  grid.drawLabels(ctx, width, height, dpr, timeStep, rangeStep);
}
