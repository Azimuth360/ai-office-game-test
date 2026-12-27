import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON, MAX_PLAYERS, TICK_RATE } from '../../src/contracts/constants.js';
import { validateEvent } from '../../src/contracts/events.js';
import {
  createInputFrame, createMatchRules, createSlots, rngNext, validate,
} from '../../src/contracts/types.js';
import { createSession } from '../../src/app/session.js';
import { getArena } from '../../src/arenas/index.js';
import { createLocalTransport, createPressBuffer } from '../../src/net/index.js';
import { createSim } from '../../src/sim/index.js';

const ARENA = getArena('mossgear');
const TICKS = 3600;

function createLog(seed, length) {
  const h = { rng: seed };
  return Array.from({ length }, () => Array.from({ length: MAX_PLAYERS }, () => createInputFrame({
    moveX: rngNext(h) - 0.5,
    moveZ: rngNext(h) - 0.5,
    pressed: rngNext(h) < 0.12 ? BUTTON.BOMB : 0,
  })));
}

function createLogInput(log) {
  let next = 0;
  return { sample: () => log[next++] ?? [] };
}

/** Plays the real Mossgear sim on the real session at one frame rate, checking every tick. */
function runAt(frameMs, log) {
  const sim = createSim({
    seed: 0x1234abcd,
    arena: ARENA,
    slots: createSlots(Array.from({ length: MAX_PLAYERS }, () => 'human')),
    rules: createMatchRules({ chaos: 0 }),
    boss: null,
  });
  const hashes = [sim.hash()];
  const counts = { events: 0, bombPlaced: 0 };
  const match = {
    update(inputs) {
      const events = sim.step(inputs);
      assert.deepEqual(validate('SimState', sim.getState()), []);
      for (const event of events) {
        assert.deepEqual(validateEvent(event), []);
        counts.events += 1;
        if (event.type === 'bomb_placed') counts.bombPlaced += 1;
      }
      hashes.push(sim.hash());
      return events;
    },
    snapshot: () => sim.snapshot(),
  };
  const session = createSession({
    match,
    input: createLogInput(log),
    transport: createLocalTransport(),
    pressBuffer: createPressBuffer(),
  });
  let frames = 0;
  while (hashes.length <= TICKS) {
    session.advance(typeof frameMs === 'function' ? frameMs() : frameMs);
    frames += 1;
    assert.ok(frames < TICKS * 50, 'the session stopped making progress');
  }
  return { hashes: hashes.slice(0, TICKS + 1), counts };
}

test('one real-sim input log gives the same 3,600-tick hash sequence at 30, 60 and 144 fps', () => {
  const log = createLog(0x5eed, TICKS + 24);
  const frameRates = [30, 60, 144];
  const runs = frameRates.map((fps) => runAt(1000 / fps, log));
  const base = runs[frameRates.indexOf(60)];

  assert.equal(new Set(base.hashes).size, TICKS + 1, 'the states really change');
  assert.ok(base.counts.bombPlaced > 0, 'the log exercises bomb placement');
  assert.ok(base.counts.events > 0, 'the log exercises events');
  for (let i = 0; i < frameRates.length; i++) {
    assert.deepEqual(runs[i].hashes, base.hashes, `${frameRates[i]} fps hashes differ`);
    assert.deepEqual(runs[i].counts, base.counts, `${frameRates[i]} fps event counts differ`);
  }
  assert.equal(TICK_RATE, 60);
});
