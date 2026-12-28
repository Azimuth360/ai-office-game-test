// Title screen: the game title, the Start item and the version.

import { TITLE } from '../../contracts/constants.js';
import { setText } from '../dom.js';
import { createMenu } from '../menu.js';
import { VERSION } from '../version.js';

/**
 * Builds the title screen.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createTitleScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-title');
  const heading = ctx.el('h1', 'ui-title__heading', TITLE);
  const menu = createMenu(ctx, {
    items: [{
      id: 'start',
      label: 'Start',
      kind: 'action',
      onConfirm: () => ctx.go('modeSelect'),
    }],
  });
  const version = ctx.el('p', 'ui-title__version', `Version ${VERSION}`);
  root.append(heading, menu.root, version);

  return {
    root,
    enter() {
      setText(heading, TITLE);
      menu.resetFocus();
    },
    leave() {},
    onIntent(intent, deviceId) {
      menu.handleIntent(intent, deviceId ?? null);
    },
    refresh() {
      setText(heading, TITLE);
    },
  };
}

export default createTitleScreen;
