/**
 * Strobe gauge (#22): canvas bands that drift with the cents error and stand still in tune.
 * Same props as the needle (`GaugeProps`) so the Tuner can swap one for the other.
 *
 * Motion is driven by the smoothed reading the tracker already produces; the draw loop only
 * integrates it (see strobe.ts). Nothing is allocated per frame: state, band layout and
 * colours live in refs. With `prefers-reduced-motion` the loop is off and the bands sit at a
 * fixed offset that lines up with the centre mark when in tune.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useCanvas, type CanvasFrame } from '../../ui/useCanvas';
import type { GaugeProps } from './Needle';
import {
  BAND_COUNT,
  STRIPE_PERIOD,
  bandLayout,
  bandPhase,
  newStrobeState,
  staticOffset,
  stepStrobe,
  strobeLabel,
} from './strobe';

/** Tracks the OS "reduce motion" setting live. */
function useReducedMotion(): boolean {
  const query = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [reduced, setReduced] = useState(query);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

interface Palette {
  idle: string;
  off: string;
  on: string;
  mark: string;
}

export function Strobe({ cents, inTune, live }: GaugeProps) {
  const reduced = useReducedMotion();
  const input = useRef({ cents, inTune, live });
  input.current = { cents, inTune, live };
  const state = useRef(newStrobeState());
  const layout = useRef(new Float64Array(BAND_COUNT * 2));
  const palette = useRef<Palette | null>(null);

  const ref = useCanvas(
    ({ ctx, width, height, dt }: CanvasFrame) => {
      const { cents: c, inTune: tuned, live: isLive } = input.current;
      if (!palette.current) {
        const cs = getComputedStyle(ref.current!);
        const v = (name: string) => cs.getPropertyValue(name).trim();
        palette.current = { idle: v('--border-strong'), off: v('--warn'), on: v('--accent'), mark: v('--text') };
      }
      const pal = palette.current;
      const s = state.current;
      if (reduced) {
        const o = staticOffset(c);
        s.phase = o < 0 ? o + 1 : o;
        s.speed = 0;
      } else {
        stepStrobe(s, c, isLive, dt);
      }

      ctx.clearRect(0, 0, width, height);
      bandLayout(height, layout.current);
      ctx.globalAlpha = c === null ? 0.5 : isLive ? 1 : 0.45;
      ctx.fillStyle = c === null ? pal.idle : tuned ? pal.on : pal.off;
      const half = STRIPE_PERIOD / 2;
      const centre = width / 2;
      for (let b = 0; b < BAND_COUNT; b++) {
        const y = layout.current[b * 2]!;
        const h = layout.current[b * 2 + 1]!;
        // Reduced motion uses one offset for every band so the pattern stays readable.
        const ph = reduced ? s.phase : bandPhase(s, b);
        let x = ((centre - half / 2 + ph * STRIPE_PERIOD) % STRIPE_PERIOD) - STRIPE_PERIOD;
        for (; x < width; x += STRIPE_PERIOD) ctx.fillRect(x, y, half, h);
      }
      // Fixed centre mark: a stripe sits on it only when the pitch is right.
      ctx.globalAlpha = 1;
      ctx.fillStyle = pal.mark;
      ctx.fillRect(centre - 1, 0, 2, 3);
      ctx.fillRect(centre - 1, height - 3, 2, 3);
    },
    { animate: !reduced },
  );

  const cls = ['strobe-gauge', cents === null && 'idle', !live && 'held', inTune && 'in-tune']
    .filter(Boolean)
    .join(' ');
  return <canvas ref={ref} class={cls} role="img" aria-label={strobeLabel(cents, inTune)} data-testid="strobe" />;
}
