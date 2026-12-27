// FUSE RIOT entry point. Browser objects, resize, animation frames and the error box live here.
// All game wiring lives in src/app so Node tests can run it with fake browser objects.
import { TITLE } from './contracts/constants.js';
import { assertImplements } from './contracts/interfaces.js';
import { createSim } from './sim/index.js';
import { createRenderer } from './render/index.js';
import { createInput } from './input/index.js';
import { getArena } from './arenas/index.js';
import { createLocalTransport, createPressBuffer } from './net/index.js';
import { createBrowserInput, createBrowserRenderer } from './app/browser.js';
import { showError } from './app/error-box.js';
import { createGame } from './app/game.js';

let started = false;

function getErrorBox() {
  return document.getElementById('error-box');
}

/** Builds and runs the walkabout. Throws on startup failure so the caller can report it. */
function start() {
  const canvas = document.getElementById('game-canvas');
  if (!canvas) throw new Error('missing #game-canvas');
  document.title = TITLE;

  const factories = {
    createSim, createRenderer, createInput, getArena, createLocalTransport, createPressBuffer,
  };
  for (const [name, factory] of Object.entries(factories)) {
    if (typeof factory !== 'function') throw new Error(`missing factory ${name}`);
  }

  const renderer = assertImplements('Renderer', createBrowserRenderer({
    window,
    canvas,
    createRenderer,
  }));
  const input = assertImplements('InputSource', createBrowserInput({
    window,
    createInput,
  }));

  const game = createGame({
    input,
    renderer,
    overlay: document.getElementById('debug-overlay'),
    now: () => performance.now(),
  });

  /** Keeps the drawing buffer matched to the full-window canvas. */
  function resize() {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    renderer.resize(width, height, dpr);
  }
  resize();
  window.addEventListener('resize', resize);

  let last = performance.now();
  function frame(now) {
    const dtMs = now - last;
    last = now;
    try {
      game.advance(dtMs);
    } catch (error) {
      showError(getErrorBox(), error, TITLE, true);
      return; // stop the animation loop: an error is final
    }
    window.requestAnimationFrame(frame);
  }
  window.requestAnimationFrame(frame);
  started = true;
}

window.addEventListener('error', (event) => {
  showError(getErrorBox(), event.error ?? event.message, TITLE, started);
});
window.addEventListener('unhandledrejection', (event) => {
  showError(getErrorBox(), event.reason, TITLE, started);
});

try {
  start();
} catch (error) {
  showError(getErrorBox(), error, TITLE, false);
}
