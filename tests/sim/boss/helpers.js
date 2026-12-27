// Shared helpers for the S7 boss runtime tests.
import assert from 'node:assert/strict';
import { createSim } from '../../../src/sim/index.js';
import { createInputFrame, createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, BOMB_MINI } from '../../../src/contracts/constants.js';
import { bosses } from '../../../src/campaigns/bosses.js';
import { flatArena } from '../bombs/helpers.js';

export { flatArena };
export const at = (x, y, z) => ({ x, y, z });

export const neutralFrames = () => Array.from({ length: 8 }, () => createInputFrame());

/** A shallow mutable copy of a campaign BossDef, with optional overrides. */
export function bossDef(id, over = {}) {
  const source = bosses[id];
  return {
    ...source,
    stageHp: [...source.stageHp],
    exposeTier: [...source.exposeTier],
    exposedTicks: [...source.exposedTicks],
    attacks: source.attacks.map((entry) => ({ ...entry })),
    triggers: source.triggers.map((entry) => ({ ...entry })),
    ...over,
  };
}

/** Builds a real sim with a BossDef and neutral players. */
export function bossSim({
  boss = bosses.overwick,
  arena = flatArena(),
  players = 1,
  rules = {},
  loadouts = [],
  seed = 0x51a7c0de,
} = {}) {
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
    seed,
    arena,
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true, ...rules }),
    boss,
  });
}

/** Places a player at a known spot. */
export function place(player, x, y, z, facing = { x: 1, z: 0 }) {
  player.pos = { x, y, z };
  player.vel = { x: 0, y: 0, z: 0 };
  player.grounded = true;
  player.facing = { ...facing };
  player.stunTicks = 0;
  return player;
}

/** Adds a due bomb (a blast on the next step) in the real state. */
export function addDueBomb(state, { x = 0, y, z = 0, tier = 1, variant = 'standard', ownerId = 0 } = {}) {
  const radius = variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[tier - 1];
  const bomb = {
    id: state.nextId++,
    ownerId,
    tier,
    variant,
    phase: 'resting',
    pos: { x, y: y ?? radius, z },
    vel: { x: 0, y: 0, z: 0 },
    fuseTicks: 0,
    blastRadius: variant === 'mini' ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1],
    remote: false,
    carrierId: null,
    hops: 0,
  };
  state.bombs.push(bomb);
  return bomb;
}

/** Steps once with neutral frames and validates every event and the state. */
export function step(sim, frames = neutralFrames(), command = null) {
  const events = sim.step(frames, command);
  for (const event of events) assert.deepEqual(validateEvent(event), []);
  assert.deepEqual(validate('SimState', sim.getState()), []);
  return events;
}

/** Wakes a sleeping boss by placing player 0 near it, then moves the player away. */
export function wakeBoss(sim, state) {
  const player = state.players[0];
  place(player, 5, state.boss.pos.y, 0);
  step(sim);
  place(player, -20, 0, -20);
  return state.boss;
}
