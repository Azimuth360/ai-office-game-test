// S5 crowded-arena stress: twenty blasts, every cap, valid state and events, deterministic hashes.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import {
  createInputFrame, createMatchRules, createSlots, hashState, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BLAST, BOMB, BOMB_PHYSICS, DEBRIS, MAX_PROPS } from '../../../src/contracts/constants.js';
import { makeArena } from '../helpers/arena.js';

const at = (x, y, z) => ({ x, y, z });
const neutral = () => Array.from({ length: 8 }, () => createInputFrame());

function crowdedArena() {
  const arena = makeArena();
  const kinds = ['barrel', 'crystal', 'mine'];
  for (let i = 0; i < 12; i++) {
    arena.props.push({
      id: 400 + i,
      kind: kinds[i % kinds.length],
      pos: at(-9 + (i % 6) * 3.5, 0, -14 + Math.floor(i / 6) * 2.5),
    });
  }
  assert.ok(arena.props.length <= MAX_PROPS);
  return arena;
}

const BOMB_SPOTS = [
  [-9, -13], [-5, -11], [-1, -12], [3, -13], [7, -11],
  [-8, -7], [-4, -6], [0, -7], [4, -6], [8, -8],
  [-10, -3], [-6, -2], [-2, -3], [2, -4], [6, -2],
  [-7, -14], [-3, -15], [1, -14], [5, -15], [9, -13],
];

function placeBomb(state, x, z, tier) {
  const radius = BOMB.radius[tier - 1];
  state.bombs.push({
    id: state.nextId++,
    ownerId: 0,
    tier,
    variant: 'standard',
    phase: 'resting',
    pos: at(x, radius, z),
    vel: at(0, 0, 0),
    fuseTicks: 0,
    blastRadius: BOMB.blastRadius[tier - 1],
    remote: false,
    carrierId: null,
    hops: 0,
  });
}

function run() {
  const arena = crowdedArena();
  const slots = createSlots(['human']);
  const sim = createSim({
    seed: 0x51a7c0de,
    arena,
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, suddenDeath: false }),
    boss: null,
  });
  const state = sim.getState();
  state.players[0].pos = at(-13, 0, 13);
  const hashes = [];
  let blastEvents = 0;
  for (let tick = 1; tick <= 360; tick++) {
    if (tick <= 20 * 9 && (tick - 1) % 9 === 0) {
      const index = (tick - 1) / 9;
      const [x, z] = BOMB_SPOTS[index];
      placeBomb(state, x, z, (index % 3) + 1);
    }
    const events = sim.step(neutral());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'blast') blastEvents += 1;
    }
    assert.ok(state.bombs.length <= BOMB_PHYSICS.maxActiveBombs, 'bomb cap');
    assert.ok(state.blasts.length <= BLAST.maxActive, 'blast cap');
    assert.ok(state.props.length <= MAX_PROPS, 'prop cap');
    assert.ok(state.debris.length <= DEBRIS.cap, 'debris cap');
    if (tick % 30 === 0) {
      assert.deepEqual(validate('SimState', state), [], `tick ${tick}`);
      hashes.push(hashState(state));
    }
  }
  assert.deepEqual(validate('SimState', state), []);
  assert.ok(blastEvents >= 20, `at least twenty blasts, got ${blastEvents}`);
  hashes.push(hashState(state));
  return hashes;
}

test('twenty blasts in a crowded arena keep every cap, stay valid and hash equally', () => {
  const first = run();
  const second = run();
  assert.equal(first.length, second.length);
  assert.deepEqual(first, second);
});
