// S7 exposure rules, blast damage, credit and stage marks.
import test from 'node:test';
import assert from 'node:assert/strict';

import { SCORE } from '../../../src/contracts/constants.js';
import {
  bossDef, bossSim, addDueBomb, at, flatArena, neutralFrames, place, step, wakeBoss,
} from './helpers.js';

function exposedOverwick() {
  const sim = bossSim({ boss: bossDef('overwick') });
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  boss.pos = at(0, 0, 0);
  addDueBomb(state, { x: 0, y: 0.5, z: 0, tier: 2, ownerId: 0 });
  const events = step(sim);
  assert.equal(boss.phase, 'exposed');
  return { sim, state, boss, events };
}

test('Tier 1 and Mini cannot expose Overwick; Tier 2 can and does no damage', () => {
  for (const testCase of [
    { tier: 1, variant: 'standard', y: 0.32 },
    { tier: 1, variant: 'mini', y: 0.21 },
  ]) {
    const sim = bossSim({ boss: bossDef('overwick') });
    const state = sim.getState();
    const boss = wakeBoss(sim, state);
    boss.pos = at(0, 0, 0);
    addDueBomb(state, { x: 0, y: testCase.y, z: 0, tier: testCase.tier, variant: testCase.variant });
    const events = step(sim);
    assert.equal(boss.phase, 'hunt', `${testCase.variant} T${testCase.tier}`);
    assert.equal(boss.hp, bossDef('overwick').maxHp);
    assert.equal(events.some((e) => e.type === 'boss_hit'), false);
    assert.equal(events.some((e) => e.type === 'boss_changed' && e.phase === 'exposed'), false);
  }

  const { boss, events } = exposedOverwick();
  assert.equal(boss.hp, bossDef('overwick').maxHp);
  assert.equal(boss.attack, null);
  assert.equal(boss.targetPos, null);
  assert.equal(events.some((e) => e.type === 'boss_hit'), false);
  const changed = events.filter((e) => e.type === 'boss_changed');
  assert.equal(changed.length, 1);
  assert.equal(changed[0].phase, 'exposed');
  assert.equal(changed[0].stage, 1);
});

test('exposed damage is 1, or 2 for Standard Tier 3, with credit and boss_hit at body middle', () => {
  const { sim, state, boss } = exposedOverwick();
  const player = state.players[0];
  assert.equal(player.points, 0);

  addDueBomb(state, { x: 0, y: 0.5, z: 0, tier: 2, ownerId: 0 });
  let events = step(sim);
  let hit = events.find((e) => e.type === 'boss_hit');
  assert.ok(hit);
  assert.equal(hit.byId, 0);
  assert.equal(hit.damage, 1);
  assert.equal(hit.hp, 11);
  assert.deepEqual(hit.pos, { x: 0, y: bossDef('overwick').height / 2, z: 0 });
  assert.equal(boss.hp, 11);
  assert.equal(boss.phase, 'exposed');
  assert.equal(player.points, SCORE.bossHit);

  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  events = step(sim);
  hit = events.find((e) => e.type === 'boss_hit');
  assert.equal(hit.damage, 2);
  assert.equal(hit.hp, 9);
  assert.equal(boss.hp, 9);
  assert.equal(player.points, SCORE.bossHit * 2);

  addDueBomb(state, { x: 0, y: 0.21, z: 0, tier: 1, variant: 'mini', ownerId: 0 });
  events = step(sim);
  hit = events.find((e) => e.type === 'boss_hit');
  assert.equal(hit.damage, 1);
  assert.equal(hit.hp, 8);
  assert.equal(boss.hp, 8);
  assert.equal(boss.stage, 2);
  assert.equal(boss.phase, 'hunt');
  assert.equal(player.points, SCORE.bossHit * 3);
});

test('five Tier 3 blasts in one tick stop at the stage mark and raise the stage on the next tick', () => {
  const { sim, state, boss } = exposedOverwick();
  for (let i = 0; i < 5; i++) {
    addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  }
  const events = step(sim);
  const hits = events.filter((e) => e.type === 'boss_hit');
  assert.equal(hits.length, 2);
  assert.deepEqual(hits.map((e) => e.hp), [10, 8]);
  assert.equal(boss.hp, bossDef('overwick').stageHp[1]);
  assert.equal(boss.stage, 2);
  assert.equal(boss.phase, 'hunt');
  assert.equal(state.players[0].points, SCORE.bossHit * 2);
  const changed = events.filter((e) => e.type === 'boss_changed');
  assert.equal(changed.length, 1);
  assert.equal(changed[0].stage, 2);
  assert.equal(changed[0].phase, 'hunt');

  addDueBomb(state, { x: 0, y: 0.5, z: 0, tier: 2, ownerId: 0 });
  const after = step(sim);
  assert.equal(boss.stage, 2);
  assert.equal(after.some((e) => e.type === 'boss_hit'), false, 'a fresh hunt stage needs exposing again');
});

test('a wall between blast and body blocks reaching the boss', () => {
  const arena = flatArena();
  arena.solids.push({
    id: 200, kind: 'wall', min: at(1.5, 0, -3), max: at(2, 3.5, 3), destructible: false,
    coverClass: 'heavy', maxHp: 0, toppleable: false,
  });
  const sim = bossSim({ boss: bossDef('overwick'), arena });
  const state = sim.getState();
  const boss = state.boss;
  place(state.players[0], 0, 0, 5);
  step(sim);
  assert.equal(boss.phase, 'hunt');
  place(state.players[0], -20, 0, -20);
  addDueBomb(state, { x: 3, y: 0.5, z: 0, tier: 2, ownerId: 0 });
  const events = step(sim);
  assert.equal(boss.phase, 'hunt');
  assert.equal(boss.hp, bossDef('overwick').maxHp);
  assert.equal(events.some((e) => e.type === 'boss_hit'), false);
});

test('Kilnmaw opens only after its own slam, never by a blast', () => {
  const def = bossDef('kilnmaw');
  const sim = bossSim({ boss: def });
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  boss.pos = at(0, 0, 0);
  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  let events = step(sim);
  assert.equal(boss.phase, 'hunt');
  assert.equal(boss.hp, def.maxHp);
  assert.equal(events.some((e) => e.type === 'boss_hit'), false);

  step(sim, neutralFrames(), { moveX: 0, moveZ: 0, attack: 'slam', targetPos: null });
  assert.equal(boss.phase, 'telegraph');
  assert.equal(boss.attack, 'slam');
  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  events = step(sim);
  assert.equal(boss.phase, 'telegraph');
  assert.equal(boss.hp, def.maxHp);
  assert.equal(events.some((e) => e.type === 'boss_hit'), false);

  let guard = 0;
  while (boss.phase !== 'exposed' && guard < 200) {
    step(sim);
    guard += 1;
  }
  assert.equal(boss.phase, 'exposed', 'finished slam exposes Kilnmaw');
  assert.equal(boss.attack, null);
  assert.equal(boss.targetPos, null);
  addDueBomb(state, { x: 0, y: 0.32, z: 0, tier: 1, ownerId: 0 });
  events = step(sim);
  const hit = events.find((e) => e.type === 'boss_hit');
  assert.ok(hit);
  assert.equal(hit.damage, 1);
  assert.equal(boss.hp, def.maxHp - 1);
});

test('Grandwick needs Standard Tier 3 to expose in its last stage', () => {
  const def = bossDef('grandwick');
  const sim = bossSim({ boss: def });
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  boss.pos = at(0, 0, 0);
  boss.stage = 3;
  boss.hp = def.stageHp[2];
  boss.phaseTicks = 0;

  addDueBomb(state, { x: 0, y: 0.5, z: 0, tier: 2, ownerId: 0 });
  let events = step(sim);
  assert.equal(boss.phase, 'hunt');
  assert.equal(boss.hp, def.stageHp[2]);
  assert.equal(events.some((e) => e.type === 'boss_hit'), false);

  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  events = step(sim);
  assert.equal(boss.phase, 'exposed');
  assert.equal(boss.hp, def.stageHp[2]);
  assert.equal(events.some((e) => e.type === 'boss_hit'), false);

  addDueBomb(state, { x: 0, y: 0.5, z: 0, tier: 2, ownerId: 0 });
  events = step(sim);
  assert.equal(events.find((e) => e.type === 'boss_hit').damage, 1);
  assert.equal(boss.hp, def.stageHp[2] - 1);
  assert.equal(boss.phase, 'exposed');

  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  events = step(sim);
  assert.equal(events.find((e) => e.type === 'boss_hit').damage, 2);
  assert.equal(boss.hp, def.stageHp[2] - 3);
  assert.equal(boss.phase, 'exposed');
});
