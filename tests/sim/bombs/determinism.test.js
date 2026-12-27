import test from 'node:test';
import assert from 'node:assert/strict';

import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BUTTON } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { bombSim, inputFrame, loadout } from './helpers.js';

const PHASES = [
  { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }, { x: 0, z: -1 },
];

/** Deterministic driver that moves everyone and exercises every button. */
function driverInputs(state, tick) {
  const frames = [];
  for (const player of state.players) {
    if (!player.active || !player.alive) {
      frames.push(inputFrame());
      continue;
    }
    const id = player.id;
    let dx = -player.pos.x;
    let dz = -player.pos.z;
    const distance = len2(dx, dz);
    if (distance > 10) {
      dx /= distance;
      dz /= distance;
    } else {
      const phase = PHASES[Math.floor((tick + id * 7) / 24) % PHASES.length];
      dx = phase.x;
      dz = phase.z;
    }
    let held = 0;
    if (((tick + id * 7) % 60) < 20) held |= BUTTON.PUMP;
    let pressed = 0;
    if ((tick + id * 5) % 23 === 0) pressed |= BUTTON.BOMB;
    if ((tick + id * 3) % 17 === 0) pressed |= BUTTON.GRAB;
    if ((tick + id * 11) % 41 === 0) pressed |= BUTTON.DETONATE;
    if ((tick + id * 13) % 67 === 0) pressed |= BUTTON.TAUNT;
    frames.push(inputFrame({ moveX: dx, moveZ: dz, held, pressed }));
  }
  return frames;
}

function run(seed) {
  const loadouts = Array.from({ length: 8 }, (_, id) => loadout({
    bombs: 2, fire: 1, speed: 1, kick: true, remote: true, megaCore: true, mini: 2 + (id % 2),
  }));
  const sim = bombSim({
    players: 8,
    loadouts,
    rules: { startHearts: 100, roundTicks: 7200 },
  });
  const hashes = [];
  let events = 0;
  const consumed = new Set();
  const types = new Set();
  for (let tick = 0; tick < 3600; tick++) {
    const tickEvents = sim.step(driverInputs(sim.getState(), tick));
    events += tickEvents.length;
    for (const event of tickEvents) {
      assert.deepEqual(validateEvent(event), [], `invalid event at tick ${tick + 1}: ${JSON.stringify(event)}`);
      types.add(event.type);
      if (event.type === 'input_consumed') consumed.add(event.button);
    }
    if ((tick + 1) % 30 === 0) {
      assert.deepEqual(validate('SimState', sim.getState()), [], `invalid state at tick ${tick + 1}`);
    }
    if ((tick + 1) % 60 === 0) hashes.push(sim.hash());
  }
  return { hashes, events, types, consumed, sim };
}

test('3,600 seeded ticks with eight players using every button validate and hash equally in two runs', () => {
  const first = run(0x51a7c0de);
  const second = run(0x51a7c0de);
  assert.equal(first.hashes.length, 60);
  assert.deepEqual(first.hashes, second.hashes);
  assert.ok(first.events > 0);
  assert.ok(first.consumed.has(BUTTON.BOMB));
  assert.ok(first.consumed.has(BUTTON.GRAB));
  assert.ok(first.consumed.has(BUTTON.DETONATE));
  assert.ok(first.consumed.has(BUTTON.TAUNT));
  assert.ok(first.types.has('bomb_pumped'), 'pumping happened');
  assert.ok(first.types.has('bomb_placed'), 'placing happened');
  assert.ok(first.types.has('bomb_thrown'), 'throwing happened');
  assert.equal(first.sim.getState().players.length, 8);
  assert.deepEqual(validate('SimState', first.sim.getState()), []);
});
