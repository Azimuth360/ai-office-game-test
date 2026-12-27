// Waiting and desync overlay, mounted on every screen.
// U4 owns this file and replaces the stub body.

/**
 * Builds the online waiting/desync overlay stub. It stays hidden until U4 fills it in.
 *
 * @param {object} ctx UI context from router.js
 * @returns {{root: object, refresh: Function, update: Function, handleEvents: Function}}
 *   overlay factory shape
 */
export function createOnlineOverlay(ctx) {
  const root = ctx.el('div', 'ui-overlay ui-online-overlay');
  root.hidden = true;
  return {
    root,
    refresh() {},
    update() {},
    handleEvents() {},
  };
}

export default createOnlineOverlay;
