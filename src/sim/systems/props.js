// S1 stub: barrels, crystals and mines arrive in S5.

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
 * @returns {object[]}
 */
export function due(ctx) {
  return [];
}

/**
 * @param {object} ctx
 * @param {number} id
 * @param {object} blast
 * @returns {void}
 */
export function onDetonated(ctx, id, blast) {}

/**
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function ignite(ctx, blast) {}

/**
 * @param {object} ctx
 * @param {object} body
 * @returns {object[]}
 */
export function blockers(ctx, body) {
  return [];
}
