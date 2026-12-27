import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createBrowserInput, createBrowserRenderer, readReducedMotion, readStorage,
} from '../../src/app/browser.js';
import { showError } from '../../src/app/error-box.js';
import { createRenderer } from '../../src/render/index.js';

test('a renderer that throws when WebGL cannot start shows that message in the error box', () => {
  const message = 'WebGL context could not be created';
  let thrown = null;
  try {
    createBrowserRenderer({
      window: { matchMedia: () => ({ matches: false }) },
      canvas: {},
      createRenderer: () => { throw new Error(message); },
    });
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown, 'the renderer failure must propagate to the entry point');
  const box = { textContent: '', hidden: true };
  showError(box, thrown);
  assert.equal(box.hidden, false);
  assert.match(box.textContent, /FUSE RIOT could not start/);
  assert.ok(box.textContent.includes(message), 'the error box must show the renderer message');

  // The real renderer propagates a WebGL factory failure instead of hiding it.
  let renderError = null;
  try {
    createRenderer({
      canvas: {},
      glFactory: () => { throw new Error('cannot create WebGL2 context'); },
    });
  } catch (error) {
    renderError = error;
  }
  assert.ok(renderError);
  const realBox = { textContent: '', hidden: true };
  showError(realBox, renderError);
  assert.equal(realBox.hidden, false);
  assert.ok(realBox.textContent.includes('cannot create WebGL2 context'));
  assert.doesNotThrow(() => showError(null, renderError));
});

test('reading window.localStorage happens inside its own try, even when the getter throws', () => {
  const blockedWindow = { navigator: { getGamepads: () => [] } };
  Object.defineProperty(blockedWindow, 'localStorage', {
    get() { throw new Error('storage is blocked'); },
  });
  assert.equal(readStorage(blockedWindow), null);

  const storage = { getItem() { return null; }, setItem() {} };
  const openWindow = { localStorage: storage, navigator: { getGamepads: () => [] } };
  assert.equal(readStorage(openWindow), storage);

  let receivedOptions = null;
  const fakeSource = { sample: () => [] };
  const source = createBrowserInput({
    window: blockedWindow,
    createInput(options) {
      receivedOptions = options;
      return fakeSource;
    },
  });
  assert.equal(source, fakeSource);
  assert.equal(receivedOptions.target, blockedWindow);
  assert.equal(receivedOptions.storage, null);
  assert.deepEqual(receivedOptions.getGamepads(), []);

  const reducedWindow = {
    matchMedia: () => { throw new Error('no media query support'); },
  };
  assert.equal(readReducedMotion(reducedWindow), false);
});
