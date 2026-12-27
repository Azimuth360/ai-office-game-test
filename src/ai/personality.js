// Character personalities, pickups and team rival preference.
import { CHARACTER_REGISTRY } from '../contracts/characters.js';
import { len2 } from '../contracts/dmath.js';

/**
 * Returns the character's personality weights, or the default weights for an unknown id.
 * @param {string} charId
 * @returns {{aggression: number, pumping: number, throwing: number, greed: number, caution: number, chains: number, ringOuts: number}}
 */
export function weightFor(charId) {
  if (typeof charId === 'string' && Object.hasOwn(CHARACTER_REGISTRY, charId)) {
    return CHARACTER_REGISTRY[charId].ai;
  }
  return DEFAULT_WEIGHTS;
}

/** Fallback neutral personality weights for an unknown character id. */
export const DEFAULT_WEIGHTS = Object.freeze({
  aggression: 0.6, pumping: 0.5, throwing: 0.6, greed: 0.5, caution: 0.6, chains: 0.5, ringOuts: 0.5,
});

/**
 * How much a bot wants to hit this rival rather than another. 1 is neutral.
 * @param {object} state
 * @param {object} me   the bot's PlayerState
 * @param {object} rival   a PlayerState on another team
 * @returns {number}
 */
export function rivalBias(state, me, rival) {
  const standing = (p) => p && p.active && p.alive && p.hearts > 0;
  let bias = 1;
  if (rival.hearts === 1) bias *= 1.25;
  if (rival.stunTicks > 0) bias *= 1.25;
  const rivals = (state.players ?? []).filter((p) => p.id !== me.id && p.team !== me.team && standing(p));
  if (rivals.length > 1) {
    const mine = len2(me.pos.x - rival.pos.x, me.pos.z - rival.pos.z);
    for (const mate of state.players ?? []) {
      if (mate.id === me.id || mate.team !== me.team || !standing(mate)) continue;
      const theirs = len2(mate.pos.x - rival.pos.x, mate.pos.z - rival.pos.z);
      if (theirs < mine || (theirs === mine && mate.id < me.id)) {
        bias *= 0.6;
        break;
      }
    }
  }
  return bias;
}

/**
 * How far a bot walks for a pickup, in metres of path.
 * @param {object} weights   an AiWeights
 * @returns {number}
 */
export function pickupReach(weights) {
  return 8 + 24 * weights.greed;
}
