// S9 boss-stage rules: one mutator per boss stage at chaos 0, with the same warning lead as chaos.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import { createCampaignRun } from '../../../src/modes/campaign-run.js';
import { getArena } from '../../../src/arenas/index.js';
import {
  createInputFrame, createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import {
  BOMB, BOMB_PHYSICS, BUTTON, ENUMS, MUTATORS, MUTATOR_WARN_TICKS, deepFreeze,
} from '../../../src/contracts/constants.js';
import { addBomb } from '../mutators/helpers.js';
import { createScriptedDriver } from '../helpers/arena.js';

const SEED = 0x51a7c0de;
const STAGES = {
  'fuse-4': { campaignId: 'fuse-gauntlet', stage: 3, arenaId: 'nullspire' },
  'demo-4': { campaignId: 'demolition-rush', stage: 3, arenaId: 'cinderkettle' },
  'wick-1': { campaignId: 'grandwicks-clockloft', stage: 0, arenaId: 'nullspire' },
  'wick-2': { campaignId: 'grandwicks-clockloft', stage: 1, arenaId: 'cinderkettle' },
  'wick-4': { campaignId: 'grandwicks-clockloft', stage: 3, arenaId: 'clockloft' },
};

const neutralFrames = () => Array.from({ length: 8 }, () => createInputFrame());
const markOf = (def, stage) => (stage >= 3 ? 0 : def.stageHp[stage]);

/**
 * Builds a real campaign round through createCampaignRun(...).setupRound(1, ...).
 * @param {string} stageId
 * @param {number} crew
 * @param {number} [seed]
 * @param {string[]|null} [mutators]   replaces the stage's own mutator list
 * @returns {{sim: object, state: object, spec: object}}
 */
function buildRealRound(stageId, crew, seed = SEED, mutators = null) {
  const info = STAGES[stageId];
  const slots = createSlots(Array.from({ length: crew }, () => 'human'));
  const config = deepFreeze({
    mode: 'campaign', teamMode: 'coop', arenaId: info.arenaId, seed, slots,
    roundsToWin: 1, campaignId: info.campaignId, stage: info.stage,
    rules: createMatchRules(),
  });
  const base = deepFreeze({
    arena: getArena(info.arenaId), slots, rules: createMatchRules(), boss: null,
    objective: { kind: 'lastStanding', target: 1, clockTicks: 0 },
  });
  const spec = createCampaignRun(config).setupRound(1, base);
  if (mutators !== null) spec.rules.mutators = [...mutators];
  const sim = createSim({
    seed, arena: spec.arena, slots: spec.slots, rules: spec.rules, boss: spec.boss,
  });
  return { sim, state: sim.getState(), spec };
}

/** Adds a due bomb at the boss's feet, exactly where the fight helper needs it. */
function addBossBomb(state, tier) {
  const boss = state.boss;
  const radius = BOMB.radius[tier - 1];
  state.bombs.push({
    id: state.nextId++,
    ownerId: 0,
    tier,
    variant: 'standard',
    phase: 'resting',
    pos: { x: boss.pos.x, y: boss.pos.y + radius, z: boss.pos.z },
    vel: { x: 0, y: 0, z: 0 },
    fuseTicks: 0,
    blastRadius: BOMB.blastRadius[tier - 1],
    remote: false,
    carrierId: null,
    hops: 0,
  });
}

/** Adds expose or damage bombs for a real boss, following its own expose rule. */
function bombBoss(state, spec, commandFor) {
  const boss = state.boss;
  const def = spec.boss;
  if (boss.phase === 'sleep' || boss.phase === 'down') return null;
  if (def.exposeRule === 'blastTier') {
    if (boss.phase === 'exposed') {
      if (boss.hp > markOf(def, boss.stage)) addBossBomb(state, 3);
    } else {
      addBossBomb(state, def.exposeTier[boss.stage - 1] ?? 2);
    }
    return null;
  }
  if (boss.phase === 'exposed') {
    if (boss.hp > markOf(def, boss.stage)) addBossBomb(state, 3);
    return null;
  }
  if (boss.phase === 'hunt') return commandFor ? commandFor(state) : null;
  return null;
}

function collectMutatorEvents(events) {
  const warnings = events.filter((event) => event.type === 'mutator_warned');
  const starts = events.filter((event) => event.type === 'mutator_started');
  const ends = events.filter((event) => event.type === 'mutator_ended');
  return { warnings, starts, ends };
}

function checkMutatorEvents(events, ids, durations) {
  const { warnings, starts, ends } = collectMutatorEvents(events);
  assert.deepEqual(starts.map((event) => event.mutatorId), ids);
  assert.deepEqual(warnings.map((event) => event.mutatorId), ids);
  assert.deepEqual(ends.map((event) => event.mutatorId), ids);
  for (const warning of warnings) assert.equal(warning.ticks, MUTATOR_WARN_TICKS);
  for (let i = 0; i < starts.length; i++) {
    assert.equal(starts[i].ticks, durations[i]);
    assert.equal(ends[i].tick, starts[i].tick + durations[i]);
    assert.equal(warnings[i].tick, starts[i].tick - MUTATOR_WARN_TICKS);
  }
  return { warnings, starts, ends };
}

test('fuse-4 crews of 1 and 4 get three Popcorn Rains in a whole fight at the right ticks', () => {
  for (const crew of [1, 4]) {
    const { sim, state, spec } = buildRealRound('fuse-4', crew);
    const events = [];
    let startsSoFar = 0;
    let endsSoFar = 0;
    for (let guard = 0; guard < 3200; guard++) {
      const nextTick = state.tick + 1;
      const boss = state.boss;
      if (nextTick >= 790 && boss.phase !== 'sleep' && boss.phase !== 'down') {
        const allow = boss.stage < 3 || startsSoFar >= 3;
        if (allow) bombBoss(state, spec);
      }
      const stepEvents = sim.step(neutralFrames());
      for (const event of stepEvents) {
        assert.deepEqual(validateEvent(event), []);
        events.push(event);
        if (event.type === 'mutator_started') startsSoFar += 1;
        if (event.type === 'mutator_ended') endsSoFar += 1;
      }
      if (state.tick % 30 === 0) assert.deepEqual(validate('SimState', state), []);
      if (state.boss.phase === 'down' && startsSoFar >= 3 && endsSoFar >= 3) break;
    }
    assert.deepEqual(validate('SimState', state), []);
    assert.equal(state.boss.phase, 'down');

    const wake = events.find((event) => event.type === 'boss_changed' && event.phase === 'hunt');
    const stage2 = events.find((event) => event.type === 'boss_changed' && event.stage === 2);
    const stage3 = events.find((event) => event.type === 'boss_changed' && event.stage === 3);
    assert.ok(wake && stage2 && stage3 && stage2.tick < stage3.tick);
    const due = [wake.tick + 600, stage2.tick + 600, stage3.tick + 600];
    const duration = MUTATORS.popcornRain.ticks;
    const expectedStarts = [due[0], Math.max(due[1], due[0] + duration)];
    expectedStarts.push(Math.max(due[2], expectedStarts[1] + duration));
    const expected = checkMutatorEvents(events, ['popcornRain', 'popcornRain', 'popcornRain'],
      [duration, duration, duration]);
    assert.deepEqual(expected.starts.map((event) => event.tick), expectedStarts);
    assert.deepEqual(expected.ends.map((event) => event.tick),
      expectedStarts.map((tick) => tick + duration));
    assert.deepEqual(state.mutators, []);
  }
});

test('fuse-4 stages that break fast still start one rain per stage and wait for the active one', () => {
  const { sim, state, spec } = buildRealRound('fuse-4', 4);
  const events = [];
  for (let guard = 0; guard < 3200; guard++) {
    const nextTick = state.tick + 1;
    const boss = state.boss;
    if (nextTick >= 181 && boss.phase !== 'sleep' && boss.stage < 3) bombBoss(state, spec);
    const stepEvents = sim.step(neutralFrames());
    for (const event of stepEvents) {
      assert.deepEqual(validateEvent(event), []);
      events.push(event);
    }
    if (state.tick % 30 === 0) assert.deepEqual(validate('SimState', state), []);
    const { starts, ends } = collectMutatorEvents(events);
    if (starts.length >= 3 && ends.length >= 3) break;
  }
  assert.deepEqual(validate('SimState', state), []);
  assert.equal(state.boss.stage, 3);
  assert.notEqual(state.boss.phase, 'down');
  const wake = events.find((event) => event.type === 'boss_changed' && event.phase === 'hunt');
  const stage2 = events.find((event) => event.type === 'boss_changed' && event.stage === 2);
  const stage3 = events.find((event) => event.type === 'boss_changed' && event.stage === 3);
  assert.ok(wake && stage2 && stage3);
  assert.ok(stage2.tick - wake.tick < 600, 'stage 1 broke fast');
  assert.ok(stage3.tick - stage2.tick < 600, 'stage 2 broke fast');
  const duration = MUTATORS.popcornRain.ticks;
  const due = [wake.tick + 600, stage2.tick + 600, stage3.tick + 600];
  const expectedStarts = [due[0], Math.max(due[1], due[0] + duration)];
  expectedStarts.push(Math.max(due[2], expectedStarts[1] + duration));
  const expected = checkMutatorEvents(
    events, ['popcornRain', 'popcornRain', 'popcornRain'], [duration, duration, duration],
  );
  assert.deepEqual(expected.starts.map((event) => event.tick), expectedStarts);
});

test('a stage that never breaks starts one rain only, and a fast boss down starts none', () => {
  {
    const { sim, state } = buildRealRound('fuse-4', 1);
    const events = [];
    for (let tick = 1; tick <= 2500; tick++) {
      for (const event of sim.step(neutralFrames())) {
        assert.deepEqual(validateEvent(event), []);
        events.push(event);
      }
      if (tick % 60 === 0) assert.deepEqual(validate('SimState', state), []);
    }
    assert.deepEqual(validate('SimState', state), []);
    assert.equal(state.boss.stage, 1);
    assert.notEqual(state.boss.phase, 'down');
    const wake = events.find((event) => event.type === 'boss_changed' && event.phase === 'hunt');
    assert.ok(wake);
    const duration = MUTATORS.popcornRain.ticks;
    const expected = checkMutatorEvents(events, ['popcornRain'], [duration]);
    assert.equal(expected.starts[0].tick, wake.tick + 600);
    assert.equal(expected.ends[0].tick, wake.tick + 600 + duration);
  }
  {
    const { sim, state, spec } = buildRealRound('fuse-4', 1);
    const events = [];
    for (let tick = 1; tick <= 900; tick++) {
      const boss = state.boss;
      if (tick >= 181 && boss.phase !== 'sleep' && boss.phase !== 'down') bombBoss(state, spec);
      for (const event of sim.step(neutralFrames())) {
        assert.deepEqual(validateEvent(event), []);
        events.push(event);
      }
      if (tick % 30 === 0) assert.deepEqual(validate('SimState', state), []);
    }
    assert.deepEqual(validate('SimState', state), []);
    assert.equal(state.boss.phase, 'down');
    const down = events.find((event) => event.type === 'boss_changed' && event.phase === 'down');
    assert.ok(down && down.tick < 600, 'boss went down before any warning');
    assert.deepEqual(collectMutatorEvents(events).starts, []);
    assert.deepEqual(collectMutatorEvents(events).warnings, []);
    assert.deepEqual(collectMutatorEvents(events).ends, []);
    assert.deepEqual(state.mutators, []);
    assert.equal(state.nextMutator, null);
  }
});

test('boss down stops new stage starts while an announced drop still falls', () => {
  const { sim, state, spec } = buildRealRound('fuse-4', 1);
  const events = [];
  const newBombs = [];
  let warnTick = null;
  let downTick = null;
  for (let tick = 1; tick <= 1500; tick++) {
    const boss = state.boss;
    if (warnTick !== null && tick > warnTick && boss.phase !== 'sleep' && boss.phase !== 'down') {
      bombBoss(state, spec);
    }
    const before = new Set(state.bombs.map((bomb) => bomb.id));
    const stepEvents = sim.step(neutralFrames());
    for (const event of stepEvents) {
      assert.deepEqual(validateEvent(event), []);
      events.push(event);
      if (event.type === 'drop_warned' && warnTick === null) warnTick = event.tick;
      if (event.type === 'boss_changed' && event.phase === 'down') downTick = event.tick;
    }
    for (const bomb of state.bombs) {
      if (!before.has(bomb.id)) newBombs.push({ tick, bomb: structuredClone(bomb) });
    }
    if (tick % 30 === 0) assert.deepEqual(validate('SimState', state), []);
  }
  assert.deepEqual(validate('SimState', state), []);
  assert.ok(warnTick !== null && downTick !== null);
  assert.ok(downTick > warnTick, 'boss went down after the drop was announced');
  const duration = MUTATORS.popcornRain.ticks;
  const wake = events.find((event) => event.type === 'boss_changed' && event.phase === 'hunt');
  assert.ok(wake);
  const expected = checkMutatorEvents(events, ['popcornRain'], [duration]);
  assert.equal(expected.starts[0].tick, wake.tick + 600);
  assert.equal(expected.ends[0].tick, wake.tick + 600 + duration);
  const drop = newBombs.find((entry) => entry.tick === warnTick + MUTATORS.popcornRain.telegraphTicks);
  assert.ok(drop, 'the drop announced before the boss went down still fell');
  assert.equal(drop.bomb.ownerId, null);
  assert.equal(drop.bomb.tier, 1);
  assert.equal(drop.bomb.variant, 'standard');
});

test('the crew bombs and the rain never pass the active bomb cap, and rain skips at the cap', () => {
  const { sim, state, spec } = buildRealRound('fuse-4', 4);
  assert.equal(spec.rules.chaos, 0);
  const spot = spec.arena.rivalSpawns[0];
  const radius = BOMB.radius[0];
  for (let index = 0; index < BOMB_PHYSICS.maxActiveBombs - 1; index++) {
    addBomb(state, {
      ownerId: null,
      tier: 1,
      variant: 'standard',
      pos: { x: spot.x, y: spot.y + radius, z: spot.z },
      fuseTicks: 100000,
    });
  }
  assert.equal(state.bombs.length, BOMB_PHYSICS.maxActiveBombs - 1);
  const events = [];
  const newBombs = [];
  let maxBombs = state.bombs.length;
  for (let tick = 1; tick <= 940; tick++) {
    const frames = neutralFrames();
    if (tick === 1) {
      for (let id = 0; id < 4; id++) {
        frames[id] = createInputFrame({ pressed: BUTTON.BOMB });
      }
    }
    const before = new Set(state.bombs.map((bomb) => bomb.id));
    const stepEvents = sim.step(frames);
    for (const event of stepEvents) {
      assert.deepEqual(validateEvent(event), []);
      events.push(event);
    }
    for (const bomb of state.bombs) {
      if (!before.has(bomb.id) && bomb.ownerId === null) {
        newBombs.push({ tick, id: bomb.id });
      }
    }
    maxBombs = Math.max(maxBombs, state.bombs.length);
    assert.ok(state.bombs.length <= BOMB_PHYSICS.maxActiveBombs,
      `bomb cap exceeded at tick ${tick}: ${state.bombs.length}`);
    if (tick % 30 === 0) assert.deepEqual(validate('SimState', state), []);
  }
  assert.deepEqual(validate('SimState', state), []);
  assert.equal(maxBombs, BOMB_PHYSICS.maxActiveBombs);
  assert.equal(events.filter((event) => event.type === 'bomb_placed').length, 1,
    'only one crew bomb found the one free slot');
  const warnings = events.filter((event) => event.type === 'drop_warned');
  assert.ok(warnings.length >= 2);
  const firstSpawn = warnings[0].tick + MUTATORS.popcornRain.telegraphTicks;
  const secondSpawn = warnings[1].tick + MUTATORS.popcornRain.telegraphTicks;
  assert.deepEqual(newBombs.map((entry) => entry.tick), [firstSpawn],
    `rain spawned only until the cap and skipped at ${secondSpawn}`);
});

test('no boss and chaos 0 means no rain whatever the list says', () => {
  for (const crew of [1, 4]) {
    const info = STAGES['fuse-4'];
    const slots = createSlots(Array.from({ length: crew }, () => 'human'));
    const config = deepFreeze({
      mode: 'campaign', teamMode: 'coop', arenaId: info.arenaId, seed: SEED, slots,
      roundsToWin: 1, campaignId: info.campaignId, stage: info.stage,
      rules: createMatchRules(),
    });
    const base = deepFreeze({
      arena: getArena(info.arenaId), slots, rules: createMatchRules(), boss: null,
      objective: { kind: 'lastStanding', target: 1, clockTicks: 0 },
    });
    const spec = createCampaignRun(config).setupRound(1, base);
    assert.deepEqual(spec.rules.mutators, ['popcornRain']);
    const sim = createSim({
      seed: SEED, arena: spec.arena, slots: spec.slots, rules: spec.rules, boss: null,
    });
    const state = sim.getState();
    for (let tick = 1; tick <= 1200; tick++) {
      for (const event of sim.step(neutralFrames())) {
        assert.deepEqual(validateEvent(event), []);
        assert.notEqual(event.type, 'mutator_warned');
        assert.notEqual(event.type, 'mutator_started');
        assert.notEqual(event.type, 'mutator_ended');
        assert.notEqual(event.type, 'drop_warned');
      }
      if (tick % 60 === 0) assert.deepEqual(validate('SimState', state), []);
    }
    assert.deepEqual(validate('SimState', state), []);
    assert.equal(state.aux.mutators, undefined);
    assert.equal(state.rng, SEED);
  }
});

test('chaos 2 to 3 still runs the ordinary schedule with a boss present', () => {
  for (const crew of [1, 4]) {
    const { sim, state } = buildRealRound('demo-4', crew);
    const events = [];
    for (let tick = 1; tick <= 1210; tick++) {
      for (const event of sim.step(neutralFrames())) {
        assert.deepEqual(validateEvent(event), []);
        events.push(event);
      }
      if (tick % 60 === 0) assert.deepEqual(validate('SimState', state), []);
    }
    assert.deepEqual(validate('SimState', state), []);
    const warnings = events.filter((event) => event.type === 'mutator_warned');
    const starts = events.filter((event) => event.type === 'mutator_started');
    assert.equal(warnings.length, 1);
    assert.equal(starts.length, 1);
    assert.equal(warnings[0].tick, 1080);
    assert.equal(starts[0].tick, 1200);
    assert.equal(warnings[0].mutatorId, starts[0].mutatorId);
    assert.equal(state.mutators.length, 1);
    assert.equal(state.boss.phase, 'hunt');
  }
});

test('One Wick boss stages list no mutators, so a whole fight starts none', () => {
  for (const stageId of ['wick-1', 'wick-2', 'wick-4']) {
    const { sim, state, spec } = buildRealRound(stageId, 1);
    assert.equal(spec.rules.chaos, 0);
    assert.deepEqual(spec.rules.mutators, [], stageId);
    const events = [];
    for (let tick = 1; tick <= 1200; tick++) {
      const command = state.boss.stage < 2
        ? bombBoss(state, spec, () => ({ moveX: 0, moveZ: 0, attack: 'slam', targetPos: null })) : null;
      events.push(...sim.step(neutralFrames(), command));
    }
    assert.equal(state.boss.stage, 2, `${stageId}: the first stage broke`);
    const { warnings, starts } = collectMutatorEvents(events);
    assert.deepEqual([...warnings, ...starts], [], `${stageId}: no mutator is warned or started`);
  }
});

test('the mutator list is used in its own order, one per boss stage', () => {
  const list = ['greasedFloor', 'moonBoots', 'popcornRain'];
  const { sim, state, spec } = buildRealRound('wick-4', 1, SEED, list);
  assert.equal(spec.rules.chaos, 0);
  const events = [];
  for (let guard = 0; guard < 3200; guard++) {
    const nextTick = state.tick + 1;
    const boss = state.boss;
    if (nextTick >= 181 && boss.phase !== 'sleep' && boss.phase !== 'down' && boss.stage < 3) {
      bombBoss(state, spec);
    }
    let command = null;
    if (boss.phase === 'exposed') {
      if (boss.hp > markOf(spec.boss, boss.stage)) addBossBomb(state, 3);
    } else if (boss.phase === 'hunt' && boss.stage < 3) {
      command = { moveX: 0, moveZ: 0, attack: 'slam', targetPos: null };
    }
    for (const event of sim.step(neutralFrames(), command)) {
      assert.deepEqual(validateEvent(event), []);
      events.push(event);
    }
    if (state.tick % 30 === 0) assert.deepEqual(validate('SimState', state), []);
    const { starts, ends } = collectMutatorEvents(events);
    if (starts.length >= 3 && ends.length >= 3) break;
  }
  assert.deepEqual(validate('SimState', state), []);
  assert.equal(state.boss.stage, 3);
  assert.notEqual(state.boss.phase, 'down');
  const ids = [list[0], list[1], list[2]];
  const durations = ids.map((id) => MUTATORS[id].ticks);
  const expected = checkMutatorEvents(events, ids, durations);
  const wake = events.find((event) => event.type === 'boss_changed' && event.phase === 'hunt');
  const stage2 = events.find((event) => event.type === 'boss_changed' && event.stage === 2);
  const stage3 = events.find((event) => event.type === 'boss_changed' && event.stage === 3);
  assert.ok(wake && stage2 && stage3);
  const due = [wake.tick + 600, stage2.tick + 600, stage3.tick + 600];
  const expectedStarts = [due[0], Math.max(due[1], due[0] + durations[0])];
  expectedStarts.push(Math.max(due[2], expectedStarts[1] + durations[1]));
  assert.deepEqual(expected.starts.map((event) => event.tick), expectedStarts);
});

// Measured on the untouched tree before any S9 edit with createScriptedDriver, 4 humans, seed 0x51a7c0de,
// boss null, classicStats true, preset none, roundTicks 7200, suddenDeath true, 1,200 ticks per run.
// All 14 hashes still match; rule 3 did not change any of these scripted runs (none had a piece scrape a
// surviving crate twice in one flight), so there are no rule-3 exceptions in this table.
const NO_BOSS_HASHES = {
  graybox: { 0: '8ffbab09', 3: '8b57b3f5' },
  mossgear: { 0: '3c73d92a', 3: '88e87ef7' },
  tidelock: { 0: 'f0c1a0f9', 3: '40b1c985' },
  cinderkettle: { 0: '013e0383', 3: '0a0c8010' },
  nullspire: { 0: '0a53d7d1', 3: '2f98c91e' },
  wickwell: { 0: '967f107c', 3: 'c282a6b8' },
  clockloft: { 0: 'b0538423', 3: '5ddc1579' },
};

test('no boss: 1,200-tick hashes on every arena at chaos 0 and 3 match the pre-change table', () => {
  for (const arenaId of ENUMS.ArenaId) {
    for (const chaos of [0, 3]) {
      const arena = getArena(arenaId);
      const slots = createSlots(['human', 'human', 'human', 'human']);
      slots.forEach((slot, id) => {
        slot.team = id;
        slot.loadout = {
          bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
        };
      });
      const sim = createSim({
        seed: SEED,
        arena,
        slots,
        rules: createMatchRules({
          chaos, startHearts: 3, classicStats: true, preset: 'none', roundTicks: 7200,
          suddenDeath: true,
        }),
        boss: null,
      });
      const driver = createScriptedDriver();
      for (let tick = 1; tick <= 1200; tick++) {
        for (const event of sim.step(driver.inputs(sim.getState(), tick))) {
          assert.deepEqual(validateEvent(event), []);
        }
      }
      assert.deepEqual(validate('SimState', sim.getState()), []);
      assert.equal(sim.hash(), NO_BOSS_HASHES[arenaId][chaos],
        `${arenaId} chaos ${chaos} at 1,200 ticks`);
    }
  }
});
