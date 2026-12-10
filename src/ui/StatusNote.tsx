interface Props {
  /** The message, or null for none. */
  message: string | null;
}

/**
 * A short "why did it stop / pause" line (#34), e.g. after a call interrupted
 * audio. A polite live region that is always in the DOM, so VoiceOver
 * announces new messages, and takes no space while empty.
 */
export function StatusNote({ message }: Props) {
  return (
    <p class="status-note" role="status">
      {message ?? ''}
    </p>
  );
}
