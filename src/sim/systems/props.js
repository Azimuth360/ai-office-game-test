// S5 props: barrels, crystals and mines light, prime, detonate and block bodies.
import { PROPS } from '../../contracts/constants.js';
import { len2 } from '../../contracts/dmath.js';
import { isOccluded } from '../../contracts/types.js';
import { blockerAt } from '../collision.js';
import * as chains from './chains.js';
import { addDebris, scatterVelocity } from './cover.js';
import { creditFor } from './shockwave.js';

const distance3 = (a, b) => len2(len2(a.x - b.x, a.z - b.z), a.y - b.y);

/**
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.props = {};
}

function defOf(prop) {
  return PROPS[prop.kind] ?? null;
}

/**
 * The centre of a prop, from its bottom-centre state position.
 * @param {object} prop
 * @param {object} [def]
 * @returns {{x: number, y: number, z: number}}
 */
export function centreOf(prop, def = defOf(prop)) {
  const height = def ? def.height : 0;
  return { x: prop.pos.x, y: prop.pos.y + height / 2, z: prop.pos.z };
}

/**
 * Primes an armed prop: status, countdown and prop_primed event.
 * @param {object} ctx
 * @param {object} prop
 * @returns {boolean} true when it was armed and is now primed
 */
export function primeProp(ctx, prop) {
  if (prop.status !== 'armed') return false;
  const def = defOf(prop);
  if (!def) return false;
  prop.status = 'primed';
  prop.ticks = def.primeTicks;
  ctx.emit('prop_primed', {
    propId: prop.id, kind: prop.kind, pos: centreOf(prop, def), ticks: prop.ticks,
  });
  return true;
}

/**
 * Phase 7: counts primed props down, then primes armed mines near a standing player,
 * a moving bomb or debris.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  const { state } = ctx;
  for (const prop of state.props) {
    if (prop.status === 'primed' && prop.ticks > 0) prop.ticks -= 1;
  }
  for (const prop of state.props) {
    if (prop.kind !== 'mine' || prop.status !== 'armed') continue;
    const def = defOf(prop);
    if (!def || !(def.triggerRadius > 0)) continue;
    if (mineTriggered(ctx, prop, def)) primeProp(ctx, prop);
  }
}

function withinTrigger(prop, def, point) {
  const dx = point.x - prop.pos.x;
  const dz = point.z - prop.pos.z;
  if (len2(dx, dz) > def.triggerRadius) return false;
  const dy = point.y - (prop.pos.y + def.height / 2);
  return Math.abs(dy) <= def.triggerRadius + def.height;
}

function bombMoving(bomb) {
  if (bomb.phase === 'carried') return false;
  if (bomb.phase === 'airborne' || bomb.phase === 'sliding') return true;
  return len2(len2(bomb.vel.x, bomb.vel.z), bomb.vel.y) > 1e-9;
}

function mineTriggered(ctx, prop, def) {
  for (const player of ctx.standing()) {
    if (withinTrigger(prop, def, player.pos)) return true;
  }
  for (const bomb of ctx.state.bombs) {
    if (!bombMoving(bomb)) continue;
    if (withinTrigger(prop, def, bomb.pos)) return true;
  }
  for (const piece of ctx.state.debris) {
    if (withinTrigger(prop, def, piece.pos)) return true;
  }
  return false;
}

/**
 * Detonations for primed props whose countdown is 0. Does not change the prop.
 * @param {object} ctx
 * @returns {object[]}
 */
export function due(ctx) {
  const out = [];
  for (const prop of ctx.state.props) {
    if (prop.status !== 'primed' || prop.ticks > 0) continue;
    const def = defOf(prop);
    if (!def) continue;
    out.push({
      id: prop.id,
      source: 'prop',
      ownerId: null,
      pos: centreOf(prop, def),
      tier: def.tier,
      variant: 'standard',
      radius: def.blastRadius,
    });
  }
  return out;
}

/**
 * Marks a prop spent and leaves two pieces of scrap. Credit comes from the blast's chain.
 * @param {object} ctx
 * @param {number} id
 * @param {object} blast
 * @returns {void}
 */
export function onDetonated(ctx, id, blast) {
  const prop = ctx.state.props.find((candidate) => candidate.id === id);
  if (!prop) return;
  prop.status = 'spent';
  prop.ticks = 0;
  const pos = { ...blast.pos };
  ctx.emit('prop_detonated', {
    propId: prop.id, kind: prop.kind, pos, blastId: blast.id, byId: creditFor(ctx, blast),
  });
  for (let i = 0; i < 2; i++) addDebris(ctx, 'propScrap', pos, scatterVelocity(ctx));
}

/**
 * Phase 9: every open prop whose centre is inside the blast and not occluded is lit,
 * including by Mini blasts. Armed props also start their countdown.
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function ignite(ctx, blast) {
  for (const prop of ctx.state.props) {
    if (prop.status === 'spent') continue;
    const def = defOf(prop);
    if (!def) continue;
    const centre = centreOf(prop, def);
    if (distance3(blast.pos, centre) > blast.radius) continue;
    if (isOccluded(ctx.arena, ctx.state, blast.pos, centre)) continue;
    chains.light(ctx, prop.id, blast.chainId);
    if (prop.status === 'armed') primeProp(ctx, prop);
  }
}

/**
 * Solid blockers for every prop that is not spent.
 * @param {object} ctx
 * @param {object} _body
 * @returns {object[]}
 */
export function blockers(ctx, _body) {
  const out = [];
  for (const prop of ctx.state.props) {
    if (prop.status === 'spent') continue;
    const def = defOf(prop);
    if (!def) continue;
    out.push(blockerAt(prop.id, 'wall', prop.pos, def.radius, def.height));
  }
  return out;
}
