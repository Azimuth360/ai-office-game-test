// S1 stub: the boss runtime arrives in S7.

/**
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {}

/**
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function hit(ctx, blast) {}

/**
 * @param {object} ctx
 * @param {object|null} bossCommand
 * @returns {void}
 */
export function tick(ctx, bossCommand) {}

/**
 * @param {object} ctx
 * @param {object} body
 * @returns {object[]}
 */
export function blockers(ctx, body) {
  return [];
}
