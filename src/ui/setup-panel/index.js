// Setup-panel stub. U2 replaces this file with the full seat and rules panel.

import { createMenu } from '../menu.js';

/**
 * Builds the setup-panel screen stub: a heading and a Back item.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createSetupPanelScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-setup');
  const heading = ctx.el('h1', 'ui-heading', 'Setup');
  const menu = createMenu(ctx, {
    items: [{
      id: 'back',
      label: 'Back',
      kind: 'action',
      onConfirm: () => ctx.back(),
    }],
  });
  root.append(heading, menu.root);

  return {
    root,
    enter() {
      menu.resetFocus();
    },
    leave() {},
    onIntent(intent, deviceId) {
      if (intent === 'back') {
        ctx.back();
        return;
      }
      menu.handleIntent(intent, deviceId ?? null);
    },
    refresh() {},
  };
}

export default createSetupPanelScreen;
