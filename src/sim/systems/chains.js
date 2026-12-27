// S3 chains: blasts light nearby bombs, links build a multiplier, and the owner is paid and overcharged.
import { CHAIN, SCORE } from '../../contracts/constants.js';
import * as effective from '../effective.js';
import * as shockwave from './shockwave.js';

/**
 * Plain-JSON pending joins in state.aux.chains. Each record remembers the first chain a bomb or prop
 * will join when it detonates. Cleared on detonation or once the id no longer exists.
 */
function auxOf(ctx) {
  const { aux } = ctx.state;
  if (!aux.chains || typeof aux.chains !== 'object') aux.chains = { pending: [] };
  if (!Array.isArray(aux.chains.pending)) aux.chains.pending = [];
  return aux.chains;
}

/**
 * Creates the chains module's aux memory for a round.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.chains = { pending: [] };
}

/**
 * Remembers which chain a bomb or prop will join when it detonates. The first chain wins.
 * @param {object} ctx
 * @param {number} id   a bomb or prop id
 * @param {number} chainId
 * @returns {void}
 */
export function light(ctx, id, chainId) {
  const aux = auxOf(ctx);
  if (aux.pending.some((record) => record.id === id)) return;
  aux.pending.push({ id, chainId });
}

/**
 * Joins the detonation to the chain recorded for it, or creates a fresh chain. Updates count,
 * multiplier, window, owner adoption, best chain, radius and Overcharge before returning the chain.
 * @param {object} ctx
 * @param {object} detonation   the Detonation typedef from step.js
 * @param {number|null} credit   the launcher if any, else the detonation owner
 * @returns {object} ChainState
 */
export function joinChain(ctx, detonation, credit) {
  const aux = auxOf(ctx);
  const record = aux.pending.find((entry) => entry.id === detonation.id) ?? null;
  aux.pending = aux.pending.filter((entry) => entry.id !== detonation.id);

  const wanted = record === null ? null : record.chainId;
  let chain = wanted === null
    ? null
    : (ctx.state.chains.find((candidate) => candidate.id === wanted) ?? null);
  if (chain === null) {
    chain = {
      id: ctx.newId(),
      ownerId: null,
      count: 0,
      multiplier: CHAIN.multiplier[1],
      ticksLeft: 0,
    };
    ctx.state.chains.push(chain);
  }

  const candidateOwner = credit ?? null;
  if (chain.ownerId === null && candidateOwner !== null) chain.ownerId = candidateOwner;

  chain.count += 1;
  chain.multiplier = CHAIN.multiplier[Math.min(chain.count, 6)];
  chain.ticksLeft = CHAIN.windowTicks;

  if (chain.ownerId !== null) {
    const owner = ctx.state.players[chain.ownerId] ?? null;
    if (owner !== null) {
      if (chain.count > owner.bestChain) owner.bestChain = chain.count;
      if (chain.count === effective.overchargeAt(ctx)) {
        owner.overchargeTicks = Math.max(owner.overchargeTicks, CHAIN.overchargeTicks);
        ctx.emit('overcharged', { playerId: owner.id, ticks: CHAIN.overchargeTicks });
      }
    }
  }
  return chain;
}

/**
 * Phase 1: forget stale launches, clear pending joins for vanished ids, then advance chain windows
 * and pay out chains whose last window tick has arrived.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  shockwave.forgetLaunches(ctx);
  const aux = auxOf(ctx);
  const { state } = ctx;
  aux.pending = aux.pending.filter((record) => state.bombs.some((bomb) => bomb.id === record.id)
    || state.props.some((prop) => prop.id === record.id));

  const expired = [];
  for (const chain of state.chains) {
    if (chain.ticksLeft > 0) chain.ticksLeft -= 1;
    if (chain.ticksLeft === 0) expired.push(chain);
  }
  for (const chain of expired) {
    // Nobody is paid for a lone blast or an ownerless chain, and the event says so.
    const paid = chain.ownerId !== null && chain.count > 1;
    const points = paid ? SCORE.chainLink * chain.count * chain.multiplier : 0;
    if (paid) state.players[chain.ownerId].points += points;
    ctx.emit('chain_ended', {
      chainId: chain.id,
      ownerId: chain.ownerId,
      count: chain.count,
      multiplier: chain.multiplier,
      points,
    });
  }
  if (expired.length > 0) {
    state.chains = state.chains.filter((chain) => !expired.includes(chain));
  }
}

/**
 * Phase 9: lights every open bomb inside the blast radius for the blast's chain, with a staggered fuse.
 * Launched, pushed, carried and out-of-reach bombs are left to shockwave.js.
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function ignite(ctx, blast) {
  for (const bomb of ctx.state.bombs) {
    if (shockwave.bombZone(ctx, blast, bomb) !== 'chain') continue;
    bomb.fuseTicks = Math.min(bomb.fuseTicks, effective.chainStagger(ctx));
    light(ctx, bomb.id, blast.chainId);
  }
}
