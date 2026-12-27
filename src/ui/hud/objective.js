// Objective pills and boss bar panel, mounted inside the HUD.
// U3 owns this file and replaces the stub body.

/**
 * Builds the objective/boss-bar panel stub. It stays hidden until U3 fills it in.
 *
 * @param {object} ctx UI context from router.js
 * @returns {{root: object, refresh: Function, update: Function, handleEvents: Function}}
 *   panel factory shape
 */
export function createObjectivePanel(ctx) {
  const root = ctx.el('div', 'ui-objective');
  root.hidden = true;
  return {
    root,
    refresh() {},
    update() {},
    handleEvents() {},
  };
}

export default createObjectivePanel;
