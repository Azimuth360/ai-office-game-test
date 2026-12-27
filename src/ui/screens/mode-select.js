// Mode select: Battle, Campaign, Online and Options.

import { createMenu } from '../menu.js';

/**
 * Builds the mode select screen.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createModeSelectScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-mode-select');
  const heading = ctx.el('h1', 'ui-heading', 'Mode Select');

  /** Emits a lobby setMode action and opens the destination screen. */
  function chooseMode(mode, destination) {
    ctx.emit({
      type: 'lobby',
      lobby: { type: 'setMode', seat: null, value: mode },
    });
    ctx.go(destination);
  }

  const menu = createMenu(ctx, {
    items: [
      {
        id: 'battle',
        label: 'Battle',
        kind: 'action',
        onConfirm: () => chooseMode('battle', 'lobby'),
      },
      {
        id: 'campaign',
        label: 'Campaign',
        kind: 'action',
        onConfirm: () => chooseMode('campaign', 'campaign'),
      },
      {
        id: 'online',
        label: 'Online',
        kind: 'action',
        onConfirm: () => ctx.go('online'),
      },
      {
        id: 'options',
        label: 'Options',
        kind: 'action',
        onConfirm: () => ctx.go('options', { from: 'modeSelect' }),
      },
    ],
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
        ctx.go('title');
        return;
      }
      menu.handleIntent(intent, deviceId ?? null);
    },
    refresh() {},
  };
}

export default createModeSelectScreen;
