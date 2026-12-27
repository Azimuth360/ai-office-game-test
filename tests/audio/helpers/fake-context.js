// A strict stand-in for AudioContext. It makes no sound, but it refuses what a browser would refuse, and it counts
// nodes, so leaks and bad numbers show up in plain Node tests.

const finite = (...values) => {
  for (const v of values) if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`non-finite value ${v}`);
};

class FakeParam {
  #base;

  constructor(ctx, value) { this.ctx = ctx; this.#base = value; this.events = []; }

  get value() { return this.at(this.ctx.currentTime); }

  set value(v) { finite(v); this.#base = v; this.#add({ kind: 'set', value: v, time: this.ctx.currentTime }); }

  #add(event) {
    finite(event.value, event.time);
    if (event.time < 0) throw new RangeError('negative time');
    const after = this.events.findIndex((e) => e.time > event.time);
    if (after < 0) this.events.push(event); else this.events.splice(after, 0, event);
    return this;
  }

  setValueAtTime(value, time) { return this.#add({ kind: 'set', value, time }); }

  linearRampToValueAtTime(value, time) { return this.#add({ kind: 'linear', value, time }); }

  exponentialRampToValueAtTime(value, time) {
    if (!(value > 0)) throw new RangeError('exponential ramp to 0 or below');
    return this.#add({ kind: 'exp', value, time });
  }

  setTargetAtTime(value, time, constant) {
    finite(constant);
    if (constant < 0) throw new RangeError('negative time constant');
    return this.#add({ kind: 'target', value, time, constant });
  }

  /** The value at a moment, by the rules of the Web Audio specification. */
  at(time) {
    let value = this.#base;
    let since = 0;
    let target = null;
    const settle = (t) => (target ? target.value + (value - target.value) * Math.exp(-(t - since) / (target.constant || 1e-9)) : value);
    for (const e of this.events) {
      if (e.time > time) {
        if (e.kind !== 'linear' && e.kind !== 'exp') break;
        const p = (time - since) / (e.time - since);
        return e.kind === 'linear' ? value + (e.value - value) * p : value * (e.value / value) ** p;
      }
      if (e.kind === 'target') { value = settle(e.time); target = e; } else { value = e.value; target = null; }
      since = e.time;
    }
    return settle(time);
  }
}

class FakeNode {
  constructor(ctx, kind) { this.ctx = ctx; this.kind = kind; this.outputs = new Set(); ctx.nodes.add(this); }

  connect(node) {
    if (!(node instanceof FakeNode)) throw new TypeError('connect needs a node');
    this.outputs.add(node);
    return node;
  }

  disconnect() { this.outputs.clear(); this.ctx.nodes.delete(this); }
}

class FakeSource extends FakeNode {
  startTime = null;

  stopTime = Infinity;

  start(time = this.ctx.currentTime, offset = 0) {
    finite(time, offset);
    if (this.startTime !== null) throw new Error('InvalidStateError: started twice');
    if (time < 0 || offset < 0) throw new RangeError('negative start');
    this.startTime = time;
    this.offset = offset;
  }

  stop(time = this.ctx.currentTime) {
    finite(time);
    if (this.startTime === null) throw new Error('InvalidStateError: stopped before start');
    if (time < 0) throw new RangeError('negative stop');
    if (this.stopTime > this.ctx.currentTime) this.stopTime = time;
  }
}

/** Create with a state other than 'running' to act like a context before the first key press. */
export class FakeContext {
  currentTime = 0;

  sampleRate = 8000;

  /** Nodes that have been created and not yet disconnected. The destination and buses count too. */
  nodes = new Set();

  created = 0;

  constructor(state = 'running') { this.state = state; this.destination = new FakeNode(this, 'destination'); }

  #make(kind, params = {}, Type = FakeNode) {
    const node = new Type(this, kind);
    for (const [name, value] of Object.entries(params)) node[name] = new FakeParam(this, value);
    this.created += 1;
    return node;
  }

  createGain() { return this.#make('gain', { gain: 1 }); }

  createStereoPanner() { return this.#make('panner', { pan: 0 }); }

  createBiquadFilter() { return this.#make('biquad', { frequency: 350, Q: 1, gain: 0, detune: 0 }); }

  createWaveShaper() { return this.#make('shaper'); }

  createDynamicsCompressor() {
    return this.#make('compressor', { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 });
  }

  createOscillator() { return this.#make('oscillator', { frequency: 440, detune: 0 }, FakeSource); }

  createBufferSource() { return this.#make('noise', { playbackRate: 1, detune: 0 }, FakeSource); }

  createBuffer(channels, length, sampleRate) {
    finite(channels, length, sampleRate);
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { length, sampleRate, duration: length / sampleRate, getChannelData: (i) => data[i] };
  }

  async resume() { this.state = 'running'; }

  async close() { this.state = 'closed'; }

  /** Lets time pass, as it does only in a running context. */
  advance(seconds) { if (this.state === 'running') this.currentTime += seconds; }

  /** Sources that would be heard at a moment: started, not stopped, still connected. */
  sounding(time = this.currentTime) {
    return [...this.nodes].filter((n) => n instanceof FakeSource && n.startTime !== null
      && n.startTime <= time && n.stopTime > time);
  }
}
