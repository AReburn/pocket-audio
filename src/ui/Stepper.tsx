import { useEffect, useRef } from 'preact/hooks';
import { snap, valueForKey } from './range';

export interface StepperProps {
  /** Accessible name, also shown above the control unless `hideLabel`. */
  label: string;
  hideLabel?: boolean;
  value: number;
  onChange(value: number): void;
  min: number;
  max: number;
  /** Amount per tap/arrow key (default 1). */
  step?: number;
  /** Amount for PageUp/PageDown and Shift+Arrow (default 10 × step). */
  largeStep?: number;
  /** Visible and announced value text, e.g. `(v) => `${v} Hz``. */
  format?(value: number): string;
  /** Announced value text when it should say more than the visible one (e.g. "100 BPM" for "100"). Defaults to `format`. */
  ariaValueText?(value: number): string;
  disabled?: boolean;
  class?: string;
}

/** Hold delay before repeating, then the repeat interval shrinks from START to MIN. */
const HOLD_DELAY_MS = 400;
const REPEAT_START_MS = 150;
const REPEAT_MIN_MS = 35;

/**
 * − value + control. Tap to step, press and hold to repeat (accelerating).
 * The value is a focusable `spinbutton`: arrows, PageUp/PageDown, Home/End.
 * The −/+ buttons are 44 px touch targets, labelled "Decrease/Increase <label>".
 */
export function Stepper(props: StepperProps) {
  const { label, hideLabel, value, min, max, step = 1, disabled, format = String } = props;
  const largeStep = props.largeStep ?? step * 10;

  // Latest props and value for timer callbacks, which outlive the render that started them.
  const latest = useRef(props);
  latest.current = props;
  const current = useRef(value);
  current.current = value;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pointerStepped = useRef(false);

  const nudge = (dir: 1 | -1): boolean => {
    const p = latest.current;
    const s = p.step ?? 1;
    const next = snap(current.current + dir * s, p.min, p.max, s);
    if (next === current.current) return false;
    current.current = next; // so a repeat before the parent re-renders still advances
    p.onChange(next);
    return true;
  };

  const stopRepeat = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };

  const startRepeat = (dir: 1 | -1) => {
    stopRepeat();
    if (!nudge(dir)) return;
    let interval = REPEAT_START_MS;
    const tick = () => {
      if (!nudge(dir)) return stopRepeat();
      interval = Math.max(REPEAT_MIN_MS, interval * 0.85);
      timer.current = setTimeout(tick, interval);
    };
    timer.current = setTimeout(tick, HOLD_DELAY_MS);
  };

  useEffect(() => stopRepeat, []);
  useEffect(() => {
    if (disabled) stopRepeat();
  }, [disabled]);

  const buttonProps = (dir: 1 | -1) => ({
    type: 'button' as const,
    class: 'stepper-btn',
    tabIndex: -1, // the spinbutton is the single tab stop; buttons stay reachable for touch and screen readers
    'aria-label': `${dir > 0 ? 'Increase' : 'Decrease'} ${label}`,
    disabled: disabled || (dir > 0 ? value >= max : value <= min),
    onPointerDown: (e: PointerEvent) => {
      if (e.button !== 0) return;
      pointerStepped.current = true;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      startRepeat(dir);
    },
    onPointerUp: stopRepeat,
    onPointerCancel: stopRepeat,
    onLostPointerCapture: stopRepeat,
    onContextMenu: (e: Event) => e.preventDefault(), // iOS long-press menu
    onClick: () => {
      // Pointer presses already stepped on pointerdown; clicks from keyboard or assistive tech step here.
      if (pointerStepped.current) pointerStepped.current = false;
      else nudge(dir);
    },
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (disabled) return;
    const next = valueForKey(e.key, e.shiftKey, value, { min, max, step, largeStep });
    if (next === null) return;
    e.preventDefault();
    if (next !== value) props.onChange(next);
  };

  const text = format(value);
  return (
    <div class={`stepper${props.class ? ` ${props.class}` : ''}`}>
      {!hideLabel && <span class="control-label" aria-hidden="true">{label}</span>}
      <div class="stepper-row">
        <button {...buttonProps(-1)}>−</button>
        <div
          class="stepper-value"
          role="spinbutton"
          tabIndex={disabled ? -1 : 0}
          aria-label={label}
          aria-valuenow={value}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuetext={props.ariaValueText ? props.ariaValueText(value) : text}
          aria-disabled={disabled || undefined}
          onKeyDown={onKeyDown}
        >
          {text}
        </div>
        <button {...buttonProps(1)}>+</button>
      </div>
    </div>
  );
}
