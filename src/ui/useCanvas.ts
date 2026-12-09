import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

export interface CanvasFrame {
  ctx: CanvasRenderingContext2D;
  /** Size in CSS pixels. The context is already scaled by `dpr`, so draw in CSS pixels. */
  width: number;
  height: number;
  dpr: number;
  /** `requestAnimationFrame` timestamp in ms (or `performance.now()` for one-off draws). */
  time: number;
  /** ms since the previous animated frame (0 for the first frame after a pause). */
  dt: number;
}

export interface UseCanvasOptions {
  /**
   * true (default): redraw every animation frame while the page and canvas are visible.
   * false: draw only on resize and after each render of the calling component.
   */
  animate?: boolean;
}

/**
 * Drive a `<canvas>`: DPR-aware backing store sized to the element's CSS box,
 * kept in sync with ResizeObserver, and an rAF loop that pauses while the page
 * is hidden or the canvas is off-screen / `display: none`. Size the canvas with CSS.
 *
 *     const ref = useCanvas(({ ctx, width, height }) => { ctx.clearRect(0, 0, width, height); ... });
 *     return <canvas ref={ref} class="spectrum" />;
 *
 * `draw` may change every render; the latest one is always used.
 */
export function useCanvas(
  draw: (frame: CanvasFrame) => void,
  { animate = true }: UseCanvasOptions = {},
): RefObject<HTMLCanvasElement | null> {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const paint = useRef<(time: number, dt: number) => void>(() => {});

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let raf = 0;
    let lastTime = 0;
    let onScreen = true;

    paint.current = (time, dt) => {
      if (width === 0 || height === 0) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawRef.current({ ctx, width, height, dpr, time, dt });
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = window.devicePixelRatio || 1;
      width = rect.width;
      height = rect.height;
      const w = Math.round(width * dpr);
      const h = Math.round(height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; // also clears the canvas
        canvas.height = h;
      }
      if (!running()) paint.current(performance.now(), 0);
    };

    const running = () => animate && onScreen && width > 0 && document.visibilityState === 'visible';

    const frame = (time: number) => {
      raf = requestAnimationFrame(frame);
      paint.current(time, lastTime ? time - lastTime : 0);
      lastTime = time;
    };

    const update = () => {
      if (running()) {
        if (!raf) {
          lastTime = 0;
          raf = requestAnimationFrame(frame);
        }
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => (resize(), update()));
    ro?.observe(canvas);
    const io =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(([entry]) => {
            onScreen = entry?.isIntersecting ?? true;
            update();
          });
    io?.observe(canvas);
    document.addEventListener('visibilitychange', update);
    // DPR changes (moving between screens, zoom) don't always resize the element.
    let mq: MediaQueryList | null = null;
    const watchDpr = () => {
      mq?.removeEventListener('change', onDpr);
      mq = typeof matchMedia === 'function' ? matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`) : null;
      mq?.addEventListener('change', onDpr);
    };
    const onDpr = () => {
      resize();
      update();
      watchDpr();
    };
    watchDpr();

    resize();
    update();

    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', update);
      mq?.removeEventListener('change', onDpr);
      paint.current = () => {};
    };
  }, [animate]);

  // Static canvases redraw after every render so they reflect new props/state.
  useEffect(() => {
    if (!animate) paint.current(performance.now(), 0);
  });

  return ref;
}
