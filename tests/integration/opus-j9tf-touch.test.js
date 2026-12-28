// J9TF: what a phone needs besides J9T. The online seat, no page zoom in a match, and visible buttons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { styleText } from '../../src/ui/styles.js';
import { createTable, FRAME_MS, modelOf } from './o1-helpers.js';

/** Opens a room and returns the device that holds the first seat. */
async function openerOf(devices, confirmedBy = null) {
  const table = createTable({ seed: 40 });
  const app = table.addApp({ devices });
  if (confirmedBy !== null) app.online.observeIntents([{ deviceId: confirmedBy, intent: 'confirm' }]);
  await table.serve(app);
  app.online.advance(FRAME_MS);
  const { deviceId } = modelOf(app).lobby.seats[0];
  table.closeAll();
  await table.advance(500);
  return deviceId;
}

test('a room opened by a tap gives its seat to the touch screen', async () => {
  assert.equal(await openerOf(['kb:left', 'kb:right', 'touch']), 'touch');
});

test('without a touch screen, or after a confirm by another device, the seat is chosen as before', async () => {
  assert.equal(await openerOf(['kb:left', 'kb:right']), 'kb:left');
  assert.equal(await openerOf(['kb:left', 'kb:right', 'pad:0', 'touch'], 'pad:0'), 'pad:0');
  assert.equal(await openerOf(['kb:left', 'kb:right', 'touch'], 'kb:right'), 'kb:right');
});

test('two fingers on the canvas do not zoom the page, and the HUD does not cover the touch buttons', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(/#game-canvas \{[^}]*\}/.exec(html)[0], /touch-action: none;/);
  const layer = (css, rule) => Number(/z-index: (\d+);/.exec(css.slice(css.indexOf(rule)))[1]);
  assert.ok(layer(styleText(), '.ui-touch-overlay {') > layer(html, '#ui-root {'));
});
