import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';

export interface SegmentedOption<T extends string | number> {
  value: T;
  /** Visible content (text or an icon). */
  label: ComponentChildren;
  /** Accessible name when `label` isn't plain text (e.g. an icon). */
  ariaLabel?: string;
}

export interface SegmentedProps<T extends string | number> {
  /** Accessible name of the group, also shown above it unless `hideLabel`. */
  label: string;
  hideLabel?: boolean;
  /** Option values are checked against the type of `value`. */
  options: readonly SegmentedOption<NoInfer<T>>[];
  value: T;
  onChange(value: NoInfer<T>): void;
  disabled?: boolean;
  class?: string;
}

/**
 * Segmented picker (iOS-style). A `radiogroup` of `radio` buttons with one tab
 * stop; arrow keys move the selection (wrapping), Home/End jump to the ends.
 */
export function Segmented<T extends string | number>(props: SegmentedProps<T>) {
  const { label, hideLabel, options, value, onChange, disabled } = props;
  const group = useRef<HTMLDivElement>(null);
  const selected = options.findIndex((o) => o.value === value); // -1 if value matches no option
  const tabStop = Math.max(0, selected);

  const select = (i: number) => {
    const opt = options[i];
    if (!opt) return;
    if (opt.value !== value) onChange(opt.value);
    group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[i]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (disabled) return;
    const n = options.length;
    let i: number;
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        i = (selected + 1) % n;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        i = (tabStop - 1 + n) % n;
        break;
      case 'Home':
        i = 0;
        break;
      case 'End':
        i = n - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    select(i);
  };

  return (
    <div class={`segmented-field${props.class ? ` ${props.class}` : ''}`}>
      {!hideLabel && <span class="control-label" aria-hidden="true">{label}</span>}
      <div
        class="segmented"
        role="radiogroup"
        aria-label={label}
        aria-disabled={disabled || undefined}
        ref={group}
        onKeyDown={onKeyDown}
      >
        {options.map((o, i) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            class="segment"
            aria-checked={i === selected}
            aria-label={o.ariaLabel}
            tabIndex={i === tabStop && !disabled ? 0 : -1}
            disabled={disabled}
            onClick={() => select(i)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
