import { useRef, useState } from 'preact/hooks';
import { clamp } from '../../ui/range';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  /** Text shown while not editing. */
  format(value: number): string;
  /** Called with the clamped value when an edit is committed (Enter or blur). */
  onCommit(value: number): void;
  /** Unit shown after the field. */
  unit?: string;
}

/**
 * Numeric text entry that only commits on Enter or blur, so typing "1" on the
 * way to "1000" doesn't jump the tone. Invalid input reverts; out-of-range input is clamped.
 */
export function NumberField({ label, value, min, max, format, onCommit, unit }: Props) {
  const [draft, setDraftState] = useState<string | null>(null);
  // Mirror for the blur handler, which can run before the re-render that follows Escape.
  const latest = useRef<string | null>(null);
  const setDraft = (text: string | null) => {
    latest.current = text;
    setDraftState(text);
  };

  const commit = () => {
    const current = latest.current;
    if (current === null) return;
    const text = current.trim().replace(',', '.');
    const parsed = Number(text);
    setDraft(null);
    if (text !== '' && Number.isFinite(parsed)) onCommit(clamp(parsed, min, max));
  };

  return (
    <label class="tone-field">
      <span class="control-label">{label}</span>
      <span class="tone-field-row">
        <input
          class="tone-input"
          type="text"
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          spellcheck={false}
          value={draft ?? format(value)}
          onFocus={(e) => e.currentTarget.select()}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            else if (e.key === 'Escape') {
              setDraft(null);
              e.currentTarget.blur();
            }
          }}
        />
        {unit && <span class="tone-unit">{unit}</span>}
      </span>
    </label>
  );
}
