// Shared fixtures for the S4 round-pressure tests.
import { createSim } from '../../../src/sim/index.js';
import { createInputFrame, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { BOMB } from '../../../src/contracts/constants.js';
import { makeArena } from '../helpers/arena.js';
import { flatArena } from '../bombs/helpers.js';

export { flatArena, makeArena };

export const at = (x, y, z) => ({ x, y, z });

/** Neutral InputFrames for all eight slots. */
export const neutralFrames = () => Array.from({ length: 8 }, () => createInputFrame());

/** One walking frame for player 0 with optional button presses. */
export const walkFrame = (moveX = 0, moveZ = 0, over = {}) => createInputFrame({ moveX, moveZ, ...over });

/** Input frames where only player 0 has the given frame. */
export function framesForOne(frame) {
  const frames = neutralFrames();
  frames[0] = frame;
  return frames;
}

/** Builds a sim with the given arena, players, hearts and rules. */
export function simWith({ arena = makeArena(), players = 1, startHearts = 3, rules = {}, loadouts = [] } = {}) {
  const slots = createSlots(Array.from({ length: players }, () => 'human'));
  slots.forEach((slot, id) => {
    slot.team = id;
    if (loadouts[id]) {
      slot.loadout = {
        bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
        ...loadouts[id],
      };
    }
  });
  return createSim({
    seed: 0x51a7c0de,
    arena,
    slots,
    rules: createMatchRules({ chaos: 0, startHearts, classicStats: true, ...rules }),
    boss: null,
  });
}

/** Places a player cleanly on the ground. */
export function place(player, x, y, z, facing = { x: 1, z: 0 }) {
  player.pos = { x, y, z };
  player.vel = { x: 0, y: 0, z: 0 };
  player.grounded = true;
  player.facing = { ...facing };
  player.stunTicks = 0;
  return player;
}

/** A synthetic arena whose only crate is at (0, 0, -12) with the given loot, and no props. */
export function lootArena(loot) {
  const arena = makeArena();
  arena.crates = [{ id: 900, pos: at(0, 0, -12), loot, maxHp: 1 }];
  arena.props = [];
  arena.hazards = [];
  return arena;
}

/** A flat arena with a wide active conveyor along +x. */
export function beltArena(power = 2) {
  const arena = flatArena();
  arena.hazards = [{
    id: 1, kind: 'conveyor', min: at(-50, 0, -50), max: at(50, 0.1, 50),
    dir: at(1, 0, 0), power, periodTicks: 0, activeTicks: 0,
  }];
  return arena;
}

/** A flat arena whose ring starts at the given radius. */
export function ringArena(ringStartRadius = 10) {
  const arena = flatArena();
  arena.ringStartRadius = ringStartRadius;
  return arena;
}

/** Adds a resting standard bomb with a fuse that will detonate this tick. */
export function addDueBomb(state, x, y, z) {
  const radius = BOMB.radius[0];
  const bomb = {
    id: state.nextId++,
    ownerId: null,
    tier: 1,
    variant: 'standard',
    phase: 'resting',
    pos: { x, y, z },
    vel: { x: 0, y: 0, z: 0 },
    fuseTicks: 0,
    blastRadius: BOMB.blastRadius[0],
    remote: false,
    carrierId: null,
    hops: 0,
  };
  state.bombs.push(bomb);
  return bomb;
}

/** Adds a resting standard bomb with a long fuse. */
export function addLongBomb(state, x, y, z, fuseTicks = 10000) {
  const bomb = addDueBomb(state, x, y, z);
  bomb.fuseTicks = fuseTicks;
  return bomb;
}
