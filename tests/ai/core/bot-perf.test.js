import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { createBot } from '../../../src/ai/index.js';

test('four Hard bots on mossgear average under 2 ms per tick together', () => {
  const arena = getArena('mossgear');
  const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'hard');
  const sim = createSim({
    seed: 21, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 3 }), boss: null,
  });
  const bots = slots.map((_, id) => createBot({ playerId: id, difficulty: 'hard', seed: 500 + id, arena }));
  let elapsed = 0;
  for (let t = 0; t < 1800; t++) {
    const state = sim.getState();
    const start = performance.now();
    const inputs = state.players.map((_, id) => (slots[id].kind === 'bot' ? bots[id].think(state) : null));
    elapsed += performance.now() - start;
    for (let id = 0; id < 4; id++) assert.deepEqual(validate('InputFrame', inputs[id]), []);
    sim.step(inputs);
  }
  const average = elapsed / 1800;
  console.log(`four Hard bots: ${average.toFixed(3)} ms per tick`);
  assert.ok(average < 2, `average ${average} ms per tick`);
});
