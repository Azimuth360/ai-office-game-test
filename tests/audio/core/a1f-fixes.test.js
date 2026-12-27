import test from 'node:test';
import assert from 'node:assert/strict';

import { BOMB, GRAYBOX_ARENA } from '../../../src/contracts/constants.js';
import { createAudio } from '../../../src/audio/index.js';
import { createInitialState, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { FakeContext } from '../helpers/fake-context.js';

const at = (x = 0, y = 0, z = 0) => ({ x, y, z });

function fixtureState(over = {}) {
  return {
    ...createInitialState({
      seed: 7,
      arena: GRAYBOX_ARENA,
      slots: createSlots(['human', 'human', 'human', 'human']),
      rules: createMatchRules(),
      boss: null,
    }),
    ...over,
  };
}

function makeBomb(id, over = {}) {
  return {
    id, ownerId: 0, tier: 1, variant: 'standard', phase: 'resting',
    pos: at(), vel: at(), fuseTicks: BOMB.fuseTicks, blastRadius: 2.25,
    remote: false, carrierId: null, hops: 0, ...over,
  };
}

function voiceState(over = {}) {
  const state = fixtureState({ bombs: [], ...over });
  state.players.forEach((player) => { player.pos = at(); });
  return state;
}

function within(promise, ms = 100) {
  return Promise.race([
    promise.then(() => true),
    new Promise((resolve) => { setTimeout(() => resolve(false), ms); }),
  ]);
}

test('unlock calls resume synchronously again while suspended and never waits for an earlier open resume', async () => {
  const ctx = new FakeContext('suspended');
  let resumeCalls = 0;
  ctx.resume = () => {
    resumeCalls += 1;
    if (resumeCalls === 1) return new Promise(() => {});
    ctx.state = 'running';
    return Promise.resolve();
  };
  let factoryCalls = 0;
  const audio = createAudio({ contextFactory: () => { factoryCalls += 1; return ctx; } });

  const first = audio.unlock();
  assert.equal(resumeCalls, 1, 'the first unlock calls resume before yielding');
  assert.ok(ctx.nodes.size > 1, 'the first unlock builds the graph without waiting for resume');
  const second = audio.unlock();
  assert.equal(resumeCalls, 2, 'the second unlock calls resume again');
  assert.equal(await within(second), true, 'the second unlock does not wait for the first resume');
  assert.equal(factoryCalls, 1, 'the factory runs once for the context');

  const state = voiceState();
  audio.handleEvents([{ type: 'footstep', tick: 1, playerId: 0, pos: at() }], state);
  assert.ok(audio.getStats().voices >= 1, 'a footstep plays after the resumed unlock');
  ctx.advance(1);
  audio.update();

  for (const nextState of ['suspended', 'interrupted']) {
    ctx.state = nextState;
    const before = resumeCalls;
    assert.equal(await within(audio.unlock()), true, `unlock settles from ${nextState}`);
    assert.equal(resumeCalls, before + 1, `unlock resumes a ${nextState} context`);
    audio.handleEvents([{ type: 'footstep', tick: 2, playerId: 0, pos: at() }], state);
    assert.ok(audio.getStats().voices >= 1, `a footstep plays after ${nextState} resumes`);
    ctx.advance(1);
    audio.update();
  }

  ctx.state = 'running';
  const calls = resumeCalls;
  await audio.unlock();
  assert.equal(resumeCalls, calls, 'a running context gets no extra resume');
  audio.dispose();
  void first;
});

test('dispose while contextFactory is pending closes the context and builds no graph', async () => {
  const ctx = new FakeContext();
  const idle = ctx.nodes.size;
  let closes = 0;
  const close = ctx.close.bind(ctx);
  ctx.close = () => { closes += 1; return close(); };
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let factoryCalls = 0;
  const audio = createAudio({ contextFactory: () => { factoryCalls += 1; return pending; } });

  const unlocking = audio.unlock();
  audio.dispose();
  release(ctx);
  assert.equal(await within(unlocking), true, 'the abandoned unlock settles');
  assert.equal(factoryCalls, 1);
  assert.equal(closes, 1, 'the late context is closed once');
  assert.equal(ctx.state, 'closed');
  assert.equal(ctx.created, 0, 'no graph nodes were built');
  assert.equal(ctx.nodes.size, idle, 'no nodes are left');
  assert.equal(audio.getStats().voices, 0);
});

test('update silences fuses after 0.25 s without handleEvents, and the next call brings them back', async () => {
  const ctx = new FakeContext();
  const audio = createAudio({ contextFactory: () => ctx });
  await audio.unlock();
  const idle = ctx.nodes.size;
  const state = voiceState({ bombs: [makeBomb(1, { pos: at(2, 0, 0), fuseTicks: 120 })] });

  audio.handleEvents([], state);
  assert.equal(audio.getStats().fuseVoices, 1, 'the burning bomb starts a fuse voice');
  for (let i = 0; i < 60; i++) {
    ctx.advance(1 / 60);
    audio.update();
  }
  assert.equal(audio.getStats().fuseVoices, 0, 'a second of update-only time silences the fuse');

  // A stale state must not resurrect the fuse from update() alone.
  state.tick += 1;
  state.bombs[0].fuseTicks = 100;
  ctx.advance(0.1);
  audio.update();
  assert.equal(audio.getStats().fuseVoices, 0, 'update does not sync the old state again');

  audio.handleEvents([], state);
  assert.equal(audio.getStats().fuseVoices, 1, 'one handleEvents call brings the fuse back');
  ctx.advance(1);
  audio.update();
  assert.equal(audio.getStats().fuseVoices, 0);

  // Running at 30 updates a second with handleEvents each frame never drops the fuse.
  state.tick += 1;
  state.bombs[0].fuseTicks = 120;
  audio.handleEvents([], state);
  for (let i = 0; i < 45; i++) {
    ctx.advance(1 / 30);
    state.tick += 1;
    audio.handleEvents([], state);
    audio.update();
    assert.equal(audio.getStats().fuseVoices, 1, `frame ${i}`);
  }

  state.bombs = [];
  audio.handleEvents([], state);
  ctx.advance(1);
  audio.update();
  assert.equal(ctx.nodes.size, idle);
  audio.dispose();
});

test('matchEnd and roundEnd phase events stay silent while match_end and round_end play once', async () => {
  const ctx = new FakeContext();
  const audio = createAudio({ contextFactory: () => ctx });
  await audio.unlock();
  const state = voiceState();

  audio.handleEvents([
    { type: 'match_phase', tick: 1, phase: 'matchEnd', round: 1 },
    { type: 'match_end', tick: 1, winnerId: 0, winnerTeam: null },
  ], state);
  assert.equal(audio.getStats().voices, 1, 'match end starts exactly one voice');
  ctx.advance(2);
  audio.update();

  audio.handleEvents([
    { type: 'match_phase', tick: 2, phase: 'roundEnd', round: 1 },
    { type: 'round_end', tick: 2, winnerId: 0, winnerTeam: null, reason: 'lastStanding' },
  ], state);
  assert.equal(audio.getStats().voices, 1, 'round end starts exactly one voice');
  ctx.advance(2);
  audio.update();
  audio.dispose();
});

test('the audio module keeps EVENT_MAP and SILENT_EVENTS without the old second names', async () => {
  const mod = await import('../../../src/audio/index.js');
  for (const name of [
    'EVENT_SOUNDS', 'EVENT_RECIPES', 'EVENT_HANDLERS',
    'SILENT_EVENT_TYPES', 'SILENT_EVENT_LIST', 'SILENT',
  ]) {
    assert.equal(Object.hasOwn(mod, name), false, `${name} should be removed`);
  }
  assert.ok(Object.hasOwn(mod, 'EVENT_MAP'));
  assert.ok(Object.hasOwn(mod, 'SILENT_EVENTS'));
  assert.equal(typeof mod.EVENT_MAP.match_phase, 'function');
  assert.equal(typeof mod.EVENT_MAP.match_end, 'function');
  assert.equal(typeof mod.EVENT_MAP.round_end, 'function');
});

test('a fuse crackles in its last 48 ticks with rising rate and depth, then leaves no nodes', async () => {
  const ctx = new FakeContext();
  const audio = createAudio({ contextFactory: () => ctx });
  await audio.unlock();
  const idle = ctx.nodes.size;
  const state = voiceState({ bombs: [makeBomb(1, { pos: at(2, 0, 0), fuseTicks: 49 })] });

  audio.handleEvents([], state);
  const osc = [...ctx.nodes].find((node) => node.kind === 'oscillator');
  assert.ok(osc, 'the fuse has a crackle oscillator');
  assert.equal(osc.type, 'square');
  const depthGain = [...osc.outputs].find((node) => node.kind === 'gain');
  assert.ok(depthGain, 'the oscillator feeds a small gain');
  const filter = [...ctx.nodes].find((node) => node.kind === 'biquad');
  const crackleGain = [...filter.outputs].find((node) => node.kind === 'gain');
  assert.ok(crackleGain, 'a gain sits between the filter and the voice input');
  assert.equal(depthGain.gain.value, 0, 'depth is 0 at 49 ticks');

  const samples = [];
  for (const ticks of [48, 36, 24, 12, 1]) {
    state.tick += 1;
    state.bombs[0].fuseTicks = ticks;
    audio.handleEvents([], state);
    ctx.advance(0.5);
    samples.push({ ticks, rate: osc.frequency.value, depth: depthGain.gain.value });
  }
  assert.ok(Math.abs(samples[0].rate - 9) < 1e-6, 'rate starts at 9 Hz');
  assert.ok(Math.abs(samples[0].depth - 0.2) < 1e-6, 'depth starts at 0.2');
  for (let i = 1; i < samples.length; i++) {
    assert.ok(samples[i].rate >= samples[i - 1].rate, `rate rises at ${samples[i].ticks}`);
    assert.ok(samples[i].depth >= samples[i - 1].depth, `depth rises at ${samples[i].ticks}`);
  }
  assert.ok(samples.at(-1).rate > 25 && samples.at(-1).rate <= 26, 'rate approaches 26 Hz');
  assert.ok(samples.at(-1).depth > 0.44 && samples.at(-1).depth <= 0.45, 'depth approaches 0.45');
  const level = crackleGain.gain.value;
  const maxDepth = samples.at(-1).depth;
  assert.ok(level - maxDepth >= 0 && level + maxDepth <= 1, 'the crackle level stays within 0 to 1');

  state.bombs = [];
  audio.handleEvents([], state);
  ctx.advance(1);
  audio.update();
  assert.equal(ctx.nodes.size, idle, 'all fuse nodes are gone after it ends');
  audio.dispose();
});
