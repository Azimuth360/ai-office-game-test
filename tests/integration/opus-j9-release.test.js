// J9 release gate: the version label, the seats per computer for online play, and the README.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { readLocalSeats } from '../../src/app/browser.js';
import { createUI } from '../../src/ui/index.js';
import { VERSION } from '../../src/ui/version.js';
import { createFakeDom } from '../ui/helpers/fake-dom.js';

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

test('the title screen shows the version', () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+(-rc\.\d+)?$/);
  const { root } = createFakeDom();
  const ui = createUI({ root, onCommand() {} });
  assert.equal(ui.getScreen(), 'title');
  assert.equal(root.querySelector('.ui-title__version').textContent, `Version ${VERSION}`);
  ui.dispose();
});

test('?seats gives a computer 1 to 4 online seats and everything else gives 1', () => {
  const seats = (search) => readLocalSeats({ location: { search } });
  for (const count of [1, 2, 3, 4]) assert.equal(seats(`?debug=1&seats=${count}`), count);
  for (const search of ['', '?seats', '?seats=', '?seats=0', '?seats=5', '?seats=2.5', '?seats=22', '?seats=-1', '?seats=two']) {
    assert.equal(seats(search), 1, search);
  }
  assert.equal(readLocalSeats(null), 1);
  assert.equal(readLocalSeats({ get location() { throw new Error('blocked'); } }), 1);
});

test('the page hands the seats of this computer to the online session', () => {
  assert.match(read('src/main.js'), /online: \{\s*localSeats: readLocalSeats\(window\),/);
});

test('the README covers couch, campaign and online play', () => {
  const readme = read('README.md');
  for (const heading of ['## Flow and controls', '## Campaigns', '## Online play']) {
    assert.ok(readme.includes(`\n${heading}\n`), heading);
  }
  for (const text of ['node tools/relay/server.mjs', '`?seats=2`', 'src/ui/version.js']) {
    assert.ok(readme.includes(text), text);
  }
});
