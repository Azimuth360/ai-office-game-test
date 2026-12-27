// Shared fixtures for the S8 mutator and preset tests.
import { createSim } from '../../../src/sim/index.js';
import { createInputFrame, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { BUTTON } from '../../../src/contracts/constants.js';
import { makeArena } from '../helpers/arena.js';
import { flatArena } from '../bombs/helpers.js';

export { makeArena, flatArena };

export const at = (x, y, z) => ({ x, y, z });

/** Neutral InputFrames for all eight slots. */
export const neutralFrames = () => Array.from({ length: 8 }, () => createInputFrame());

/** One frame for a player id while all other slots stay neutral. */
export function framesFor(playerId, over = {}) {
  const frames = neutralFrames();
  frames[playerId] = createInputFrame(over);
  return frames;
}

/** A flat arena with its spawns near the centre so ring pressure never removes bodies. */
export function centreArena() {
  const arena = flatArena();
  arena.spawns = [at(0, 0, 0), at(2, 0, 0), at(0, 0, 2), at(2, 0, 2)];
  arena.rivalSpawns = [at(-2, 0, 0), at(0, 0, -2), at(-2, 0, -2), at(2, 0, -2)];
  return arena;
}

/**
 * Builds a sim for mutator and preset tests.
 * @param {object} [options]
 * @returns {object} sim from createSim
 */
export function buildSim({
  arena = flatArena(),
  players = 1,
  rules = {},
  loadouts = [],
  chars = [],
  seed = 0x51a7c0de,
  classicStats = true,
} = {}) {
  const slots = createSlots(Array.from({ length: players }, () => 'human'));
  slots.forEach((slot, id) => {
    slot.team = id;
    if (chars[id]) slot.charId = chars[id];
    slot.loadout = {
      bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
      ...(loadouts[id] ?? {}),
    };
  });
  return createSim({
    seed,
    arena,
    slots,
    rules: createMatchRules({
      chaos: 0, startHearts: 3, classicStats, preset: 'none', roundTicks: 7200, ...rules,
    }),
    boss: null,
  });
}

/** Places a player cleanly on the ground. */
export function place(player, x, y, z, facing = { x: 1, z: 0 }) {
  player.pos = { x, y, z };
  player.vel = { x: 0, y: 0, z: 0 };
  player.grounded = true;
  player.facing = { ...facing };
  return player;
}

/** Appends a valid resting bomb to the live state. */
export function addBomb(state, over = {}) {
  const tier = over.tier ?? 1;
  const variant = over.variant ?? 'standard';
  const radius = over.radius ?? (variant === 'mini' ? 0.21 : [0.32, 0.5, 0.75][tier - 1]);
  const fuse = over.fuseTicks ?? (variant === 'mini' ? 90 : 150);
  const blast = over.blastRadius ?? (variant === 'mini' ? 1.4 : [2.25, 3.25, 4.75][tier - 1]);
  const bomb = {
    id: state.nextId++,
    ownerId: 0,
    tier,
    variant,
    phase: 'resting',
    pos: { x: 0, y: radius, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    fuseTicks: fuse,
    blastRadius: blast,
    remote: false,
    carrierId: null,
    hops: 0,
    ...over,
  };
  if (over.pos) bomb.pos = { ...over.pos };
  state.bombs.push(bomb);
  return bomb;
}

/** True when every number in a JSON-like value is finite. */
export function allNumbersFinite(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(allNumbersFinite);
  if (value !== null && typeof value === 'object') {
    return Object.values(value).every(allNumbersFinite);
  }
  return true;
}

/** True while an id is in state.mutators. */
export function activeMutator(state, id) {
  return state.mutators.some((entry) => entry.id === id);
}

/** A frame with movement and pressed buttons for the patrol script. */
export function patrolFrame(id, tick) {
  const phase = Math.floor((tick + id * 7) / 24) % 4;
  const dir = phase === 0 ? { x: 1, z: 0 } : phase === 1 ? { x: 0, z: 1 }
    : phase === 2 ? { x: -1, z: 0 } : { x: 0, z: -1 };
  let pressed = 0;
  if ((tick + id * 13) % 37 === 0) pressed |= BUTTON.GRAB;
  if ((tick + id * 17) % 41 === 0) pressed |= BUTTON.BOMB;
  return createInputFrame({ moveX: dir.x, moveZ: dir.z, pressed });
}

/** Input frames for four patrol players. */
export function fourPlayerScript(tick) {
  return [0, 1, 2, 3].map((id) => patrolFrame(id, tick));
}
