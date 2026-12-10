import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';
import { App } from './app';
import './styles.css';

registerSW({ immediate: true });

// iOS Safari ignores `user-scalable=no` for pinch, so cancel the gesture events and multi-touch moves directly (#47).
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches.length > 1) e.preventDefault();
  },
  { passive: false },
);

render(<App />, document.getElementById('app')!);

// Test-only hook for the Playwright suite; a separate chunk that is never loaded unless the flag is set.
if ((window as { __POCKET_AUDIO_E2E__?: boolean }).__POCKET_AUDIO_E2E__) void import('./e2e-hook').then((m) => m.install());
