/**
 * Needle gauge from −50 to +50 cents (#19). Kept to the `GaugeProps`
 * interface so another view (e.g. the strobe, #22) can be swapped in.
 */
import { IN_TUNE_CENTS } from './reading';

export interface GaugeProps {
  /** Offset from the target in cents, or null when there is no reading. Values beyond ±50 pin the needle. */
  cents: number | null;
  inTune: boolean;
  /** False while holding the last reading (drawn dimmed). */
  live: boolean;
}

const RANGE = 50;
const SWEEP_DEG = 60; // needle angle at ±50 cents
const CX = 120;
const CY = 130;
const R = 100;

const polar = (deg: number, r: number) => {
  const a = (deg * Math.PI) / 180;
  return [CX + r * Math.sin(a), CY - r * Math.cos(a)] as const;
};
const degFor = (cents: number) => (Math.max(-RANGE, Math.min(RANGE, cents)) / RANGE) * SWEEP_DEG;

function arc(fromDeg: number, toDeg: number, r: number): string {
  const [x1, y1] = polar(fromDeg, r);
  const [x2, y2] = polar(toDeg, r);
  return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

// Static ticks, computed once.
const TICKS = Array.from({ length: 21 }, (_, i) => {
  const c = -RANGE + i * 5;
  const major = c % 10 === 0;
  const [x1, y1] = polar(degFor(c), R);
  const [x2, y2] = polar(degFor(c), R - (c === 0 ? 18 : major ? 12 : 6));
  return { c, major, x1, y1, x2, y2 };
});
const LABELS = [-50, -25, 0, 25, 50].map((c) => {
  const [x, y] = polar(degFor(c), R + 12);
  return { c, x, y };
});

export function Needle({ cents, inTune, live }: GaugeProps) {
  const deg = cents === null ? 0 : degFor(cents);
  const pinned = cents !== null && Math.abs(cents) > RANGE;
  const cls = ['needle-gauge', cents === null && 'idle', !live && 'held', inTune && 'in-tune', pinned && 'pinned']
    .filter(Boolean)
    .join(' ');
  return (
    <svg class={cls} viewBox="0 0 240 142" aria-hidden="true">
      <path class="needle-arc" d={arc(-SWEEP_DEG, SWEEP_DEG, R)} />
      <path class="needle-zone" d={arc(degFor(-IN_TUNE_CENTS), degFor(IN_TUNE_CENTS), R - 4)} />
      {TICKS.map((t) => (
        <line key={t.c} class={t.major ? 'needle-tick major' : 'needle-tick'} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} />
      ))}
      {LABELS.map((l) => (
        <text key={l.c} class="needle-label" x={l.x} y={l.y} text-anchor="middle">
          {l.c > 0 ? `+${l.c}` : l.c < 0 ? `−${-l.c}` : '0'}
        </text>
      ))}
      <g class="needle-hand" style={{ transform: `rotate(${deg.toFixed(2)}deg)` }}>
        <line x1={CX} y1={CY} x2={CX} y2={CY - R + 6} />
      </g>
      <circle class="needle-hub" cx={CX} cy={CY} r={6} />
    </svg>
  );
}
