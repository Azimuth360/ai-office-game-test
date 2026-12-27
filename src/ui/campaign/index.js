// Campaign screen stub. U3 replaces this file with the campaign path and stage select.

import { createMenu } from '../menu.js';

/**
 * Builds the campaign screen stub: a heading and a Back item.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createCampaignScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-campaign');
  const heading = ctx.el('h1', 'ui-heading', 'Campaign');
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

export default createCampaignScreen;
