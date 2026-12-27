// S9 One Wick rule: a broken boss stage drops one reachable heart when crates hold no hearts.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import { createCampaignRun } from '../../../src/modes/campaign-run.js';
import { getArena } from '../../../src/arenas/index.js';
import {
  createInputFrame, createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, PLAYER, deepFreeze } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { buildWalkMap } from '../../arenas/helpers/reach.js';
import { dropsStageHearts } from '../../../src/sim/systems/boss.js';

const SEED = 0x51a7c0de;
const EPSILON = 1e-9;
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
 * @returns {{sim: object, state: object, spec: object}}
 */
function buildRealRound(stageId, crew, seed = SEED) {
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
  const sim = createSim({
    seed, arena: spec.arena, slots: spec.slots, rules: spec.rules, boss: spec.boss,
  });
  return { sim, state: sim.getState(), spec };
}

/** Adds a due bomb at the boss's feet. */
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

/**
 * Breaks every boss stage with real bombs and returns the events and heart spawns.
 * Every tick's events and state are validated.
 * @param {string} stageId
 * @param {number} crew
 * @param {number} [seed]
 * @returns {{sim: object, state: object, spec: object, events: object[],
 *   hearts: {event: object, state: object}[]}}
 */
function fightToDown(stageId, crew, seed = SEED) {
  const { sim, state, spec } = buildRealRound(stageId, crew, seed);
  const def = spec.boss;
  const events = [];
  const hearts = [];
  for (let guard = 0; guard < 1500 && state.boss.phase !== 'down'; guard++) {
    const boss = state.boss;
    let command = null;
    if (boss.phase !== 'sleep' && boss.phase !== 'down') {
      if (def.exposeRule === 'blastTier') {
        if (boss.phase === 'exposed') {
          if (boss.hp > markOf(def, boss.stage)) addBossBomb(state, 3);
        } else {
          addBossBomb(state, def.exposeTier[boss.stage - 1] ?? 2);
        }
      } else if (boss.phase === 'exposed') {
        if (boss.hp > markOf(def, boss.stage)) addBossBomb(state, 3);
      } else if (boss.phase === 'hunt') {
        command = { moveX: 0, moveZ: 0, attack: 'slam', targetPos: null };
      }
    }
    const stepEvents = sim.step(neutralFrames(), command);
    for (const event of stepEvents) {
      assert.deepEqual(validateEvent(event), []);
      events.push(event);
      if (event.type === 'pickup_spawned' && event.kind === 'heart') {
        hearts.push({ event, state: sim.snapshot() });
      }
    }
    assert.deepEqual(validate('SimState', state), [], `invalid state at tick ${state.tick}`);
  }
  assert.equal(state.boss.phase, 'down', `${stageId} crew ${crew}: boss is down`);
  assert.deepEqual(validate('SimState', state), []);
  return { sim, state, spec, events, hearts };
}

/** Checks one heart's distance, hazards, bridge and walk-map reachability from its spawn state. */
function checkHeart(stageId, spec, heart) {
  const { event, state } = heart;
  const pos = event.pos;
  const boss = state.boss.pos;
  const horizontal = len2(pos.x - boss.x, pos.z - boss.z);
  const distance = len2(horizontal, pos.y - boss.y);
  assert.ok(horizontal >= 2 - EPSILON && horizontal <= 4 + EPSILON,
    `${stageId}: heart horizontal distance ${horizontal}`);
  assert.ok(distance >= 2 - EPSILON && distance <= 4 + EPSILON,
    `${stageId}: heart distance ${distance}`);
  for (const hazard of spec.arena.hazards) {
    const inside = pos.x >= hazard.min.x && pos.x <= hazard.max.x
      && pos.z >= hazard.min.z && pos.z <= hazard.max.z;
    assert.equal(inside, false, `${stageId}: heart is inside a hazard or belt`);
  }
  for (const solid of spec.arena.solids) {
    if (solid.kind !== 'bridge') continue;
    const onDeck = pos.x >= solid.min.x && pos.x <= solid.max.x
      && pos.z >= solid.min.z && pos.z <= solid.max.z
      && Math.abs(pos.y - solid.max.y) <= EPSILON;
    assert.equal(onDeck, false, `${stageId}: heart is on a bridge`);
  }
  const map = buildWalkMap(spec.arena, { state });
  assert.equal(map.isClear(pos), true, `${stageId}: heart at ${JSON.stringify(pos)} is clear`);
  const reach = map.from(spec.arena.spawns[0]);
  assert.equal(reach.reaches(pos), true, `${stageId}: heart at ${JSON.stringify(pos)} is reachable`);
}

test('wick-1, wick-2 and wick-4 drop three reachable hearts for crews of 1 and 4', () => {
  for (const stageId of ['wick-1', 'wick-2', 'wick-4']) {
    for (const crew of [1, 4]) {
      const result = fightToDown(stageId, crew);
      assert.equal(result.spec.arena.crates.some((crate) => crate.loot === 'heart'), false);
      assert.equal(dropsStageHearts({ arena: result.spec.arena, state: result.state }), true);
      assert.equal(result.hearts.length, 3, `${stageId} crew ${crew}: three hearts`);
      const ids = result.hearts.map((heart) => heart.event.pickupId);
      assert.equal(new Set(ids).size, 3);
      for (const heart of result.hearts) checkHeart(stageId, result.spec, heart);
      const finalHearts = result.state.pickups.filter((pickup) => pickup.kind === 'heart');
      assert.equal(finalHearts.length, 3, `${stageId} crew ${crew}: hearts did not vanish early`);
      for (const pickup of finalHearts) assert.ok(Number.isInteger(pickup.age) && pickup.age >= 0);
      for (const id of ids) {
        assert.ok(finalHearts.some((pickup) => pickup.id === id));
      }
    }
  }
});

test('fuse-4 and demo-4 drop no stage hearts because their crates hold hearts', () => {
  for (const stageId of ['fuse-4', 'demo-4']) {
    for (const crew of [1, 4]) {
      const result = fightToDown(stageId, crew);
      assert.equal(result.spec.arena.crates.some((crate) => crate.loot === 'heart'), true);
      assert.equal(dropsStageHearts({ arena: result.spec.arena, state: result.state }), false);
      assert.equal(result.hearts.length, 0, `${stageId} crew ${crew}: no stage heart`);
      assert.equal(result.state.pickups.some((pickup) => pickup.kind === 'heart'), false);
    }
  }
});

test('the same seed gives the same heart places on every One Wick boss stage', () => {
  for (const stageId of ['wick-1', 'wick-2', 'wick-4']) {
    for (const crew of [1, 4]) {
      const first = fightToDown(stageId, crew);
      const second = fightToDown(stageId, crew);
      assert.equal(first.hearts.length, 3);
      assert.deepEqual(
        first.hearts.map((heart) => heart.event.pos),
        second.hearts.map((heart) => heart.event.pos),
        `${stageId} crew ${crew}`,
      );
      assert.deepEqual(
        first.hearts.map((heart) => heart.event.tick),
        second.hearts.map((heart) => heart.event.tick),
      );
    }
  }
});

test('a dropped heart is a normal pickup: full hearts consume it and it waits indefinitely', () => {
  const result = fightToDown('wick-1', 1);
  assert.equal(result.hearts.length, 3);
  const { sim, state } = result;
  const beforeAges = state.pickups
    .filter((pickup) => pickup.kind === 'heart')
    .map((pickup) => pickup.age);
  for (let tick = 0; tick < 120; tick++) {
    const events = sim.step(neutralFrames());
    for (const event of events) assert.deepEqual(validateEvent(event), []);
  }
  const waiting = state.pickups.filter((pickup) => pickup.kind === 'heart');
  assert.equal(waiting.length, 3, 'hearts wait without expiring');
  for (let index = 0; index < waiting.length; index++) {
    assert.ok(waiting[index].age > beforeAges[index]);
  }
  const target = waiting[0];
  const player = state.players[0];
  assert.equal(player.hearts, PLAYER.maxHearts, 'crew starts the test at full hearts');
  player.pos = { x: target.pos.x, y: target.pos.y, z: target.pos.z };
  player.vel = { x: 0, y: 0, z: 0 };
  const events = sim.step(neutralFrames());
  for (const event of events) assert.deepEqual(validateEvent(event), []);
  const taken = events.find((event) => event.type === 'pickup_taken');
  assert.ok(taken);
  assert.equal(taken.pickupId, target.id);
  assert.equal(taken.kind, 'heart');
  assert.equal(taken.playerId, 0);
  assert.equal(player.hearts, PLAYER.maxHearts, 'full hearts stay at the cap');
  assert.equal(state.pickups.some((pickup) => pickup.id === target.id), false);
});
