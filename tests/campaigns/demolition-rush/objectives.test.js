import test from 'node:test';
import assert from 'node:assert/strict';

import { getArena } from '../../../src/arenas/index.js';
import { createObjective } from '../../../src/modes/objectives.js';

const arena = getArena('wickwell');
const plainCrate = arena.crates.find((crate) => crate.maxHp === 1);
const bandedCrate = arena.crates.find((crate) => crate.maxHp >= 2);
const heavySolids = arena.solids.filter((solid) => solid.destructible && solid.coverClass === 'heavy');
const bridge = arena.solids.find((solid) => solid.destructible && solid.kind === 'bridge');
const barrel = arena.props.find((prop) => prop.kind !== 'mine');

/**
 * Builds a demolish objective on the real demo-1 arena.
 * @param {object} [over] Objective fields to override.
 * @returns {object} An Objective hook.
 */
function demolish(over = {}) {
  return createObjective({
    kind: 'demolish',
    target: 36,
    clockTicks: 4500,
    arena,
    timeBonus: true,
    ...over,
  }, { teamMode: 'coop' });
}

/** A live crew state with one surviving team-0 member. */
const liveState = {
  players: [{ id: 0, team: 0, alive: true, active: true }],
};

/**
 * Feeds made-up events to an objective for one tick.
 * @param {object} objective The objective hook.
 * @param {object[]} events The tick's events.
 * @returns {object|null} The round decision, or null.
 */
function step(objective, events) {
  return objective.update({
    before: liveState.players,
    state: liveState,
    events,
    timeUp: false,
  });
}

/**
 * Builds a made-up crate_broken event.
 * @param {object} crate A CrateDef from the arena.
 * @param {number} byId The credited player id.
 * @returns {object} A crate_broken event.
 */
function crateBroken(crate, byId) {
  return { type: 'crate_broken', tick: 1, crateId: crate.id, pos: crate.pos, byId };
}

/**
 * Builds a made-up pillar_toppled event.
 * @param {object} solid A SolidDef from the arena.
 * @param {number} byId The credited player id.
 * @returns {object} A pillar_toppled event.
 */
function pillarToppled(solid, byId) {
  return {
    type: 'pillar_toppled',
    tick: 1,
    solidId: solid.id,
    dir: '+x',
    pos: { x: 0, y: 0, z: 0 },
    byId,
  };
}

/**
 * Builds a made-up cover_shattered event.
 * @param {object} solid A SolidDef from the arena.
 * @param {number} byId The credited player id.
 * @returns {object} A cover_shattered event.
 */
function coverShattered(solid, byId) {
  return {
    type: 'cover_shattered',
    tick: 1,
    solidId: solid.id,
    pos: { x: 0, y: 0, z: 0 },
    byId,
  };
}

/**
 * Builds a made-up bridge_collapsed event.
 * @param {object} solid A SolidDef from the arena.
 * @param {number} byId The credited player id.
 * @returns {object} A bridge_collapsed event.
 */
function bridgeCollapsed(solid, byId) {
  return {
    type: 'bridge_collapsed',
    tick: 1,
    solidId: solid.id,
    pos: { x: 0, y: 0, z: 0 },
    byId,
  };
}

/**
 * Builds a made-up prop_detonated event.
 * @param {object} prop A PropDef from the arena.
 * @param {number} byId The credited player id.
 * @returns {object} A prop_detonated event.
 */
function propDetonated(prop, byId) {
  return {
    type: 'prop_detonated',
    tick: 1,
    propId: prop.id,
    kind: prop.kind,
    pos: prop.pos,
    blastId: 1,
    byId,
  };
}

test('crew destruction scores crates, heavy solids, bridges and props as specified', () => {
  const objective = demolish();
  step(objective, [crateBroken(plainCrate, 0)]);
  assert.equal(objective.view().progress, 1);
  step(objective, [crateBroken(bandedCrate, 3)]);
  assert.equal(objective.view().progress, 3);
  step(objective, [pillarToppled(heavySolids[0], 1)]);
  assert.equal(objective.view().progress, 8);
  step(objective, [coverShattered(heavySolids[1], 2)]);
  assert.equal(objective.view().progress, 13);
  step(objective, [bridgeCollapsed(bridge, 0)]);
  assert.equal(objective.view().progress, 18);
  step(objective, [propDetonated(barrel, 1)]);
  assert.equal(objective.view().progress, 20);
});

test('rival destruction scores nothing, gives no time bonus, and consumes its solid', () => {
  const objective = demolish({ clockTicks: 1000 });
  assert.equal(step(objective, [crateBroken(plainCrate, 4)]), null);
  assert.equal(objective.view().progress, 0);
  assert.equal(step(objective, [pillarToppled(heavySolids[0], 5)]), null);
  assert.equal(objective.view().progress, 0);
  assert.equal(objective.view().ticksLeft, 998);
  // The rival already used this solid up, so a later crew hit on it scores nothing.
  assert.equal(step(objective, [pillarToppled(heavySolids[0], 0)]), null);
  assert.equal(objective.view().progress, 0);
  assert.equal(objective.view().ticksLeft, 997);
  assert.equal(step(objective, [bridgeCollapsed(bridge, 4)]), null);
  assert.equal(step(objective, [propDetonated(barrel, 6)]), null);
  assert.equal(objective.view().progress, 0);
  assert.equal(objective.view().ticksLeft, 995);
});

test('a heavy solid or a bridge adds 300 ticks and a prop adds 120 ticks', () => {
  const objective = demolish({ clockTicks: 1000 });
  step(objective, [pillarToppled(heavySolids[0], 0)]);
  assert.equal(objective.view().ticksLeft, 1299);
  step(objective, [bridgeCollapsed(bridge, 1)]);
  assert.equal(objective.view().ticksLeft, 1598);
  step(objective, [propDetonated(barrel, 2)]);
  assert.equal(objective.view().ticksLeft, 1717);
});

test('reaching the target on the last tick wins before the clock runs out', () => {
  const objective = demolish({ target: 1, clockTicks: 1 });
  const decision = step(objective, [crateBroken(plainCrate, 0)]);
  assert.deepEqual(decision, { winnerId: null, winnerTeam: 0, reason: 'objective' });
  assert.equal(objective.view().progress, 1);
  assert.equal(objective.view().ticksLeft, 0);
});

test('the clock reaching zero loses for the crew', () => {
  const objective = demolish({ clockTicks: 1 });
  const decision = step(objective, []);
  assert.deepEqual(decision, { winnerId: null, winnerTeam: 1, reason: 'timeUp' });
  assert.equal(objective.view().progress, 0);
  assert.equal(objective.view().ticksLeft, 0);
});

test('a crew member wipe loses before the clock runs out', () => {
  const objective = demolish({ clockTicks: 100 });
  const decision = objective.update({
    before: liveState.players,
    state: { players: [{ id: 0, team: 0, alive: false, active: true }] },
    events: [],
    timeUp: false,
  });
  assert.deepEqual(decision, { winnerId: null, winnerTeam: 1, reason: 'teamWiped' });
});
