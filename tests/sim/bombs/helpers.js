import { createSim } from '../../../src/sim/index.js';
import { createInputFrame, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { BOMB, BOMB_MINI, BUTTON } from '../../../src/contracts/constants.js';
import { makeArena, makeConfig } from '../helpers/arena.js';

const at = (x, y, z) => ({ x, y, z });

/** Neutral InputFrames for all eight slots. */
export const neutralFrames = () => Array.from({ length: 8 }, () => createInputFrame());

/** One InputFrame, optionally overriding fields. */
export const inputFrame = (over = {}) => createInputFrame(over);

/** A complete PlayerStats loadout with overrides. */
export const loadout = (over = {}) => ({
  bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0, ...over,
});

/**
 * Builds a sim on the synthetic arena with the requested number of human players.
 * @param {object} [options]
 * @returns {object} sim from createSim
 */
export function bombSim({ players = 2, loadouts = [], rules = {}, arena = null } = {}) {
  const slots = createSlots(Array.from({ length: players }, () => 'human'));
  slots.forEach((slot, id) => {
    slot.team = id;
    slot.loadout = loadout(loadouts[id] ?? {});
  });
  return createSim(makeConfig({
    arena: arena ?? makeArena(),
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true, ...rules }),
  }));
}

/** Places a player at a known position with zero velocity. */
export function placePlayer(player, x, y, z, facing = { x: 1, z: 0 }) {
  player.pos = { x, y, z };
  player.vel = { x: 0, y: 0, z: 0 };
  player.grounded = true;
  player.facing = { ...facing };
  return player;
}

/** Appends a valid BombState to the live state and returns it. */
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

/** Adds a resting bomb at a player's feet, ready to be grabbed. */
export function addBombAtFeet(state, player, over = {}) {
  const tier = over.tier ?? 1;
  const variant = over.variant ?? 'standard';
  const radius = variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[tier - 1];
  return addBomb(state, {
    ownerId: player.id,
    fuseTicks: 10000,
    ...over,
    pos: { x: player.pos.x, y: player.pos.y + radius, z: player.pos.z },
  });
}

/** A wide, flat, obstacle-free arena for flight measurements. */
export function flatArena() {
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
  arena.spawns = [at(-20, 0, -20), at(20, 0, -20), at(20, 0, 20), at(-20, 0, 20)];
  arena.rivalSpawns = [at(-10, 0, -20), at(10, 0, -20), at(10, 0, 20), at(-10, 0, 20)];
  return arena;
}

/** Feeds one slot's frame while all other slots stay neutral. */
export function stepOne(sim, playerId, frame) {
  const frames = neutralFrames();
  frames[playerId] = frame;
  return sim.step(frames);
}

/** Runs one grab press for a player and returns the events. */
export function pressGrab(sim, playerId) {
  return stepOne(sim, playerId, inputFrame({ pressed: BUTTON.GRAB }));
}

/** Runs one bomb press for a player and returns the events. */
export function pressBomb(sim, playerId) {
  return stepOne(sim, playerId, inputFrame({ pressed: BUTTON.BOMB }));
}
