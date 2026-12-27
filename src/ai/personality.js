// B1 stub: character personalities arrive in B2. index.js, choice.js and tactics.js already call everything in here.
/**
 * Returns the default neutral weighting for a character.
 * @param {string} _charId
 * @returns {{aggression: number, pumping: number, throwing: number, greed: number, caution: number, chains: number, ringOuts: number}}
 */
export function weightFor(_charId) {
  return { aggression: 0.6, pumping: 0.5, throwing: 0.6, greed: 0.5, caution: 0.6, chains: 0.5, ringOuts: 0.5 };
}

/** Default neutral personality weights. */
export const DEFAULT_WEIGHTS = Object.freeze({
  aggression: 0.6, pumping: 0.5, throwing: 0.6, greed: 0.5, caution: 0.6, chains: 0.5, ringOuts: 0.5,
});

/**
 * How much a bot wants to hit this rival rather than another. 1 is neutral.
 * @param {object} _state
 * @param {object} _me   the bot's PlayerState
 * @param {object} _rival   a PlayerState on another team
 * @returns {number}
 */
export function rivalBias(_state, _me, _rival) {
  return 1;
}

/**
 * How far a bot walks for a pickup, in metres of path.
 * @param {object} _weights   an AiWeights
 * @returns {number}
 */
export function pickupReach(_weights) {
  return Infinity;
}
