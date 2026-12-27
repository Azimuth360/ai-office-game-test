// S1 hearts, stuns, ring-out credit and KO resolution. Later cards cannot edit this file.
import { PLAYER, SCORE } from '../contracts/constants.js';

/** Plain-JSON memory in state.aux.ko: last credit and last hurt cause per player. */
function auxOf(ctx) {
  const { state } = ctx;
  if (!state.aux.ko || typeof state.aux.ko !== 'object') state.aux.ko = { credit: [], cause: [], chainId: [] };
  const aux = state.aux.ko;
  if (!Array.isArray(aux.credit) || aux.credit.length !== state.players.length) {
    aux.credit = state.players.map((_, i) => (aux.credit?.[i] ?? null));
  }
  if (!Array.isArray(aux.cause) || aux.cause.length !== state.players.length) {
    aux.cause = state.players.map((_, i) => (aux.cause?.[i] ?? null));
  }
  if (!Array.isArray(aux.chainId) || aux.chainId.length !== state.players.length) {
    aux.chainId = state.players.map((_, i) => (aux.chainId?.[i] ?? null));
  }
  return aux;
}

/**
 * Creates the ko module's aux memory for a round.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  const count = ctx.state.players.length;
  ctx.state.aux.ko = {
    credit: Array.from({ length: count }, () => null),
    cause: Array.from({ length: count }, () => null),
    chainId: Array.from({ length: count }, () => null),
  };
}

/**
 * Remembers who last hit or shoved a player, for the ring-out credit window.
 * @param {object} ctx
 * @param {object} player
 * @param {number|null} byId
 * @returns {void}
 */
export function credit(ctx, player, byId) {
  if (!player) return;
  const aux = auxOf(ctx);
  if (byId === null || byId === undefined) {
    aux.credit[player.id] = null;
    return;
  }
  aux.credit[player.id] = { byId, tick: ctx.state.tick };
}

/**
 * One hit against a player. Checks invulnerability and friendly fire, asks the beforeHurt hook how many
 * hearts to lose, takes them, sets invulnerability and emits player_hurt. Never resolves a KO here.
 * @param {object} ctx
 * @param {object} player
 * @param {object} hit   Hit typedef
 * @returns {number} hearts actually lost
 */
export function hurt(ctx, player, hit) {
  if (!player || !player.active || !player.alive || player.hearts <= 0) return 0;
  if (player.invulnTicks > 0) return 0;
  const hitBy = hit.byId ?? null;
  const rules = ctx.rules;
  if (rules.friendlyFire === false && hitBy !== null && hitBy !== player.id) {
    const attacker = ctx.state.players[hitBy];
    if (attacker && attacker.team === player.team) return 0;
  }
  const amount = ctx.hooks.beforeHurt(player, hit);
  if (!(amount > 0)) return 0;
  const loss = Math.min(player.hearts, Math.floor(amount));
  if (loss <= 0) return 0;

  const aux = auxOf(ctx);
  const cause = hit.cause ?? 'blast';
  player.hearts -= loss;
  player.invulnTicks = PLAYER.invulnTicks;
  if (aux.cause[player.id] !== null && aux.cause[player.id] !== cause) aux.chainId[player.id] = null;
  aux.cause[player.id] = cause;
  aux.chainId[player.id] = hit.chainId ?? null;
  if (hitBy !== null) credit(ctx, player, hitBy);
  ctx.emit('player_hurt', {
    playerId: player.id,
    byId: hitBy,
    cause,
    hearts: player.hearts,
    pos: { ...player.pos },
  });
  return loss;
}

/**
 * Stuns a player for a number of ticks.
 * @param {object} ctx
 * @param {object} player
 * @param {number} ticks
 * @param {number|null} [byId]
 * @returns {void}
 */
export function stun(ctx, player, ticks, byId = null) {
  if (!player || !player.active || !player.alive || !(ticks > 0)) return;
  const next = Math.max(player.stunTicks ?? 0, Math.floor(ticks));
  if (next <= 0) return;
  player.stunTicks = next;
  ctx.setAction(player, 'stunned');
  ctx.hooks.onStun(player);
  ctx.emit('player_stunned', { playerId: player.id, byId: byId ?? null, ticks: player.stunTicks });
}

/**
 * Phase 13: settles every KO and ring-out, scoring each credited cause, then announces it.
 * @param {object} ctx
 * @returns {void}
 */
export function resolve(ctx) {
  const { state } = ctx;
  const aux = auxOf(ctx);
  for (let i = 0; i < state.players.length; i++) {
    const record = aux.credit[i];
    if (record && state.tick - record.tick >= PLAYER.creditTicks) aux.credit[i] = null;
  }

  for (const player of state.players) {
    if (!player.active || !player.alive) continue;
    const ringOut = player.pos.y < ctx.arena.killY;
    if (!ringOut && player.hearts > 0) continue;

    const cause = ringOut ? 'ringOut' : (aux.cause[player.id] ?? 'blast');
    const chainId = cause === 'blast' ? (aux.chainId[player.id] ?? null) : null;
    let byId = null;
    const record = aux.credit[player.id];
    if (record && record.byId !== null && record.byId !== player.id) {
      const scorer = state.players[record.byId];
      if (scorer) byId = record.byId;
    }

    player.alive = false;
    player.hearts = 0;
    player.stunTicks = 0;
    ctx.setAction(player, 'ko');
    aux.credit[player.id] = null;
    aux.cause[player.id] = null;
    aux.chainId[player.id] = null;

    if (byId !== null) {
      const scorer = state.players[byId];
      if (cause === 'ringOut') {
        scorer.ringOuts += 1;
        scorer.points += SCORE.ringOut;
      } else if (cause === 'bonk') {
        scorer.bonkKos += 1;
        scorer.points += SCORE.bonkKo;
      } else {
        scorer.kos += 1;
        const chain = chainId === null ? null : state.chains.find((c) => c.id === chainId);
        const multiplier = chain ? chain.multiplier : 1;
        scorer.points += SCORE.ko * multiplier;
      }
    }

    ctx.emit('player_ko', {
      playerId: player.id, byId, cause, pos: { ...player.pos },
    });
    ctx.hooks.onKo(player);
  }
}
