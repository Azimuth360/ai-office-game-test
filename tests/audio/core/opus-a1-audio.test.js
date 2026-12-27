import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOMB, BOMB_MINI, ENUMS, GRAYBOX_ARENA, TICK_RATE,
} from '../../../src/contracts/constants.js';
import { EVENT_TYPES, validateEvent } from '../../../src/contracts/events.js';
import {
  assertImplements, INTERFACES,
} from '../../../src/contracts/interfaces.js';
import { createInitialState, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import {
  ARENA_HALF_WIDTHS, AUDIO_STORAGE_KEY, EVENT_MAP, EVENT_SOUND_LIST, FUSE, MIX, PLACE, RECIPES,
  SILENT_EVENTS, SPACE, createAudio, distGainAt, listenerOf, panAt,
} from '../../../src/audio/index.js';
import { PRIORITY } from '../../../src/audio/voices.js';
import { blastPlan } from '../../../src/audio/blast.js';
import { FakeContext } from '../helpers/fake-context.js';
import { createBrokenStorage, createMemoryStorage } from '../helpers/memory-storage.js';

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

function blastEvent(tier, over = {}) {
  return {
    type: 'blast', tick: 1, blastId: 1, bombId: null, propId: null, ownerId: 0,
    pos: at(), radius: 2.25, shockwaveRadius: 3.2, tier, variant: 'standard',
    chainId: 1, chainIndex: 1, multiplier: 1, ...over,
  };
}

async function unlocked(options = {}) {
  const ctx = options.ctx ?? new FakeContext();
  let factoryCalls = 0;
  const audio = createAudio({
    contextFactory: options.factory ?? (() => { factoryCalls += 1; return ctx; }),
    storage: options.storage,
  });
  await audio.unlock();
  return { ctx, audio, factoryCalls };
}

function gainsOf(ctx) {
  return [...ctx.nodes].filter((node) => node.kind === 'gain');
}

test('createAudio implements AudioSystem and survives a missing, broken or suspended backend', async () => {
  const audio = createAudio();
  assertImplements('AudioSystem', audio);
  assert.deepEqual(Object.keys(INTERFACES).includes('AudioSystem'), true);
  assert.doesNotThrow(() => audio.setMusic('menu'));
  assert.doesNotThrow(() => audio.setVolume('sfx', 0.4));
  assert.doesNotThrow(() => audio.setMuted(true));
  assert.doesNotThrow(() => audio.setNightMode(true));
  assert.doesNotThrow(() => audio.setArena('mossgear'));
  assert.doesNotThrow(() => audio.playCue('confirm'));
  assert.doesNotThrow(() => audio.playCue('definitely unknown'));
  assert.doesNotThrow(() => audio.handleEvents([blastEvent(1)], fixtureState({ bombs: [] })));
  assert.doesNotThrow(() => audio.update());
  await assert.doesNotReject(() => audio.unlock());
  assert.equal(audio.getStats().music, 'menu');
  assert.ok(audio.getStats().voices <= 24);
  audio.dispose();
  audio.dispose();

  let calls = 0;
  const throws = createAudio({ contextFactory: () => { calls += 1; throw new Error('no audio'); } });
  await assert.doesNotReject(() => throws.unlock());
  assert.equal(calls, 1);
  assert.doesNotThrow(() => throws.handleEvents([{ type: 'footstep', tick: 0, playerId: 0, pos: at() }], fixtureState()));
  assert.equal(throws.getStats().voices, 1, 'the silent pool keeps counting');
  throws.dispose();

  let nullCalls = 0;
  const nullBackend = createAudio({ contextFactory: () => { nullCalls += 1; return null; } });
  await nullBackend.unlock();
  await nullBackend.unlock();
  assert.equal(nullCalls, 2, 'a missing context may be retried safely');
  assert.doesNotThrow(() => nullBackend.playCue('stage clear'));
  nullBackend.dispose();

  // A context stuck in suspended state keeps every voice silent until it runs.
  const ctx = new FakeContext('suspended');
  ctx.resume = async () => {};
  let factoryCalls = 0;
  const suspended = createAudio({ contextFactory: () => { factoryCalls += 1; return ctx; } });
  await suspended.unlock();
  await suspended.unlock();
  assert.equal(factoryCalls, 1, 'unlock is idempotent');
  suspended.handleEvents([{ type: 'footstep', tick: 0, playerId: 0, pos: at() }], fixtureState({ bombs: [] }));
  assert.equal(suspended.getStats().voices, 0, 'nothing starts while suspended');
  ctx.state = 'running';
  suspended.handleEvents([{ type: 'footstep', tick: 1, playerId: 0, pos: at() }], fixtureState({ bombs: [] }));
  assert.equal(suspended.getStats().voices, 1);
  suspended.dispose();
});

test('the mix graph has the documented buses, compressor and master', async () => {
  const { ctx, audio } = await unlocked();
  const compressor = [...ctx.nodes].find((node) => node.kind === 'compressor');
  assert.ok(compressor);
  assert.equal(compressor.threshold.value, MIX.compressor.threshold);
  assert.equal(compressor.knee.value, MIX.compressor.knee);
  assert.equal(compressor.ratio.value, MIX.compressor.ratio);
  assert.equal(compressor.attack.value, MIX.compressor.attack);
  assert.equal(compressor.release.value, MIX.compressor.release);

  const gains = gainsOf(ctx);
  assert.equal(gains.length, 7);
  const master = gains.at(-1);
  assert.equal(master.gain.value, 1);
  assert.ok(master.outputs.has(ctx.destination));
  assert.equal(gains[0].gain.value, MIX.sfx * 0.8);
  assert.equal(gains[1].gain.value, MIX.ui * 0.8);
  assert.equal(gains[2].gain.value, MIX.music * 0.7);
  assert.equal(gains[3].gain.value, 1, 'duck gain starts open');
  assert.ok(gains[2].outputs.has(gains[3]) && gains[3].outputs.has(compressor));
  assert.ok(gains[0].outputs.has(compressor) && gains[1].outputs.has(compressor));
  assert.ok(compressor.outputs.has(gains[4]) && gains[4].outputs.has(master));

  audio.setVolume('sfx', 0.5);
  assert.ok(Math.abs(gains[0].gain.value - MIX.sfx * 0.5) < 1e-12);
  assert.ok(Math.abs(gains[1].gain.value - MIX.ui * 0.5) < 1e-12);
  audio.setVolume('music', 0.25);
  assert.ok(Math.abs(gains[2].gain.value - MIX.music * 0.25) < 1e-12);

  audio.setNightMode(true);
  assert.equal(compressor.threshold.value, MIX.night.threshold);
  assert.equal(master.gain.value, MIX.night.master);
  audio.setNightMode(false);
  assert.equal(compressor.threshold.value, MIX.compressor.threshold);
  assert.equal(master.gain.value, 1, 'master is restored');
  audio.dispose();
});

test('volumes and mute persist, mute ramps over 15 ms, and broken storage is ignored', async () => {
  const storage = createMemoryStorage();
  const first = createAudio({ storage });
  first.setVolume('music', 0.3);
  first.setVolume('sfx', 0.6);
  first.setMuted(true);
  assert.ok(storage.getItem(AUDIO_STORAGE_KEY));
  first.dispose();

  const ctx = new FakeContext();
  const second = createAudio({ contextFactory: () => ctx, storage });
  await second.unlock();
  const gains = gainsOf(ctx);
  assert.ok(Math.abs(gains[0].gain.value - MIX.sfx * 0.6) < 1e-12);
  assert.ok(Math.abs(gains[1].gain.value - MIX.ui * 0.6) < 1e-12);
  assert.ok(Math.abs(gains[2].gain.value - MIX.music * 0.3) < 1e-12);
  const master = gains.at(-1);
  assert.equal(master.gain.value, 0, 'muted state survives a reload');
  second.setMuted(false);
  const rampEnd = ctx.currentTime + MIX.muteRamp;
  assert.equal(master.gain.at(ctx.currentTime), 0);
  assert.ok(master.gain.at(ctx.currentTime + MIX.muteRamp / 2) > 0);
  assert.equal(master.gain.at(rampEnd), 1);
  ctx.advance(MIX.muteRamp);
  second.setMuted(true);
  ctx.advance(MIX.muteRamp);
  assert.equal(master.gain.value, 0);
  second.dispose();

  const broken = createAudio({ contextFactory: () => new FakeContext(), storage: createBrokenStorage() });
  assert.doesNotThrow(() => broken.setVolume('sfx', 0.1));
  assert.doesNotThrow(() => broken.setMuted(true));
  await assert.doesNotReject(() => broken.unlock());
  broken.dispose();
});

test('spatial maths follows the listener, pan and distance, with the warning floors', async () => {
  const p1 = { x: -4, y: 0, z: 0 };
  const p2 = { x: 4, y: 0, z: 0 };
  const state = fixtureState({ bombs: [] });
  state.players[0].pos = p1;
  state.players[1].pos = p2;
  state.players[2].alive = false;
  state.players[3].alive = false;
  state.players[2].pos = { x: 100, y: 0, z: 0 };
  assert.deepEqual(listenerOf(state), { x: 0, y: 0, z: 0 });
  assert.equal(distGainAt(0), 1);
  assert.equal(distGainAt(SPACE.near), 1);
  assert.equal(distGainAt(SPACE.far), SPACE.farGain);
  assert.ok(distGainAt(22) < 1 && distGainAt(22) > SPACE.farGain);
  assert.ok(Math.abs(panAt({ x: ARENA_HALF_WIDTHS.mossgear, y: 0, z: 0 }, { x: 0, y: 0, z: 0 },
    ARENA_HALF_WIDTHS.mossgear) - SPACE.panAmount) < 1e-12);
  assert.equal(panAt({ x: 1000, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 10), SPACE.panAmount);

  const { ctx, audio } = await unlocked();
  audio.setArena('mossgear');
  const foot = { type: 'footstep', tick: 1, playerId: 0, pos: { x: 8.25, y: 0, z: 0 } };
  audio.handleEvents([foot], state);
  let panner = [...ctx.nodes].filter((node) => node.kind === 'panner').at(-1);
  assert.ok(Math.abs(panner.pan.value - 0.425) < 1e-12);
  ctx.advance(1);
  audio.update();

  const far = { x: SPACE.far, y: 0, z: 0 };
  audio.handleEvents([{ type: 'bridge_collapsed', tick: 2, solidId: 1, pos: far, byId: 0 }], state);
  let input = gainsOf(ctx)[7];
  assert.equal(input.gain.value, SPACE.floor);
  ctx.advance(2);
  audio.update();

  audio.handleEvents([blastEvent(3, { pos: far })], state);
  const blastInput = gainsOf(ctx).find((node) => node.gain.value === SPACE.floor
    && node.outputs.size === 1);
  assert.ok(blastInput, 'Tier 3 keeps its 0.45 floor far away');
  ctx.advance(2);
  audio.update();

  audio.handleEvents([{ type: 'boss_changed', tick: 3, phase: 'telegraph', attack: 'slam', stage: 1, targetPos: far }], state);
  assert.ok(gainsOf(ctx).some((node) => node.gain.value === SPACE.floor), 'boss warnings keep their floor');
  ctx.advance(2);
  audio.update();

  audio.handleEvents([{ type: 'footstep', tick: 4, playerId: 0, pos: far }], state);
  input = gainsOf(ctx)[7];
  assert.ok(Math.abs(input.gain.value - SPACE.farGain) < 1e-12);
  ctx.advance(1);
  audio.update();
  audio.dispose();
});

test('fuses follow every non-carried burning bomb, at most four, and [] silences them', async () => {
  const { ctx, audio } = await unlocked();
  const idle = ctx.nodes.size;
  const state = fixtureState({
    bombs: [
      makeBomb(1, { pos: at(3, 0, 0), fuseTicks: 100 }),
      makeBomb(2, { variant: 'mini', tier: 1, pos: at(-3, 0, 0), fuseTicks: BOMB_MINI.fuseTicks }),
      makeBomb(3, { phase: 'carried', carrierId: 0, pos: at(0, 0, 0), fuseTicks: 80 }),
      makeBomb(4, { tier: 3, pos: at(0, 0, 0), fuseTicks: 0 }),
      makeBomb(5, { pos: at(4, 0, 0) }),
      makeBomb(6, { pos: at(-5, 0, 0) }),
      makeBomb(7, { pos: at(5, 0, 0) }),
    ],
  });
  state.players.forEach((player) => { player.pos = at(0, 0, 0); });
  audio.handleEvents([], state);
  const stats = audio.getStats();
  assert.deepEqual(stats, { voices: 0, fuseVoices: 4, music: 'silent' });
  const filters = [...ctx.nodes].filter((node) => node.kind === 'biquad');
  assert.equal(filters.length, 4);
  assert.ok(filters.every((filter) => filter.type === 'bandpass'));

  // The carried and spent bombs never became fuse voices.
  const ids = [...ctx.nodes]
    .filter((node) => node.kind === 'panner')
    .map((node) => node.pan.value);
  assert.ok(ids.some((pan) => pan > 0) && ids.some((pan) => pan < 0));

  state.bombs = [];
  audio.handleEvents([], state);
  assert.equal(audio.getStats().fuseVoices, 0);
  ctx.advance(1);
  audio.update();
  assert.equal(ctx.nodes.size, idle);
  audio.dispose();
});

test('every EVENT_TYPES entry is mapped or explicitly silent, and every recipe is playable', async () => {
  assert.ok(SILENT_EVENTS.includes('solid_changed'));
  for (const type of EVENT_TYPES) {
    if (SILENT_EVENTS.includes(type)) {
      assert.equal(EVENT_MAP[type], null, `${type} should be silent`);
    } else {
      assert.equal(typeof EVENT_MAP[type], 'function', `${type} should be mapped`);
      assert.ok(EVENT_SOUND_LIST.includes(type));
    }
  }
  assert.equal(Object.keys(EVENT_MAP).length, EVENT_TYPES.length);
  assert.equal(PLACE.ms.length, 4);
  assert.equal(RECIPES.FUSE.hz.length, 4);
  assert.equal(FUSE.gain.length, 4);

  const state = fixtureState();
  state.players[0].pos = at();
  state.bombs = [makeBomb(10, { pos: at(2, 0, 0) })];
  state.props = [{ id: 1, kind: 'barrel', pos: at(1, 0, 0), status: 'armed', ticks: 0 }];
  const fixtures = {
    input_consumed: { playerId: 0, button: 1 },
    footstep: { playerId: 0, pos: at() },
    taunt: { playerId: 0 },
    bomb_placed: { bombId: 10, ownerId: 0, pos: at(), tier: 1, variant: 'standard' },
    bomb_grabbed: { bombId: 10, playerId: 0 },
    bomb_pumped: { bombId: 10, playerId: 0, tier: 2 },
    bomb_thrown: { bombId: 10, playerId: 0, pos: at(), vel: at(1, 2, 3) },
    bomb_kicked: { bombId: 10, playerId: 0, pos: at() },
    bomb_bounced: { bombId: 10, pos: at(), speed: 6, surface: 'floor' },
    head_bonk: { bombId: 10, playerId: 0, byId: 1, pos: at(), hops: 1 },
    blast: { blastId: 1, bombId: 10, propId: null, ownerId: 0, pos: at(), radius: 2, shockwaveRadius: 3,
      tier: 2, variant: 'standard', chainId: 1, chainIndex: 2, multiplier: 1 },
    bomb_launched: { bombId: 10, blastId: 1, byId: 0, pos: at(), vel: at(4, 5, 0) },
    player_knocked: { playerId: 0, blastId: 1, byId: 1, vel: at(4, 3, 0) },
    chain_ended: { chainId: 1, ownerId: 0, count: 4, multiplier: 1.5, points: 100 },
    overcharged: { playerId: 0, ticks: 20 },
    crate_cracked: { crateId: 1, pos: at() },
    cover_cracked: { solidId: 1, pos: at() },
    cover_shattered: { solidId: 1, pos: at(), byId: 0 },
    pillar_toppled: { solidId: 1, dir: '+x', pos: at(), byId: 0 },
    bridge_warned: { solidId: 1, pos: at(), ticks: 120 },
    bridge_collapsed: { solidId: 1, pos: at(), byId: 0 },
    bridge_restored: { solidId: 1, pos: at() },
    prop_primed: { propId: 1, kind: 'barrel', pos: at(), ticks: 5 },
    prop_detonated: { propId: 1, kind: 'crystal', pos: at(), blastId: 1, byId: 0 },
    debris_hit: { debrisId: 1, pos: at(), speed: 5 },
    perk_triggered: { playerId: 0, perkId: 'kettleGuard', pos: at() },
    crate_broken: { crateId: 1, pos: at(), byId: 0 },
    pickup_spawned: { pickupId: 1, kind: 'heart', pos: at() },
    pickup_taken: { pickupId: 1, kind: 'heart', playerId: 0 },
    curse_changed: { playerId: 0, fromId: null, kind: 'slowpoke' },
    player_launched: { playerId: 0, pos: at(), surface: 'floor' },
    player_stunned: { playerId: 0, byId: 1, ticks: 20 },
    player_hurt: { playerId: 0, byId: 1, cause: 'blast', hearts: 2, pos: at() },
    player_ko: { playerId: 0, byId: 1, cause: 'blast', pos: at() },
    solid_changed: { solidId: 1, status: 'gone' },
    mutator_warned: { mutatorId: 'hotPotato', ticks: 120 },
    mutator_started: { mutatorId: 'hotPotato', ticks: 600 },
    mutator_ended: { mutatorId: 'hotPotato' },
    drop_warned: { pos: at(), ticks: 60 },
    ring_changed: { phase: 'warn', radius: 9, nextRadius: 8, ticks: 120 },
    boss_changed: { phase: 'telegraph', attack: 'slam', stage: 1, targetPos: at() },
    boss_hit: { byId: 0, damage: 1, hp: 4, pos: at() },
    match_phase: { phase: 'countdown', round: 1 },
    round_end: { winnerId: 0, winnerTeam: null, reason: 'lastStanding' },
    match_end: { winnerId: 0, winnerTeam: null },
    objective_progress: { kind: 'demolish', progress: 1, target: 5 },
    stage_cleared: { campaignId: 'fuse-gauntlet', stage: 1, stars: 3 },
    seat_changed: { seat: 0, kind: 'human' },
  };
  assert.deepEqual(Object.keys(fixtures).sort(), [...EVENT_TYPES].sort());

  for (const type of EVENT_TYPES) {
    const event = { type, tick: 1, ...fixtures[type] };
    assert.deepEqual(validateEvent(event), [], `${type} fixture should be valid`);
    const ctx = new FakeContext();
    const audio = createAudio({ contextFactory: () => ctx });
    await audio.unlock();
    const idle = ctx.nodes.size;
    assert.doesNotThrow(() => audio.handleEvents([event], state), type);
    if (SILENT_EVENTS.includes(type)) {
      assert.equal(audio.getStats().voices, 0, `${type} is silent`);
    } else {
      assert.ok(audio.getStats().voices >= 1, `${type} makes a voice`);
    }
    state.bombs = [];
    audio.handleEvents([], state);
    ctx.advance(3);
    audio.update();
    assert.equal(ctx.nodes.size, idle, `${type} leaves no nodes behind`);
    audio.dispose();
  }
});

test('a broken recipe does not stop the other events in the same frame', async () => {
  const { ctx, audio } = await unlocked();
  const state = fixtureState({ bombs: [] });
  const bad = blastEvent(99);
  const good = { type: 'footstep', tick: 1, playerId: 0, pos: at() };
  assert.throws(() => blastPlan(bad), RangeError);
  assert.doesNotThrow(() => audio.handleEvents([bad, good], state));
  assert.equal(audio.getStats().voices, 1, 'the footstep still played');
  ctx.advance(1);
  audio.update();
  audio.dispose();
});

test('overlapping blasts duck to the deepest level and recover; ducks also fire when the voice is dropped', async () => {
  const { ctx, audio } = await unlocked();
  const state = fixtureState({ bombs: [] });
  const gains = gainsOf(ctx);
  const duck = gains[3];
  const mini = blastEvent(1);
  const mega = blastEvent(3, { bombId: 42 });
  const miniPlan = blastPlan(mini);
  const megaPlan = blastPlan(mega);

  audio.handleEvents([mini, mega], state);
  ctx.advance(Math.max(miniPlan.duck.attack, megaPlan.duck.attack));
  audio.update();
  const deep = Math.pow(10, megaPlan.duck.db / 20);
  assert.ok(Math.abs(duck.gain.value - deep) < 0.01, `${duck.gain.value} should be near ${deep}`);
  assert.ok(duck.gain.value > Math.pow(10, (miniPlan.duck.db + megaPlan.duck.db) / 20),
    'ducking never adds up');

  // Fill the pool with critical voices, then send a blast that is necessarily dropped.
  for (let i = 0; i < 30; i++) {
    audio.handleEvents([{ type: 'player_ko', tick: 1, playerId: 0, byId: 1, cause: 'blast', pos: at() }], state);
  }
  ctx.advance(3);
  audio.update();
  const before = duck.gain.value;
  audio.handleEvents([blastEvent(3)], state);
  ctx.advance(0.05);
  audio.update();
  assert.ok(duck.gain.value < before, 'the music still ducks when playBlast returns null');
  ctx.advance(3);
  audio.update();
  assert.equal(duck.gain.value, 1);
  audio.dispose();
});

test('500 mixed events in one tick stay within 24 voices and a new round resets the pool', async () => {
  const { ctx, audio } = await unlocked();
  const idle = ctx.nodes.size;
  const state = fixtureState();
  state.players[0].pos = at();
  const events = [];
  for (let i = 0; i < 500; i++) {
    if (i % 5 === 0) {
      events.push({ type: 'blast', tick: 1, blastId: 1, bombId: null, propId: null, ownerId: 0,
        pos: at((i % 9) - 4, 0, 0), radius: 2, shockwaveRadius: 3, tier: 1 + (i % 3),
        variant: i % 4 === 0 ? 'mini' : 'standard', chainId: 1, chainIndex: 1 + (i % 8), multiplier: 1 });
    } else if (i % 5 === 1) {
      events.push({ type: 'footstep', tick: 1, playerId: i % 4, pos: at((i % 7) - 3, 0, 0) });
    } else if (i % 5 === 2) {
      events.push({ type: 'bomb_placed', tick: 1, bombId: i, ownerId: 0, pos: at(), tier: 1 + (i % 3),
        variant: 'standard' });
    } else if (i % 5 === 3) {
      events.push({ type: 'player_hurt', tick: 1, playerId: i % 4, byId: 1, cause: 'blast', hearts: 2, pos: at() });
    } else {
      events.push({ type: 'taunt', tick: 1, playerId: i % 4 });
    }
  }
  audio.handleEvents(events, state);
  assert.ok(audio.getStats().voices <= 24);

  audio.handleEvents([{ type: 'match_phase', tick: 2, phase: 'intro', round: 2 }], state);
  assert.ok(audio.getStats().voices <= 1, 'the previous 24 voices were reset on the new round');
  ctx.advance(2);
  audio.update();
  assert.equal(ctx.nodes.size, idle);
  audio.dispose();
});

test('playCue knows the menu cues, ignores unknown names and uses the UI bus without pan', async () => {
  const { ctx, audio } = await unlocked();
  const idle = ctx.nodes.size;
  const ui = gainsOf(ctx)[1];
  for (const name of ['menu move', 'menuMove', 'confirm', 'back', 'join', 'unlock', 'stage clear']) {
    const before = audio.getStats().voices;
    audio.playCue(name);
    assert.ok(audio.getStats().voices > before, `${name} should play`);
    const panner = [...ctx.nodes].filter((node) => node.kind === 'panner').at(-1);
    assert.equal(panner.pan.value, 0);
    assert.ok(panner.outputs.has(ui), `${name} routes to the UI bus`);
    ctx.advance(2);
    audio.update();
    assert.equal(audio.getStats().voices, 0);
  }
  const before = ctx.created;
  audio.playCue('not a cue');
  audio.playCue(null);
  assert.equal(ctx.created, before);
  assert.equal(ctx.nodes.size, idle);
  audio.dispose();
});

test('midnight constants and event silence list stay in sync with contracts', () => {
  assert.equal(TICK_RATE, 60);
  assert.ok(ENUMS.ArenaId.every((id) => Number.isFinite(ARENA_HALF_WIDTHS[id])));
  assert.equal(PRIORITY.micro, 4);
  assert.equal(SILENT_EVENTS.includes('input_consumed'), true);
  assert.equal(SILENT_EVENTS.includes('solid_changed'), true);
});
