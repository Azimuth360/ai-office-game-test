// S7F (Opus): bosses on the real arenas. A sound start, no dead ends, and wax that lands under a bridge.
import test from 'node:test';
import assert from 'node:assert/strict';

import { getArena } from '../../../src/arenas/index.js';
import {
  at, bossDef, bossSim, neutralFrames, place, step,
} from './helpers.js';

const walk = (moveX, moveZ) => ({ moveX, moveZ, attack: null, targetPos: null });

/** Cinderkettle as the third campaign uses it, without the upper bridge. */
const withoutUpperBridge = () => {
  const arena = getArena('cinderkettle');
  return { ...arena, solids: arena.solids.filter((solid) => solid.id !== 16) };
};

const STAGES = [
  ['nullspire', getArena('nullspire'), 'overwick', at(0, 4.5, 0)],
  ['clockloft', getArena('clockloft'), 'grandwick', at(0, 0, 0)],
  ['cinderkettle', getArena('cinderkettle'), 'kilnmaw', at(-5, 0, -12)],
  ['cinderkettle without its upper bridge', withoutUpperBridge(), 'kilnmaw', at(-5, 0, -12)],
];

test('a boss starts on a permanent flat floor, at the centre when that is one', () => {
  for (const [name, arena, bossId, expected] of STAGES) {
    const { boss } = bossSim({ arena, boss: bossDef(bossId) }).getState();
    assert.deepEqual(boss.pos, expected, name);
    const floor = arena.solids.find((def) => !def.destructible && def.max.y === boss.pos.y
      && boss.pos.x - 1.2 >= def.min.x && boss.pos.x + 1.2 <= def.max.x
      && boss.pos.z - 1.2 >= def.min.z && boss.pos.z + 1.2 <= def.max.z);
    assert.ok(floor, `${name}: one permanent floor carries the boss`);
    for (const spawn of [...arena.spawns, ...arena.rivalSpawns]) {
      assert.ok(Math.hypot(spawn.x - boss.pos.x, spawn.z - boss.pos.z) >= 5, `${name}: clear of the spawns`);
    }
  }
});

test('a boss that chases round its own arena never walks into a dead end', () => {
  for (const [name, arena, bossId] of STAGES) {
    const sim = bossSim({ arena, boss: bossDef(bossId) });
    const state = sim.getState();
    const { boss } = state;
    boss.phase = 'hunt';
    let lateDistance = 0;
    for (let tick = 0; tick < 4800; tick++) {
      // A new goal every 4 s, on a fixed walk over the whole arena.
      const goal = Math.floor(tick / 240) + 1;
      const dx = ((goal * 7) % 27) - 13 - boss.pos.x;
      const dz = ((goal * 11) % 27) - 13 - boss.pos.z;
      const length = Math.hypot(dx, dz) || 1;
      const before = { ...boss.pos };
      place(state.players[0], arena.boundsMin.x + 1, 40, arena.boundsMin.z + 1);
      sim.step(neutralFrames(), walk(dx / length, dz / length));
      if (tick >= 2400) lateDistance += Math.hypot(boss.pos.x - before.x, boss.pos.z - before.z);
    }
    assert.ok(lateDistance > 10, `${name}: walked only ${lateDistance.toFixed(1)} m in the last 40 s`);
  }
});

test('waxSpit lands on the floor the player stands on, below or on top of a bridge', () => {
  const arena = getArena('clockloft');
  for (const y of [0, 3]) {
    for (const targetPos of [null, at(11, y, 0)]) {
      const sim = bossSim({ arena, boss: bossDef('grandwick') });
      const state = sim.getState();
      state.boss.phase = 'hunt';
      state.boss.pos = at(7, 0, -1.5);
      place(state.players[0], 11, y, 0);
      step(sim, neutralFrames(), { moveX: 0, moveZ: 0, attack: 'waxSpit', targetPos });
      assert.deepEqual(state.boss.targetPos, at(11, y, 0));
      let hits = 0;
      for (let tick = 0; tick < 70; tick++) {
        place(state.players[0], 11, y, 0);
        hits += step(sim).filter((event) => event.type === 'player_hurt' && event.cause === 'boss').length;
      }
      assert.equal(hits, 1, `player at y ${y}`);
    }
  }
});
