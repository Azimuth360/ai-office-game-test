import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { createSim } from '../../../src/sim/index.js';
import { createBot } from '../../../src/ai/index.js';
import { at, flatArena } from '../helpers/nav-fixtures.js';

const NEUTRAL = Object.freeze({ moveX: 0, moveZ: 0, held: 0, pressed: 0 });

function duel({ arena, me, rival, difficulty, seed, ticks = 900, until }) {
  const slots = createSlots(['bot', 'human', 'off', 'off'], difficulty);
  const sim = createSim({
    seed, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 3 }), boss: null,
  });
  const state = sim.getState();
  Object.assign(state.players[0], { pos: { ...me }, vel: at(0, 0, 0), grounded: true });
  Object.assign(state.players[1], { pos: { ...rival }, vel: at(0, 0, 0), grounded: true });
  state.crates = [];
  const bot = createBot({ playerId: 0, difficulty, seed, arena });
  for (let t = 0; t < ticks; t++) {
    const events = sim.step([bot.think(state), NEUTRAL]);
    if (events.some(until)) return true;
  }
  return false;
}

test('a Hard bot reaches a barrel beside a standing rival within 900 ticks', () => {
  const arena = flatArena(12, {
    props: [{ id: 1, kind: 'barrel', pos: at(3, 0, 0) }],
    crates: [],
  });
  let reached = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const slots = createSlots(['bot', 'human', 'off', 'off'], 'hard');
    const sim = createSim({
      seed, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 3 }), boss: null,
    });
    const state = sim.getState();
    Object.assign(state.players[0], { pos: at(-0.7, 0, 0), vel: at(0, 0, 0), grounded: true });
    Object.assign(state.players[1], { pos: at(5.3, 0, 0), vel: at(0, 0, 0), grounded: true });
    state.crates = [];
    const bot = createBot({ playerId: 0, difficulty: 'hard', seed, arena });
    let hit = false;
    for (let t = 0; t < 900 && !hit; t++) {
      const events = sim.step([bot.think(state), NEUTRAL]);
      hit = events.some((e) => e.type === 'blast' && e.propId !== 1
        && len2(len2(e.pos.x - 3, e.pos.z), e.pos.y - 0.45) <= e.radius + 1e-9);
    }
    if (hit) reached += 1;
  }
  assert.ok(reached >= 7, `${reached} of 10 reached the barrel`);
});

test('a different setup rings a rival out and another bonks them on the head', () => {
  const arena = flatArena(12);
  let outs = 0;
  let bonks = 0;
  for (let seed = 1; seed <= 10; seed++) {
    if (duel({
      arena, me: at(-2, 0, 0), rival: at(10.8, 0, seed / 2 - 3), difficulty: 'hard', seed,
      until: (e) => e.type === 'player_ko' && e.playerId === 1 && e.cause === 'ringOut',
    })) outs += 1;
    if (duel({
      arena, me: at(0, 0, 0), rival: at(4.6, 0, seed / 2 - 3), difficulty: 'hard', seed,
      until: (e) => e.type === 'head_bonk' && e.playerId === 1 && e.byId === 0,
    })) bonks += 1;
  }
  assert.ok(outs >= 7, `${outs} of 10 rung out`);
  assert.ok(bonks >= 7, `${bonks} of 10 bonked`);
});
