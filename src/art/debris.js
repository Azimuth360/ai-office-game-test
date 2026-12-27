// Debris shard sets and deterministic cosmetic placement helpers. Shard
// geometries are built only through createFractureLibrary during load().
import { ENUMS, DEBRIS } from '../contracts/constants.js';

/** Every debris kind, in enum order. */
export const DEBRIS_KINDS = Object.freeze([...ENUMS.DebrisKind]);

/** Sizes passed to the fracture library: one set per kind. */
export const DEBRIS_SIZES = Object.freeze({
  crateShard: Object.freeze({ x: 0.8, y: 0.8, z: 0.8 }),
  stoneChunk: Object.freeze({ x: 0.7, y: 0.6, z: 0.7 }),
  bridgePlank: Object.freeze({ x: 1.1, y: 0.16, z: 0.42 }),
  propScrap: Object.freeze({ x: 0.5, y: 0.6, z: 0.5 }),
});

/** One seed per kind, so a kind always uses the same shard set. */
export const DEBRIS_SEEDS = Object.freeze({
  crateShard: 0x51a7,
  stoneChunk: 0x2f19,
  bridgePlank: 0x7b43,
  propScrap: 0x3c61,
});

/** Six shards per debris kind. */
export const DEBRIS_SHARD_COUNT = 6;

/** Ticks at the end of a debris lifetime during which it shrinks away. */
export const DEBRIS_FADE_TICKS = 30;

/**
 * Builds the one shard set per debris kind. Call during load() only.
 * @param {ReturnType<import('./fracture.js').createFractureLibrary>} library
 * @returns {Record<string, readonly import('./fracture.js').Shard[]>}
 */
export function buildDebrisSets(library) {
  const sets = {};
  for (const kind of DEBRIS_KINDS) {
    sets[kind] = library.shards(DEBRIS_SIZES[kind], DEBRIS_SEEDS[kind], DEBRIS_SHARD_COUNT);
  }
  return sets;
}

/** Small deterministic uint mixer. */
function mix32(value) {
  let x = value >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/** Quantises a coordinate to an integer for stable hashing across rebuilds. */
function quantise(value) {
  const n = Number.isFinite(value) ? value : 0;
  return Math.round(n * 1000) | 0;
}

/**
 * Deterministic rotation derived only from an entity id and its position.
 * @param {number} id
 * @param {{ x?: number, y?: number, z?: number }|null|undefined} pos
 * @param {{ x: number, y: number, z: number }} [out]
 * @returns {{ x: number, y: number, z: number }}
 */
export function debrisRotation(id, pos, out = { x: 0, y: 0, z: 0 }) {
  const seed = mix32(((Number.isFinite(id) ? id : 0) >>> 0)
    ^ mix32(quantise(pos?.x))
    ^ mix32(quantise(pos?.y) + 0x9e3779b9)
    ^ mix32(quantise(pos?.z) + 0x85ebca6b));
  out.x = ((seed & 0xffff) / 65536) * Math.PI * 2;
  out.y = (((seed >>> 8) & 0xffff) / 65536) * Math.PI * 2;
  out.z = (((seed >>> 16) & 0xffff) / 65536) * Math.PI * 2;
  return out;
}

/**
 * Shrink factor for a debris ttl: full size until the last 30 ticks, then down to 0.
 * @param {number} ttl
 * @returns {number}
 */
export function debrisFade(ttl) {
  const left = Number.isFinite(ttl) ? ttl : DEBRIS.ttlTicks;
  if (left >= DEBRIS_FADE_TICKS) return 1;
  if (left <= 0) return 0;
  return left / DEBRIS_FADE_TICKS;
}

/**
 * Shard index for a debris id within its kind's set.
 * @param {number} id
 * @param {number} length
 * @returns {number}
 */
export function debrisShardIndex(id, length) {
  const n = Math.max(1, Math.floor(length));
  const value = Number.isFinite(id) ? Math.abs(Math.trunc(id)) : 0;
  return value % n;
}
