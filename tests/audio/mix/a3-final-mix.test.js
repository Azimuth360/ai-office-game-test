import test from 'node:test';
import assert from 'node:assert/strict';

import { BOMB, BOMB_MINI, GRAYBOX_ARENA, TICK_RATE } from '../../../src/contracts/constants.js';
import { EVENT_TYPES } from '../../../src/contracts/events.js';
import { createInitialState, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import {
  EVENT_LEVEL, EVENT_SOUND_LIST, FUSE, LEVELS, MIX, createAudio, isWarning, nightLevel,
} from '../../../src/audio/index.js';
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

function makeState(over = {}) {
  const state = fixtureState({ bombs: [], props: [], ...over });
  for (const player of state.players) player.pos = at();
  return state;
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
  const audio = createAudio({ contextFactory: () => ctx, storage: options.storage });
  await audio.unlock();
  const gains = [...ctx.nodes].filter((node) => node.kind === 'gain');
  return {
    ctx, audio,
    gain: {
      sfx: gains[0], ui: gains[1], music: gains[2], duck: gains[3],
      sfxDuck: gains[4], warn: gains[5], master: gains[6],
    },
  };
}

function pannersTo(ctx, bus) {
  return [...ctx.nodes].filter((node) => node.kind === 'panner' && node.outputs.has(bus));
}

/** Sum of all envelope peak gains created by one recipe invocation. */
function recipePeak(ctx, before) {
  let total = 0;
  for (const node of ctx.nodes) {
    if (before.has(node) || node.kind !== 'gain') continue;
    const peaks = node.gain.events.filter((event) => event.kind === 'linear').map((event) => event.value);
    if (peaks.length > 0) total += Math.max(...peaks);
  }
  return total;
}

function dayCurveLinear(inputLinear) {
  if (!(inputLinear > 0)) return 0;
  const db = 20 * Math.log10(inputLinear);
  const threshold = MIX.compressor.threshold;
  if (db <= threshold) return inputLinear;
  return 10 ** ((threshold + (db - threshold) / MIX.compressor.ratio) / 20);
}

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
  blast: {
    blastId: 1, bombId: 10, propId: null, ownerId: 0, pos: at(), radius: 2, shockwaveRadius: 3,
    tier: 2, variant: 'standard', chainId: 1, chainIndex: 2, multiplier: 1,
  },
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
  prop_primed: { propId: 1, kind: 'mine', pos: at(), ticks: 5 },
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

test('the mix graph has seven gains, sfx ducks before the compressor and warnings bypass it', async () => {
  const { ctx, audio, gain } = await unlocked();
  const gains = [...ctx.nodes].filter((node) => node.kind === 'gain');
  assert.equal(gains.length, 7);
  const compressor = [...ctx.nodes].find((node) => node.kind === 'compressor');
  assert.equal(gain.sfxDuck.gain.value, 1);
  assert.ok(Math.abs(gain.warn.gain.value - MIX.warn * 0.8) < 1e-12);
  assert.ok(gain.sfx.outputs.has(gain.sfxDuck) && gain.sfxDuck.outputs.has(compressor));
  assert.ok(gain.warn.outputs.has(gain.master) && !gain.warn.outputs.has(compressor));
  assert.ok(gain.duck.outputs.has(compressor));
  assert.equal(gain.master.outputs.has(ctx.destination), true);

  audio.setVolume('sfx', 0.5);
  assert.ok(Math.abs(gain.sfx.gain.value - MIX.sfx * 0.5) < 1e-12);
  assert.ok(Math.abs(gain.warn.gain.value - MIX.warn * 0.5) < 1e-12);
  audio.setMuted(true);
  const master = gain.master.gain;
  assert.equal(master.at(ctx.currentTime + MIX.muteRamp), 0);
  audio.dispose();
});

test('a ten-link chain with battle music cannot steal or duck the bridge warning below its level', async () => {
  const { ctx, audio, gain } = await unlocked();
  audio.setMusic('battle');
  const state = makeState();
  state.tick = 100;
  let blasts = 0;
  let warningPanner = null;
  const warnStart = { t: 0 };
  const baseWarn = MIX.warn * 0.8;
  for (let frame = 0; frame < 70; frame++) {
    const events = [];
    if (blasts < 10 && state.tick === 100 + blasts * 6) {
      blasts += 1;
      events.push(blastEvent(2, { blastId: blasts, chainIndex: blasts }));
    }
    if (frame === 28) {
      events.push({ type: 'bridge_warned', tick: state.tick, solidId: 1, pos: at(), ticks: 120 });
      // Fill the pool with other high-priority voices: the warning must survive.
      for (let i = 0; i < 24; i++) {
        events.push({ type: 'cover_shattered', tick: state.tick, solidId: i + 1, pos: at(), byId: 0 });
      }
    }
    audio.handleEvents(events, state);
    audio.update();
    if (frame === 28) {
      warnStart.t = ctx.currentTime;
      warningPanner = pannersTo(ctx, gain.warn)[0];
      assert.ok(warningPanner, 'the warning starts on the warn bus');
    }
    if (warningPanner) {
      assert.ok(ctx.nodes.has(warningPanner), `frame ${frame}: the warning voice was not stolen`);
      assert.ok(warningPanner.outputs.has(gain.warn) && !warningPanner.outputs.has(gain.sfx));
    }
    assert.ok(Math.abs(gain.warn.gain.value - baseWarn) < 1e-12, 'warn bus gain stays level');
    ctx.advance(1 / 60);
    state.tick += 1;
  }
  assert.equal(blasts, 10);
  assert.ok(warningPanner && warningPanner.outputs.has(gain.warn));
  assert.ok(gain.warn.outputs.has(gain.master) && !gain.warn.outputs.has(
    [...ctx.nodes].find((node) => node.kind === 'compressor'),
  ), 'warnings bypass the compressor');

  // While the warning sounds both ducks are deep, and overlapping ducks never add up.
  const sfxTarget = 10 ** (MIX.warnDuck.sfx / 20);
  const musicTarget = 10 ** (MIX.warnDuck.music / 20);
  assert.ok(Math.abs(gain.sfxDuck.gain.value - sfxTarget) < 0.03, 'sfxDuck follows the warning duck');
  assert.ok(gain.duck.gain.value <= musicTarget + 0.02, 'music duck is at least as deep as -8 dB');
  assert.ok(gain.duck.gain.value > musicTarget * 0.5, 'ducks do not sum');

  // Everything finishes: both ducks return to 1 within 0.6 s after the warning ends.
  const warnEnd = warnStart.t + 2;
  ctx.advance(warnEnd + 0.6 - ctx.currentTime);
  audio.update();
  assert.ok(Math.abs(gain.sfxDuck.gain.value - 1) < 0.01);
  assert.ok(Math.abs(gain.duck.gain.value - 1) < 0.01);
  audio.dispose();
});

test('exactly the warning events go to the warn bus and no other event does', async () => {
  for (const type of EVENT_TYPES) {
    const ctx = new FakeContext();
    const audio = createAudio({ contextFactory: () => ctx });
    await audio.unlock();
    const gains = [...ctx.nodes].filter((node) => node.kind === 'gain');
    const warn = gains[5];
    const event = { type, tick: 1, ...fixtures[type] };
    const expected = isWarning(event);
    audio.handleEvents([event], makeState());
    const onWarn = pannersTo(ctx, warn);
    if (expected) assert.ok(onWarn.length >= 1, `${type} should play on the warn bus`);
    else assert.equal(onWarn.length, 0, `${type} must not play on the warn bus`);
    audio.dispose();
  }

  // Non-warning phases and prop kinds stay off the warn bus, while warning phases use it.
  const variants = [
    [{ type: 'boss_changed', tick: 1, phase: 'telegraph', attack: 'slam', stage: 1, targetPos: at() }, true],
    [{ type: 'boss_changed', tick: 1, phase: 'attack', attack: 'slam', stage: 1, targetPos: at() }, false],
    [{ type: 'ring_changed', tick: 1, phase: 'warn', radius: 9, nextRadius: 8, ticks: 10 }, true],
    [{ type: 'ring_changed', tick: 1, phase: 'final', radius: 9, nextRadius: 8, ticks: 10 }, true],
    [{ type: 'ring_changed', tick: 1, phase: 'shrink', radius: 9, nextRadius: 8, ticks: 10 }, false],
    [{ type: 'prop_primed', tick: 1, propId: 1, kind: 'mine', pos: at(), ticks: 5 }, true],
    [{ type: 'prop_primed', tick: 1, propId: 1, kind: 'barrel', pos: at(), ticks: 5 }, false],
    [{ type: 'prop_primed', tick: 1, propId: 1, kind: 'crystal', pos: at(), ticks: 5 }, false],
  ];
  for (const [event, expected] of variants) {
    assert.equal(isWarning(event), expected, `${event.type} ${event.phase ?? event.kind}`);
    const ctx = new FakeContext();
    const audio = createAudio({ contextFactory: () => ctx });
    await audio.unlock();
    const warn = [...ctx.nodes].filter((node) => node.kind === 'gain')[5];
    audio.handleEvents([event], makeState());
    assert.equal(pannersTo(ctx, warn).length > 0, expected);
    audio.dispose();
  }
});

test('at most three warning voices and the same warning type waits 60 ms', async () => {
  const { ctx, audio, gain } = await unlocked();
  const state = makeState();
  state.tick = 50;
  const warnings = [
    { type: 'bridge_warned', tick: state.tick, solidId: 1, pos: at(), ticks: 120 },
    { type: 'drop_warned', tick: state.tick, pos: at(), ticks: 60 },
    { type: 'mutator_warned', tick: state.tick, mutatorId: 'hotPotato', ticks: 120 },
    { type: 'boss_changed', tick: state.tick, phase: 'telegraph', attack: 'slam', stage: 1, targetPos: at() },
    { type: 'ring_changed', tick: state.tick, phase: 'warn', radius: 9, nextRadius: 8, ticks: 120 },
  ];
  audio.handleEvents(warnings, state);
  assert.equal(pannersTo(ctx, gain.warn).length, 3, 'no more than three warning voices');

  // A fresh audio: the same event type cannot repeat within 60 ms.
  const second = await unlocked();
  const s2 = makeState();
  s2.tick = 10;
  const bridge = { type: 'bridge_warned', tick: s2.tick, solidId: 1, pos: at(), ticks: 120 };
  second.audio.handleEvents([bridge], s2);
  assert.equal(pannersTo(second.ctx, second.gain.warn).length, 1);
  second.ctx.advance(0.03);
  second.audio.handleEvents([{ ...bridge, tick: s2.tick += 1 }], s2);
  assert.equal(pannersTo(second.ctx, second.gain.warn).length, 1, 'repeat within 60 ms is dropped');
  second.ctx.advance(0.04);
  second.audio.handleEvents([{ ...bridge, tick: s2.tick += 1 }], s2);
  assert.equal(pannersTo(second.ctx, second.gain.warn).length, 2, 'after 60 ms it plays again');
  second.ctx.advance(3);
  second.audio.update();
  second.audio.handleEvents([{ ...bridge, tick: s2.tick += 1 }], s2);
  assert.equal(pannersTo(second.ctx, second.gain.warn).length, 1, 'old warning voices are pruned');
  audio.dispose();
  second.audio.dispose();
});

test('a held tick stops fuse loops within 200 ms, hitstop does not, and ticking resumes in place', async () => {
  const { ctx, audio } = await unlocked();
  const state = makeState({ bombs: [makeBomb(1, { pos: at(2, 0, 0), fuseTicks: 120 })] });
  state.tick = 500;
  audio.handleEvents([], state);
  assert.equal(audio.getStats().fuseVoices, 1);

  // Hitstop: three still frames (~50 ms) never stop a fuse.
  for (let frame = 0; frame < 3; frame++) {
    ctx.advance(1 / 60);
    audio.handleEvents([], state);
    audio.update();
    assert.equal(audio.getStats().fuseVoices, 1, `hitstop frame ${frame}`);
  }

  // Continue standing still at 60 Hz: the fuse is silent by 200 ms after the last tick change.
  for (let frame = 0; frame < 10; frame++) {
    ctx.advance(1 / 60);
    audio.handleEvents([], state);
    audio.update();
  }
  assert.equal(audio.getStats().fuseVoices, 0);
  assert.equal(ctx.sounding().filter((node) => node.kind === 'oscillator' || node.kind === 'noise').length, 0);

  // A bomb landing during the stall must not leave a loop on.
  state.bombs = [makeBomb(1, { pos: at(2, 0, 0), fuseTicks: 120 }),
    makeBomb(2, { pos: at(-2, 0, 0), fuseTicks: 90 })];
  audio.handleEvents([], state);
  audio.update();
  assert.equal(audio.getStats().fuseVoices, 0);

  // Resume: the next handleEvents starts from the current fuseTicks, never from the start.
  state.tick += 1;
  state.bombs[0].fuseTicks = 40;
  audio.handleEvents([], state);
  assert.equal(audio.getStats().fuseVoices, 2);
  const filters = [...ctx.nodes].filter((node) => node.kind === 'biquad' && node.type === 'bandpass');
  const expectedHz = FUSE.hz[1] * (1 + FUSE.rise * (1 - 40 / BOMB.fuseTicks));
  assert.ok(filters.some((filter) => Math.abs(filter.frequency.value - expectedHz) < 1e-6),
    'resumed fuse uses the current pitch');

  // A new round with a lower tick must not leave a loop on, even if a bomb is still listed.
  state.tick = 10;
  audio.handleEvents([{ type: 'match_phase', tick: 10, phase: 'intro', round: 2 }], state);
  audio.update();
  assert.equal(audio.getStats().fuseVoices, 0);
  ctx.advance(1 / 60);
  audio.handleEvents([], state);
  audio.update();
  assert.equal(audio.getStats().fuseVoices, 0, 'the reset round does not resurrect old fuses');
  audio.dispose();
});

test('one-shots and cues keep playing during a stall while music carries on, and the idle rule still holds', async () => {
  const { ctx, audio, gain } = await unlocked();
  audio.setMusic('battle');
  const state = makeState({ bombs: [makeBomb(1, { pos: at(2, 0, 0), fuseTicks: 120 })] });
  state.tick = 700;
  audio.handleEvents([
    { type: 'player_ko', tick: state.tick, playerId: 0, byId: 1, cause: 'blast', pos: at() },
  ], state);
  // Advance through the stall threshold with still frames.
  for (let frame = 0; frame < 12; frame++) {
    ctx.advance(1 / 60);
    audio.handleEvents([], state);
    audio.update();
  }
  assert.equal(audio.getStats().fuseVoices, 0);
  assert.ok(ctx.sounding().length > 0, 'the one-shot and music are still playing');
  const beforeCue = audio.getStats().voices;
  audio.playCue('confirm');
  assert.ok(audio.getStats().voices > beforeCue);
  const panner = [...ctx.nodes].filter((node) => node.kind === 'panner').at(-1);
  assert.ok(panner.outputs.has(gain.ui), 'UI cues still play on the UI bus during a stall');
  assert.equal(audio.getStats().music, 'battle');
  audio.dispose();

  // The old 0.25 s without handleEvents rule still silences fuses and stays silent until the next call.
  const second = await unlocked();
  const s2 = makeState({ bombs: [makeBomb(1, { pos: at(2, 0, 0), fuseTicks: 120 })] });
  s2.tick = 20;
  second.audio.handleEvents([], s2);
  assert.equal(second.audio.getStats().fuseVoices, 1);
  for (let frame = 0; frame < 24; frame++) {
    second.ctx.advance(1 / 60);
    second.audio.update();
  }
  assert.equal(second.audio.getStats().fuseVoices, 0);
  s2.tick += 1;
  second.ctx.advance(0.1);
  second.audio.update();
  assert.equal(second.audio.getStats().fuseVoices, 0, 'update alone does not resurrect the fuse');
  second.audio.handleEvents([], s2);
  assert.equal(second.audio.getStats().fuseVoices, 1, 'handleEvents brings it back');
  second.audio.dispose();
});

test('LEVELS covers every sound event once, and warning plus blast peaks stay below 1.0 before master', async () => {
  assert.equal(Object.isFrozen(LEVELS), true);
  assert.deepEqual(Object.keys(LEVELS), ['blastMega', 'warning', 'blast', 'action', 'detail']);
  assert.deepEqual(Object.values(LEVELS), [0, -3, -4, -9, -16]);
  assert.equal(Object.isFrozen(EVENT_LEVEL), true);
  assert.deepEqual(Object.keys(EVENT_LEVEL).sort(), [...EVENT_SOUND_LIST].sort());
  for (const type of EVENT_SOUND_LIST) {
    const value = EVENT_LEVEL[type];
    if (type === 'blast') {
      assert.equal(typeof value, 'function');
      assert.equal(value({ tier: 3, variant: 'standard' }), 'blastMega');
      assert.equal(value({ tier: 2, variant: 'standard' }), 'blast');
      assert.equal(value({ tier: 1, variant: 'standard' }), 'blast');
      assert.equal(value({ tier: 3, variant: 'mini' }), 'blast');
    } else {
      assert.ok(Object.hasOwn(LEVELS, value), `${type} maps to a known class`);
      assert.notEqual(value, 'blastMega');
    }
  }
  assert.equal(EVENT_LEVEL.blast({ tier: 3, variant: 'standard' }), 'blastMega', 'only Tier 3 is top');

  // Measure real recipe peaks from rendered gains.
  const ctx = new FakeContext();
  const audio = createAudio({ contextFactory: () => ctx });
  await audio.unlock();
  const state = makeState();
  const beforeWarn = new Set(ctx.nodes);
  audio.handleEvents([{ type: 'bridge_warned', tick: 1, solidId: 1, pos: at(), ticks: 120 }], state);
  const warningPeak = recipePeak(ctx, beforeWarn);
  audio.dispose();

  const ctx2 = new FakeContext();
  const audio2 = createAudio({ contextFactory: () => ctx2 });
  await audio2.unlock();
  const beforeMega = new Set(ctx2.nodes);
  audio2.handleEvents([blastEvent(3, { chainIndex: 1 })], makeState());
  const megaPeak = recipePeak(ctx2, beforeMega);
  audio2.dispose();

  const defaultSfx = 0.8;
  const sfxBus = MIX.sfx * defaultSfx;
  const warnBus = MIX.warn * defaultSfx;
  const warningOut = warningPeak * warnBus;
  const megaOut = dayCurveLinear(megaPeak * sfxBus);
  const topLevel = 10 ** (LEVELS.blastMega / 20);
  const warningLevel = 10 ** (LEVELS.warning / 20);
  const warningTarget = dayCurveLinear(topLevel * sfxBus) * warningLevel;
  assert.ok(Math.abs(20 * Math.log10(warningOut / warningTarget)) < 0.5,
    'one warning reaches master at the warning level');
  assert.ok(3 * warningOut + megaOut < 1,
    `three warnings and a Tier 3 blast must stay below 1.0 before master (${3 * warningOut + megaOut})`);
});

test('the five new cues use the UI bus, stay quiet and short, and leave no nodes behind', async () => {
  const names = ['waiting', 'reconnecting', 'reconnected', 'playerJoined', 'playerLeft'];
  const spellings = [
    'waiting', 'Waiting', 'reconnecting', 'Reconnecting', 'reconnected',
    'playerJoined', 'player joined', 'player_joined', 'playerLeft', 'player left',
  ];
  const { ctx, audio, gain } = await unlocked();
  const idle = ctx.nodes.size;

  // Confirm's peak is the ceiling for the new cues.
  const confirmCtx = new FakeContext();
  const confirmAudio = createAudio({ contextFactory: () => confirmCtx });
  await confirmAudio.unlock();
  const confirmBefore = new Set(confirmCtx.nodes);
  confirmAudio.playCue('confirm');
  const confirmPeak = recipePeak(confirmCtx, confirmBefore);
  confirmAudio.dispose();

  for (const name of spellings) {
    const before = audio.getStats().voices;
    audio.playCue(name);
    assert.ok(audio.getStats().voices > before, `${name} plays`);
    const panner = [...ctx.nodes].filter((node) => node.kind === 'panner').at(-1);
    assert.equal(panner.pan.value, 0);
    assert.ok(panner.outputs.has(gain.ui), `${name} routes to UI`);
    ctx.advance(0.61);
    audio.update();
    assert.equal(audio.getStats().voices, 0, `${name} is 0.6 s or shorter`);
    assert.equal(ctx.nodes.size, idle, `${name} leaves no node behind`);
  }

  for (const name of names) {
    const c = new FakeContext();
    const a = createAudio({ contextFactory: () => c });
    await a.unlock();
    const before = new Set(c.nodes);
    a.playCue(name);
    const peak = recipePeak(c, before);
    const start = Math.min(...[...c.nodes].filter((n) => n.kind === 'oscillator').map((n) => n.startTime));
    const end = Math.max(...[...c.nodes].filter((n) => n.kind === 'oscillator').map((n) => n.stopTime));
    assert.ok(peak <= confirmPeak + 1e-12, `${name} is not louder than confirm`);
    assert.ok(end - start <= 0.6 + 1e-6, `${name} is 0.6 s or shorter`);
    a.dispose();
  }

  // Waiting is two soft low notes; reconnecting falls then rises; reconnected rises in three.
  const inspect = async (name) => {
    const c = new FakeContext();
    const a = createAudio({ contextFactory: () => c });
    await a.unlock();
    a.playCue(name);
    const oscs = [...c.nodes].filter((n) => n.kind === 'oscillator');
    const info = oscs.map((osc) => {
      const exp = osc.frequency.events.filter((e) => e.kind === 'exp').at(-1);
      return { from: osc.frequency.events[0].value, to: exp ? exp.value : osc.frequency.events[0].value };
    });
    a.dispose();
    return info;
  };
  const waiting = await inspect('waiting');
  assert.equal(waiting.length, 2);
  assert.ok(waiting.every((note) => note.from < 300 && note.to === note.from));
  const reconnecting = await inspect('reconnecting');
  assert.equal(reconnecting.length, 2);
  assert.ok(reconnecting[0].to < reconnecting[0].from, 'first note falls');
  assert.ok(reconnecting[1].to > reconnecting[1].from, 'second note rises');
  const reconnected = await inspect('reconnected');
  assert.equal(reconnected.length, 3);
  assert.ok(reconnected[0].from < reconnected[1].from && reconnected[1].from < reconnected[2].from);
  const joined = await inspect('playerJoined');
  const joinCtx = new FakeContext();
  const joinAudio = createAudio({ contextFactory: () => joinCtx });
  await joinAudio.unlock();
  joinAudio.playCue('join');
  const joinFreqs = [...joinCtx.nodes].filter((n) => n.kind === 'oscillator')
    .map((osc) => osc.frequency.events[0].value);
  joinAudio.dispose();
  assert.notDeepEqual(joined.map((note) => note.from), joinFreqs, 'playerJoined differs from join');
  const left = await inspect('playerLeft');
  assert.deepEqual(left.map((note) => note.from), [...joined.map((note) => note.from)].reverse());

  const created = ctx.created;
  audio.playCue('not a real cue');
  audio.playCue(null);
  assert.equal(ctx.created, created);
  audio.dispose();
});

test('night mode lifts sfx, leaves music and warnings to master, and restores every value exactly', async () => {
  const { ctx, audio, gain } = await unlocked();
  const compressor = [...ctx.nodes].find((node) => node.kind === 'compressor');
  assert.equal(MIX.night.threshold, -24);
  assert.equal(MIX.night.master, 0.7);
  assert.ok(MIX.night.ratio > MIX.compressor.ratio && MIX.night.ratio <= 20);
  assert.ok(MIX.night.lift > 0 && MIX.night.lift <= 5);

  const day = {
    sfx: gain.sfx.gain.value, ui: gain.ui.gain.value, music: gain.music.gain.value,
    duck: gain.duck.gain.value, sfxDuck: gain.sfxDuck.gain.value, warn: gain.warn.gain.value,
    master: gain.master.gain.value, threshold: compressor.threshold.value, ratio: compressor.ratio.value,
  };
  const lift = 10 ** (MIX.night.lift / 20);
  audio.setNightMode(true);
  assert.equal(compressor.threshold.value, MIX.night.threshold);
  assert.equal(compressor.ratio.value, MIX.night.ratio);
  assert.equal(gain.master.gain.value, MIX.night.master);
  assert.ok(Math.abs(gain.sfx.gain.value - day.sfx * lift) < 1e-12, 'sfx bus is lifted');
  assert.ok(Math.abs(gain.music.gain.value - day.music) < 1e-12, 'music is not lifted');
  assert.ok(Math.abs(gain.warn.gain.value - day.warn) < 1e-12, 'warnings only follow master');

  // A volume change while night mode is on keeps the lift.
  audio.setVolume('sfx', 0.4);
  assert.ok(Math.abs(gain.sfx.gain.value - MIX.sfx * 0.4 * lift) < 1e-12);
  assert.ok(Math.abs(gain.warn.gain.value - MIX.warn * 0.4) < 1e-12, 'warn follows sfx volume without lift');
  audio.setVolume('sfx', 0.8);
  audio.setNightMode(false);
  assert.equal(gain.sfx.gain.value, day.sfx);
  assert.equal(gain.ui.gain.value, day.ui);
  assert.equal(gain.music.gain.value, day.music);
  assert.equal(gain.duck.gain.value, day.duck);
  assert.equal(gain.sfxDuck.gain.value, day.sfxDuck);
  assert.equal(gain.warn.gain.value, day.warn);
  assert.equal(gain.master.gain.value, day.master);
  assert.equal(compressor.threshold.value, day.threshold);
  assert.equal(compressor.ratio.value, day.ratio);
  audio.dispose();

  // Set before unlock: the graph is built already in night mode.
  const nightCtx = new FakeContext();
  const before = createAudio({ contextFactory: () => nightCtx });
  before.setNightMode(true);
  await before.unlock();
  const gains = [...nightCtx.nodes].filter((node) => node.kind === 'gain');
  const nightComp = [...nightCtx.nodes].find((node) => node.kind === 'compressor');
  assert.ok(Math.abs(gains[0].gain.value - MIX.sfx * 0.8 * lift) < 1e-12);
  assert.ok(Math.abs(gains[2].gain.value - MIX.music * 0.7) < 1e-12);
  assert.ok(Math.abs(gains[5].gain.value - MIX.warn * 0.8) < 1e-12);
  assert.equal(nightComp.threshold.value, MIX.night.threshold);
  assert.equal(nightComp.ratio.value, MIX.night.ratio);
  assert.equal(gains[6].gain.value, MIX.night.master);
  before.setNightMode(false);
  assert.equal(gains[0].gain.value, MIX.sfx * 0.8);
  assert.equal(gains[5].gain.value, MIX.warn * 0.8);
  assert.equal(gains[6].gain.value, 1);
  before.dispose();
});

test('nightLevel follows the compressor curve, narrows the class range and keeps order', () => {
  const lift = 10 ** (MIX.night.lift / 20);
  // Below the night threshold after lift there is no compression, only lift and master.
  const below = MIX.night.threshold - MIX.night.lift - 6;
  assert.ok(Math.abs(nightLevel(below, true)
    - (below + MIX.night.lift + 20 * Math.log10(MIX.night.master))) < 1e-9);
  // Above the threshold the ratio and master shape a loud input.
  const loud = LEVELS.blastMega;
  const expectedNight = MIX.night.threshold
    + (loud + MIX.night.lift - MIX.night.threshold) / MIX.night.ratio
    + 20 * Math.log10(MIX.night.master);
  assert.ok(Math.abs(nightLevel(loud, true) - expectedNight) < 1e-9);
  assert.ok(nightLevel(loud, true) < nightLevel(loud, false), 'loud things get quieter at night');

  const quietDb = LEVELS.detail;
  const nightRange = nightLevel(loud, true) - nightLevel(quietDb, true);
  const dayRange = LEVELS.blastMega - LEVELS.detail;
  assert.ok(dayRange - nightRange >= 6, `night range ${nightRange} is at least 6 dB narrower`);
  assert.ok(nightRange <= 1, 'the quietest class sits at most 1 dB below the loudest');
  const loudLoss = nightLevel(loud, false) - nightLevel(loud, true);
  const quietLoss = nightLevel(quietDb, false) - nightLevel(quietDb, true);
  assert.ok(quietLoss <= loudLoss + 1, 'the quietest class loses at most 1 dB more than the loudest');
  assert.ok(nightLevel(quietDb, true) < nightLevel(loud, true), 'quietest stays below the loudest');
});

test('dispose leaves only the destination and 100 rounds of mixed events leak no nodes', async () => {
  const { ctx, audio } = await unlocked();
  const state = makeState();
  const events = [
    blastEvent(2, { chainIndex: 3 }),
    { type: 'footstep', tick: 1, playerId: 0, pos: at() },
    { type: 'bomb_placed', tick: 1, bombId: 10, ownerId: 0, pos: at(), tier: 2, variant: 'standard' },
    { type: 'taunt', tick: 1, playerId: 0 },
    { type: 'bridge_warned', tick: 1, solidId: 1, pos: at(), ticks: 120 },
  ];
  for (let round = 0; round < 100; round++) {
    state.tick += 1;
    const roundEvents = [
      { type: 'match_phase', tick: state.tick, phase: 'intro', round: round + 1 },
      ...events.map((event) => ({ ...event, tick: state.tick })),
    ];
    audio.handleEvents(roundEvents, state);
    audio.playCue('confirm');
    ctx.advance(3);
    state.tick += 180;
    audio.update();
  }
  state.bombs = [];
  audio.handleEvents([], state);
  ctx.advance(3);
  audio.update();
  audio.dispose();
  assert.equal(ctx.nodes.size, 1);
  assert.ok(ctx.nodes.has(ctx.destination));
});
