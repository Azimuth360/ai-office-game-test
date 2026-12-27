// Shared ArenaDef, SimState and rich-frame fixtures for render tests.
import * as THREE from 'three';
import {
  createInitialState, createMatchRules, createSlots, hashState,
} from '../../../src/contracts/types.js';
import { createTextureLibrary } from '../../../src/art/textures.js';
import { createResourceTracker } from '../../../src/render/resources.js';
import { createShadows } from '../../../src/render/shadows.js';

/** Builds a SolidDef. */
export function box(id, kind, min, max, destructible = false, over = {}) {
  return {
    id, kind,
    min: { x: min[0], y: min[1], z: min[2] },
    max: { x: max[0], y: max[1], z: max[2] },
    destructible,
    coverClass: destructible ? 'light' : 'none',
    maxHp: destructible ? 1 : 0,
    toppleable: destructible,
    ...over,
  };
}

/**
 * A valid 36 x 28 m synthetic ArenaDef with a raised platform, wall, ramp,
 * destructible solids, crates and props.
 */
export function makeArena(over = {}) {
  return {
    id: 'graybox',
    name: 'Render Test Arena',
    boundsMin: { x: -18, y: -1, z: -14 },
    boundsMax: { x: 18, y: 6, z: 14 },
    killY: -5,
    ringStartRadius: 12,
    spawns: [
      { x: -14, y: 0, z: -10 }, { x: 14, y: 0, z: 10 },
      { x: 14, y: 0, z: -10 }, { x: -14, y: 0, z: 10 },
    ],
    rivalSpawns: [
      { x: -6, y: 0, z: 8 }, { x: 6, y: 0, z: -8 },
      { x: -12, y: 0, z: 0 }, { x: 12, y: 0, z: 0 },
    ],
    solids: [
      box(1, 'floor', [-18, -1, -14], [18, 0, 14]),
      box(2, 'floor', [-6, 0, -5], [6, 2, 5]),
      box(3, 'wall', [10, 0, 7], [14, 3, 10]),
      box(4, 'crumble', [-10, 0, 7], [-8, 1, 9], true, { coverClass: 'light' }),
      box(5, 'pillar', [13, 0, -10], [15, 2.5, -8], true, { coverClass: 'heavy' }),
    ],
    ramps: [
      { id: 1, min: { x: 6, y: 0, z: -2 }, max: { x: 10, y: 2, z: 2 }, rise: '-x' },
    ],
    crates: [
      { id: 1, pos: { x: -12, y: 0, z: -8 }, loot: 'fireUp', maxHp: 1 },
      { id: 2, pos: { x: 2, y: 0, z: -10 }, loot: null, maxHp: 1 },
      { id: 3, pos: { x: 9, y: 0, z: -4 }, loot: 'bombUp', maxHp: 1 },
      { id: 4, pos: { x: -4, y: 2, z: 3 }, loot: 'heart', maxHp: 1 },
    ],
    hazards: [],
    props: [
      { id: 1, kind: 'barrel', pos: { x: 2, y: 0, z: -9 } },
      { id: 2, kind: 'crystal', pos: { x: -12, y: 0, z: -9 } },
      { id: 3, kind: 'mine', pos: { x: 8, y: 0, z: -10 } },
    ],
    ...over,
  };
}

/** Builds a valid SimConfig for a render test arena. */
export function makeConfig(arena = makeArena(), over = {}) {
  return {
    seed: 0x51a7c0de,
    arena,
    slots: createSlots(['human', 'bot', 'bot', 'off']),
    rules: createMatchRules({ chaos: 0, startHearts: 3 }),
    boss: null,
    ...over,
  };
}

/** Creates a valid initial SimState from a config. */
export function makeState(config = makeConfig()) {
  return createInitialState(config);
}

/** Deep-clones a JSON-like state. */
export function cloneState(state) {
  return structuredClone(state);
}

/**
 * Adds a valid airborne bomb, a blast and a pickup to a cloned state so the
 * views have dynamic entities to draw.
 */
export function makeRichState(config = makeConfig(), over = {}) {
  const state = makeState(config);
  state.tick = 100;
  state.nextId = 1010;
  state.bombs.push({
    id: 1000, ownerId: 0, tier: 2, variant: 'standard', phase: 'airborne',
    pos: { x: 12, y: 4, z: -10 }, vel: { x: 0, y: 1, z: 0 },
    fuseTicks: 100, blastRadius: 3.25, remote: false, carrierId: null, hops: 0,
    ...over.bomb,
  });
  state.bombs.push({
    id: 1001, ownerId: 1, tier: 1, variant: 'mini', phase: 'resting',
    pos: { x: -4, y: 2.21, z: 2 }, vel: { x: 0, y: 0, z: 0 },
    fuseTicks: 80, blastRadius: 1.4, remote: false, carrierId: null, hops: 0,
  });
  state.blasts.push({
    id: 1002, ownerId: 0, tier: 3, variant: 'standard', pos: { x: 10, y: 0.5, z: -10 },
    radius: 4.75, shockwaveRadius: 7, age: 2, chainId: 3,
  });
  state.pickups.push({ id: 1003, kind: 'fireUp', pos: { x: 5, y: 0, z: 6 }, age: 12 });
  return state;
}

/** A valid blast event matching the rich state. */
export function makeBlastEvent(over = {}) {
  return {
    type: 'blast', tick: 100, blastId: 1002, bombId: 1000, propId: null, ownerId: 0,
    pos: { x: 10, y: 0.5, z: -10 }, radius: 4.75, shockwaveRadius: 7, tier: 3,
    variant: 'standard', chainId: 3, chainIndex: 1, multiplier: 1,
    ...over,
  };
}

/** Hashes both states without letting the test itself mutate them. */
export function hashes(prev, curr) {
  return { prev: hashState(prev), curr: hashState(curr) };
}

/**
 * Creates a standalone view context with its own tracker, textures and shadow
 * pool, attached to a fresh scene.
 */
export function makeViewContext({ reducedMotion = false } = {}) {
  const scene = new THREE.Scene();
  const tracker = createResourceTracker(scene);
  const textures = createTextureLibrary({ tracker });
  const shadows = createShadows({ scene, textures, tracker, reducedMotion });
  const ctx = { scene, textures, shadows, reducedMotion };
  return {
    scene, tracker, textures, shadows, ctx,
    dispose() {
      shadows.dispose();
      textures.dispose();
      tracker.disposeAll();
    },
  };
}
