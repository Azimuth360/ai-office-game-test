// Shared helpers for S3 shockwave and chain tests on the real sim.
import { createSim } from '../../../src/sim/index.js';
import { BOMB, BOMB_MINI } from '../../../src/contracts/constants.js';
import { createInputFrame, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { makeArena, makeConfig } from '../helpers/arena.js';

export const neutral = () => Array.from({ length: 8 }, () => createInputFrame());

/**
 * Builds a sim with the requested number of active human players.
 * @param {object} [options]
 * @returns {object}
 */
export function waveSim({ players = 1, arena = null, rules = {}, loadouts = [], seed = 0x51a7c0de } = {}) {
  const slots = createSlots(Array.from({ length: players }, () => 'human'));
  slots.forEach((slot, id) => {
    slot.team = id;
    slot.loadout = {
      bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
      ...(loadouts[id] ?? {}),
    };
  });
  return createSim(makeConfig({
    seed,
    arena: arena ?? makeArena(),
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, ...rules }),
  }));
}

/**
 * Places a player at a known position with zero velocity.
 * @param {object} player
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {{x: number, z: number}} [facing]
 * @returns {object}
 */
export function placePlayer(player, x, y, z, facing = { x: 1, z: 0 }) {
  player.pos = { x, y, z };
  player.vel = { x: 0, y: 0, z: 0 };
  player.grounded = true;
  player.facing = { ...facing };
  return player;
}

/**
 * Appends a valid BombState to the live state.
 * @param {object} state
 * @param {object} [over]
 * @returns {object}
 */
export function addBomb(state, over = {}) {
  const tier = over.tier ?? 1;
  const variant = over.variant ?? 'standard';
  const radius = variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[tier - 1];
  const bomb = {
    id: state.nextId++,
    ownerId: 0,
    tier,
    variant,
    phase: 'resting',
    pos: { x: 0, y: radius, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    fuseTicks: variant === 'mini' ? BOMB_MINI.fuseTicks : BOMB.fuseTicks,
    blastRadius: variant === 'mini' ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1],
    remote: false,
    carrierId: null,
    hops: 0,
    ...over,
  };
  if (over.pos) bomb.pos = { ...over.pos };
  state.bombs.push(bomb);
  return bomb;
}

/**
 * Feeds one slot's frame while the other slots stay neutral.
 * @param {object} sim
 * @param {number} playerId
 * @param {object} frame
 * @returns {object[]}
 */
export function stepOne(sim, playerId, frame) {
  const frames = neutral();
  frames[playerId] = frame;
  return sim.step(frames);
}

/**
 * A wide, flat, obstacle-free arena for movement and chain measurements.
 * @returns {object} ArenaDef
 */
export function flatArena() {
  const at = (x, y, z) => ({ x, y, z });
  const arena = makeArena();
  arena.boundsMin = at(-60, -1, -60);
  arena.boundsMax = at(60, 8, 60);
  arena.killY = -4;
  arena.ringStartRadius = 70;
  arena.solids = [{
    id: 101, kind: 'floor', min: at(-60, -1, -60), max: at(60, 0, 60),
    destructible: false, coverClass: 'none', maxHp: 0, toppleable: false,
  }];
  arena.ramps = [];
  arena.crates = [];
  arena.props = [];
  arena.hazards = [];
  arena.spawns = [at(-40, 0, -40), at(40, 0, -40), at(40, 0, 40), at(-40, 0, 40)];
  arena.rivalSpawns = [at(-30, 0, -40), at(30, 0, -40), at(30, 0, 40), at(-30, 0, 40)];
  return arena;
}
