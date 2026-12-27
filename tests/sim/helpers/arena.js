// Shared synthetic 32 m arena and deterministic scripted input helpers for sim tests.
import { BUTTON } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { createInputFrame, createMatchRules, createSlots } from '../../../src/contracts/types.js';

const at = (x, y, z) => ({ x, y, z });

const floor = (id, min, max) => ({
  id, kind: 'floor', min: at(...min), max: at(...max), destructible: false,
  coverClass: 'none', maxHp: 0, toppleable: false,
});

const solid = (id, kind, min, max, over = {}) => ({
  id, kind, min: at(...min), max: at(...max), destructible: false,
  coverClass: 'none', maxHp: 0, toppleable: false, ...over,
});

/**
 * Builds a fresh 32 x 32 m arena with levels at 0, 1.5 and 3.0 m, two ramps, a pillar,
 * an elevated bridge to walk under, a 0.3 m wall, thirteen crates and three props.
 * It passes validate('ArenaDef') and lintBattleArena.
 * @returns {object} ArenaDef
 */
export function makeArena() {
  return {
    id: 'mossgear',
    name: 'Synthetic Sim Arena',
    boundsMin: at(-16, -1, -16),
    boundsMax: at(16, 8, 16),
    killY: -4,
    ringStartRadius: 20,
    spawns: [at(-13, 0, -13), at(13, 0, -13), at(13, 0, 13), at(-13, 0, 13)],
    rivalSpawns: [at(-13, 0, 0), at(13, 0, 0), at(0, 0, -13), at(0, 0, 13)],
    solids: [
      floor(101, [-16, -1, -16], [16, 0, 16]),
      floor(102, [-10, 0, 0], [-2, 1.5, 8]),
      floor(103, [2, 0, 0], [10, 3.0, 8]),
      solid(104, 'pillar', [5, 0, -9], [6, 2, -8], {
        destructible: true, coverClass: 'heavy', maxHp: 3, toppleable: true,
      }),
      solid(105, 'bridge', [-2, 2.7, -8], [2, 3.0, -2], {
        destructible: true, coverClass: 'none', maxHp: 5, toppleable: false,
      }),
      solid(106, 'wall', [8, 0, 10], [11, 2, 10.3]),
    ],
    ramps: [
      { id: 1, min: at(-14, 0, 2), max: at(-10, 1.5, 6), rise: '+x' },
      { id: 2, min: at(10, 0, 2), max: at(15, 3.0, 6), rise: '-x' },
    ],
    crates: [
      { id: 201, pos: at(-7, 0, -12), loot: 'fireUp', maxHp: 1 },
      { id: 202, pos: at(-3, 0, -12), loot: 'bombUp', maxHp: 2 },
      { id: 203, pos: at(3, 0, -12), loot: 'speedUp', maxHp: 1 },
      { id: 204, pos: at(7, 0, -12), loot: 'heart', maxHp: 2 },
      { id: 205, pos: at(-12, 0, -7), loot: 'kick', maxHp: 1 },
      { id: 206, pos: at(-12, 0, 7), loot: 'remote', maxHp: 1 },
      { id: 207, pos: at(12, 0, -7), loot: 'megaCore', maxHp: 2 },
      { id: 208, pos: at(12, 0, 7), loot: 'miniPack', maxHp: 1 },
      { id: 209, pos: at(-6, 0, -7), loot: 'hex', maxHp: 1 },
      { id: 210, pos: at(-2, 0, -7), loot: null, maxHp: 2 },
      { id: 211, pos: at(8, 0, -7), loot: null, maxHp: 1 },
      { id: 212, pos: at(-9, 0, -4), loot: 'fireUp', maxHp: 1 },
      { id: 213, pos: at(6, 0, 12), loot: 'bombUp', maxHp: 1 },
    ],
    hazards: [],
    props: [
      { id: 301, kind: 'barrel', pos: at(-5, 0, -9) },
      { id: 302, kind: 'crystal', pos: at(8, 0, -4) },
      { id: 303, kind: 'mine', pos: at(0, 0, -9) },
    ],
  };
}

/**
 * Builds a valid SimConfig on the synthetic arena. Eight active slots by default.
 * @param {object} [over]
 * @returns {object}
 */
export function makeConfig(over = {}) {
  return {
    seed: 0x51a7c0de,
    arena: makeArena(),
    slots: createSlots(['human', 'bot', 'bot', 'bot', 'bot', 'bot', 'bot', 'bot']),
    rules: createMatchRules({ chaos: 0, startHearts: 3, roundTicks: 7200 }),
    boss: null,
    ...over,
  };
}

/** One neutral InputFrame. @returns {object} */
export const frame = (over = {}) => createInputFrame(over);

/** Neutral InputFrames for all eight slots. @returns {object[]} */
export const neutralFrames = () => Array.from({ length: 8 }, () => createInputFrame());

/** A frame that walks with the given vector and optional button bits. */
export function walkFrame(moveX, moveZ, over = {}) {
  return createInputFrame({ moveX, moveZ, ...over });
}

/** A frame that presses one button this tick. */
export function pressFrame(button, over = {}) {
  return createInputFrame({ pressed: button, ...over });
}

/**
 * Deterministic tick-based script: each body walks a small square around its spawn using
 * only the four cardinal directions, and presses BOMB and TAUNT on staggered ticks.
 * @param {number} tick   0-based tick
 * @param {number} [count]
 * @returns {object[]} InputFrames by player id
 */
export function scriptedInputs(tick, count = 8) {
  const frames = [];
  for (let id = 0; id < count; id++) {
    const phase = Math.floor((tick + id * 7) / 24) % 4;
    const dir = phase === 0 ? { x: 1, z: 0 } : phase === 1 ? { x: 0, z: 1 }
      : phase === 2 ? { x: -1, z: 0 } : { x: 0, z: -1 };
    let pressed = 0;
    if ((tick + id * 17) % 180 === 0) pressed |= BUTTON.BOMB;
    if ((tick + id * 29) % 420 === 0) pressed |= BUTTON.TAUNT;
    frames.push(createInputFrame({ moveX: dir.x, moveZ: dir.z, pressed }));
  }
  return frames;
}

/**
 * A deterministic scripted driver that steers every standing body gently towards the arena
 * centre with seeded jitter, and presses BOMB and TAUNT on a schedule. Safe for long runs.
 * @param {number} [seed]
 * @returns {{inputs: (state: object, tick: number) => object[]}}
 */
export function createScriptedDriver(seed = 0x1badb002) {
  let rng = seed >>> 0;
  const next = () => {
    rng = (rng + 0x6d2b79f5) >>> 0;
    let t = rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    inputs(state, tick) {
      const frames = [];
      for (const player of state.players) {
        if (!player.active || !player.alive) {
          frames.push(createInputFrame());
          continue;
        }
        let x = -player.pos.x;
        let z = -player.pos.z;
        const home = len2(x, z);
        if (home > 1e-6) {
          x /= home;
          z /= home;
        } else {
          x = 1;
          z = 0;
        }
        const jitter = (next() - 0.5) * 1.1;
        const angleJitterX = -z * jitter;
        const angleJitterZ = x * jitter;
        let dx = x + angleJitterX;
        let dz = z + angleJitterZ;
        const dl = len2(dx, dz);
        if (dl > 1) {
          dx /= dl;
          dz /= dl;
        }
        let pressed = 0;
        if ((tick + player.id * 37) % 210 === 0) pressed |= BUTTON.BOMB;
        if ((tick + player.id * 53) % 540 === 0) pressed |= BUTTON.TAUNT;
        frames.push(createInputFrame({ moveX: dx, moveZ: dz, pressed }));
      }
      return frames;
    },
  };
}

export const syntheticArena = makeArena;
export const createArena = makeArena;
export const inputFrame = frame;
export const moveFrame = walkFrame;
export const ARENA = makeArena();
