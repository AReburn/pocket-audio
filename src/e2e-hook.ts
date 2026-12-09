/**
 * Test-only bridge for Playwright. Loaded by main.tsx only when the page sets
 * `window.__POCKET_AUDIO_E2E__ = true` before boot (via `page.addInitScript`),
 * so production users never download or run it. Exposes the public audio API.
 */
import { audioState, getAudioContext, resumeAudio } from './audio/context';
import { micUsers } from './audio/mic';
import { getActiveTabScope } from './tabs/lifecycle';

export interface PocketAudioE2E {
  getActiveTabScope: typeof getActiveTabScope;
  getAudioContext: typeof getAudioContext;
  resumeAudio: typeof resumeAudio;
  audioState(): string;
  micUsers(): number;
}

export function install(): void {
  const api: PocketAudioE2E = {
    getActiveTabScope,
    getAudioContext,
    resumeAudio,
    audioState: () => audioState.value,
    micUsers: () => micUsers.value,
  };
  (window as { __pocketAudio?: PocketAudioE2E }).__pocketAudio = api;
}
