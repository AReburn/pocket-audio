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

/**
 * #57: in the installed app, iOS 26 can make the page shorter than the screen, ending above the home indicator. The
 * strip below it is painted in the tab bar's colour (styles.css), so the bar's safe-area padding would only add a
 * second blank band; drop it when the page already ends a home-indicator's height or more above the screen bottom.
 * Self-correcting: once iOS sizes the page to the full screen, the gap is 0 and the padding comes back.
 */
function syncTabbarInset() {
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone;
  const portrait = innerHeight > innerWidth;
  const gap = standalone && portrait ? screen.height - innerHeight : 0;
  if (gap >= 20) document.documentElement.style.setProperty('--tabbar-inset', '0px');
  else document.documentElement.style.removeProperty('--tabbar-inset');
}
syncTabbarInset();
addEventListener('resize', syncTabbarInset);

render(<App />, document.getElementById('app')!);

// Test-only hook for the Playwright suite; a separate chunk that is never loaded unless the flag is set.
if ((window as { __POCKET_AUDIO_E2E__?: boolean }).__POCKET_AUDIO_E2E__) void import('./e2e-hook').then((m) => m.install());
