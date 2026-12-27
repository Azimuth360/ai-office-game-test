// S6 assists: round-start stats and hearts, and self-damage protection.
import { ASSIST, PLAYER } from '../../contracts/constants.js';
import { statsFor } from '../../contracts/battle-rules.js';
import * as effective from '../effective.js';

/**
 * Applies character stats, bomb bonuses and assist hearts at round start.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  const { state, config } = ctx;
  for (const player of state.players) {
    if (!player.active) continue;
    const slot = config.slots[player.id];
    const stats = statsFor(player.charId, ctx.rules.classicStats);
    if (!slot.loadout) {
      player.stats.bombs = Math.min(player.stats.bombs + stats.bombs, PLAYER.maxBombs);
    }
    const assist = ASSIST[player.assist] ?? ASSIST.off;
    const cap = effective.maxHearts(ctx, player);
    if (slot.startHearts !== null && slot.startHearts !== undefined) {
      player.hearts = Math.min(player.hearts, cap);
    } else if (ctx.rules.startHearts > PLAYER.maxHearts) {
      player.hearts = Math.max(player.hearts, ctx.rules.startHearts);
    } else {
      player.hearts = Math.min(player.hearts + assist.heartsDelta, cap);
    }
  }
}

/**
 * Stops a player's own blast from hurting them when their assist turns self-damage off.
 * @param {object} ctx
 * @param {object} player
 * @param {object} hit
 * @returns {number}
 */
export function beforeHurt(ctx, player, hit) {
  const assist = ASSIST[player.assist] ?? ASSIST.off;
  if (!assist.selfDamage && hit.cause === 'blast' && hit.byId === player.id) return 0;
  return hit.amount;
}
