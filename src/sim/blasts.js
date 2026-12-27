// S1/S3 blasts: chain-linked blast state and event, then damage to standing players.
import { BLAST, BOMB_MINI, BOMB_PHYSICS, CHAIN, PLAYER } from '../contracts/constants.js';
import { len2 } from '../contracts/dmath.js';
import { shockwaveRadiusFor } from '../contracts/battle-rules.js';
import { isOccluded } from '../contracts/types.js';
import * as ko from './ko.js';
import * as chains from './systems/chains.js';
import { creditFor, launcherOf } from './systems/shockwave.js';

/** Plain-JSON per-blast hit memory in state.aux.blasts. */
function auxOf(ctx) {
  if (!ctx.state.aux.blasts || typeof ctx.state.aux.blasts !== 'object') {
    ctx.state.aux.blasts = { hits: {} };
  }
  if (!ctx.state.aux.blasts.hits || typeof ctx.state.aux.blasts.hits !== 'object') {
    ctx.state.aux.blasts.hits = {};
  }
  return ctx.state.aux.blasts;
}

/**
 * Builds the BlastState and emits its blast event. Does not push it into state.blasts.
 * @param {object} ctx
 * @param {object} detonation   the Detonation typedef from step.js
 * @returns {object} BlastState
 */
export function detonate(ctx, detonation) {
  const id = ctx.newId();
  const ownerId = detonation.ownerId ?? null;
  const credit = launcherOf(ctx, detonation.id) ?? detonation.ownerId ?? null;
  const chain = chains.joinChain(ctx, detonation, credit);
  const radiusScale = Math.min(1 + CHAIN.radiusPerLink * (chain.count - 1), CHAIN.maxRadiusScale);
  const maxRadius = detonation.variant === 'mini' ? BOMB_MINI.maxBlastRadius : BOMB_PHYSICS.maxBlastRadius;
  const radius = Math.min(detonation.radius * radiusScale, maxRadius);
  const shockwaveRadius = shockwaveRadiusFor(detonation.variant, detonation.tier, radius);
  const blast = {
    id,
    ownerId,
    tier: detonation.tier,
    variant: detonation.variant,
    pos: { x: detonation.pos.x, y: detonation.pos.y, z: detonation.pos.z },
    radius,
    shockwaveRadius,
    age: 0,
    chainId: chain.id,
  };
  ctx.emit('blast', {
    blastId: id,
    bombId: detonation.source === 'bomb' ? detonation.id : null,
    propId: detonation.source === 'prop' ? detonation.id : null,
    ownerId: blast.ownerId,
    pos: { ...blast.pos },
    radius,
    shockwaveRadius,
    tier: blast.tier,
    variant: blast.variant,
    chainId: chain.id,
    chainIndex: chain.count,
    multiplier: chain.multiplier,
  });
  return blast;
}

/** Distance from a point to the nearest point of a player's upright cylinder. */
function nearestBodyDistance(point, player) {
  const horizontal = len2(point.x - player.pos.x, point.z - player.pos.z);
  const radialGap = Math.max(0, horizontal - PLAYER.radius);
  const bottom = player.pos.y;
  const top = player.pos.y + PLAYER.height;
  let verticalGap = 0;
  if (point.y < bottom) verticalGap = bottom - point.y;
  else if (point.y > top) verticalGap = point.y - top;
  return len2(radialGap, verticalGap);
}

/**
 * Applies one blast's damage to every standing player inside its radius and not occluded by a solid.
 * A player is hurt at most once by the same blast. Crates never occlude.
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function hurtPlayers(ctx, blast) {
  const aux = auxOf(ctx);
  const byId = creditFor(ctx, blast);
  if (ctx.state.blasts.length > 0) {
    for (const key of Object.keys(aux.hits)) {
      const id = Number(key);
      if (id !== blast.id && !ctx.state.blasts.some((b) => b.id === id)) delete aux.hits[key];
    }
  }
  if (!Array.isArray(aux.hits[blast.id])) aux.hits[blast.id] = [];
  const hit = aux.hits[blast.id];
  const radius = blast.radius;
  const coreRadius = radius * BLAST.coreFraction;
  for (const player of ctx.standing()) {
    if (hit.includes(player.id)) continue;
    const distance = nearestBodyDistance(blast.pos, player);
    if (distance > radius) continue;
    const probe = {
      x: player.pos.x,
      y: player.pos.y + PLAYER.height - PLAYER.headZone,
      z: player.pos.z,
    };
    if (isOccluded(ctx.arena, ctx.state, blast.pos, probe)) continue;
    hit.push(player.id);
    const amount = blast.tier === 3 && distance <= coreRadius ? 2 : 1;
    ko.hurt(ctx, player, {
      amount, cause: 'blast', byId, blastId: blast.id, chainId: blast.chainId,
    });
  }
}
