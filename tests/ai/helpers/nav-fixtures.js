// OPUS PACK (B1). Protected: report a bug here, do not edit.
// Arenas, states and a sim-driven walker for the nav and danger tests. Bot tests may reuse all of it.
import {
  ARENA_NAMES, BOMB, DT, GRAVITY, PLAYER, PROPS,
} from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { createInitialState, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { PLAYER_SHAPE, blockerAt, moveBody } from '../../../src/sim/collision.js';

export const at = (x, y, z) => ({ x, y, z });

export const solid = (id, kind, min, max, over = {}) => ({
  id, kind, min: at(...min), max: at(...max), destructible: false, coverClass: 'none', maxHp: 0, toppleable: false, ...over,
});
export const pillar = (id, x, y, z, height = 2) => solid(
  id, 'pillar', [x - 0.5, y, z - 0.5], [x + 0.5, y + height, z + 0.5],
  { destructible: true, coverClass: 'heavy', maxHp: 3, toppleable: true },
);
export const deck = (id, min, max) => solid(id, 'bridge', min, max, { destructible: true, maxHp: 1 });
export const ramp = (id, min, max, rise) => ({ id, min: at(...min), max: at(...max), rise });

/** An open square floor, `half` metres to each side, over a void. */
export function flatArena(half = 16, over = {}) {
  const s = half - 1;
  return {
    id: 'mossgear', name: ARENA_NAMES.mossgear,
    boundsMin: at(-half - 1, -4, -half - 1), boundsMax: at(half + 1, 12, half + 1), killY: -8, ringStartRadius: half * 1.5 + 1,
    spawns: [at(-s, 0, -s), at(s, 0, s), at(s, 0, -s), at(-s, 0, s)],
    rivalSpawns: [at(-s, 0, 0), at(s, 0, 0), at(0, 0, -s), at(0, 0, s)],
    solids: [solid(1, 'floor', [-half, -1, -half], [half, 0, half])],
    ramps: [], crates: [], hazards: [], props: [], ...over,
  };
}

/**
 * 32 x 32 m with levels at 0, 1.5, 3 and 4.5 m. In the west, a bridge at 3 m crosses open floor. In the east, a
 * terrace and an overlook. In the south, a floor with a hole into the void and a lava pool.
 */
export function layeredArena() {
  return flatArena(16, {
    solids: [
      solid(1, 'floor', [-16, -1, -16], [16, 0, 8]),
      solid(2, 'floor', [-16, -1, 8], [2, 0, 16]),
      solid(3, 'floor', [6, -1, 8], [16, 0, 16]), // the hole is x 2..6, z 8..16
      solid(4, 'floor', [-14, 0, -10], [-10, 3, -6]), // west bridgehead, north
      solid(5, 'floor', [-14, 0, 2], [-10, 3, 6]), // west bridgehead, south
      deck(6, [-13, 2.7, -6], [-11, 3, 2]),
      solid(7, 'floor', [6, 0, -12], [14, 1.5, -2]), // east terrace
      solid(8, 'floor', [10, 1.5, -12], [14, 3, -6]),
      solid(9, 'floor', [12, 3, -12], [14, 4.5, -9]),
      pillar(10, -4, 0, -4), pillar(11, 4, 0, 4), pillar(12, -4, 0, 4), pillar(13, 8, 1.5, -4),
      solid(14, 'wall', [-6, 0, -13], [2, 2.5, -12.7]),
      solid(15, 'crumble', [2, -0.4, 11], [6, 0, 12.5], { destructible: true, maxHp: 1 }), // narrow way over the hole
    ],
    ramps: [
      ramp(1, [-14, 0, -15.5], [-12, 3, -10], '+z'), ramp(2, [-14, 0, 6], [-12, 3, 11.5], '-z'),
      ramp(3, [7, 0, -2], [9, 1.5, 1.5], '-z'), ramp(4, [2.5, 0, -8], [6, 1.5, -6], '+x'),
      ramp(5, [6.5, 1.5, -11], [10, 3, -9], '+x'), ramp(6, [12, 3, -9], [14, 4.5, -6], '-z'),
    ],
    crates: [
      [0, 0, -8], [1, 0, -8], [2, 0, 2], [-2, 0, 2], [-8, 0, 0], [-8, 0, 1], [0, 0, 6], [10, 0, 5], [13, 1.5, -4],
      [11, 3, -8], [-7, 0, 12], [8, 0, 12],
    ].map(([x, y, z], i) => ({ id: i + 1, pos: at(x, y, z), loot: i % 2 ? 'bombUp' : null, maxHp: 1 + (i % 4 === 0) })),
    hazards: [{
      id: 1, kind: 'lava', min: at(-4, 0, 11), max: at(-1, 0.4, 14), dir: at(0, 1, 0), power: 1, periodTicks: 0, activeTicks: 0,
    }],
    props: [{ id: 1, kind: 'barrel', pos: at(-3, 0, -10) }, { id: 2, kind: 'mine', pos: at(12, 0, 3) }],
  });
}

/** A small arena where nothing lies on the walk lattice: corners, a ramp, crates and a wall by a void at odd offsets. */
export function skewArena() {
  return flatArena(8, {
    spawns: [at(-6.3, 0, -7), at(6.3, 0, 7), at(6.3, 0, -7), at(-6.3, 0, 7)],
    rivalSpawns: [at(-6.3, 0, 0), at(6.3, 0, 0), at(0, 0, -7), at(0, 0, 7)],
    solids: [
      solid(1, 'floor', [-8, -1, -8], [8, 0, 8]),
      solid(2, 'floor', [-5.13, 0, -4.21], [-1.37, 1.5, -1.09]),
      solid(3, 'wall', [7.58, 0, -8], [7.87, 3, 8], { destructible: true, maxHp: 1 }), // keeps runners off the east edge
      solid(4, 'floor', [3.51, 0, -5.77], [5.78, 1.5, 5.64]), // a drop from here ends at that wall
      solid(5, 'wall', [-2.29, 0, 2.17], [-1.71, 2, 2.83]), solid(6, 'wall', [-3.47, 0, 3.72], [-2.88, 2, 4.31]),
      pillar(7, -6.21, 0, 1.38), pillar(8, 0.87, 0, -5.64),
    ],
    ramps: [ramp(1, [-1.37, 0, -3.62], [1.94, 1.5, -1.68], '-x'), ramp(2, [4.01, 0, 5.64], [5.27, 1.5, 7.63], '-z')],
    crates: [[-0.23, 0, 0.71], [1.32, 0, 4.18], [-4.61, 0, 6.27], [-3.74, 1.5, -2.36]]
      .map(([x, y, z], i) => ({ id: i + 1, pos: at(x, y, z), loot: null, maxHp: 1 })),
    props: [{ id: 1, kind: 'barrel', pos: at(1.77, 0, 1.66) }],
  });
}

export const stateOf = (arena, over = {}) => createInitialState({
  seed: 1, arena, slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'hard'), rules: createMatchRules(), boss: null, ...over,
});

const STATUS = { intact: 'intact', cracked: 'intact', warning: 'warning', toppled: 'intact', gone: 'gone' };
/** Puts a solid into a DamageStage. */
export function setStage(state, id, stage, toppleDir = null) {
  const s = state.solids.find((entry) => entry.id === id);
  Object.assign(s, { stage, status: STATUS[stage], toppleDir });
}

/** Adds a bomb to a state. `pos` is its centre. */
export function addBomb(state, pos, over = {}) {
  const tier = over.tier ?? 1;
  const bomb = {
    id: state.nextId++, ownerId: null, tier, variant: 'standard', phase: 'resting', pos: { ...pos }, vel: at(0, 0, 0),
    fuseTicks: BOMB.fuseTicks, blastRadius: BOMB.blastRadius[tier - 1], remote: false, carrierId: null, hops: 0, ...over,
  };
  state.bombs.push(bomb);
  return bomb;
}

/** Barrels and crystals as walls for `moveBody`, the way the sim passes them. */
export const propBlockers = (state) => state.props.filter((p) => p.status !== 'spent')
  .map((p) => blockerAt(p.id, 'wall', p.pos, PROPS[p.kind].radius, PROPS[p.kind].height));

/** One sim tick of a player steering along (mx, mz) at `speed`: blueprint movement on the sim's own moveBody. */
export function stepBody(world, state, body, mx, mz, speed = PLAYER.speed, blockers = propBlockers(state)) {
  const wantX = mx * speed - body.vel.x;
  const wantZ = mz * speed - body.vel.z;
  const change = len2(wantX, wantZ);
  const most = (len2(mx, mz) > 0 ? PLAYER.accel : PLAYER.decel) * DT;
  const k = change > most ? most / change : 1;
  body.vel.x += wantX * k;
  body.vel.z += wantZ * k;
  if (!body.grounded) body.vel.y -= GRAVITY * DT;
  body.grounded = moveBody(world, state, body, PLAYER_SHAPE, { grounded: body.grounded, blockers }).grounded;
}

export const bodyAt = (pos) => ({ pos: { ...pos }, vel: at(0, 0, 0), grounded: true });

/** Small seeded generator for test cases, 0 to 1. */
export function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every cell that can be reached from one, over links whose kind is allowed. @returns {Set<number>} */
export function floodCells(nav, start, kinds = [0, 1, 2]) {
  const found = new Set([start]);
  for (const cell of found) {
    for (let slot = cell * 8; slot < cell * 8 + 8; slot++) {
      if (nav.to[slot] >= 0 && kinds.includes(nav.kind[slot])) found.add(nav.to[slot]);
    }
  }
  return found;
}

/** The open cell at exactly this column and height, or -1. */
export function cellOn(nav, x, y, z) {
  let found = -1;
  nav.forEachNear(x, z, 0.01, (cell) => { if (Math.abs(nav.y[cell] - y) < 1e-6) found = cell; });
  return found;
}
