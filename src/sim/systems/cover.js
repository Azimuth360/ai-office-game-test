// S1 crates: a blast cracks or breaks crates using the shared cover table. Solids are untouched until S5.
import { SCORE } from '../../contracts/constants.js';
import { coverDamageFor } from '../../contracts/battle-rules.js';
import { len2 } from '../../contracts/dmath.js';
import { isOccluded } from '../../contracts/types.js';

const CRATE_HALF = 0.5;
const CRATE_HEIGHT = 1;

/** True when the blast sphere reaches the 1 m crate cube. */
function sphereHitsCrate(center, radius, crate) {
  const minX = crate.pos.x - CRATE_HALF;
  const maxX = crate.pos.x + CRATE_HALF;
  const minY = crate.pos.y;
  const maxY = crate.pos.y + CRATE_HEIGHT;
  const minZ = crate.pos.z - CRATE_HALF;
  const maxZ = crate.pos.z + CRATE_HALF;
  const nx = Math.min(Math.max(center.x, minX), maxX);
  const ny = Math.min(Math.max(center.y, minY), maxY);
  const nz = Math.min(Math.max(center.z, minZ), maxZ);
  const horizontal = len2(center.x - nx, center.z - nz);
  return len2(horizontal, center.y - ny) <= radius;
}

/**
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {}

/**
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {}

/**
 * Cracks or breaks every living crate reached by the blast. Crates never occlude; solids do.
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function hit(ctx, blast) {
  const damage = coverDamageFor('crate', blast.variant, blast.tier, 1);
  if (!(damage > 0)) return;
  const ownerId = blast.ownerId ?? null;
  for (const crate of ctx.state.crates) {
    if (!crate.alive) continue;
    if (!sphereHitsCrate(blast.pos, blast.radius, crate)) continue;
    const center = { x: crate.pos.x, y: crate.pos.y + CRATE_HALF, z: crate.pos.z };
    if (isOccluded(ctx.arena, ctx.state, blast.pos, center)) continue;

    if (crate.hp <= damage) {
      crate.hp = 0;
      crate.alive = false;
      if (ownerId !== null) {
        const owner = ctx.state.players[ownerId];
        if (owner) owner.points += SCORE.crate;
      }
      ctx.emit('crate_broken', { crateId: crate.id, pos: { ...crate.pos }, byId: ownerId });
      ctx.hooks.onCrateBroken(crate, ownerId);
    } else {
      crate.hp -= damage;
      ctx.emit('crate_cracked', { crateId: crate.id, pos: { ...crate.pos } });
    }
  }
}
