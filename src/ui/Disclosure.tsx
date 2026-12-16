import type { ComponentChildren } from 'preact';

export interface DisclosureProps {
  open: boolean;
  onToggle(): void;
  /** Id of the region this button shows and hides. */
  controls: string;
  /** Accessible name when the visible content is not enough. */
  label?: string;
  /** Layout hook for the caller (sizing and position only, not the look). */
  class?: string;
  children: ComponentChildren;
}

/**
 * The one expander button (#62): a label, optional status text, and a chevron that points down when closed and up
 * when open. Put it at the end of its row; the look is the same everywhere.
 */
export function Disclosure(props: DisclosureProps) {
  const { open, onToggle, controls, label } = props;
  return (
    <button
      type="button"
      class={`disclosure${props.class ? ` ${props.class}` : ''}`}
      aria-expanded={open}
      aria-controls={controls}
      aria-label={label}
      onClick={onToggle}
    >
      {props.children}
      <svg class="disclosure-chevron" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>
  );
}
