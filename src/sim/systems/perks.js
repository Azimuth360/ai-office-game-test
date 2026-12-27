// S1 stub: character perks arrive in S6. Before hurt, pass damage through unchanged.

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
 * @param {object} ctx
 * @param {object} player
 * @param {object} input
 * @returns {void}
 */
export function act(ctx, player, input) {}

/**
 * @param {object} ctx
 * @returns {void}
 */
export function forces(ctx) {}

/**
 * @param {object} ctx
 * @param {object} player
 * @param {object} hit
 * @returns {number}
 */
export function beforeHurt(ctx, player, hit) {
  return hit.amount;
}

/**
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @returns {void}
 */
export function onThrow(ctx, player, bomb) {}

/**
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @returns {void}
 */
export function onPump(ctx, player, bomb) {}

/**
 * @param {object} ctx
 * @param {object} player
 * @returns {void}
 */
export function onLaunch(ctx, player) {}

/**
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function onBlast(ctx, blast) {}
