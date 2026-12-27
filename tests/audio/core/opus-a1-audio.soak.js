// Long deterministic audio soak. Verify only picks up *.test.js, so run this by hand:
//   node --import ./tools/three-loader.mjs --test tests/audio/core/opus-a1-audio.soak.js
import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS, GRAYBOX_ARENA, TICK_RATE } from '../../../src/contracts/constants.js';
import { createInitialState, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createAudio } from '../../../src/audio/index.js';
import { FakeContext } from '../helpers/fake-context.js';

const at = (x = 0, y = 0, z = 0) => ({ x, y, z });
const FRAME = 1 / TICK_RATE;

function randomSource(seed) {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

test('60 simulated seconds of mixed events and fuses leave no nodes behind', async () => {
  const ctx = new FakeContext();
  const audio = createAudio({ contextFactory: () => ctx });
  await audio.unlock();
  const idle = ctx.nodes.size;
  const state = createInitialState({
    seed: 11,
    arena: GRAYBOX_ARENA,
    slots: createSlots(['human', 'human', 'human', 'human']),
    rules: createMatchRules(),
    boss: null,
  });
  const random = randomSource(0x51a7c0de);
  const surfaces = ENUMS.Surface;
  const props = ENUMS.PropKind;
  const ringPhases = ['warn', 'shrink', 'final'];
  let bombs = [];
  let peakVoices = 0;
  let peakFuses = 0;

  for (let frame = 0; frame < 60 * TICK_RATE; frame++) {
    state.tick = frame;
    const events = [];
    for (let n = random(6); n > 0; n--) {
      const roll = random(18);
      if (roll < 4) {
        events.push({ type: 'footstep', tick: frame, playerId: random(4), pos: at(random(25) - 12, 0, random(25) - 12) });
      } else if (roll < 7) {
        events.push({ type: 'blast', tick: frame, blastId: frame + 1, bombId: random(20), propId: null,
          ownerId: 0, pos: at(random(25) - 12, 0, random(25) - 12), radius: 2, shockwaveRadius: 3,
          tier: 1 + random(3), variant: random(5) === 0 ? 'mini' : 'standard',
          chainId: 1, chainIndex: 1 + random(10), multiplier: 1 });
      } else if (roll < 9) {
        events.push({ type: 'bomb_bounced', tick: frame, bombId: random(20),
          pos: at(random(10) - 5, 0, 0), speed: random(16), surface: surfaces[random(surfaces.length)] });
      } else if (roll === 9) {
        events.push({ type: 'head_bonk', tick: frame, bombId: 1, playerId: 0, byId: 1, pos: at(), hops: random(4) });
      } else if (roll === 10) {
        events.push({ type: 'cover_cracked', tick: frame, solidId: 1, pos: at() });
        events.push({ type: 'solid_changed', tick: frame, solidId: 1, status: 'gone' });
      } else if (roll === 11) {
        events.push({ type: 'cover_shattered', tick: frame, solidId: 1, pos: at(), byId: 0 });
      } else if (roll === 12) {
        events.push({ type: 'bridge_warned', tick: frame, solidId: 1, pos: at(), ticks: 120 });
      } else if (roll === 13) {
        events.push({ type: 'bridge_collapsed', tick: frame, solidId: 1, pos: at(), byId: 0 });
      } else if (roll === 14) {
        events.push({ type: 'prop_detonated', tick: frame, propId: 1, kind: props[random(props.length)],
          pos: at(), blastId: frame + 1, byId: 0 });
      } else if (roll === 15) {
        events.push({ type: 'player_hurt', tick: frame, playerId: random(4), byId: 1, cause: 'blast',
          hearts: 2, pos: at() });
      } else if (roll === 16) {
        events.push({ type: 'ring_changed', tick: frame, phase: ringPhases[random(ringPhases.length)],
          radius: 9, nextRadius: 8, ticks: 120 });
      } else {
        events.push({ type: 'taunt', tick: frame, playerId: random(4) });
      }
    }
    if (random(18) === 0) {
      bombs.push({
        id: frame + 100, ownerId: 0, tier: 1 + random(3), variant: random(5) === 0 ? 'mini' : 'standard',
        phase: random(5) === 0 ? 'carried' : 'resting', pos: at(random(20) - 10, 0, random(20) - 10),
        vel: at(), fuseTicks: 30 + random(120), blastRadius: 2.25, remote: false,
        carrierId: random(5) === 0 ? 0 : null, hops: 0,
      });
    }
    bombs = bombs.map((bomb) => ({ ...bomb, fuseTicks: bomb.fuseTicks - 1 })).filter((bomb) => bomb.fuseTicks > 0);
    state.bombs = bombs;
    audio.handleEvents(events, state);
    const stats = audio.getStats();
    assert.ok(stats.voices <= 24, `voices ${stats.voices} at frame ${frame}`);
    assert.ok(stats.fuseVoices <= 4, `fuses ${stats.fuseVoices} at frame ${frame}`);
    peakVoices = Math.max(peakVoices, stats.voices);
    peakFuses = Math.max(peakFuses, stats.fuseVoices);
    ctx.advance(FRAME);
    audio.update();
  }

  state.bombs = [];
  audio.handleEvents([], state);
  ctx.advance(3);
  audio.update();
  assert.ok(peakVoices > 0 && peakFuses > 0);
  assert.deepEqual(audio.getStats(), { voices: 0, fuseVoices: 0, music: 'silent' });
  assert.equal(ctx.nodes.size, idle);
  audio.dispose();
});

test('a null backend survives a long simulated run without throwing or leaking', async () => {
  const audio = createAudio();
  const state = createInitialState({
    seed: 12,
    arena: GRAYBOX_ARENA,
    slots: createSlots(['human', 'human']),
    rules: createMatchRules(),
    boss: null,
  });
  state.bombs = [{
    id: 1, ownerId: 0, tier: 1, variant: 'standard', phase: 'resting', pos: at(),
    vel: at(), fuseTicks: 60, blastRadius: 2.25, remote: false, carrierId: null, hops: 0,
  }];
  for (let frame = 0; frame < 30 * TICK_RATE; frame++) {
    state.tick = frame;
    if (frame === 20) state.bombs = [];
    audio.handleEvents([{ type: 'footstep', tick: frame, playerId: 0, pos: at() }], state);
    audio.update();
    assert.ok(audio.getStats().voices <= 24);
  }
  audio.handleEvents([], state);
  await assert.doesNotReject(() => audio.unlock());
  audio.dispose();
});
