import test from 'node:test';
import assert from 'node:assert/strict';
import { getArena } from '../../../src/arenas/index.js';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { createBot } from '../../../src/ai/index.js';
import { rivalBias } from '../../../src/ai/personality.js';
import { at, flatArena, stateOf } from '../helpers/nav-fixtures.js';

test('rivalBias prefers hurt or stunned rivals, splits rivals between team mates, and FFA stays neutral', () => {
  const state = stateOf(flatArena(12));
  const [a, b, r1, r2] = state.players;
  const reset = () => {
    for (const p of state.players) {
      Object.assign(p, { active: true, alive: true, hearts: 3, stunTicks: 0, vel: at(0, 0, 0) });
    }
    Object.assign(a, { team: 0, pos: at(0, 0, 0) });
    Object.assign(b, { team: 0, pos: at(10, 0, 0) });
    Object.assign(r1, { team: 1, pos: at(1, 0, 0) });
    Object.assign(r2, { team: 1, pos: at(11, 0, 0) });
  };

  reset();
  assert.ok(Math.abs(rivalBias(state, a, r1) - 1) < 1e-12, 'a picks the near rival');
  assert.ok(Math.abs(rivalBias(state, a, r2) - 0.6) < 1e-12, 'b is closer to that rival');
  assert.ok(Math.abs(rivalBias(state, b, r1) - 0.6) < 1e-12);
  assert.ok(Math.abs(rivalBias(state, b, r2) - 1) < 1e-12, 'b picks the other rival');
  assert.ok(rivalBias(state, a, r1) > rivalBias(state, a, r2));
  assert.ok(rivalBias(state, b, r2) > rivalBias(state, b, r1));

  reset();
  Object.assign(b, { pos: at(1, 0, 0) });
  Object.assign(a, { pos: at(-1, 0, 0) });
  Object.assign(r1, { pos: at(0, 0, 0) });
  Object.assign(r2, { pos: at(5, 0, 0) });
  assert.ok(Math.abs(rivalBias(state, a, r1) - 1) < 1e-12, 'equal distance: lower id keeps it');
  assert.ok(Math.abs(rivalBias(state, b, r1) - 0.6) < 1e-12, 'equal distance: higher id yields');
  assert.ok(Math.abs(rivalBias(state, b, r2) - 1) < 1e-12);

  reset();
  Object.assign(b, { active: false, alive: false, hearts: 0 });
  Object.assign(r1, { team: 1, pos: at(1, 0, 0), hearts: 3, stunTicks: 0 });
  Object.assign(r2, { active: false, alive: false, hearts: 0 });
  assert.ok(Math.abs(rivalBias(state, a, r1) - 1) < 1e-12);
  r1.hearts = 1;
  assert.ok(Math.abs(rivalBias(state, a, r1) - 1.25) < 1e-12);
  r1.hearts = 3;
  r1.stunTicks = 5;
  assert.ok(Math.abs(rivalBias(state, a, r1) - 1.25) < 1e-12);
  r1.hearts = 1;
  assert.ok(Math.abs(rivalBias(state, a, r1) - 1.5625) < 1e-12);

  reset();
  Object.assign(a, { team: 0, pos: at(-10, 0, 0) });
  Object.assign(b, { team: 1, pos: at(6, 0, 0) });
  Object.assign(r1, { team: 2, pos: at(5, 0, 0) });
  Object.assign(r2, { team: 3, pos: at(0, 0, 0) });
  for (const rival of [b, r1, r2]) assert.ok(Math.abs(rivalBias(state, a, rival) - 1) < 1e-12);
  for (const p of [a, b, r1, r2]) {
    for (const rival of state.players) {
      if (rival.id === p.id || rival.team === p.team) continue;
      assert.ok(rivalBias(state, p, rival) > 0);
    }
  }
});

test('two against two: team mates cause at most a quarter of hits on others', () => {
  let total = 0;
  let friendly = 0;
  for (const [label, arena] of [['mossgear', getArena('mossgear')], ['cinderkettle', getArena('cinderkettle')]]) {
    let arenaTotal = 0;
    let arenaFriendly = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'normal');
      slots[0].team = 0;
      slots[1].team = 0;
      slots[2].team = 1;
      slots[3].team = 1;
      const sim = createSim({
        seed, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 3 }), boss: null,
      });
      const bots = slots.slice(0, 4).map((_, id) => createBot({
        playerId: id, difficulty: 'normal', seed: seed * 100 + id, arena,
      }));
      for (let t = 0; t < 3000; t++) {
        const state = sim.getState();
        const frames = state.players.slice(0, 4).map((_, id) => bots[id].think(state));
        const events = sim.step(frames);
        for (const e of events) {
          if (e.type !== 'player_hurt' || e.byId === null || e.byId === e.playerId) continue;
          total += 1;
          arenaTotal += 1;
          if (state.players[e.playerId].team === state.players[e.byId].team) {
            friendly += 1;
            arenaFriendly += 1;
          }
        }
      }
    }
    console.log(`[teams] ${label}: team hits ${arenaFriendly}/${arenaTotal}`);
  }
  console.log(`[teams] total team hits ${friendly}/${total}`);
  assert.ok(total > 0, 'the duel produced hits on others');
  assert.ok(friendly / total <= 0.25, `${friendly} of ${total} hits came from team mates`);
});
