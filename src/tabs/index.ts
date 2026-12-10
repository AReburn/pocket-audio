import type { ComponentType } from 'preact';
import { Metronome } from './Metronome/Metronome';
import { MetronomeIcon, TunerIcon, AnalyzerIcon } from '../ui/icons';
import { lazyTab } from './lazy';

/**
 * Routes. `tone` is a page, not a tab: it lives under the Analyzer (reached
 * from its More section), so the tab bar shows three tools and the Analyzer
 * tab stays selected while the tone generator is open.
 */
export type TabId = 'metronome' | 'tuner' | 'analyzer' | 'tone';

export interface TabDef {
  id: TabId;
  label: string;
  component: ComponentType;
  /** Shown in the tab bar. Pages without an icon are reached from `parent`. */
  icon?: ComponentType;
  parent?: TabId;
}

/**
 * The Metronome is the default tab, so it ships in the main bundle; the
 * others load on first visit (and are precached by the service worker, so
 * this still works offline).
 */
export const TABS: readonly TabDef[] = [
  { id: 'metronome', label: 'Metronome', icon: MetronomeIcon, component: Metronome },
  { id: 'tuner', label: 'Tuner', icon: TunerIcon, component: lazyTab(() => import('./Tuner/Tuner').then((m) => m.Tuner)) },
  {
    id: 'analyzer',
    label: 'Analyzer',
    icon: AnalyzerIcon,
    component: lazyTab(() => import('./Analyzer/Analyzer').then((m) => m.Analyzer)),
  },
  { id: 'tone', label: 'Tone generator', parent: 'analyzer', component: lazyTab(() => import('./Tone/Tone').then((m) => m.Tone)) },
];

export const DEFAULT_TAB: TabId = 'metronome';

export function isTabId(value: string): value is TabId {
  return TABS.some((t) => t.id === value);
}

/** Move to another tab or page, keeping the URL hash in step (no history entry). */
export function navigate(id: TabId) {
  history.replaceState(null, '', `#${id}`);
  dispatchEvent(new HashChangeEvent('hashchange'));
}
