// Backdrop factory (card R5 supplies the real diorama backdrop). The R1 stub
// honours the full interface with a null root and allocates nothing.

/**
 * @typedef {object} Backdrop
 * @property {object|null} root
 * @property {(dtMs: number) => void} update
 * @property {(on: boolean) => void} setReducedMotion
 * @property {() => void} dispose
 */

/**
 * Creates the backdrop stub for an arena.
 * @param {{ arena: object, theme: import('../themes.js').Theme, reducedMotion?: boolean }} options
 * @returns {Backdrop}
 */
export function createBackdrop({ arena = null, theme = null, reducedMotion = false } = {}) {
  let reduced = reducedMotion === true;
  let root = null;
  void arena;
  void theme;
  return {
    root,
    update(_dtMs) {},
    setReducedMotion(on) { reduced = on === true; },
    dispose() { reduced = false; },
  };
}
