// Render-only interpolation between two SimStates. Entities are matched by id;
// new entities appear at curr, removed entities are absent, and a move longer
// than SNAP_DISTANCE snaps to curr instead of smearing across the arena.
// Neither prev nor curr is ever modified.
import { SNAP_DISTANCE } from './camera.js';

const SNAP_SQUARED = SNAP_DISTANCE * SNAP_DISTANCE;
const POSITION_LISTS = ['players', 'bombs', 'blasts', 'crates', 'pickups', 'props', 'debris'];

/** Deep-clones a JSON-like state value. @param {*} value */
export function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[key] = cloneValue(value[key]);
    return out;
  }
  return value;
}

function clampAlpha(alpha) {
  if (!Number.isFinite(alpha)) return 1;
  return Math.min(1, Math.max(0, alpha));
}

/**
 * Interpolates a position, snapping when the move exceeds SNAP_DISTANCE.
 * @param {{x:number,y:number,z:number}|null|undefined} before
 * @param {{x:number,y:number,z:number}} now
 * @param {number} alpha
 * @param {{x:number,y:number,z:number}} [out]
 */
export function lerpPosition(before, now, alpha, out = { x: 0, y: 0, z: 0 }) {
  const t = clampAlpha(alpha);
  const from = before && Number.isFinite(before.x) && Number.isFinite(before.y) && Number.isFinite(before.z)
    ? before : now;
  const dx = now.x - from.x;
  const dy = now.y - from.y;
  const dz = now.z - from.z;
  const k = dx * dx + dy * dy + dz * dz > SNAP_SQUARED ? 1 : t;
  out.x = from.x + dx * k;
  out.y = from.y + dy * k;
  out.z = from.z + dz * k;
  return out;
}

/**
 * Returns a new entity object with its position interpolated from `before`.
 * Scalar and nested fields come from `now`.
 * @param {object|null|undefined} before
 * @param {object} now
 * @param {number} alpha
 * @returns {object}
 */
export function interpolateEntity(before, now, alpha) {
  const copy = cloneValue(now);
  if (before && before.pos && copy.pos) {
    copy.pos = lerpPosition(before.pos, copy.pos, alpha, { x: 0, y: 0, z: 0 });
  }
  return copy;
}

/**
 * Interpolates a list of entities by id. New entities appear at curr; entities
 * missing from curr are omitted.
 * @param {object[]|null|undefined} prevList
 * @param {object[]|null|undefined} currList
 * @param {number} alpha
 * @returns {object[]}
 */
export function interpolateList(prevList, currList, alpha) {
  if (!Array.isArray(currList)) return [];
  const byId = new Map();
  if (Array.isArray(prevList)) {
    for (const entity of prevList) if (entity && entity.id !== undefined) byId.set(entity.id, entity);
  }
  return currList.map((entity) => {
    if (!entity || entity.id === undefined) return cloneValue(entity);
    return interpolateEntity(byId.get(entity.id), entity, alpha);
  });
}

/**
 * Interpolates a full SimState-shaped object. `prev` may be null. Returns a new
 * object; `prev` and `curr` are untouched.
 * @param {object|null|undefined} prev
 * @param {object|null|undefined} curr
 * @param {number} alpha
 * @returns {object|null}
 */
export function interpolate(prev, curr, alpha) {
  if (!curr) return null;
  const t = clampAlpha(alpha);
  const newRound = !!prev && Number.isFinite(prev.tick) && Number.isFinite(curr.tick) && prev.tick > curr.tick;
  const before = newRound ? null : prev;
  const out = cloneValue(curr);
  for (const key of POSITION_LISTS) {
    if (Array.isArray(curr[key])) {
      out[key] = interpolateList(before?.[key], curr[key], t);
    }
  }
  if (curr.boss) {
    const beforeBoss = before?.boss && before.boss.bossId === curr.boss.bossId ? before.boss : null;
    out.boss = interpolateEntity(beforeBoss, curr.boss, t);
  }
  return out;
}

export const interpolateState = interpolate;
export const interpolateEntities = interpolateList;
