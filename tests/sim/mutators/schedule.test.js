import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHAOS_SCHEDULE, ENUMS, MUTATORS, MUTATOR_WARN_TICKS,
} from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { buildSim, centreArena, neutralFrames } from './helpers.js';

const ROUND_TICKS = 7200;
const SEED = 0x51a7c0de;

/** Runs one schedule scenario on the real sim, checking validation every 30 ticks. */
function runSchedule(chaos, mutatorList = [...ENUMS.MutatorId], ticks = ROUND_TICKS) {
  const sim = buildSim({
    arena: centreArena(),
    players: 1,
    seed: SEED,
    rules: { chaos, mutators: mutatorList, roundTicks: ticks, suddenDeath: true },
  });
  const events = [];
  let maxActive = 0;
  for (let i = 0; i < ticks; i++) {
    const stepEvents = sim.step(neutralFrames());
    for (const event of stepEvents) {
      assert.deepEqual(validateEvent(event), [], `valid event ${event.type} at ${event.tick}`);
      events.push(event);
    }
    const state = sim.getState();
    maxActive = Math.max(maxActive, state.mutators.length);
    if ((i + 1) % 30 === 0) {
      assert.deepEqual(validate('SimState', state), [], `valid state at tick ${state.tick}`);
    }
  }
  return { sim, state: sim.getState(), events, maxActive };
}

/** Due start ticks of a schedule within 1..ticks. */
function dueStarts(schedule, ticks) {
  if (!(schedule.slots > 0) || !(schedule.every > 0)) return [];
  const out = [];
  for (let k = 0; ; k++) {
    const tick = schedule.first + k * schedule.every;
    if (tick > ticks) break;
    if (tick >= 1) out.push(tick);
  }
  return out;
}

for (let chaos = 0; chaos <= 3; chaos++) {
  test(`chaos ${chaos}: exact warnings, starts, ends, slots and bags over ${ROUND_TICKS} ticks`, () => {
    const schedule = CHAOS_SCHEDULE[chaos];
    const { state, events, maxActive } = runSchedule(chaos);
    const warnings = events.filter((event) => event.type === 'mutator_warned');
    const starts = events.filter((event) => event.type === 'mutator_started');
    const ends = events.filter((event) => event.type === 'mutator_ended');
    const expectedStarts = dueStarts(schedule, ROUND_TICKS);
    const expectedWarns = expectedStarts.map((tick) => tick - MUTATOR_WARN_TICKS);

    assert.deepEqual(starts.map((event) => event.tick), expectedStarts, 'every start is on its due tick');
    assert.deepEqual(warnings.map((event) => event.tick), expectedWarns, 'every warning is 120 ticks early');
    assert.ok(maxActive <= schedule.slots, `slots ${schedule.slots} never exceeded`);
    assert.deepEqual(validate('SimState', state), []);

    for (let i = 0; i < warnings.length; i++) {
      assert.equal(warnings[i].ticks, MUTATOR_WARN_TICKS);
      assert.equal(warnings[i].mutatorId, starts[i].mutatorId, 'warned id is the started id');
      assert.equal(starts[i].ticks, MUTATORS[starts[i].mutatorId].ticks);
    }

    const ringWarn = events.find((event) => event.type === 'ring_changed' && event.phase === 'warn');
    let stickyId = null;
    if (chaos === 3) {
      let last = null;
      for (const start of starts) {
        if (ringWarn !== undefined && start.tick <= ringWarn.tick) last = start;
      }
      stickyId = last === null ? null : last.mutatorId;
    }

    const expectedEnds = [];
    for (const start of starts) {
      if (chaos === 3 && start.mutatorId === stickyId) continue;
      const endTick = start.tick + MUTATORS[start.mutatorId].ticks;
      if (endTick <= ROUND_TICKS) expectedEnds.push({ tick: endTick, mutatorId: start.mutatorId });
    }
    expectedEnds.sort((a, b) => a.tick - b.tick);
    assert.deepEqual(
      ends.map((event) => ({ tick: event.tick, mutatorId: event.mutatorId })),
      expectedEnds,
      'every non-sticky mutator ends exactly duration ticks after start',
    );

    const ids = starts.map((event) => event.mutatorId);
    assert.equal(new Set(ids).size, ids.length, 'no repeat before the bag empties');
    if (chaos === 3) {
      assert.ok(stickyId !== null, 'chaos 3 holds the last mutator started before the ring left idle');
      assert.ok(state.mutators.some((entry) => entry.id === stickyId), 'sticky mutator is still active');
      const sticky = state.mutators.find((entry) => entry.id === stickyId);
      assert.ok(sticky.ticksLeft >= 1, 'sticky mutator is held at 1 or more ticks');
      assert.equal(ends.some((event) => event.mutatorId === stickyId), false, 'sticky never emits mutator_ended');
      assert.deepEqual([...ids].sort(), [...ENUMS.MutatorId].sort(), 'a full bag visits all ids once');
    }
  });
}

test('an empty mutator list means no events and draws no random number', () => {
  const seed = 0x1234abcd;
  const sim = buildSim({
    arena: centreArena(),
    players: 1,
    seed,
    rules: { chaos: 3, mutators: [], roundTicks: ROUND_TICKS, suddenDeath: true },
  });
  for (let tick = 1; tick <= ROUND_TICKS; tick++) {
    for (const event of sim.step(neutralFrames())) {
      assert.equal(event.type.startsWith('mutator_'), false);
      assert.notEqual(event.type, 'drop_warned');
      assert.deepEqual(validateEvent(event), []);
    }
  }
  const state = sim.getState();
  assert.deepEqual(state.mutators, []);
  assert.equal(state.nextMutator, null);
  assert.equal(state.rng, seed, 'no random number is drawn');
  assert.deepEqual(validate('SimState', state), []);
});

test('a one-item list repeats the same id only after it ends, exactly on schedule', () => {
  const { events, state } = runSchedule(1, ['moonBoots']);
  const warnings = events.filter((event) => event.type === 'mutator_warned');
  const starts = events.filter((event) => event.type === 'mutator_started');
  const ends = events.filter((event) => event.type === 'mutator_ended');
  assert.deepEqual(starts.map((event) => event.tick), [1200, 3300, 5400]);
  assert.deepEqual(warnings.map((event) => event.tick), [1080, 3180, 5280]);
  assert.deepEqual(ends.map((event) => event.tick), [1920, 4020, 6120]);
  for (const event of [...warnings, ...starts]) assert.equal(event.mutatorId, 'moonBoots');
  assert.equal(ends.every((event) => event.mutatorId === 'moonBoots'), true);
  assert.deepEqual(state.mutators, []);
});

test('a one-item list at chaos 3 keeps the sticky mutator and never repeats it while active', () => {
  const { events, state } = runSchedule(3, ['moonBoots']);
  const warnings = events.filter((event) => event.type === 'mutator_warned');
  const starts = events.filter((event) => event.type === 'mutator_started');
  const ends = events.filter((event) => event.type === 'mutator_ended');
  assert.deepEqual(starts.map((event) => event.tick), [600, 1500, 2400, 3300, 4200]);
  assert.deepEqual(warnings.map((event) => event.tick), [480, 1380, 2280, 3180, 4080]);
  assert.deepEqual(ends.map((event) => event.tick), [1320, 2220, 3120, 4020]);
  assert.deepEqual(state.mutators.map((entry) => entry.id), ['moonBoots']);
  assert.ok(state.mutators[0].ticksLeft >= 1);
  assert.equal(state.nextMutator, null);
});

test('the bag refills only when empty and never starts a new bag with the old last id', () => {
  const sim = buildSim({
    arena: centreArena(),
    players: 1,
    seed: SEED,
    rules: {
      chaos: 1, mutators: ['moonBoots', 'bigNoggin'], roundTicks: 20000, suddenDeath: false,
    },
  });
  const ids = [];
  for (let tick = 1; tick <= 20000; tick++) {
    const events = sim.step(neutralFrames());
    for (const event of events) {
      if (event.type === 'mutator_started') ids.push(event.mutatorId);
    }
  }
  assert.ok(ids.length > 4, 'several bags were drawn');
  for (let i = 0; i < ids.length; i++) {
    if (i + 1 < ids.length && Math.floor(i / 2) === Math.floor((i + 1) / 2)) {
      assert.notEqual(ids[i], ids[i + 1], 'no repeat inside one bag');
    }
    if (i >= 2) assert.notEqual(ids[i], ids[i - 1], 'the new bag avoids the old last id');
  }
});

test('chaos 0 with preset none draws no random number and hashes the same as an empty mutator list', () => {
  const seed = 0x0badf00d;
  const full = buildSim({
    arena: centreArena(),
    players: 2,
    seed,
    rules: { chaos: 0, preset: 'none', mutators: [...ENUMS.MutatorId] },
  });
  const empty = buildSim({
    arena: centreArena(),
    players: 2,
    seed,
    rules: { chaos: 0, preset: 'none', mutators: [] },
  });
  assert.equal(full.getState().rng, seed);
  assert.equal(full.getState().aux.mutators, undefined, 'inactive mutators leave no private memory');
  for (let tick = 1; tick <= 600; tick++) {
    const a = full.step(neutralFrames());
    const b = empty.step(neutralFrames());
    for (const event of [...a, ...b]) {
      assert.equal(event.type.startsWith('mutator_'), false);
      assert.deepEqual(validateEvent(event), []);
    }
    assert.equal(full.hash(), empty.hash(), `hash unchanged at tick ${tick}`);
    assert.equal(full.getState().rng, seed, 'random state never advances');
    assert.equal(full.getState().aux.mutators, undefined);
  }
  assert.deepEqual(validate('SimState', full.getState()), []);
});
