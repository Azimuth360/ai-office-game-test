// Online screen stub. U4 replaces this file with room creation, code entry and status.

import { createMenu } from '../menu.js';

/**
 * Builds the online screen stub: a heading and a Back item.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createOnlineScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-online');
  const heading = ctx.el('h1', 'ui-heading', 'Online');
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

export default createOnlineScreen;
