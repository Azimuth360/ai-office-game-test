// Backdrop factory. Only the two bonus arenas have a diorama; every other
// arena id (or a missing arena) returns the allocation-free null-root stub.
import { createWickwellBackdrop } from './wickwell.js';
import { createClockloftBackdrop } from './clockloft.js';

/**
 * @typedef {object} Backdrop
 * @property {object|null} root
 * @property {(dtMs: number) => void} update
 * @property {(on: boolean) => void} setReducedMotion
 * @property {() => void} dispose
 */

/**
 * Creates the backdrop for an arena.
 * @param {{ arena?: object|null, theme?: import('../themes.js').Theme|null,
 *   reducedMotion?: boolean, tracker?: object|null }} [options]
 * @returns {Backdrop}
 */
export function createBackdrop({
  arena = null, theme = null, reducedMotion = false, tracker = null,
} = {}) {
  const id = arena && typeof arena === 'object' ? arena.id : null;
  if (id === 'wickwell') {
    return createWickwellBackdrop({ arena, theme, reducedMotion, tracker });
  }
  if (id === 'clockloft') {
    return createClockloftBackdrop({ arena, theme, reducedMotion, tracker });
  }
  let reduced = reducedMotion === true;
  let disposed = false;
  return {
    root: null,
    update(_dtMs) {},
    setReducedMotion(on) { reduced = on === true; },
    dispose() {
      if (disposed) return;
      disposed = true;
      reduced = false;
    },
  };
}

export default createBackdrop;
