/**
 * Look-ahead beat scheduler for the metronome. Implementation tracked in #10.
 *
 * A coarse JS timer wakes up every ~25 ms and schedules any beats that fall
 * within the next ~100 ms on the AudioContext clock, so timing comes from the
 * audio hardware rather than the main thread.
 */
export interface Beat {
  /** AudioContext time (seconds) at which the beat sounds. */
  time: number;
  /** Beat index within the bar, 0-based. */
  index: number;
  /** Subdivision index within the beat, 0-based. */
  sub: number;
}

export interface SchedulerOptions {
  bpm: number;
  beatsPerBar: number;
  subdivisions: number;
  lookaheadMs?: number;
  scheduleAheadSec?: number;
  onBeat: (beat: Beat) => void;
}

export interface Scheduler {
  start(): void;
  stop(): void;
  update(opts: Partial<Omit<SchedulerOptions, 'onBeat'>>): void;
}

export function createScheduler(_ctx: BaseAudioContext, _opts: SchedulerOptions): Scheduler {
  throw new Error('createScheduler not implemented — see #10');
}
