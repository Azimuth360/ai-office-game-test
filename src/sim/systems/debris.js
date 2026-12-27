// S5 debris: loose shards fly, settle, shove bodies, crack crates and prime barrels.
import { DEBRIS, DT, PLAYER, PROPS } from '../../contracts/constants.js';
import { len2, norm2 } from '../../contracts/dmath.js';
import { segmentHitsBox } from '../../contracts/types.js';
import { ballShape, moveBody } from '../collision.js';
import * as effective from '../effective.js';
import * as props from './props.js';

const EPSILON = 1e-9;
const TOUCH_SLACK = 1e-3;
const REST_SPEED = 1e-6;

/** Plain-JSON per-round memory in state.aux.debris. */
function auxOf(ctx) {
  const { aux } = ctx.state;
  if (!aux.debris || typeof aux.debris !== 'object') aux.debris = { shoved: [], primed: [] };
  if (!Array.isArray(aux.debris.shoved)) aux.debris.shoved = [];
  if (!Array.isArray(aux.debris.primed)) aux.debris.primed = [];
  if (aux.debris.crateHits !== undefined && !Array.isArray(aux.debris.crateHits)) {
    delete aux.debris.crateHits;
  }
  return aux.debris;
}

/**
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.debris = { shoved: [], primed: [] };
}

const speedOf = (vel) => len2(len2(vel.x, vel.z), vel.y);

function nearestPoint(box, point) {
  return {
    x: Math.min(Math.max(point.x, box.min.x), box.max.x),
    y: Math.min(Math.max(point.y, box.min.y), box.max.y),
    z: Math.min(Math.max(point.z, box.min.z), box.max.z),
  };
}

function sphereTouchesBox(pos, radius, box) {
  const near = nearestPoint(box, pos);
  const distance = len2(len2(pos.x - near.x, pos.z - near.z), pos.y - near.y);
  return distance <= radius + TOUCH_SLACK;
}

function pathTouchesBox(from, to, radius, box) {
  if (sphereTouchesBox(from, radius, box)) return true;
  if (sphereTouchesBox(to, radius, box)) return true;
  return segmentHitsBox(from, to, {
    x: box.min.x - radius, y: box.min.y - radius, z: box.min.z - radius,
  }, {
    x: box.max.x + radius, y: box.max.y + radius, z: box.max.z + radius,
  });
}

function crateBox(crate) {
  return {
    min: { x: crate.pos.x - 0.5, y: crate.pos.y, z: crate.pos.z - 0.5 },
    max: { x: crate.pos.x + 0.5, y: crate.pos.y + 1, z: crate.pos.z + 0.5 },
  };
}

function propBox(prop, def) {
  return {
    min: { x: prop.pos.x - def.radius, y: prop.pos.y, z: prop.pos.z - def.radius },
    max: { x: prop.pos.x + def.radius, y: prop.pos.y + def.height, z: prop.pos.z + def.radius },
  };
}

function touchesPlayer(pos, player) {
  if (pos.y + DEBRIS.radius < player.pos.y) return false;
  if (pos.y - DEBRIS.radius > player.pos.y + PLAYER.height) return false;
  return len2(pos.x - player.pos.x, pos.z - player.pos.z) <= DEBRIS.radius + PLAYER.radius;
}

function pathTouchesPlayer(from, to, player) {
  return touchesPlayer(from, player) || touchesPlayer(to, player);
}

function slowOnGround(ctx, piece) {
  const speed = len2(piece.vel.x, piece.vel.z);
  if (speed <= EPSILON) return;
  const drop = effective.traction(ctx, piece) * DT;
  if (speed <= drop) {
    piece.vel.x = 0;
    piece.vel.z = 0;
    return;
  }
  const keep = (speed - drop) / speed;
  piece.vel.x *= keep;
  piece.vel.z *= keep;
}

/** Crate damage uses the same hp, events and hook as a blast, with no player credited. */
function damageCrate(ctx, crate) {
  if (crate.hp <= 1) {
    crate.hp = 0;
    crate.alive = false;
    ctx.emit('crate_broken', { crateId: crate.id, pos: { ...crate.pos }, byId: null });
    ctx.hooks.onCrateBroken(crate, null);
  } else {
    crate.hp -= 1;
    ctx.emit('crate_cracked', { crateId: crate.id, pos: { ...crate.pos } });
  }
}

function wasShoved(aux, debrisId, playerId) {
  return aux.shoved.some((entry) => entry.debrisId === debrisId && entry.playerId === playerId);
}

function hitEvent(ctx, piece, speed) {
  ctx.emit('debris_hit', { debrisId: piece.id, pos: { ...piece.pos }, speed });
}

function hasCrateHit(aux, debrisId, crateId) {
  if (!Array.isArray(aux.crateHits)) return false;
  return aux.crateHits.some((entry) => entry.debrisId === debrisId && entry.crateId === crateId);
}

function rememberCrateHit(aux, debrisId, crateId) {
  if (!Array.isArray(aux.crateHits)) aux.crateHits = [];
  aux.crateHits.push({ debrisId, crateId });
}

/** Drops matching crate-hit records; an empty list leaves no field behind. */
function forgetCrateHits(aux, matches) {
  if (!Array.isArray(aux.crateHits)) return;
  const kept = aux.crateHits.filter((entry) => !matches(entry));
  if (kept.length === aux.crateHits.length) return;
  if (kept.length === 0) delete aux.crateHits;
  else aux.crateHits = kept;
}

/**
 * Phase 6: ages, moves and settles debris, then applies shoves, crate breaks and barrel primes.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  const { state } = ctx;
  const aux = auxOf(ctx);
  const standing = ctx.standing();
  const keep = [];
  for (const piece of state.debris) {
    if (piece.ttl <= 1) continue;
    piece.ttl -= 1;
    const speed = speedOf(piece.vel);
    const dir = norm2(piece.vel.x, piece.vel.z);
    const from = { ...piece.pos };

    const wasGrounded = piece.grounded;
    if (wasGrounded) slowOnGround(ctx, piece);
    if (!wasGrounded || piece.vel.y > 0) piece.vel.y -= effective.gravity(ctx, piece) * DT;
    const result = moveBody(ctx.world, state, piece, ballShape(DEBRIS.radius), {
      grounded: wasGrounded,
      restitution: DEBRIS.restitution,
      blockers: ctx.blockers(piece),
    });
    piece.grounded = result.grounded;
    if (piece.pos.y < ctx.arena.killY) continue;

    if (speed > DEBRIS.shoveSpeed) {
      for (const player of standing) {
        if (wasShoved(aux, piece.id, player.id)) continue;
        if (!pathTouchesPlayer(from, piece.pos, player)) continue;
        player.vel.x += dir.x * DEBRIS.shoveSpeed;
        player.vel.z += dir.z * DEBRIS.shoveSpeed;
        aux.shoved.push({ debrisId: piece.id, playerId: player.id });
        hitEvent(ctx, piece, speed);
      }
    }

    if (speed >= DEBRIS.crackSpeed) {
      for (const crate of state.crates) {
        if (!crate.alive) continue;
        if (!pathTouchesBox(from, piece.pos, DEBRIS.radius, crateBox(crate))) continue;
        if (hasCrateHit(aux, piece.id, crate.id)) continue;
        damageCrate(ctx, crate);
        hitEvent(ctx, piece, speed);
        if (crate.alive) rememberCrateHit(aux, piece.id, crate.id);
      }
    }

    if (speed > DEBRIS.igniteSpeed && !aux.primed.includes(piece.id)) {
      for (const prop of state.props) {
        if (prop.kind !== 'barrel' || prop.status !== 'armed') continue;
        const def = PROPS.barrel;
        if (!pathTouchesBox(from, piece.pos, DEBRIS.radius, propBox(prop, def))) continue;
        if (props.primeProp(ctx, prop)) {
          aux.primed.push(piece.id);
          hitEvent(ctx, piece, speed);
          break;
        }
      }
    }

    if (piece.grounded && speedOf(piece.vel) <= REST_SPEED) {
      forgetCrateHits(aux, (entry) => entry.debrisId === piece.id);
    }
    keep.push(piece);
  }
  state.debris = keep;
  const live = new Set(keep.map((piece) => piece.id));
  aux.shoved = aux.shoved.filter((entry) => live.has(entry.debrisId));
  aux.primed = aux.primed.filter((id) => live.has(id));
  forgetCrateHits(aux, (entry) => !live.has(entry.debrisId));
}
