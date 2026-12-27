// S7 walking, permanent floors, crates and blocking.
import test from 'node:test';
import assert from 'node:assert/strict';

import { blockers as bossBlockers } from '../../../src/sim/systems/boss.js';
import { bosses } from '../../../src/campaigns/bosses.js';
import { BOSS, PLAYER } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import {
  at, bossSim, flatArena, neutralFrames, place, step, wakeBoss,
} from './helpers.js';

const cmd = (moveX, moveZ, attack = null, targetPos = null) => ({ moveX, moveZ, attack, targetPos });

function arenaWith({ solids = null, crates = [] } = {}) {
  const arena = flatArena();
  if (solids !== null) arena.solids = solids;
  arena.crates = crates;
  return arena;
}

test('sleep wakes within 8 m sideways, after 180 ticks, or from a reaching blast', () => {
  const near = bossSim();
  const nearState = near.getState();
  place(nearState.players[0], 8.05, 0, 0);
  step(near);
  assert.equal(nearState.boss.phase, 'sleep');
  place(nearState.players[0], 7.95, 0, 0);
  const events = step(near);
  assert.equal(nearState.boss.phase, 'hunt');
  assert.equal(events.filter((e) => e.type === 'boss_changed').length, 1);
  assert.equal(events.find((e) => e.type === 'boss_changed').phase, 'hunt');

  const timed = bossSim();
  const timedState = timed.getState();
  place(timedState.players[0], -20, 0, -20);
  for (let i = 0; i < 179; i++) step(timed);
  assert.equal(timedState.boss.phase, 'sleep');
  step(timed);
  assert.equal(timedState.boss.phase, 'hunt');

  const blasted = bossSim();
  const blastedState = blasted.getState();
  place(blastedState.players[0], -20, 0, -20);
  blastedState.bombs.push({
    id: blastedState.nextId++, ownerId: null, tier: 1, variant: 'standard', phase: 'resting',
    pos: at(0, 0.32, 0), vel: at(0, 0, 0), fuseTicks: 0, blastRadius: 2.25,
    remote: false, carrierId: null, hops: 0,
  });
  step(blasted);
  assert.equal(blastedState.boss.phase, 'hunt');
  assert.equal(blastedState.boss.hp, bosses.overwick.maxHp);

  const sleptBlast = bossSim();
  const sleptState = sleptBlast.getState();
  place(sleptState.players[0], -20, 0, -20);
  sleptState.bombs.push({
    id: sleptState.nextId++, ownerId: null, tier: 3, variant: 'standard', phase: 'resting',
    pos: at(40, 0.75, 0), vel: at(0, 0, 0), fuseTicks: 0, blastRadius: 4.75,
    remote: false, carrierId: null, hops: 0,
  });
  step(sleptBlast);
  assert.equal(sleptState.boss.phase, 'sleep');
});

test('hunt walks at def.speed and faces the walk direction', () => {
  const sim = bossSim();
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  boss.pos = at(0, 0, 0);
  boss.vel = at(0, 0, 0);
  const before = { ...boss.pos };
  step(sim, neutralFrames(), cmd(1, 0));
  assert.ok(Math.abs(boss.pos.x - before.x - bosses.overwick.speed / 60) < 1e-9);
  assert.equal(boss.pos.y, 0);
  assert.deepEqual(boss.facing, { x: 1, z: 0 });

  step(sim, neutralFrames(), cmd(0, -1));
  assert.deepEqual(boss.facing, { x: 0, z: -1 });
  assert.ok(boss.pos.z < before.z);
});

test('walking refuses bridges, crumbles and voids, and never drops more than 0.8 m', () => {
  const floor = {
    id: 101, kind: 'floor', min: at(-20, -1, -20), max: at(0, 0, 20), destructible: false,
    coverClass: 'none', maxHp: 0, toppleable: false,
  };
  for (const kind of ['bridge', 'crumble']) {
    const deck = {
      id: 102, kind, min: at(0, -1, -20), max: at(20, 0, 20), destructible: true,
      coverClass: 'light', maxHp: 2, toppleable: false,
    };
    const sim = bossSim({ arena: arenaWith({ solids: [floor, deck] }) });
    const state = sim.getState();
    const boss = state.boss;
    boss.pos = at(-3, 0, 0);
    place(state.players[0], -6, 0, 0);
    step(sim);
    assert.equal(boss.phase, 'hunt');
    place(state.players[0], -20, 0, -20);
    for (let i = 0; i < 120; i++) step(sim, neutralFrames(), cmd(1, 0));
    assert.ok(boss.pos.x <= -1.2 + 1e-9, `${kind}: boss stopped before the deck, x=${boss.pos.x}`);
    assert.equal(boss.pos.y, 0);
  }

  const high = {
    id: 102, kind: 'floor', min: at(0, 0, -20), max: at(20, 0.9, 20), destructible: false,
    coverClass: 'none', maxHp: 0, toppleable: false,
  };
  const dropSim = bossSim({ arena: arenaWith({ solids: [floor, high] }) });
  const dropState = dropSim.getState();
  const dropBoss = dropState.boss;
  dropBoss.pos = at(-3, 0, 0);
  place(dropState.players[0], -6, 0, 0);
  step(dropSim);
  place(dropState.players[0], -20, 0, -20);
  for (let i = 0; i < 120; i++) step(dropSim, neutralFrames(), cmd(1, 0));
  assert.ok(dropBoss.pos.x <= -1.2 + 1e-9);
  assert.equal(dropBoss.pos.y, 0);

  const voidArena = arenaWith({
    solids: [{
      id: 101, kind: 'floor', min: at(-20, -1, -20), max: at(-2, 0, 20), destructible: false,
      coverClass: 'none', maxHp: 0, toppleable: false,
    }],
  });
  const voidSim = bossSim({ arena: voidArena });
  const voidState = voidSim.getState();
  const voidBoss = voidState.boss;
  voidBoss.pos = at(-4, 0, 0);
  place(voidState.players[0], -7, 0, 0);
  step(voidSim);
  place(voidState.players[0], -20, 0, -20);
  for (let i = 0; i < 200; i++) step(voidSim, neutralFrames(), cmd(1, 0));
  assert.ok(voidBoss.pos.x <= -3.2 + 1e-9, `void edge stops probes, x=${voidBoss.pos.x}`);
});

test('diagonal walking tries x alone and z alone when one axis is refused', () => {
  const arena = flatArena();
  arena.solids.push({
    id: 102, kind: 'floor', min: at(8, 0, -20), max: at(20, 0.9, 20), destructible: false,
    coverClass: 'none', maxHp: 0, toppleable: false,
  });
  const sim = bossSim({ arena });
  const state = sim.getState();
  const boss = state.boss;
  const startX = 6.79;
  boss.pos = at(startX, 0, 0);
  place(state.players[0], 3, 0, 0);
  step(sim);
  place(state.players[0], -20, 0, -20);
  const startZ = boss.pos.z;
  for (let i = 0; i < 30; i++) step(sim, neutralFrames(), cmd(1, 1));
  assert.ok(boss.pos.z > startZ, 'z alone still moved');
  assert.ok(boss.pos.x <= startX + 1e-9, 'x toward the step was refused');
});

test('crates in the boss path break once with byId null and fire the crate hook', () => {
  const arena = arenaWith({
    crates: [{ id: 301, pos: at(3, 0, 0), loot: 'bombUp', maxHp: 1 }],
  });
  const sim = bossSim({ arena });
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  boss.pos = at(0, 0, 0);
  const crate = state.crates[0];
  let broken = [];
  for (let i = 0; i < 90; i++) {
    const events = step(sim, neutralFrames(), cmd(1, 0));
    broken = broken.concat(events.filter((e) => e.type === 'crate_broken'));
    if (!crate.alive) break;
  }
  assert.equal(crate.alive, false);
  assert.equal(crate.hp, 0);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].crateId, crate.id);
  assert.equal(broken[0].byId, null);
  assert.ok(state.pickups.some((pickup) => pickup.kind === 'bombUp'), 'onCrateBroken ran');
  const later = step(sim, neutralFrames(), cmd(1, 0));
  assert.equal(later.some((e) => e.type === 'crate_broken'), false);
});

test('blockers box players, bombs and debris, never the boss, and disappear when down', () => {
  const def = bosses.overwick;
  const sim = bossSim();
  const state = sim.getState();
  const boss = state.boss;
  boss.pos = at(2, 0, 3);
  const ctx = { state, config: { boss: def } };
  const boxes = bossBlockers(ctx, state.players[0]);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].id, 0);
  assert.equal(boxes[0].surface, 'boss');
  assert.deepEqual(boxes[0].min, { x: 2 - def.radius, y: 0, z: 3 - def.radius });
  assert.deepEqual(boxes[0].max, { x: 2 + def.radius, y: def.height, z: 3 + def.radius });
  assert.deepEqual(bossBlockers(ctx, boss), []);
  assert.equal(bossBlockers(ctx, { id: 50, kind: 'bomb' }).length, 1);
  assert.equal(bossBlockers(ctx, { id: 60, kind: 'debris' }).length, 1);
  boss.phase = 'down';
  assert.deepEqual(bossBlockers(ctx, state.players[0]), []);
  const noBoss = { state: { ...state, boss: null }, config: { boss: def } };
  assert.deepEqual(bossBlockers(noBoss, state.players[0]), []);

  const walk = bossSim();
  const walkState = walk.getState();
  const walkBoss = wakeBoss(walk, walkState);
  walkBoss.pos = at(0, 0, 0);
  walkBoss.vel = at(0, 0, 0);
  const player = walkState.players[0];
  place(player, 0.5, 0, 0);
  for (let i = 0; i < 30; i++) step(walk, neutralFrames(), cmd(1, 0));
  assert.ok(len2(player.pos.x - walkBoss.pos.x, player.pos.z - walkBoss.pos.z) < BOSS.radius,
    'boss stepped over the player');
  const beforeX = player.pos.x;
  const frames = neutralFrames();
  frames[0] = { ...frames[0], moveX: player.pos.x < walkBoss.pos.x ? -1 : 1, moveZ: 0 };
  for (let i = 0; i < 90; i++) step(walk, frames, null);
  assert.ok(Math.abs(player.pos.x - beforeX) > PLAYER.radius, 'player walked out of the boss body');
});
