import type { ComponentType } from 'preact';
import { Metronome } from './Metronome/Metronome';
import { Tuner } from './Tuner/Tuner';
import { Tone } from './Tone/Tone';
import { Analyzer } from './Analyzer/Analyzer';
import { MetronomeIcon, TunerIcon, ToneIcon, AnalyzerIcon } from '../ui/icons';

export type TabId = 'metronome' | 'tuner' | 'tone' | 'analyzer';

export interface TabDef {
  id: TabId;
  label: string;
  icon: ComponentType;
  component: ComponentType;
}

export const TABS: readonly TabDef[] = [
  { id: 'metronome', label: 'Metronome', icon: MetronomeIcon, component: Metronome },
  { id: 'tuner', label: 'Tuner', icon: TunerIcon, component: Tuner },
  { id: 'tone', label: 'Tone', icon: ToneIcon, component: Tone },
  { id: 'analyzer', label: 'Analyzer', icon: AnalyzerIcon, component: Analyzer },
];

export const DEFAULT_TAB: TabId = 'metronome';

export function isTabId(value: string): value is TabId {
  return TABS.some((t) => t.id === value);
}
