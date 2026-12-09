import { useRef } from 'preact/hooks';
import { fractionToValue, snap, valueForKey, valueToFraction, type Scale } from './range';

export interface SliderProps {
  /** Accessible name, also shown above the track unless `hideLabel`. */
  label: string;
  hideLabel?: boolean;
  value: number;
  /** Called continuously while dragging. */
  onChange(value: number): void;
  /** Called once when a drag or key press finishes (e.g. to persist). */
  onChangeEnd?(value: number): void;
  min: number;
  max: number;
  /** Value granularity (default 1). */
  step?: number;
  /** PageUp/PageDown and Shift+Arrow amount for linear scale (default 10 × step). */
  largeStep?: number;
  /** `'log'` for frequency-like ranges (requires min > 0). Default linear. */
  scale?: Scale;
  /** Visible and announced value text. */
  format?(value: number): string;
  /** Hide the value text next to the label. */
  hideValue?: boolean;
  disabled?: boolean;
  class?: string;
}

/**
 * Horizontal slider with a 44 px tall hit area: tap anywhere on the track to
 * jump, drag to adjust. `role="slider"` with arrows, PageUp/PageDown, Home/End.
 */
export function Slider(props: SliderProps) {
  const { label, hideLabel, hideValue, value, min, max, step = 1, scale = 'linear', disabled, format = String } = props;
  const largeStep = props.largeStep ?? step * 10;
  const track = useRef<HTMLDivElement>(null);
  const last = useRef(value);
  last.current = value;
  const dragging = useRef(false);

  const fromPointer = (e: PointerEvent) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const next = snap(fractionToValue((e.clientX - rect.left) / rect.width, min, max, scale), min, max, step);
    if (next !== last.current) {
      last.current = next;
      props.onChange(next);
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (disabled || e.button !== 0) return;
    dragging.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    fromPointer(e);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (dragging.current) fromPointer(e);
  };
  const endDrag = () => {
    if (!dragging.current) return;
    dragging.current = false;
    props.onChangeEnd?.(last.current);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (disabled) return;
    const next = valueForKey(e.key, e.shiftKey, value, { min, max, step, largeStep, scale });
    if (next === null) return;
    e.preventDefault();
    if (next !== value) {
      last.current = next;
      props.onChange(next);
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (valueForKey(e.key, e.shiftKey, value, { min, max, step, largeStep, scale }) !== null) props.onChangeEnd?.(value);
  };

  const pct = `${valueToFraction(value, min, max, scale) * 100}%`;
  const text = format(value);
  return (
    <div class={`slider-field${props.class ? ` ${props.class}` : ''}`}>
      {!(hideLabel && hideValue) && (
        <div class="control-label" aria-hidden="true">
          {!hideLabel && <span>{label}</span>}
          {!hideValue && <span class="control-value">{text}</span>}
        </div>
      )}
      <div
        class="slider"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-orientation="horizontal"
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={text}
        aria-disabled={disabled || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
      >
        <div class="slider-track" ref={track}>
          <div class="slider-fill" style={{ width: pct }} />
          <div class="slider-thumb" style={{ left: pct }} />
        </div>
      </div>
    </div>
  );
}
