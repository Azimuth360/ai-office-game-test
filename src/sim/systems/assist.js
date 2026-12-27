// S1 stub: assists arrive in S6. Before hurt, pass the damage through unchanged.

/**
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {}

/**
 * @param {object} ctx
 * @param {object} player
 * @param {object} hit
 * @returns {number}
 */
export function beforeHurt(ctx, player, hit) {
  return hit.amount;
}
