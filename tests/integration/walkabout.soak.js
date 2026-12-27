// Long real-sim soak and step-time report for the join gate. Verify runs only *.test.js, so run this by hand:
//   node --import ./tools/three-loader.mjs --test tests/integration/walkabout.soak.js
import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON, MAX_PLAYERS, TICK_RATE } from '../../src/contracts/constants.js';
import { validateEvent } from '../../src/contracts/events.js';
import {
  createInputFrame, createMatchRules, createSlots, rngNext, validate,
} from '../../src/contracts/types.js';
import { median } from '../../src/app/stats.js';
import { createSession } from '../../src/app/session.js';
import { getArena } from '../../src/arenas/index.js';
import { createLocalTransport, createPressBuffer } from '../../src/net/index.js';
import { createSim } from '../../src/sim/index.js';

const TICK_MS = 1000 / TICK_RATE;
const WARMUP_TICKS = 240;
const RUN_TICKS = 7200;
const SEEDS = [0x51a7c0de, 0x0badf00d, 0x12345678];
const ARENA = getArena('mossgear');

function createLog(seed, length) {
  const h = { rng: seed };
  return Array.from({ length }, () => Array.from({ length: MAX_PLAYERS }, () => createInputFrame({
    moveX: rngNext(h) - 0.5,
    moveZ: rngNext(h) - 0.5,
    pressed: rngNext(h) < 0.12 ? BUTTON.BOMB : 0,
  })));
}

function soakSeed(seed) {
  const log = createLog(seed, RUN_TICKS + 16);
  let next = 0;
  const input = { sample: () => log[next++] ?? [] };
  const sim = createSim({
    seed,
    arena: ARENA,
    slots: createSlots(Array.from({ length: MAX_PLAYERS }, () => 'human')),
    rules: createMatchRules({ chaos: 0 }),
    boss: null,
  });
  const durations = [];
  let eventsSeen = 0;
  let bombsPlaced = 0;
  const match = {
    update(inputs) {
      const start = performance.now();
      const events = sim.step(inputs);
      durations.push(performance.now() - start);
      assert.deepEqual(validate('SimState', sim.getState()), []);
      for (const event of events) {
        assert.deepEqual(validateEvent(event), []);
        eventsSeen += 1;
        if (event.type === 'bomb_placed') bombsPlaced += 1;
      }
      return events;
    },
    snapshot: () => sim.snapshot(),
  };
  const session = createSession({
    match,
    input,
    transport: createLocalTransport(),
    pressBuffer: createPressBuffer(),
  });
  let tick = 0;
  while (tick < RUN_TICKS) {
    const frame = session.advance(TICK_MS);
    tick = frame.curr.tick;
  }
  assert.equal(tick, RUN_TICKS);
  assert.equal(durations.length, RUN_TICKS);
  const measured = durations.slice(WARMUP_TICKS);
  return {
    seed,
    hash: sim.hash(),
    medianMs: median(measured),
    maxMs: Math.max(...measured),
    eventsSeen,
    bombsPlaced,
    valid: validate('SimState', sim.getState()).length === 0,
  };
}

test('walkabout soak: long real-sim runs across seeds, timed after warm-up', () => {
  const reports = SEEDS.map((seed) => soakSeed(seed));
  for (const entry of reports) {
    console.log(
      `[walkabout soak] seed=${entry.seed.toString(16)} ticks=${RUN_TICKS} hash=${entry.hash} `
      + `medianStepUs=${(entry.medianMs * 1000).toFixed(1)} maxStepMs=${entry.maxMs.toFixed(3)} `
      + `events=${entry.eventsSeen} bombs=${entry.bombsPlaced} valid=${entry.valid}`,
    );
    assert.equal(entry.valid, true);
    assert.ok(entry.bombsPlaced > 0);
    assert.ok(Number.isFinite(entry.medianMs) && entry.medianMs >= 0);
  }
  assert.equal(new Set(reports.map((entry) => entry.hash)).size, SEEDS.length);
});
