// Shared real-sim helpers for the arena set-piece tests.
import assert from 'node:assert/strict';
import { BOMB, CHAIN, PROPS } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import {
  createInitialState, createInputFrame, createMatchRules, createSlots, solidBoxAt,
} from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { buildWalkMap, spawnProblems } from '../helpers/reach.js';

/** @param {number} x @param {number} y @param {number} z @returns {{x: number, y: number, z: number}} */
export const at = (x, y, z) => ({ x, y, z });

/** @returns {object[]} eight neutral input frames */
export const neutralFrames = () => Array.from({ length: 8 }, () => createInputFrame());

/**
 * Creates a sim with one active player parked on the first spawn and invulnerable.
 * @param {object} arena an ArenaDef
 * @returns {{sim: object, state: object}}
 */
export function makeSim(arena) {
  const slots = createSlots(['human']);
  const rules = createMatchRules({ chaos: 0, suddenDeath: false, startHearts: 3 });
  const sim = createSim({ seed: 0x51a7c0de, arena, slots, rules, boss: null });
  const state = sim.getState();
  const player = state.players[0];
  player.pos = { ...arena.spawns[0] };
  player.vel = at(0, 0, 0);
  player.grounded = true;
  player.invulnTicks = 1000000;
  return { sim, state };
}

/**
 * Puts a standard bomb with a zero fuse into state.bombs.
 * The spot's y is the floor height; the bomb centre sits one bomb radius above it.
 * @param {object} state SimState
 * @param {{x: number, y: number, z: number}} spot floor spot
 * @param {1|2|3} tier bomb tier
 * @returns {object} the new BombState
 */
export function addBomb(state, spot, tier) {
  const bomb = {
    id: state.nextId++,
    ownerId: 0,
    tier,
    variant: 'standard',
    phase: 'resting',
    pos: at(spot.x, spot.y + BOMB.radius[tier - 1], spot.z),
    vel: at(0, 0, 0),
    fuseTicks: 0,
    blastRadius: BOMB.blastRadius[tier - 1],
    remote: false,
    carrierId: null,
    hops: 0,
  };
  state.bombs.push(bomb);
  return bomb;
}

/**
 * Steps the sim with neutral inputs for a fixed number of ticks.
 * @param {object} sim
 * @param {number} ticks
 * @returns {object[]} all events emitted
 */
export function runTicks(sim, ticks) {
  const events = [];
  for (let i = 0; i < ticks; i++) events.push(...sim.step(neutralFrames()));
  return events;
}

/**
 * Steps until `done(state, events)` holds or maxTicks is reached.
 * @param {object} sim
 * @param {(state: object, events: object[]) => boolean} done
 * @param {number} [maxTicks]
 * @returns {{events: object[], ticks: number, stopped: boolean}}
 */
export function runUntil(sim, done, maxTicks = 400) {
  const events = [];
  for (let tick = 1; tick <= maxTicks; tick++) {
    events.push(...sim.step(neutralFrames()));
    if (done(sim.getState(), events)) return { events, ticks: tick, stopped: true };
  }
  return { events, ticks: maxTicks, stopped: false };
}

/**
 * True when a destructible solid has collapsed.
 * @param {object} state SimState
 * @param {number} id solid id
 * @returns {boolean}
 */
export const isGone = (state, id) => state.solids.some((solid) => solid.id === id && solid.stage === 'gone');

/**
 * Finds the destructible solid covering a point.
 * @param {object} arena ArenaDef
 * @param {number} x
 * @param {number} z
 * @returns {object|undefined}
 */
export function pillarAt(arena, x, z) {
  return arena.solids.find((solid) => solid.kind === 'pillar'
    && solid.coverClass === 'heavy'
    && x >= solid.min.x && x <= solid.max.x
    && z >= solid.min.z && z <= solid.max.z);
}

/**
 * True when two axis-aligned boxes overlap in positive volume.
 * @param {{min: object, max: object}} a
 * @param {{min: object, max: object}} b
 * @returns {boolean}
 */
export function boxesOverlap(a, b) {
  const eps = 1e-9;
  return a.min.x < b.max.x - eps && a.max.x > b.min.x + eps
    && a.min.y < b.max.y - eps && a.max.y > b.min.y + eps
    && a.min.z < b.max.z - eps && a.max.z > b.min.z + eps;
}

/**
 * The current collision box of a solid in a state.
 * @param {object} arena ArenaDef
 * @param {object} state SimState
 * @param {number} id solid id
 * @returns {{min: object, max: object}|null}
 */
export function liveBox(arena, state, id) {
  const def = arena.solids.find((solid) => solid.id === id);
  const st = state.solids.find((solid) => solid.id === id) ?? null;
  return def ? solidBoxAt(def, st) : null;
}

/**
 * Walks a sim player through x,z waypoints with normalized input frames.
 * @param {object} sim
 * @param {object} player PlayerState
 * @param {number[][]} waypoints [x, z] pairs
 * @param {{maxTicks?: number, tolerance?: number}} [options]
 * @returns {{ticks: number, minY: number, reachedAll: boolean, pos: object}}
 */
export function walkWaypoints(sim, player, waypoints, { maxTicks = 600, tolerance = 0.12 } = {}) {
  let index = 0;
  let ticks = 0;
  let minY = player.pos.y;
  const inputs = neutralFrames();
  while (index < waypoints.length && ticks < maxTicks) {
    const [x, z] = waypoints[index];
    const dx = x - player.pos.x;
    const dz = z - player.pos.z;
    const distance = len2(dx, dz);
    if (distance <= tolerance) {
      index += 1;
      continue;
    }
    inputs[player.id] = createInputFrame({ moveX: dx / distance, moveZ: dz / distance });
    sim.step(inputs);
    ticks += 1;
    if (player.pos.y < minY) minY = player.pos.y;
  }
  return { ticks, minY, reachedAll: index === waypoints.length, pos: { ...player.pos } };
}

/**
 * Asserts that no prop's blast, even scaled to the chain cap, reaches any spawn.
 * @param {object} arena ArenaDef
 * @returns {void}
 */
export function assertPropsClearOfSpawns(arena) {
  const spawns = [
    ...arena.spawns.map((pos, index) => ({ pos, name: `spawn ${index}` })),
    ...arena.rivalSpawns.map((pos, index) => ({ pos, name: `rival spawn ${index}` })),
  ];
  for (const prop of arena.props) {
    const def = PROPS[prop.kind];
    if (!def) continue;
    const radius = def.blastRadius * CHAIN.maxRadiusScale;
    const centre = at(prop.pos.x, prop.pos.y + def.height / 2, prop.pos.z);
    for (const spawn of spawns) {
      const distance = len2(
        len2(centre.x - spawn.pos.x, centre.z - spawn.pos.z),
        centre.y - spawn.pos.y,
      );
      assert.ok(
        distance > radius + 1e-9,
        `prop ${prop.id} (${prop.kind}) chain blast ${radius} m reaches ${spawn.name} at ${distance} m`,
      );
    }
  }
}

/**
 * Checks every spawn can still reach every other with all decks gone and one pillar fallen.
 * @param {object} arena ArenaDef
 * @param {number} [cell] reach lattice spacing
 * @returns {void}
 */
export function assertFairAfterDeckLossAndOneFall(arena, cell = 0.75) {
  const pillars = arena.solids.filter((solid) => solid.toppleable);
  const dirs = ['+x', '-x', '+z', '-z'];
  const slots = createSlots(['human']);
  const rules = createMatchRules({ chaos: 0, suddenDeath: false });
  for (const pillar of pillars) {
    for (const dir of dirs) {
      const state = createInitialState({
        seed: 0x51a7c0de, arena, slots, rules, boss: null,
      });
      for (const solid of state.solids) {
        const def = arena.solids.find((candidate) => candidate.id === solid.id);
        if (def && (def.kind === 'bridge' || def.kind === 'crumble')) {
          solid.stage = 'gone';
          solid.status = 'gone';
          solid.hp = 0;
        }
      }
      const fallen = state.solids.find((solid) => solid.id === pillar.id);
      fallen.stage = 'toppled';
      fallen.status = 'intact';
      fallen.toppleDir = dir;
      const map = buildWalkMap(arena, { state, cell });
      assert.deepEqual(
        spawnProblems(map),
        [],
        `pillar ${pillar.id} fallen ${dir}: spawns do not reach each other`,
      );
    }
  }
}
