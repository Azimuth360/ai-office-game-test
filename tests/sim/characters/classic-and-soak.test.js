import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON } from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import {
  ASSIST_LEVELS, CHAR_IDS, flatArena, framesFor, inputFrame, makeArena, makeCharSim,
  place, scriptedInputs,
} from './helpers.js';

function classicFrame(tick) {
  const phase = tick % 450;
  let pressed = 0;
  let held = 0;
  if (phase === 0) pressed |= BUTTON.BOMB;
  if (phase === 5) pressed |= BUTTON.GRAB;
  if (phase >= 10 && phase <= 89) held |= BUTTON.PUMP;
  if (phase === 95) pressed |= BUTTON.BOMB;
  if (phase === 250) pressed |= BUTTON.BOMB;
  return inputFrame({ pressed, held });
}

test('Classic Stats: all six characters stay equal on every tick with no perk triggers', () => {
  const runs = CHAR_IDS.map((charId) => {
    const sim = makeCharSim({
      chars: [charId], assists: ['off'], arena: flatArena(),
      rules: { classicStats: true, startHearts: 3 },
    });
    return { charId, sim, state: sim.getState(), events: [] };
  });
  const reference = runs[0];

  for (const run of runs) {
    assert.deepEqual(run.state.players[0].pos, reference.state.players[0].pos, `${run.charId}: initial pos`);
    assert.equal(run.state.players[0].hearts, reference.state.players[0].hearts, `${run.charId}: initial hearts`);
    assert.deepEqual(run.state.players[0].stats, reference.state.players[0].stats,
      `${run.charId}: initial stats`);
  }

  for (let tick = 0; tick < 900; tick++) {
    const frames = framesFor(0, classicFrame(tick));
    for (const run of runs) {
      const events = run.sim.step(frames);
      run.events.push(...events);
      const player = run.state.players[0];
      const expected = reference.state.players[0];
      assert.deepEqual(player.pos, expected.pos, `${run.charId}: pos at tick ${tick + 1}`);
      assert.equal(player.hearts, expected.hearts, `${run.charId}: hearts at tick ${tick + 1}`);
      assert.deepEqual(player.stats, expected.stats, `${run.charId}: stats at tick ${tick + 1}`);
      assert.equal(events.some((event) => event.type === 'perk_triggered'), false,
        `${run.charId}: no perk_triggered at tick ${tick + 1}`);
    }
  }

  for (const run of runs) {
    assert.equal(run.events.some((event) => event.type === 'perk_triggered'), false,
      `${run.charId}: no perk_triggered across the script`);
  }
  const firstEvents = runs[0].events;
  assert.ok(firstEvents.some((event) => event.type === 'bomb_grabbed'));
  assert.ok(firstEvents.some((event) => event.type === 'bomb_pumped' && event.tier === 2));
  assert.ok(firstEvents.some((event) => event.type === 'bomb_pumped' && event.tier === 3));
  assert.ok(firstEvents.some((event) => event.type === 'bomb_thrown'));
  assert.ok(firstEvents.some((event) => event.type === 'player_hurt'
    && event.cause === 'blast' && event.byId === 0 && event.playerId === 0));
});

function soakInputs(tick) {
  const base = scriptedInputs(tick, 8);
  return base.map((frame, id) => {
    const phase = (tick + id * 37) % 420;
    let pressed = frame.pressed;
    let held = frame.held;
    if (phase === 0) pressed |= BUTTON.BOMB;
    if (phase === 8) pressed |= BUTTON.GRAB;
    if (phase >= 14 && phase <= 50) held |= BUTTON.PUMP;
    if (phase === 58) pressed |= BUTTON.BOMB;
    if (phase === 90) pressed |= BUTTON.BOMB;
    return inputFrame({
      moveX: frame.moveX, moveZ: frame.moveZ, held, pressed,
    });
  });
}

function soakRun(seed) {
  const chars = [...CHAR_IDS, 'tuggs', 'pipla'];
  const assists = ['handicap', 'off', 'light', 'full', 'handicap', 'off', 'light', 'full'];
  const sim = makeCharSim({
    chars, assists, arena: makeArena(), seed,
    rules: { chaos: 0, startHearts: 3, roundTicks: 7200, classicStats: false },
  });
  const state = sim.getState();
  assert.equal(new Set(state.players.map((player) => player.charId)).size, CHAR_IDS.length);
  assert.equal(new Set(state.players.map((player) => player.assist)).size, ASSIST_LEVELS.length);

  const hashes = [];
  let eventCount = 0;
  for (let tick = 0; tick < 1800; tick++) {
    const events = sim.step(soakInputs(tick));
    eventCount += events.length;
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], `invalid event at tick ${tick + 1}`);
    }
    if ((tick + 1) % 30 === 0) {
      assert.deepEqual(validate('SimState', state), [], `invalid state at tick ${tick + 1}`);
    }
    if ((tick + 1) % 60 === 0) hashes.push(sim.hash());
  }
  assert.deepEqual(validate('SimState', state), []);
  return { hashes, finalHash: sim.hash(), eventCount };
}

test('three seeds with all six characters and all assists play 1,800 valid ticks and repeat hashes', () => {
  for (const seed of [1, 0x51a7c0de, 0x7f4a7c15]) {
    const first = soakRun(seed);
    const second = soakRun(seed);
    assert.equal(first.hashes.length, 30);
    assert.deepEqual(first.hashes, second.hashes, `seed ${seed}: hashes every 60 ticks`);
    assert.equal(first.finalHash, second.finalHash, `seed ${seed}: final hash`);
    assert.equal(first.eventCount, second.eventCount, `seed ${seed}: event count`);
    assert.ok(first.eventCount > 0);
  }
});
