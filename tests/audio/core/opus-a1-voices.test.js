import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FADE_S, FUSE_FADE_S, LEAD_S, MAX_FUSES, MAX_VOICES, PRIORITY, SILENCE,
  createVoices, glide, noise, noiseSource, run, tone, track,
} from '../../../src/audio/voices.js';
import { FakeContext } from '../helpers/fake-context.js';

const FRAME = 1 / 60;
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-9, `${message ?? 'values differ'}: ${a} and ${b}`);

function setup(state) {
  const ctx = new FakeContext(state);
  const bus = ctx.createGain();
  bus.connect(ctx.destination);
  return { ctx, bus, voices: createVoices({ ctx, output: bus }), idle: ctx.nodes.size };
}

const beep = (voice) => { tone(voice, { from: 440, to: 220, gain: 0.5 }); };
const spec = (priority, over = {}) => ({ priority, seconds: 0.5, build: beep, ...over });
const outOf = (voice) => voice.out.gain;

const fuse = (id, ticks, over = {}) => ({ id, ticks, size: 1, distance: 5, gain: 0.2, pan: 0, ...over });
const sizzle = (voice) => {
  const filter = track(voice, voice.ctx.createBiquadFilter());
  noiseSource(voice).connect(filter);
  filter.connect(voice.input);
  return (item, when) => glide(filter.frequency, 5000 - item.ticks, when);
};

test('a voice starts ahead of the clock, reaches the bus and leaves no nodes behind', () => {
  const { ctx, bus, voices, idle } = setup();
  const voice = voices.play(spec(2, { gain: 0.4, pan: -0.5 }));
  near(voice.at, LEAD_S);
  near(voice.until, LEAD_S + 0.5);
  assert.equal(voice.input.gain.value, 0.4);
  assert.equal(voice.panner.pan.value, -0.5);
  assert.ok(voice.input.outputs.has(voice.out) && voice.out.outputs.has(voice.panner) && voice.panner.outputs.has(bus));
  assert.deepEqual(voices.stats(), { voices: 1, fuseVoices: 0 });
  assert.equal(ctx.sounding(0.3).length, 1);
  ctx.advance(0.6);
  assert.deepEqual(voices.stats(), { voices: 0, fuseVoices: 0 });
  assert.equal(ctx.nodes.size, idle);
  assert.equal(ctx.sounding(0.3).length, 0);
});

test('delay and another output bus are respected', () => {
  const { ctx, voices } = setup();
  const ui = ctx.createGain();
  const voice = voices.play(spec(0, { delay: 0.25, output: ui }));
  near(voice.at, LEAD_S + 0.25);
  assert.ok(voice.panner.outputs.has(ui));
});

test('a full pool steals the least important voice, and the oldest among equals', () => {
  const { ctx, voices } = setup();
  const started = [];
  for (let i = 0; i < MAX_VOICES; i++) {
    started.push(voices.play(spec(i === 5 || i === 9 ? 3 : 2)));
    ctx.advance(0.001);
  }
  ctx.advance(0.02);
  voices.play(spec(1));
  assert.notEqual(outOf(started[5]).events.length, 0, 'the oldest low-priority voice goes first');
  assert.equal(outOf(started[9]).events.length, 0);
  voices.play(spec(1));
  assert.notEqual(outOf(started[9]).events.length, 0, 'then the other low-priority voice');
  assert.equal(outOf(started[0]).events.length, 0);
  voices.play(spec(2));
  assert.notEqual(outOf(started[0]).events.length, 0, 'then the oldest equal');
  assert.equal(voices.play(spec(3)), null, 'a less important sound is dropped');
  assert.equal(voices.stats().voices, MAX_VOICES);
});

test('a stolen voice fades from full level to silence before it stops, and only then lets go of its nodes', () => {
  const { ctx, voices, idle } = setup();
  const old = voices.play(spec(4, { seconds: 2 }));
  ctx.advance(0.1);
  for (let i = 1; i < MAX_VOICES; i++) voices.play(spec(1, { seconds: 2 }));
  const cut = 0.1 + LEAD_S;
  voices.play(spec(1, { seconds: 2 }));
  const gain = outOf(old);
  near(gain.at(cut), 1);
  assert.ok(gain.at(cut + FADE_S / 2) < 0.1 && gain.at(cut + FADE_S / 2) > SILENCE);
  near(gain.at(cut + FADE_S), SILENCE);
  const [source] = old.sources;
  near(source.source.stopTime, cut + FADE_S, 'the source stops when the fade ends');
  assert.equal(voices.stats().voices, MAX_VOICES, 'a fading voice no longer counts');
  assert.ok(ctx.nodes.has(old.out));
  ctx.advance(LEAD_S + FADE_S + 0.001);
  voices.update();
  assert.ok(!ctx.nodes.has(old.out));
  ctx.advance(3);
  voices.update();
  assert.equal(ctx.nodes.size, idle);
});

test('releasing never lengthens a sound that was about to end', () => {
  const { ctx, voices } = setup();
  const voice = voices.play({ priority: 2, seconds: 1, build: (v) => {
    tone(v, { from: 300, gain: 0.5, seconds: 0.1 });
    tone(v, { from: 600, gain: 0.5 });
  } });
  const [short, long] = voice.sources.map((s) => s.source);
  ctx.advance(0.05);
  voices.release(voice);
  near(long.stopTime, 0.05 + LEAD_S + FADE_S);
  near(short.stopTime, 0.05 + LEAD_S + FADE_S);
  const other = voices.play({ priority: 2, seconds: 1, build: (v) => {
    tone(v, { from: 300, gain: 0.5, seconds: 0.1 });
    tone(v, { from: 600, gain: 0.5 });
  } });
  ctx.advance(0.1);
  voices.release(other);
  near(other.sources[0].source.stopTime, other.at + 0.1, 'it ends in the middle of the fade, as planned');
  const late = voices.play(spec(2));
  ctx.advance(0.5);
  const [{ source }] = late.sources;
  const planned = source.stopTime;
  voices.release(late);
  near(source.stopTime, planned);
});

test('500 mixed events in one tick stay within 24 voices, and the critical ones survive', () => {
  const { ctx, voices, idle } = setup();
  const critical = [];
  for (let i = 0; i < 500; i++) {
    const priority = i % 50 === 0 ? PRIORITY.critical : 1 + (i % 4);
    const voice = voices.play(spec(priority, { seconds: 0.2 + (i % 7) * 0.05 }));
    if (priority === PRIORITY.critical) critical.push(voice);
    assert.ok(voices.stats().voices <= MAX_VOICES);
  }
  assert.equal(critical.length, 10);
  for (const voice of critical) assert.ok(voice && voice.sources.length === 1, 'still playing');
  assert.ok(ctx.sounding(LEAD_S + 0.001).length <= MAX_VOICES, 'voices replaced within the tick are never heard');
  ctx.advance(1);
  voices.update();
  assert.equal(ctx.nodes.size, idle);
});

test('equal sounds in one tick keep the first 24 instead of building hundreds', () => {
  const { ctx, voices } = setup();
  const before = ctx.created;
  for (let i = 0; i < 500; i++) voices.play(spec(1));
  const perVoice = 5;
  assert.equal(ctx.created - before, MAX_VOICES * perVoice);
  for (let i = 0; i < 30; i++) assert.ok(voices.play(spec(PRIORITY.critical)), 'critical sounds are never dropped');
});

test('the four shortest fuses are heard, then the bigger bomb, then the nearer one', () => {
  const { voices } = setup();
  const heard = (list) => {
    const ids = [];
    voices.reset();
    voices.setFuses(list, (voice, item) => { ids.push(item.id); });
    return ids.sort((a, b) => a - b);
  };
  assert.deepEqual(heard([fuse(1, 90), fuse(2, 10), fuse(3, 80), fuse(4, 20), fuse(5, 30), fuse(6, 40)]), [2, 4, 5, 6]);
  assert.deepEqual(heard([1, 2, 3, 4, 5, 6].map((id) => fuse(id, 50, { size: id < 3 ? 3 : 1, distance: 10 - id }))), [1, 2, 5, 6]);
  assert.equal(voices.stats().fuseVoices, MAX_FUSES);
});

test('tied fuses do not swap voices when distances change', () => {
  const { ctx, voices } = setup();
  let built = 0;
  const build = (voice) => { built += 1; return sizzle(voice); };
  for (let i = 0; i < 60; i++) {
    voices.setFuses([1, 2, 3, 4, 5, 6].map((id) => fuse(id, 100 - i, { distance: (id * 7 + i * 3) % 11 })), build);
    ctx.advance(FRAME);
  }
  assert.equal(built, MAX_FUSES);
});

test('a fuse follows its bomb, and stops with a short fade when the bomb is gone', () => {
  const { ctx, voices, idle } = setup();
  let voice;
  const build = (v, item) => { voice = v; return sizzle(v, item); };
  voices.setFuses([fuse(7, 60)], build);
  const first = voice;
  assert.deepEqual(voices.stats(), { voices: 0, fuseVoices: 1 });
  ctx.advance(FRAME);
  voices.setFuses([fuse(7, 59, { gain: 0.1, pan: 0.5 })], build);
  assert.equal(voice, first, 'the same voice carries on');
  ctx.advance(0.5);
  assert.ok(Math.abs(first.input.gain.value - 0.1) < 1e-3);
  assert.ok(Math.abs(first.panner.pan.value - 0.5) < 1e-3);
  const [filter] = first.sources[0].source.outputs;
  assert.ok(Math.abs(filter.frequency.value - (5000 - 59)) < 0.1, 'the recipe follows the burning fuse');
  assert.equal(first.sources[0].source.stopTime, Infinity);
  const gone = ctx.currentTime + LEAD_S;
  voices.setFuses([], build);
  assert.equal(voices.stats().fuseVoices, 0);
  near(first.sources[0].source.stopTime, gone + FUSE_FADE_S);
  near(outOf(first).at(gone + FUSE_FADE_S), SILENCE);
  ctx.advance(0.1);
  voices.update();
  assert.equal(ctx.nodes.size, idle);
});

test('a bomb that changes size gets a new sizzle', () => {
  const { voices } = setup();
  const sizes = [];
  const build = (voice, item) => { sizes.push(item.size); };
  for (const size of [1, 1, 2, 2, 3]) voices.setFuses([fuse(1, 100, { size })], build);
  assert.deepEqual(sizes, [1, 2, 3]);
  assert.equal(voices.stats().fuseVoices, 1);
});

test('nothing starts while the context is suspended, so nothing bursts out on resume', async () => {
  const { ctx, voices, idle } = setup('suspended');
  for (let i = 0; i < 100; i++) assert.equal(voices.play(spec(0)), null);
  voices.setFuses([fuse(1, 100)], sizzle);
  assert.deepEqual(voices.stats(), { voices: 0, fuseVoices: 0 });
  assert.equal(ctx.nodes.size, idle);
  await ctx.resume();
  assert.ok(voices.play(spec(0)));
  voices.setFuses([fuse(1, 100)], sizzle);
  assert.deepEqual(voices.stats(), { voices: 1, fuseVoices: 1 });
});

test('reset silences everything and the pool stays usable; dispose is final and safe twice', () => {
  const { ctx, voices, idle } = setup();
  const fill = () => {
    for (let i = 0; i < 10; i++) voices.play(spec(1));
    voices.setFuses([fuse(1, 50), fuse(2, 50)], sizzle);
  };
  fill();
  ctx.advance(0.1);
  voices.reset();
  assert.deepEqual(voices.stats(), { voices: 0, fuseVoices: 0 });
  assert.equal(ctx.sounding(0.1 + LEAD_S + FUSE_FADE_S).length, 0);
  ctx.advance(0.1);
  fill();
  assert.deepEqual(voices.stats(), { voices: 10, fuseVoices: 2 });
  ctx.advance(0.05);
  const playing = ctx.sounding();
  assert.equal(playing.length, 12);
  voices.dispose();
  voices.dispose();
  assert.ok(playing.every((source) => source.stopTime <= ctx.currentTime));
  assert.equal(ctx.nodes.size, idle);
  assert.equal(voices.play(spec(0)), null);
  voices.setFuses([fuse(1, 50)], sizzle);
  voices.reset();
  assert.deepEqual(voices.stats(), { voices: 0, fuseVoices: 0 });
});

test('releasing null, an ended voice or a stolen voice does nothing', () => {
  const { ctx, voices } = setup();
  voices.release(null);
  const voice = voices.play(spec(1));
  ctx.advance(1);
  voices.update();
  voices.release(voice);
  assert.equal(voices.stats().voices, 0);
});

test('bad numbers throw before anything is built, and a failing recipe leaves nothing behind', () => {
  const { ctx, voices, idle } = setup();
  for (const bad of [{ priority: 5 }, { priority: 1.5 }, { seconds: 0 }, { seconds: NaN }, { seconds: Infinity },
    { gain: -1 }, { gain: NaN }, { pan: NaN }, { delay: -1 }]) {
    assert.throws(() => voices.play({ ...spec(1), ...bad }), TypeError, JSON.stringify(bad));
  }
  assert.throws(() => voices.setFuses([fuse(1, 10, { gain: NaN })], sizzle), TypeError);
  assert.throws(() => voices.play(spec(1, { build: (v) => { beep(v); throw new Error('recipe'); } })), /recipe/);
  assert.throws(() => voices.play(spec(1, { build: (v) => tone(v, { from: 0, gain: 1 }) })), TypeError);
  assert.throws(() => voices.play(spec(1, { build: (v) => tone(v, { from: 100, gain: NaN }) })), TypeError);
  assert.throws(() => voices.play(spec(1, { build: (v) => tone(v, { from: 100, gain: 1, seconds: 0.6 }) })), RangeError);
  assert.throws(() => voices.play(spec(1, { build: (v) => noise(v, { from: 100, gain: 1, delay: 0.5 }) })), RangeError);
  assert.throws(() => voices.play(spec(1, { build: (v) => run(v, v.ctx.createOscillator(), v.at - 0.1) })), TypeError);
  assert.deepEqual(voices.stats(), { voices: 0, fuseVoices: 0 });
  assert.equal(ctx.sounding(0.1).length, 0);
  // Nodes a failed recipe created but never registered are unconnected, so only registered ones must be gone.
  assert.ok([...ctx.nodes].every((n) => n.outputs.size === 0 || n.outputs.has(ctx.destination)));
  assert.ok(ctx.nodes.size - idle <= 6);
  assert.throws(() => createVoices({}), TypeError);
  assert.throws(() => createVoices({ ctx }), TypeError);
});

test('every sound begins and ends in silence, and repeated noise starts at different places', () => {
  const { ctx, voices } = setup();
  const offsets = new Set();
  for (let i = 0; i < 8; i++) {
    const voice = voices.play(spec(2, { build: (v) => { noise(v, { from: 2000, to: 300, gain: 0.7, attack: 0.002 }); } }));
    const { source } = voice.sources[0];
    offsets.add(source.offset);
    const [filter] = source.outputs;
    const [decay] = filter.outputs;
    near(filter.frequency.at(voice.at), 2000);
    near(filter.frequency.at(voice.until), 300);
    near(decay.gain.at(voice.at), SILENCE);
    near(decay.gain.at(voice.at + 0.002), 0.7);
    near(decay.gain.at(voice.until), SILENCE);
    assert.ok(source.loop && source.offset < source.buffer.duration);
  }
  assert.equal(offsets.size, 8);
  assert.ok(ctx.sounding(0.1).length === 8);
});

test('without a context the pool counts by the same rules and never builds', () => {
  let t = 0;
  const silent = createVoices({ now: () => t });
  const { ctx, voices } = setup();
  const never = () => assert.fail('build was called without a context');
  let seed = 7;
  const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  for (let i = 0; i < 1500; i++) {
    const priority = random(5);
    const seconds = 0.05 + random(40) / 50;
    const a = voices.play({ priority, seconds, build: beep });
    const b = silent.play({ priority, seconds, build: never });
    assert.equal(a === null, b === null);
    const list = Array.from({ length: random(8) }, (_, k) => fuse(k, random(100)));
    voices.setFuses(list, sizzle);
    silent.setFuses(list, never);
    assert.deepEqual(silent.stats(), voices.stats());
    if (i % 4 === 0) { ctx.advance(FRAME); t = ctx.currentTime; }
  }
});

test('60 simulated seconds of combat do not leak nodes or sources', () => {
  const { ctx, voices, idle } = setup();
  let seed = 99;
  const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  let bombs = [];
  let peak = 0;
  for (let frame = 0; frame < 3600; frame++) {
    for (let i = random(6); i > 0; i--) voices.play(spec(random(5), { seconds: 0.05 + random(100) / 100 }));
    if (random(12) === 0) bombs.push(fuse(frame, 30 + random(120), { size: random(4) }));
    bombs = bombs.map((b) => ({ ...b, ticks: b.ticks - 1, distance: random(20), gain: random(10) / 40 })).filter((b) => b.ticks > 0);
    voices.setFuses(bombs, sizzle);
    const stats = voices.stats();
    assert.ok(stats.voices <= MAX_VOICES && stats.fuseVoices <= MAX_FUSES);
    peak = Math.max(peak, ctx.nodes.size);
    ctx.advance(FRAME);
  }
  assert.ok(peak < idle + 260, `at most 28 voices and a few fading ones, saw ${peak} nodes`);
  voices.setFuses([], sizzle);
  ctx.advance(2);
  assert.deepEqual(voices.stats(), { voices: 0, fuseVoices: 0 });
  assert.equal(ctx.nodes.size, idle);
});
