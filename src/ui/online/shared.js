// One tiny object per UI context shared by the online screen and the online overlay.
// The WeakMap lets both factories agree whether the online screen is currently open
// without adding fields to the frozen router context.

const SHARED = new WeakMap();

/**
 * Returns the shared online state for one UI context.
 *
 * @param {object} ctx UI context from router.js
 * @returns {{onlineOpen: boolean}} shared state object
 */
export function onlineShared(ctx) {
  const usable = ctx !== null && (typeof ctx === 'object' || typeof ctx === 'function');
  if (!usable) return { onlineOpen: false };
  let state = SHARED.get(ctx);
  if (!state) {
    state = { onlineOpen: false };
    SHARED.set(ctx, state);
  }
  return state;
}

export default onlineShared;
