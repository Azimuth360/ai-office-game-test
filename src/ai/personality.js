// B1 stub: character personalities arrive in B2.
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
