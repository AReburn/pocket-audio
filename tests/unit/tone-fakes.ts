/** Minimal Web Audio fakes for the Tone engine tests: record connections and automation. */

export class FakeParam {
  events: { kind: 'target' | 'set' | 'exp'; value: number; time: number; timeConstant?: number }[] = [];
  cancelledFrom: number[] = [];
  constructor(public value: number) {}
  setTargetAtTime(value: number, time: number, timeConstant: number) {
    this.events.push({ kind: 'target', value, time, timeConstant });
    return this;
  }
  setValueAtTime(value: number, time: number) {
    this.events.push({ kind: 'set', value, time });
    return this;
  }
  exponentialRampToValueAtTime(value: number, time: number) {
    this.events.push({ kind: 'exp', value, time });
    return this;
  }
  cancelScheduledValues(time: number) {
    this.cancelledFrom.push(time);
    this.events = this.events.filter((e) => e.time < time);
    return this;
  }
  /** Where the param ends up once all automation settles. */
  get settled(): number {
    return this.events.at(-1)?.value ?? this.value;
  }
}

export class FakeNode {
  outputs: FakeNode[] = [];
  disconnected = false;
  constructor(public readonly name: string) {}
  connect<T extends FakeNode>(node: T): T {
    this.outputs.push(node);
    return node;
  }
  disconnect() {
    this.disconnected = true;
    this.outputs = [];
  }
}

export class FakeGain extends FakeNode {
  gain = new FakeParam(1);
  constructor() {
    super('gain');
  }
}

export class FakeOscillator extends FakeNode {
  type: OscillatorType = 'sine';
  frequency = new FakeParam(440);
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  onended: (() => void) | null = null;
  constructor() {
    super('oscillator');
  }
  start(t: number) {
    this.startedAt = t;
  }
  stop(t: number) {
    this.stoppedAt = t;
  }
  /** Simulate the browser reaching the stop time. */
  end() {
    this.onended?.();
  }
}

export class FakeBufferSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  onended: (() => void) | null = null;
  constructor() {
    super('bufferSource');
  }
  start(t: number) {
    this.startedAt = t;
  }
  stop(t: number) {
    this.stoppedAt = t;
  }
  end() {
    this.onended?.();
  }
}

export class FakeBuffer {
  readonly data: Float32Array;
  constructor(
    length: number,
    public readonly sampleRate: number,
  ) {
    this.data = new Float32Array(length);
  }
  getChannelData() {
    return this.data;
  }
}

export class FakeFilter extends FakeNode {
  type: BiquadFilterType = 'lowpass';
  frequency = new FakeParam(350);
  Q = new FakeParam(1);
  constructor() {
    super('filter');
  }
}

export class FakeContext {
  currentTime = 0;
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  filters: FakeFilter[] = [];
  bufferSources: FakeBufferSource[] = [];
  buffers: FakeBuffer[] = [];
  sampleRate = 8000;
  destination = new FakeNode('destination');
  createGain() {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createOscillator() {
    const o = new FakeOscillator();
    this.oscillators.push(o);
    return o;
  }
  createBufferSource() {
    const n = new FakeBufferSource();
    this.bufferSources.push(n);
    return n;
  }
  createBuffer(_channels: number, length: number, sampleRate: number) {
    const b = new FakeBuffer(length, sampleRate);
    this.buffers.push(b);
    return b;
  }
  createBiquadFilter() {
    const f = new FakeFilter();
    this.filters.push(f);
    return f;
  }
  /** Cast for APIs typed against the real Web Audio interfaces. */
  get asContext(): BaseAudioContext {
    return this as unknown as BaseAudioContext;
  }
  get asDestination(): AudioNode {
    return this.destination as unknown as AudioNode;
  }
}

/** Follow connections from `node` and report whether they reach `target`. */
export function reaches(node: FakeNode, target: FakeNode): boolean {
  if (node === target) return true;
  return node.outputs.some((n) => reaches(n, target));
}
