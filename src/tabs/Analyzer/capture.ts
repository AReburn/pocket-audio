/**
 * Freeze-and-capture export (#31): renders the frozen graph with its
 * readouts and a timestamp into a PNG, and hands it to the user with the Web
 * Share API (a share sheet, so "Save Image" and "Save to Files" work in an
 * installed iOS PWA) or, where that isn't available, as a download.
 */
import type { CanvasFrame } from '../../ui';
import { COLORS, FONT } from './spectrumView';

export interface CaptureInfo {
  /** Heading, e.g. "Pocket Audio · Spectrum". */
  title: string;
  /** When the frame was frozen. */
  when: Date;
  /** Readout lines under the graph. */
  lines: readonly string[];
}

const PAD = 16;
const HEAD_H = 36;
const LINE_H = 19;
const FOOT_PAD = 10;
const FAMILY = '-apple-system, BlinkMacSystemFont, system-ui, sans-serif';
const BG = '#0b0d10'; // --bg
const SURFACE = '#15181d'; // --surface
const TEXT = '#e8eaed'; // --text
const BORDER = '#262b33'; // --border
/** Aim for about this many output pixels across, so the image is sharp on any screen. */
const TARGET_WIDTH_PX = 1080;

const two = (n: number) => String(n).padStart(2, '0');

/** Local time as `2026-12-10 14:07:31`. */
export function formatTimestamp(d: Date): string {
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** File name for a capture, e.g. `pocket-audio-spectrum-20261210-140731.png`. */
export function captureFilename(view: string, d: Date): string {
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  return `pocket-audio-${view}-${stamp}.png`;
}

/**
 * Render a capture. `draw` paints the graph (the same function the screen
 * uses) into a `graphWidth` × `graphHeight` CSS px area; the title, readouts
 * and timestamp are drawn around it. Returns an offscreen canvas.
 */
export function renderCapture(
  draw: (frame: CanvasFrame) => void,
  graphWidth: number,
  graphHeight: number,
  info: CaptureInfo,
): HTMLCanvasElement {
  const scale = Math.max(2, Math.round(TARGET_WIDTH_PX / (graphWidth + PAD * 2)));
  const width = graphWidth + PAD * 2;
  const height = HEAD_H + graphHeight + FOOT_PAD + info.lines.length * LINE_H + PAD - 4;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, width, height);

  // Heading: title on the left, timestamp on the right.
  ctx.textBaseline = 'middle';
  ctx.font = `600 15px ${FAMILY}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = TEXT;
  ctx.fillText(info.title, PAD, HEAD_H / 2 + 2);
  ctx.font = FONT;
  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.label;
  ctx.fillText(formatTimestamp(info.when), width - PAD, HEAD_H / 2 + 2);

  // The graph, drawn with the view's own draw function. That clears its area first, so the
  // surface colour goes in afterwards, behind whatever it drew.
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, PAD * scale, HEAD_H * scale);
  draw({ ctx, width: graphWidth, height: graphHeight, dpr: scale, time: 0, dt: 0 });
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = SURFACE;
  ctx.fillRect(0, 0, graphWidth, graphHeight);
  ctx.restore();
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1;
  ctx.strokeRect(PAD - 0.5, HEAD_H - 0.5, graphWidth + 1, graphHeight + 1);

  // Readouts.
  ctx.font = `13px ${FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = TEXT;
  info.lines.forEach((line, i) => ctx.fillText(line, PAD, HEAD_H + graphHeight + FOOT_PAD + i * LINE_H, graphWidth));
  return canvas;
}

/** `canvas.toBlob` as a promise (rejects if the browser can't encode the image). */
export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the image'))), 'image/png'),
  );
}

export type SaveResult = 'shared' | 'downloaded' | 'cancelled';

/** The browser features `saveImage` uses, injectable for tests. */
export interface SaveEnv {
  share?: (data: { files: File[]; title: string }) => Promise<void>;
  canShare?: (data: { files: File[] }) => boolean;
  /** Offer `blob` as a download named `filename`. */
  download: (blob: Blob, filename: string) => void;
}

/** The real browser's features. */
export function browserSaveEnv(): SaveEnv {
  const nav = navigator as Navigator & Partial<Pick<SaveEnv, 'share' | 'canShare'>>;
  return {
    share: nav.share?.bind(navigator),
    canShare: nav.canShare?.bind(navigator),
    download(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    },
  };
}

/**
 * Share `blob` as a file through the share sheet when the browser can; if it
 * can't, or sharing fails for another reason than the user closing the sheet,
 * download it. Everything up to the call to `share` runs synchronously, so
 * call this straight from the tap handler (iOS wants a fresh user gesture).
 */
export async function saveImage(blob: Blob, filename: string, env: SaveEnv = browserSaveEnv()): Promise<SaveResult> {
  if (env.share) {
    let file: File | null = null;
    try {
      file = new File([blob], filename, { type: 'image/png' });
    } catch {
      // No File constructor: download instead.
    }
    if (file && (env.canShare?.({ files: [file] }) ?? true)) {
      try {
        await env.share({ files: [file], title: 'Pocket Audio analyzer' });
        return 'shared';
      } catch (e) {
        if ((e as { name?: string } | null)?.name === 'AbortError') return 'cancelled';
        // Anything else (e.g. NotAllowedError after the gesture expired): fall back to a download.
      }
    }
  }
  env.download(blob, filename);
  return 'downloaded';
}
