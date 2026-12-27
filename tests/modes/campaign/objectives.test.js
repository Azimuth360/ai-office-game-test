import test from 'node:test';
import assert from 'node:assert/strict';

import { deepFreeze } from '../../../src/contracts/constants.js';
import { createObjective } from '../../../src/modes/objectives.js';

/** Builds a team 0 player state. */
const crewPlayer = (id) => ({ id, team: 0, alive: true, active: true, hearts: 1 });

/** Builds a rival player state. */
const rivalPlayer = (id) => ({ id, team: 1, alive: true, active: true, hearts: 1 });

/** A frozen group with two crew members and one rival. */
const alive = deepFreeze([
  crewPlayer(0), crewPlayer(1), rivalPlayer(4),
]);

/** A frozen group where the whole crew is wiped out. */
const wiped = deepFreeze([
  { ...crewPlayer(0), alive: false, hearts: 0 },
  { ...crewPlayer(1), alive: false, hearts: 0 },
  rivalPlayer(4),
]);

/** Arena used by demolish objective tests. */
const DEMOLISH_ARENA = deepFreeze({
  crates: [
    { id: 1, maxHp: 1, loot: null },
    { id: 2, maxHp: 2, loot: null },
  ],
  solids: [
    { id: 1, kind: 'pillar', coverClass: 'light' },
    { id: 2, kind: 'pillar', coverClass: 'heavy' },
    { id: 3, kind: 'bridge', coverClass: 'light' },
  ],
  props: [{ id: 1, kind: 'barrel' }],
});

/** Builds a demolish objective spec. */
const demolishSpec = (over = {}) => ({
  kind: 'demolish',
  target: 20,
  clockTicks: 100,
  arena: DEMOLISH_ARENA,
  ...over,
});

/** Runs one demolish tick. */
function demolishTick(objective, events, { players = alive, tick = 1, roundTicksLeft = 1000 } = {}) {
  return objective.update({
    before: players,
    state: { players, tick, roundTicksLeft },
    events,
    timeUp: false,
  });
}

test('battle and lastStanding keep their existing behavior', () => {
  const battle = createObjective(null, { teamMode: 'ffa' });
  assert.equal(battle.view(), null);
  const living = [
    { id: 0, team: 0, alive: true, active: true, points: 0 },
    { id: 1, team: 1, alive: true, active: true, points: 0 },
  ];
  const dead = [living[0], { ...living[1], alive: false }];
  assert.equal(battle.update({
    before: living, state: { players: living, roundTicksLeft: 10 }, events: [], timeUp: false,
  }), null);
  assert.deepEqual(battle.update({
    before: living, state: { players: dead, roundTicksLeft: 9 }, events: [], timeUp: false,
  }), { winnerId: 0, winnerTeam: null, reason: 'lastStanding' });

  const lastStanding = createObjective(
    { kind: 'lastStanding', target: 3, clockTicks: 60 },
    { teamMode: 'teams' },
  );
  assert.deepEqual(lastStanding.view(), {
    kind: 'lastStanding', progress: 0, target: 3, ticksLeft: 60,
  });
  assert.deepEqual(lastStanding.update({
    before: living, state: { players: dead, roundTicksLeft: 40 }, events: [], timeUp: false,
  }), { winnerId: null, winnerTeam: 0, reason: 'lastStanding' });
  assert.deepEqual(lastStanding.view(), {
    kind: 'lastStanding', progress: 1, target: 3, ticksLeft: 40,
  });
});

test('demolish scores crew destruction, looks up arena defs and caps progress', () => {
  const objective = createObjective(demolishSpec({ clockTicks: 5 }), { teamMode: 'coop' });
  assert.deepEqual(objective.view(), { kind: 'demolish', progress: 0, target: 20, ticksLeft: 5 });
  const result = demolishTick(objective, [
    { type: 'crate_broken', crateId: 1, byId: 0 },
    { type: 'crate_broken', crateId: 2, byId: 3 },
    { type: 'crate_broken', crateId: 2, byId: 4 },
    { type: 'cover_shattered', solidId: 1, byId: 1 },
    { type: 'cover_shattered', solidId: 2, byId: 2 },
    { type: 'pillar_toppled', solidId: 2, byId: 0 },
    { type: 'bridge_collapsed', solidId: 3, byId: 0 },
    { type: 'prop_detonated', propId: 1, byId: 0 },
  ], { roundTicksLeft: 999 });
  assert.equal(result, null);
  assert.deepEqual(objective.view(), { kind: 'demolish', progress: 17, target: 20, ticksLeft: 4 });

  const capped = createObjective(demolishSpec({ target: 5 }), { teamMode: 'coop' });
  assert.deepEqual(demolishTick(capped, [
    { type: 'cover_shattered', solidId: 2, byId: 0 },
  ]), { winnerId: null, winnerTeam: 0, reason: 'objective' });
  assert.equal(capped.view().progress, 5);
});

test('demolish ignores rival or unowned events and consumes solids once', () => {
  const objective = createObjective(demolishSpec(), { teamMode: 'coop' });
  assert.equal(demolishTick(objective, [
    { type: 'crate_broken', crateId: 2, byId: 4 },
    { type: 'crate_broken', crateId: 2, byId: null },
    { type: 'cover_shattered', solidId: 2, byId: 4 },
    { type: 'prop_detonated', propId: 1, byId: 7 },
  ]), null);
  assert.equal(objective.view().progress, 0);
  assert.equal(demolishTick(objective, [
    { type: 'cover_shattered', solidId: 2, byId: 0 },
  ]), null);
  assert.equal(objective.view().progress, 0, 'a rival already used up that heavy solid');
});

test('demolish timeBonus only rewards crew heavy solids, bridges and props', () => {
  const bonus = createObjective(
    demolishSpec({ target: 50, clockTicks: 100, timeBonus: true }),
    { teamMode: 'coop' },
  );
  assert.equal(demolishTick(bonus, [
    { type: 'cover_shattered', solidId: 2, byId: 0 },
  ]), null);
  assert.equal(bonus.view().ticksLeft, 399, '100 - 1 + 300');
  assert.equal(demolishTick(bonus, [
    { type: 'bridge_collapsed', solidId: 3, byId: 0 },
    { type: 'prop_detonated', propId: 1, byId: 1 },
  ]), null);
  assert.equal(bonus.view().ticksLeft, 399 - 1 + 300 + 120);
  assert.equal(demolishTick(bonus, [
    { type: 'cover_shattered', solidId: 1, byId: 0 },
  ]), null);
  assert.equal(bonus.view().ticksLeft, 817);

  const noBonus = createObjective(
    demolishSpec({ target: 50, clockTicks: 100 }),
    { teamMode: 'coop' },
  );
  assert.equal(demolishTick(noBonus, [
    { type: 'cover_shattered', solidId: 2, byId: 0 },
    { type: 'bridge_collapsed', solidId: 3, byId: 0 },
    { type: 'prop_detonated', propId: 1, byId: 0 },
  ]), null);
  assert.equal(noBonus.view().ticksLeft, 99);
});

test('demolish target beats a wipe and the clock in the same tick', () => {
  const objective = createObjective(
    demolishSpec({ target: 1, clockTicks: 1 }),
    { teamMode: 'coop' },
  );
  const decision = demolishTick(objective, [
    { type: 'crate_broken', crateId: 1, byId: 0 },
  ], { players: wiped });
  assert.deepEqual(decision, { winnerId: null, winnerTeam: 0, reason: 'objective' });
  assert.equal(objective.view().progress, 1);
});

test('demolish fails on a wipe or its own clock, and ignores match timeUp', () => {
  const clock = createObjective(demolishSpec({ target: 20, clockTicks: 2 }), { teamMode: 'coop' });
  assert.equal(clock.update({
    before: alive,
    state: { players: alive, tick: 1, roundTicksLeft: 999 },
    events: [],
    timeUp: true,
  }), null, 'match timeUp from roundTicksLeft does not end the objective');
  assert.equal(clock.view().ticksLeft, 1);
  assert.deepEqual(demolishTick(clock, [], { tick: 2 }), {
    winnerId: null, winnerTeam: 1, reason: 'timeUp',
  });
  assert.equal(clock.view().ticksLeft, 0);

  const wipe = createObjective(demolishSpec({ target: 20, clockTicks: 1 }), { teamMode: 'coop' });
  assert.deepEqual(demolishTick(wipe, [], { players: wiped }), {
    winnerId: null, winnerTeam: 1, reason: 'teamWiped',
  });

  const noClock = createObjective(demolishSpec({ target: 20, clockTicks: 0 }), { teamMode: 'coop' });
  assert.equal(noClock.view().ticksLeft, null);
  for (let i = 0; i < 3; i++) assert.equal(demolishTick(noClock, []), null);
  assert.deepEqual(demolishTick(noClock, [], { players: wiped }), {
    winnerId: null, winnerTeam: 1, reason: 'teamWiped',
  });
});

test('survive counts whole seconds, wins at clock out and loses to a same-tick wipe', () => {
  const objective = createObjective(
    { kind: 'survive', target: 2, clockTicks: 120 },
    { teamMode: 'coop' },
  );
  assert.deepEqual(objective.view(), { kind: 'survive', progress: 0, target: 2, ticksLeft: 120 });
  for (let tick = 1; tick <= 59; tick++) {
    assert.equal(objective.update({
      before: alive,
      state: { players: alive, tick, roundTicksLeft: 999 },
      events: [],
      timeUp: false,
    }), null);
  }
  assert.equal(objective.view().progress, 0);
  objective.update({
    before: alive,
    state: { players: alive, tick: 60, roundTicksLeft: 999 },
    events: [],
    timeUp: true,
  });
  assert.equal(objective.view().progress, 1);
  for (let tick = 61; tick <= 119; tick++) {
    assert.equal(objective.update({
      before: alive,
      state: { players: alive, tick, roundTicksLeft: 999 },
      events: [],
      timeUp: true,
    }), null);
  }
  assert.deepEqual(objective.update({
    before: alive,
    state: { players: alive, tick: 120, roundTicksLeft: 999 },
    events: [],
    timeUp: true,
  }), { winnerId: null, winnerTeam: 0, reason: 'objective' });
  assert.deepEqual(objective.view(), { kind: 'survive', progress: 2, target: 2, ticksLeft: 0 });
});

test('survive loses on a wipe, including the tick the clock runs out, and caps progress', () => {
  const objective = createObjective(
    { kind: 'survive', target: 2, clockTicks: 120 },
    { teamMode: 'coop' },
  );
  assert.deepEqual(objective.update({
    before: wiped,
    state: { players: wiped, tick: 1, roundTicksLeft: 999 },
    events: [],
    timeUp: false,
  }), { winnerId: null, winnerTeam: 1, reason: 'teamWiped' });

  const lastTick = createObjective(
    { kind: 'survive', target: 2, clockTicks: 120 },
    { teamMode: 'coop' },
  );
  let decision = null;
  for (let tick = 1; tick <= 120; tick++) {
    decision = lastTick.update({
      before: tick === 120 ? wiped : alive,
      state: { players: tick === 120 ? wiped : alive, tick, roundTicksLeft: 999 },
      events: [],
      timeUp: false,
    });
  }
  assert.deepEqual(decision, { winnerId: null, winnerTeam: 1, reason: 'teamWiped' });
  assert.equal(lastTick.view().progress, 2);

  const long = createObjective(
    { kind: 'survive', target: 1, clockTicks: 180 },
    { teamMode: 'coop' },
  );
  for (let tick = 1; tick <= 179; tick++) {
    long.update({
      before: alive,
      state: { players: alive, tick, roundTicksLeft: 999 },
      events: [],
      timeUp: false,
    });
  }
  assert.equal(long.view().progress, 1);
  assert.deepEqual(long.update({
    before: alive,
    state: { players: alive, tick: 180, roundTicksLeft: 999 },
    events: [],
    timeUp: false,
  }), { winnerId: null, winnerTeam: 0, reason: 'objective' });
});

test('boss tracks damage, wins on bossDown before a wipe, and honours its clock', () => {
  const objective = createObjective(
    { kind: 'boss', target: 12, clockTicks: 0 },
    { teamMode: 'coop' },
  );
  assert.deepEqual(objective.view(), { kind: 'boss', progress: 0, target: 12, ticksLeft: null });
  const tick = (boss, players = alive, timeUp = false) => objective.update({
    before: players,
    state: { players, tick: 1, roundTicksLeft: 0, boss },
    events: [],
    timeUp,
  });
  assert.equal(tick({ hp: 12, maxHp: 12, phase: 'sleep' }, alive, true), null);
  assert.equal(objective.view().progress, 0);
  assert.equal(tick({ hp: 5, maxHp: 12, phase: 'exposed' }), null);
  assert.equal(objective.view().progress, 7);
  assert.deepEqual(tick({ hp: 3, maxHp: 12, phase: 'down' }), { winnerId: null, winnerTeam: 0, reason: 'bossDown' });
  assert.deepEqual(tick({ hp: 3, maxHp: 12, phase: 'down' }), { winnerId: null, winnerTeam: 0, reason: 'bossDown' });
  assert.deepEqual(tick({ hp: 0, maxHp: 12, phase: 'sleep' }, wiped), {
    winnerId: null, winnerTeam: 0, reason: 'bossDown',
  }, 'bossDown is checked before the wipe');
  assert.deepEqual(tick({ hp: 2, maxHp: 12, phase: 'attack' }, wiped), {
    winnerId: null, winnerTeam: 1, reason: 'teamWiped',
  });
  assert.equal(objective.view().ticksLeft, null, 'clockTicks 0 never has a clock');
});

test('boss clock counts down, fails at timeUp, and caps progress at target', () => {
  const objective = createObjective(
    { kind: 'boss', target: 5, clockTicks: 2 },
    { teamMode: 'coop' },
  );
  assert.deepEqual(objective.view(), { kind: 'boss', progress: 0, target: 5, ticksLeft: 2 });
  const boss = { hp: 1, maxHp: 12, phase: 'hunt' };
  const tick = (timeUp) => objective.update({
    before: alive,
    state: { players: alive, tick: 1, roundTicksLeft: 0, boss },
    events: [],
    timeUp,
  });
  assert.equal(tick(false), null);
  assert.equal(objective.view().progress, 5, 'maxHp - hp is capped at target');
  assert.equal(objective.view().ticksLeft, 1);
  assert.deepEqual(tick(true), { winnerId: null, winnerTeam: 1, reason: 'timeUp' });
  assert.equal(objective.view().ticksLeft, 0);

  const timedOut = createObjective(
    { kind: 'boss', target: 12, clockTicks: 1 },
    { teamMode: 'coop' },
  );
  assert.deepEqual(timedOut.update({
    before: alive,
    state: { players: alive, tick: 1, roundTicksLeft: 0, boss: { hp: 0, maxHp: 12, phase: 'down' } },
    events: [],
    timeUp: false,
  }), { winnerId: null, winnerTeam: 0, reason: 'bossDown' });
});

test('objective test fixtures and results stay frozen and unmutated', () => {
  const spec = deepFreeze(demolishSpec({ timeBonus: true }));
  const events = deepFreeze([{ type: 'prop_detonated', propId: 1, byId: 0 }]);
  const state = deepFreeze({ players: alive, tick: 1, roundTicksLeft: 10, crates: [] });
  const objective = createObjective(spec, { teamMode: 'coop' });
  objective.update({ before: alive, state, events, timeUp: false });
  assert.equal(objective.view().progress, 2);
});
