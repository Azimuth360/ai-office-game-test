// The voice pool: 24 one-shot voices with priority stealing, 4 looping fuse voices, and click-free release.
// Imports nothing. Times are seconds on the context's clock, gains are linear, pan is -1 to 1.
//
// Each voice is a small graph:  your sounds -> input (level) -> out (release only) -> panner -> output bus
// `out` has exactly one job, the final fade. So a voice can be cut at any point of its envelope without reading
// a parameter's current value, which browsers report differently.

export const MAX_VOICES = 24;
export const MAX_FUSES = 4;

/** Lower is more important. Spec 09 section 0.3. */
export const PRIORITY = Object.freeze({ critical: 0, high: 1, medium: 2, low: 3, micro: 4 });

/** Exponential ramps cannot reach 0, so silence is this gain (-80 dB). */
export const SILENCE = 1e-4;

/** Everything is scheduled this far ahead, so the audio thread never starts in the middle of an attack. */
export const LEAD_S = 0.008;

/** Length of the fade when a voice is stolen or released early, and when a fuse stops. */
export const FADE_S = 0.006;
export const FUSE_FADE_S = 0.012;

const NOISE_S = 2;
const GOLDEN = 0.6180339887;

/**
 * @typedef {object} Voice   returned by play() and handed to every build function
 * @property {number} id
 * @property {number} priority
 * @property {number} at          when it starts
 * @property {number} until       when it ends; Infinity for a fuse
 * @property {BaseAudioContext|null} ctx
 * @property {AudioNode|null} input   connect sounds here
 *
 * @typedef {object} PlaySpec
 * @property {number} priority    0 to 4, see PRIORITY
 * @property {number} seconds     whole length, counted from the start; every sound inside must fit
 * @property {number} [gain]      0 or more, default 1: the distance gain goes here
 * @property {number} [pan]
 * @property {number} [delay]     seconds to wait before it starts
 * @property {AudioNode} [output] a bus other than the pool's own, such as the UI bus
 * @property {(voice: Voice) => void} build   not called without a context
 *
 * @typedef {object} FuseSpec
 * @property {number} id          bomb id
 * @property {number} ticks       fuse ticks left; the four shortest are heard
 * @property {number} size        0 Mini, 1 to 3 for tiers. A change restarts the sound
 * @property {number} distance    metres to the listener, the last tie-break
 * @property {number} gain
 * @property {number} pan
 */

/** @returns {number} `value`, or throws TypeError when it is not a finite number of at least `min` */
function number(value, name, min = -Infinity) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    throw new TypeError(`audio: ${name} must be a finite number${min > -Infinity ? ` of at least ${min}` : ''}, got ${value}`);
  }
  return value;
}

const clampPan = (pan) => Math.max(-1, Math.min(1, pan));

/** White noise that is the same on every run. */
function noiseBuffer(ctx) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * NOISE_S), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x2f6e2b1;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed / 2147483648 - 1;
  }
  return buffer;
}

/** Bombs to sizzle: shortest fuse, then bigger, then already sounding (so ties do not flicker), then nearer. */
function pickFuses(wanted, playing) {
  return [...wanted].sort((a, b) => a.ticks - b.ticks || b.size - a.size
    || playing.has(b.id) - playing.has(a.id) || a.distance - b.distance || a.id - b.id).slice(0, MAX_FUSES);
}

/**
 * Creates the pool. With a context it makes sound. Without one it needs `now` and only counts, by the same rules.
 *
 * @param {{ ctx?: BaseAudioContext|null, output?: AudioNode|null, now?: () => number }} options
 *   output: the SFX bus. now: seconds, used only when ctx is null
 */
export function createVoices({ ctx = null, output = null, now } = {}) {
  if (ctx ? !output : typeof now !== 'function') {
    throw new TypeError('audio: createVoices needs { ctx, output } or { now }');
  }
  const clock = ctx ? () => ctx.currentTime : now;
  const shared = { noise: ctx ? noiseBuffer(ctx) : null, turn: 0 };
  /** @type {Set<any>} */
  const active = new Set();
  /** @type {Map<number, any>} */
  const fuses = new Map();
  /** @type {Set<any>} voices in their last few milliseconds; they no longer count */
  const fading = new Set();
  let nextId = 1;
  let disposed = false;

  // While a context is suspended its clock stands still. Sounds started then would all burst out on resume.
  const canStart = () => !disposed && (!ctx || ctx.state === 'running' || typeof ctx.startRendering === 'function');

  /** Cuts a voice off at once. Only for voices that are silent, finished or not started yet. */
  function discard(voice) {
    const t = clock();
    for (const { source, until } of voice.sources) if (until > t) source.stop();
    for (const node of voice.nodes) node.disconnect();
    voice.sources.length = 0;
    voice.nodes.length = 0;
  }

  /** Frees voices that have ended. */
  function update() {
    const t = clock();
    for (const voice of active) if (voice.until <= t) { active.delete(voice); discard(voice); }
    for (const voice of fading) if (voice.until <= t) { fading.delete(voice); discard(voice); }
  }

  function open(priority, at, until, gain, pan, bus, build) {
    const voice = {
      id: nextId++, priority, at, until, ctx, input: null, out: null, panner: null, size: 0, gain, pan, update: null,
      nodes: [], sources: [], shared,
    };
    if (!ctx) return voice;
    try {
      voice.input = track(voice, ctx.createGain());
      voice.out = track(voice, ctx.createGain());
      voice.panner = track(voice, ctx.createStereoPanner());
      voice.input.gain.value = gain;
      voice.panner.pan.value = clampPan(pan);
      voice.input.connect(voice.out);
      voice.out.connect(voice.panner);
      voice.panner.connect(bus);
      voice.update = build(voice) ?? null;
    } catch (error) {
      discard(voice);
      throw error;
    }
    return voice;
  }

  /** Fades a voice out. The caller has already taken it out of `active` or `fuses`. */
  function fade(voice, seconds) {
    const from = clock() + LEAD_S;
    if (!ctx || voice.at >= from) { discard(voice); return; }
    const end = from + seconds;
    if (voice.until > end) {
      voice.out.gain.setValueAtTime(1, from);
      voice.out.gain.exponentialRampToValueAtTime(SILENCE, end);
      for (const item of voice.sources) if (item.until > end) { item.source.stop(end); item.until = end; }
      voice.until = end;
    }
    fading.add(voice);
  }

  /**
   * Starts a one-shot voice, stealing a less important or older one when all 24 are busy.
   * @param {PlaySpec} spec
   * @returns {Voice|null} null when it lost to more important voices, or the context is not running
   */
  function play({ priority, seconds, gain = 1, pan = 0, delay = 0, output: bus = output, build }) {
    if (!Number.isInteger(priority) || priority < 0 || priority > PRIORITY.micro) {
      throw new TypeError(`audio: priority must be 0 to ${PRIORITY.micro}, got ${priority}`);
    }
    if (number(seconds, 'seconds', 0) === 0) throw new TypeError('audio: seconds must be above 0');
    number(gain, 'gain', 0);
    number(pan, 'pan');
    number(delay, 'delay', 0);
    if (!canStart()) return null;
    update();
    const at = clock() + LEAD_S + delay;
    if (active.size >= MAX_VOICES) {
      let victim = null;
      for (const voice of active) {
        if (!victim || voice.priority > victim.priority
          || (voice.priority === victim.priority && voice.at < victim.at)) victim = voice;
      }
      // Equals do not replace each other within one tick: that would build hundreds of voices nobody hears.
      if (priority > victim.priority
        || (priority === victim.priority && priority !== PRIORITY.critical && victim.at >= at)) return null;
      active.delete(victim);
      fade(victim, FADE_S);
    }
    const voice = open(priority, at, at + seconds, gain, pan, bus, build);
    active.add(voice);
    return voice;
  }

  /** Fades one voice out early. Safe with null, or with a voice that has already ended or was stolen. */
  function release(voice) {
    if (active.delete(voice)) fade(voice, FADE_S);
  }

  /**
   * Makes the sizzling bombs match `wanted`. Call it once a frame with every bomb whose fuse is burning.
   * A bomb that is missing from the list falls silent at once, so [] stops them all.
   * @param {FuseSpec[]} wanted
   * @param {(voice: Voice, fuse: FuseSpec) => (((fuse: FuseSpec, when: number) => void)|void)} build
   *   starts the loop. The function it returns runs every frame, to follow the burning fuse
   */
  function setFuses(wanted, build) {
    if (disposed) return;
    update();
    for (const fuse of wanted) {
      number(fuse.ticks, 'fuse ticks');
      number(fuse.gain, 'fuse gain', 0);
      number(fuse.pan, 'fuse pan');
    }
    const chosen = pickFuses(wanted, fuses);
    for (const [id, voice] of fuses) {
      if (chosen.some((fuse) => fuse.id === id && fuse.size === voice.size)) continue;
      fuses.delete(id);
      fade(voice, FUSE_FADE_S);
    }
    if (!canStart()) return;
    const when = clock() + LEAD_S;
    for (const fuse of chosen) {
      let voice = fuses.get(fuse.id);
      if (!voice) {
        voice = open(PRIORITY.medium, when, Infinity, fuse.gain, fuse.pan, output, (v) => build(v, fuse));
        voice.size = fuse.size;
        fuses.set(fuse.id, voice);
      } else if (ctx) {
        if (voice.gain !== fuse.gain) glide(voice.input.gain, fuse.gain, when);
        if (voice.pan !== fuse.pan) glide(voice.panner.pan, clampPan(fuse.pan), when);
        voice.gain = fuse.gain;
        voice.pan = fuse.pan;
      }
      voice.update?.(fuse, when);
    }
  }

  /** Fades everything out, for a new round or arena. The pool stays usable. */
  function reset() {
    for (const voice of active) fade(voice, FADE_S);
    for (const voice of fuses.values()) fade(voice, FUSE_FADE_S);
    active.clear();
    fuses.clear();
  }

  /** Stops everything now. Later calls do nothing. Does not close the context. */
  function dispose() {
    for (const voice of [...active, ...fuses.values(), ...fading]) discard(voice);
    active.clear();
    fuses.clear();
    fading.clear();
    disposed = true;
  }

  /** @returns {{ voices: number, fuseVoices: number }} what can be heard now, never above 24 and 4 */
  function stats() {
    update();
    return { voices: active.size, fuseVoices: fuses.size };
  }

  return { play, release, setFuses, update, reset, stats, dispose };
}

// ---- Building blocks for recipes. All of them clean up with their voice. ----

/** Registers a node, so that it is disconnected when the voice ends. Every node a recipe creates needs this. */
export function track(voice, node) {
  voice.nodes.push(node);
  return node;
}

/** Starts and registers a source node: an oscillator, a buffer source or an LFO. Times are absolute. */
export function run(voice, source, at = voice.at, until = voice.until, offset = null) {
  number(at, 'start time', voice.at);
  if (!(until > at) || until > voice.until + 1e-6) {
    throw new RangeError(`audio: a sound must end after it starts and within its voice (${at} to ${until}, voice ends ${voice.until})`);
  }
  track(voice, source);
  if (offset === null) source.start(at);
  else source.start(at, offset);
  voice.sources.push({ source, until });
  if (until < Infinity) source.stop(until);
  return source;
}

/** Starts endless white noise. Every call begins at another place, so repeated sounds do not add up in phase. */
export function noiseSource(voice, at, until) {
  const source = voice.ctx.createBufferSource();
  source.buffer = voice.shared.noise;
  source.loop = true;
  voice.shared.turn = (voice.shared.turn + GOLDEN) % 1;
  return run(voice, source, at, until, voice.shared.turn * NOISE_S);
}

/** Attack, then exponential decay to silence. */
export function envelope(param, at, seconds, gain, attack) {
  const peak = Math.max(SILENCE, number(gain, 'gain', 0));
  number(seconds, 'seconds', 0);
  param.value = SILENCE;
  param.setValueAtTime(SILENCE, at);
  param.linearRampToValueAtTime(peak, at + Math.min(number(attack, 'attack', 0), seconds / 2));
  param.exponentialRampToValueAtTime(SILENCE, at + seconds);
}

/** Exponential sweep of a frequency in Hz. */
export function sweep(param, at, seconds, from, to) {
  number(from, 'frequency', 1);
  number(to, 'frequency', 1);
  param.value = from;
  param.setValueAtTime(from, at);
  if (to !== from) param.exponentialRampToValueAtTime(to, at + seconds);
}

/** Moves a parameter smoothly to `value`, for sounds that are already playing. */
export function glide(param, value, when, seconds = 0.02) {
  param.setTargetAtTime(number(value, 'value'), when, seconds);
}

const restOf = (voice, delay) => voice.until - voice.at - delay;

/**
 * One oscillator with a pitch sweep and a decay.
 * @param {Voice} voice
 * @param {{ type?: string, from: number, to?: number, delay?: number, seconds?: number, gain: number,
 *   attack?: number, through?: AudioNode[] }} sound   through: nodes between the oscillator and its envelope
 * @returns {OscillatorNode}
 */
export function tone(voice, {
  type = 'sine', from, to = from, delay = 0, seconds = restOf(voice, delay), gain, attack = 0.002, through = [],
}) {
  const at = voice.at + delay;
  const osc = voice.ctx.createOscillator();
  osc.type = type;
  sweep(osc.frequency, at, seconds, from, to);
  return shape(voice, run(voice, osc, at, at + seconds), through, at, seconds, gain, attack);
}

/**
 * One burst of filtered noise.
 * @param {Voice} voice
 * @param {{ filter?: string, from: number, to?: number, q?: number, delay?: number, seconds?: number, gain: number,
 *   attack?: number }} sound   from and to: the filter's frequency
 * @returns {AudioBufferSourceNode}
 */
export function noise(voice, {
  filter = 'bandpass', from, to = from, q = 1, delay = 0, seconds = restOf(voice, delay), gain, attack = 0.001,
}) {
  const at = voice.at + delay;
  const biquad = voice.ctx.createBiquadFilter();
  biquad.type = filter;
  biquad.Q.value = number(q, 'q');
  sweep(biquad.frequency, at, seconds, from, to);
  return shape(voice, noiseSource(voice, at, at + seconds), [biquad], at, seconds, gain, attack);
}

/** source -> through... -> decay -> voice.input */
function shape(voice, source, through, at, seconds, gain, attack) {
  const decay = voice.ctx.createGain();
  envelope(decay.gain, at, seconds, gain, attack);
  let last = source;
  for (const node of [...through, decay]) {
    last.connect(track(voice, node));
    last = node;
  }
  last.connect(voice.input);
  return source;
}
