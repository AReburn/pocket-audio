import type { MicError } from '../audio/mic';

interface Props {
  error: MicError;
  /** Shows a "Try again" button when given (not shown for `insecure`/`unsupported`). */
  onRetry?: () => void;
}

/** Explains a microphone failure and how to fix it (e.g. re-enable access in iOS Settings). */
export function MicNotice({ error, onRetry }: Props) {
  const canRetry = onRetry && error.reason !== 'insecure' && error.reason !== 'unsupported';
  return (
    <div class="notice" role="alert">
      <p class="notice-title">{error.message}</p>
      <p class="notice-help">{error.help}</p>
      {canRetry && (
        <button type="button" class="button" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
