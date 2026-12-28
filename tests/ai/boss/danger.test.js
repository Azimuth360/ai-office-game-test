import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER } from '../../../src/contracts/constants.js';
import { bosses } from '../../../src/campaigns/bosses.js';
import {
  ATTACK_TIMINGS, BOSS_RULES, dangerSources,
} from '../../../src/ai/boss/index.js';
import { BOT_SOURCES, SAFE, mapsFor } from '../../../src/ai/danger.js';
import { createBot } from '../../../src/ai/index.js';
import { createSlots } from '../../../src/contracts/types.js';
import { simFor, neutralInputs } from './helpers.js';

const SOURCES = Object.freeze([...BOT_SOURCES, ...dangerSources]);

test('boss timing and rule tables match src/campaigns/bosses.js', () => {
  for (const def of Object.values(bosses)) {
    const rule = BOSS_RULES[def.id];
    assert.ok(rule, `${def.id} has a rule row`);
    assert.equal(rule.exposeRule, def.exposeRule);
    assert.deepEqual(rule.exposeTier, def.exposeTier);
    assert.deepEqual(rule.exposedTicks, def.exposedTicks);
    for (const entry of def.attacks) {
      const timing = ATTACK_TIMINGS[entry.kind];
      assert.ok(timing, `${entry.kind} has timings`);
      for (const field of ['telegraphTicks', 'activeTicks', 'radius', 'knockback']) {
        assert.equal(timing[field], entry[field], `${def.id}.${entry.kind}.${field}`);
      }
    }
  }
});

test('boss danger source paints telegraph and attack discs with the player radius', () => {
  const { sim, setup, arena } = simFor({
    campaignId: 'grandwicks-clockloft', stageId: 'wick-4', crew: 4, kind: 'human', seed: 3,
  });
  const state = sim.getState();
  state.tick = 100;
  const boss = state.boss;
  boss.pos = { x: 0, y: 0, z: 0 };
  const maps = mapsFor(arena, SOURCES);
  const { danger } = maps;

  // slam telegraph: 60 ticks, 10 already spent, radius 3.5 + player radius.
  boss.phase = 'telegraph';
  boss.attack = 'slam';
  boss.phaseTicks = 10;
  boss.targetPos = null;
  danger.update(state);
  assert.equal(danger.atPos({ x: 3.8, y: 0, z: 0 }), 50);
  assert.equal(danger.atPos({ x: 3.9, y: 0, z: 0 }), SAFE);
  assert.equal(danger.atPos({ x: 0, y: 1.4, z: 3.8 }), 50);
  assert.equal(danger.atPos({ x: 0, y: 1.6, z: 3.8 }), SAFE);

  // active slam is deadly now.
  boss.phase = 'attack';
  boss.phaseTicks = 5;
  danger.update(state);
  assert.equal(danger.atPos({ x: 3.8, y: 0, z: 0 }), 0);
  assert.equal(danger.atPos({ x: 3.9, y: 0, z: 0 }), SAFE);

  // wax target disc: 45 ticks, 20 spent, radius 2.5 + player radius.
  boss.phase = 'telegraph';
  boss.attack = 'waxSpit';
  boss.phaseTicks = 20;
  boss.targetPos = { x: 2, y: 0, z: 0 };
  danger.update(state);
  assert.equal(danger.atPos({ x: 2, y: 0, z: 0 }), 25);
  assert.equal(danger.atPos({ x: 4.8, y: 0, z: 0 }), 25);
  assert.equal(danger.atPos({ x: 4.9, y: 0, z: 0 }), SAFE);
  assert.equal(danger.atPos({ x: -4, y: 0, z: 0 }), SAFE);

  // spin during attack is round the boss.
  boss.phase = 'attack';
  boss.attack = 'spin';
  boss.phaseTicks = 2;
  boss.targetPos = null;
  danger.update(state);
  assert.equal(danger.atPos({ x: 3.3, y: 0, z: 0 }), 0);
  assert.equal(danger.atPos({ x: 3.4, y: 0, z: 0 }), SAFE);

  // exposed or hunting: no attack area, and touching the boss is not deadly.
  boss.phase = 'exposed';
  boss.attack = null;
  boss.phaseTicks = 1;
  danger.update(state);
  assert.equal(danger.atPos({ x: 3.8, y: 0, z: 0 }), SAFE);
  boss.phase = 'hunt';
  danger.update(state);
  assert.equal(danger.atPos({ x: PLAYER.radius, y: 0, z: 0 }), SAFE);
  assert.ok(setup.boss !== null);
});

test('a Normal bot in the ring of a slam leaves it before the attack starts', () => {
  const { sim, setup, arena } = simFor({
    campaignId: 'grandwicks-clockloft', stageId: 'wick-4', crew: 1, kind: 'human', seed: 4,
  });
  const state = sim.getState();
  const boss = state.boss;
  const player = state.players[0];
  player.pos = { x: boss.pos.x + 2.5, y: boss.pos.y, z: boss.pos.z };
  player.grounded = true;
  player.vel = { x: 0, y: 0, z: 0 };
  boss.phase = 'telegraph';
  boss.attack = 'slam';
  boss.phaseTicks = 0;
  boss.targetPos = null;
  const bot = createBot({ playerId: 0, difficulty: 'normal', seed: 7, arena });
  let started = false;
  for (let t = 0; t < 80 && !started; t++) {
    const current = sim.getState();
    const frame = bot.think(current);
    sim.step([frame, null, null, null, null, null, null, null], null);
    const after = sim.getState();
    if (after.boss.phase === 'attack') {
      started = true;
      const dx = after.players[0].pos.x - after.boss.pos.x;
      const dz = after.players[0].pos.z - after.boss.pos.z;
      assert.ok(Math.hypot(dx, dz) > 3.5 + PLAYER.radius,
        `player was at ${Math.hypot(dx, dz).toFixed(2)} m from the slam`);
    }
  }
  assert.equal(started, true, 'slam attack started');
  assert.ok(setup.boss.id === 'grandwick');
});

test('a Normal bot does not walk into a wax spot', () => {
  const { sim, arena } = simFor({
    campaignId: 'grandwicks-clockloft', stageId: 'wick-4', crew: 1, kind: 'human', seed: 5,
  });
  const state = sim.getState();
  const boss = state.boss;
  const player = state.players[0];
  player.pos = { x: boss.pos.x + 6, y: boss.pos.y, z: boss.pos.z };
  player.grounded = true;
  player.vel = { x: 0, y: 0, z: 0 };
  boss.phase = 'telegraph';
  boss.attack = 'waxSpit';
  boss.phaseTicks = 0;
  boss.targetPos = { x: boss.pos.x + 2, y: boss.pos.y, z: boss.pos.z };
  const bot = createBot({ playerId: 0, difficulty: 'normal', seed: 11, arena });
  let started = false;
  let closest = Infinity;
  for (let t = 0; t < 70 && !started; t++) {
    const current = sim.getState();
    const frame = bot.think(current);
    sim.step([frame, null, null, null, null, null, null, null], null);
    const after = sim.getState();
    const dx = after.players[0].pos.x - after.boss.targetPos.x;
    const dz = after.players[0].pos.z - after.boss.targetPos.z;
    closest = Math.min(closest, Math.hypot(dx, dz));
    if (after.boss.phase === 'attack') started = true;
  }
  assert.equal(started, true, 'wax attack started');
  assert.ok(closest > 2.5 + PLAYER.radius, `bot came ${closest.toFixed(2)} m from the wax`);
});

test('dangerSources are iterable and contribute the boss source', () => {
  assert.ok(dangerSources.length >= 1);
  assert.equal(typeof dangerSources[0], 'function');
});
