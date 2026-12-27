// S7 stages, exposure timers and the down state.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addDueBomb, at, bossDef, bossSim, neutralFrames, place, step,
} from './helpers.js';

const move = (moveX = 0, moveZ = 0) => ({ moveX, moveZ, attack: null, targetPos: null });

test('a whole Overwick fight advances stages 1, 2 and 3 and goes down once', () => {
  const def = bossDef('overwick');
  const sim = bossSim({ boss: def });
  const state = sim.getState();
  const boss = state.boss;
  const trail = [];
  let lastStage = 0;
  let downCount = 0;
  const record = (events) => {
    for (const event of events) {
      if (event.type !== 'boss_changed') continue;
      if (event.phase === 'down') downCount += 1;
      if (event.stage !== lastStage) {
        trail.push(event.stage);
        lastStage = event.stage;
      }
    }
  };

  place(state.players[0], 5, 0, 0);
  record(step(sim));
  assert.equal(boss.phase, 'hunt');
  let guard = 0;
  while (boss.phase !== 'down' && guard < 100) {
    if (boss.phase === 'exposed') {
      addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
    } else {
      addDueBomb(state, { x: 0, y: 0.5, z: 0, tier: 2, ownerId: 0 });
    }
    record(step(sim));
    guard += 1;
  }
  assert.equal(boss.phase, 'down');
  assert.equal(boss.hp, 0);
  assert.equal(boss.stage, 3);
  assert.deepEqual(trail, [1, 2, 3]);
  assert.equal(downCount, 1);
  assert.equal(boss.attack, null);
  assert.equal(boss.targetPos, null);

  const before = { ...boss.pos };
  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  const events = step(sim, neutralFrames(), {
    moveX: 1, moveZ: 1, attack: 'slam', targetPos: at(0, 0, 0),
  });
  assert.equal(events.some((e) => e.type === 'boss_changed'), false);
  assert.deepEqual(boss.pos, before);
  assert.equal(boss.hp, 0);
  assert.equal(boss.phase, 'down');
});

test('exposed lasts exposedTicks[stage - 1], stands still and ignores commands', () => {
  const def = bossDef('grandwick');
  const sim = bossSim({ boss: def });
  const state = sim.getState();
  const boss = state.boss;
  place(state.players[0], 5, 0, 0);
  step(sim);
  place(state.players[0], -20, 0, -20);
  boss.stage = 3;
  boss.hp = def.stageHp[2];
  boss.phase = 'hunt';
  boss.attack = null;
  boss.targetPos = null;
  boss.phaseTicks = 0;
  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  let events = step(sim);
  assert.equal(boss.phase, 'exposed');
  assert.ok(events.some((e) => e.type === 'boss_changed' && e.phase === 'exposed' && e.stage === 3));
  const frozen = { ...boss.pos };

  for (let i = 1; i < def.exposedTicks[2]; i++) {
    step(sim, neutralFrames(), { moveX: 1, moveZ: 1, attack: 'slam', targetPos: null });
    assert.equal(boss.phase, 'exposed', `exposed tick ${i}`);
    assert.equal(boss.phaseTicks, i);
    assert.deepEqual(boss.pos, frozen);
    assert.equal(boss.attack, null);
    assert.equal(boss.targetPos, null);
  }
  events = step(sim);
  assert.equal(boss.phase, 'hunt');
  assert.equal(boss.phaseTicks, 0);
  assert.ok(events.some((e) => e.type === 'boss_changed' && e.phase === 'hunt' && e.stage === 3));
});

test('a stage change does not reset HP below the next mark and down stops everything', () => {
  const def = bossDef('overwick');
  const sim = bossSim({ boss: def });
  const state = sim.getState();
  const boss = state.boss;
  place(state.players[0], 5, 0, 0);
  step(sim);
  place(state.players[0], -20, 0, -20);
  addDueBomb(state, { x: 0, y: 0.5, z: 0, tier: 2, ownerId: 0 });
  step(sim);
  assert.equal(boss.phase, 'exposed');
  const hpBefore = boss.hp;
  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  addDueBomb(state, { x: 0, y: 0.75, z: 0, tier: 3, ownerId: 0 });
  const events = step(sim);
  assert.equal(hpBefore, def.maxHp);
  assert.equal(boss.hp, def.stageHp[1]);
  assert.equal(boss.stage, 2);
  assert.equal(boss.phase, 'hunt');
  assert.equal(events.filter((e) => e.type === 'boss_hit').length, 2);
});
