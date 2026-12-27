// Pause screen: Resume, Restart, Options and Quit.

import { createMenu } from '../menu.js';

/**
 * Builds the pause screen. The app freezes the match while getScreen() is 'pause';
 * no pause command is emitted.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createPauseScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-pause');
  const heading = ctx.el('h1', 'ui-heading', 'Paused');

  function resume() {
    ctx.emit({ type: 'resume' });
    ctx.go('hud');
  }

  function restart() {
    ctx.emit({ type: 'restart' });
    ctx.go('hud');
  }

  function options() {
    ctx.go('options', { from: 'pause' });
  }

  function quit() {
    ctx.emit({ type: 'quit' });
    ctx.go('title');
  }

  const menu = createMenu(ctx, {
    items: [
      { id: 'resume', label: 'Resume', kind: 'action', onConfirm: resume },
      { id: 'restart', label: 'Restart', kind: 'action', onConfirm: restart },
      { id: 'options', label: 'Options', kind: 'action', onConfirm: options },
      { id: 'quit', label: 'Quit', kind: 'action', onConfirm: quit },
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
      if (intent === 'back' || intent === 'pause') {
        resume();
        return;
      }
      menu.handleIntent(intent, deviceId ?? null);
    },
    refresh() {},
  };
}

export default createPauseScreen;
