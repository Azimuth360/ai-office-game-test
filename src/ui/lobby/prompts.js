// Controller-lost and rejoin prompts overlay, mounted on every screen.
// U2 owns this file and replaces the stub body.

/**
 * Builds the lobby prompts overlay stub. It stays hidden until U2 fills it in.
 *
 * @param {object} ctx UI context from router.js
 * @returns {{root: object, refresh: Function, update: Function, handleEvents: Function}}
 *   overlay factory shape
 */
export function createPromptsOverlay(ctx) {
  const root = ctx.el('div', 'ui-overlay ui-prompts');
  root.hidden = true;
  return {
    root,
    refresh() {},
    update() {},
    handleEvents() {},
  };
}

/** Alias kept for cards that prefer the longer name. */
export const createLobbyPrompts = createPromptsOverlay;

export default createPromptsOverlay;
