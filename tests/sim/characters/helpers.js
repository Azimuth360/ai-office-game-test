// Shared helpers for the S6 character stats, perks and assists tests.
import { createSim } from '../../../src/sim/index.js';
import { createContext, initRound } from '../../../src/sim/step.js';
import {
  createInitialState, createInputFrame, createMatchRules, createSlots,
} from '../../../src/contracts/types.js';
import { makeArena, makeConfig } from '../helpers/arena.js';

export {
  addBomb, addBombAtFeet, flatArena, inputFrame, neutralFrames,
} from '../bombs/helpers.js';
export { makeArena };
export { scriptedInputs } from '../helpers/arena.js';

export const CHAR_IDS = ['tuggs', 'pipla', 'mox', 'dob', 'fenn', 'gildy'];
export const ASSIST_LEVELS = ['handicap', 'off', 'light', 'full'];

/** Neutral InputFrames for all eight slots with one slot's frame replaced. */
export function framesFor(playerId, frame) {
  const frames = Array.from({ length: 8 }, () => createInputFrame());
  frames[playerId] = frame;
  return frames;
}

/** Creates a real sim with the chosen characters, assists, rules and arena. */
export function makeCharSim({
  chars = ['tuggs'], assists = ['off'], rules = {}, arena = makeArena(), slotOver = [],
  seed = 0x51a7c0de,
} = {}) {
  const slots = createSlots(chars.map(() => 'human'));
  slots.forEach((slot, id) => {
    if (id < chars.length) slot.charId = chars[id];
    slot.assist = assists[id] ?? assists[0] ?? 'off';
    slot.team = id;
    if (slotOver[id]) Object.assign(slot, slotOver[id]);
  });
  return createSim(makeConfig({
    seed,
    arena,
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, ...rules }),
  }));
}

/** Creates a context, state and first player for direct effective/hook checks. */
export function makeCtxFor({
  charId = 'tuggs', assist = 'off', rules = {}, arena = makeArena(), slotOver = {},
} = {}) {
  const slots = createSlots(['human']);
  slots[0].charId = charId;
  slots[0].assist = assist;
  slots[0].team = 0;
  Object.assign(slots[0], slotOver);
  const config = makeConfig({
    arena,
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, ...rules }),
  });
  const state = createInitialState(config);
  const ctx = createContext(config, state);
  initRound(ctx);
  return { ctx, state, player: state.players[0] };
}

/** Places a player on the floor with zero velocity. */
export function place(player, x, y, z, facing = { x: 1, z: 0 }) {
  player.pos = { x, y, z };
  player.vel = { x: 0, y: 0, z: 0 };
  player.grounded = true;
  player.facing = { ...facing };
  player.stunTicks = 0;
  return player;
}

/** Steps one slot while all other slots stay neutral. */
export function stepOne(sim, playerId, frame) {
  return sim.step(framesFor(playerId, frame));
}

/** A floor island with a void beyond every edge, for ledge and ring-out checks. */
export function ledgeArena() {
  return {
    id: 'mossgear',
    name: 'Ledge Test',
    boundsMin: { x: -20, y: -1, z: -20 },
    boundsMax: { x: 20, y: 8, z: 20 },
    killY: -4,
    ringStartRadius: 30,
    spawns: [
      { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 },
    ],
    rivalSpawns: [
      { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 },
    ],
    solids: [{
      id: 101, kind: 'floor', min: { x: -6, y: -1, z: -6 }, max: { x: 6, y: 0, z: 6 },
      destructible: false, coverClass: 'none', maxHp: 0, toppleable: false,
    }],
    ramps: [],
    crates: [],
    hazards: [],
    props: [],
  };
}
