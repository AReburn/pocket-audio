import { resumeAudio, useAudioState } from '../audio/context';

interface Props {
  /** Button text (default "Tap to enable audio"). */
  label?: string;
}

/**
 * A large "Tap to enable audio" button, shown only while the shared
 * AudioContext exists but is `suspended` or `interrupted` (e.g. after a phone
 * call, or when a tab opened the mic before any tap). Renders nothing otherwise.
 */
export function AudioPrompt({ label = 'Tap to enable audio' }: Props) {
  const state = useAudioState();
  if (state !== 'suspended' && state !== 'interrupted') return null;
  return (
    <button type="button" class="audio-prompt" onClick={() => void resumeAudio().catch(() => {})}>
      {label}
    </button>
  );
}
