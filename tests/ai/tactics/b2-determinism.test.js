import test from 'node:test';
import assert from 'node:assert/strict';
import { getArena } from '../../../src/arenas/index.js';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { createBot } from '../../../src/ai/index.js';

test('the same seed plays the same frames, and thinking never changes the state JSON', () => {
  const arena = getArena('cinderkettle');
  const play = () => {
    const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'hard');
    const sim = createSim({
      seed: 5, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 3 }), boss: null,
    });
    const bots = slots.map((_, id) => createBot({ playerId: id, difficulty: 'hard', seed: 40 + id, arena }));
    const log = [];
    for (let t = 0; t < 320; t++) {
      const state = sim.getState();
      const before = JSON.stringify(state);
      const frames = bots.map((b) => b.think(state));
      assert.equal(JSON.stringify(state), before, `state changed on tick ${state.tick}`);
      log.push(frames.map((f) => ({ ...f })));
      sim.step(frames);
    }
    return JSON.stringify(log);
  };
  assert.equal(play(), play());
});

test('four Hard bots stay below 2 ms per tick in the middle of seven 200-tick stretches', () => {
  const arena = getArena('cinderkettle');
  const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'hard');
  const sim = createSim({
    seed: 9, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 5 }), boss: null,
  });
  const bots = slots.map((_, id) => createBot({ playerId: id, difficulty: 'hard', seed: 90 + id, arena }));
  const parts = [];
  for (let part = 0; part < 7; part++) {
    let spent = 0;
    for (let t = 0; t < 200; t++) {
      const state = sim.getState();
      const start = performance.now();
      const frames = bots.map((b) => b.think(state));
      spent += performance.now() - start;
      sim.step(frames);
    }
    parts.push(spent / 200);
  }
  const middle = [...parts].sort((a, b) => a - b)[3];
  console.log(`[perf] ms per tick: ${parts.map((p) => p.toFixed(3)).join(', ')}; middle ${middle.toFixed(3)}`);
  assert.ok(middle < 2, `middle stretch ${middle} ms per tick`);
});
