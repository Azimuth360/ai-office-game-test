// FUSE RIOT entry point. Browser objects, resize, animation frames and the error box live here.
// All game wiring lives in src/app so Node tests can run it with fake browser objects.
import { TITLE } from './contracts/constants.js';
import { assertImplements } from './contracts/interfaces.js';
import { createSim } from './sim/index.js';
import { createRenderer } from './render/index.js';
import { createBrowserAssets } from './render/assets/index.js';
import { createInput } from './input/index.js';
import { createBot, createBossBrain } from './ai/index.js';
import { getArena, listArenas } from './arenas/index.js';
import { createMatch } from './modes/index.js';
import { createLocalTransport, createPressBuffer } from './net/index.js';
import { createUI } from './ui/index.js';
import { createAudio } from './audio/index.js';
import {
  createBrowserInput, createBrowserRenderer, createTouchOverlay, readArtMode, readLocalSeats,
  readStorage,
  touchControlsActive,
} from './app/browser.js';
import { showError } from './app/error-box.js';
import { createPlay } from './app/play.js';

let started = false;

/** @returns {object|null} the page's error box */
function getErrorBox() {
  return document.getElementById('error-box');
}

/**
 * Builds the Web Audio context factory used by the audio lane. Missing or refused
 * constructors return null so the game can run silently.
 *
 * @returns {() => object|null} factory for a browser AudioContext
 */
function createAudioContextFactory() {
  return () => {
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (typeof Ctor !== 'function') return null;
      return new Ctor();
    } catch {
      return null;
    }
  };
}

/**
 * Reads the debug bomb size from ?bomb=mini, 1, 2 or 3.
 *
 * @returns {string|null} the accepted value, or null
 */
function readBombParam() {
  try {
    const search = typeof window.location?.search === 'string' ? window.location.search : '';
    const value = new URLSearchParams(search).get('bomb');
    if (value === 'mini' || value === '1' || value === '2' || value === '3') return value;
  } catch {
    // A malformed address simply means no debug bomb size.
  }
  return null;
}

/**
 * Reads whether the address asks for the debug overlay with ?debug=1.
 *
 * @returns {boolean} true only for ?debug=1
 */
function readDebugParam() {
  try {
    const search = typeof window.location?.search === 'string' ? window.location.search : '';
    return new URLSearchParams(search).get('debug') === '1';
  } catch {
    // A malformed address simply means no debug overlay.
    return false;
  }
}

/**
 * A UI-shaped bridge used while createUI boots. createUI may call onCommand before it returns,
 * so the battle controller and this bridge already exist; model updates wait until the real UI is ready.
 *
 * @returns {{ui: object, attach: (realUi: object) => void}} bridge and attach hook
 */
function createUiBridge() {
  let realUi = null;
  const pendingModels = [];
  const pendingClearLeave = [];
  const ui = {
    showScreen: (...args) => realUi?.showScreen(...args),
    getScreen: () => (realUi ? realUi.getScreen() : 'title'),
    update: (...args) => realUi?.update(...args),
    handleEvents: (...args) => realUi?.handleEvents(...args),
    handleIntents: (...args) => realUi?.handleIntents(...args),
    setModel: (partial) => {
      if (realUi) realUi.setModel(partial);
      else pendingModels.push(partial);
    },
    onCampaignClearLeave: (handler) => {
      if (typeof handler !== 'function') return;
      if (realUi && typeof realUi.onCampaignClearLeave === 'function') {
        realUi.onCampaignClearLeave(handler);
      } else {
        pendingClearLeave.push(handler);
      }
    },
    dispose: () => realUi?.dispose(),
  };
  return {
    ui,
    attach(nextUi) {
      realUi = nextUi;
      for (const partial of pendingModels.splice(0)) realUi.setModel(partial);
      if (typeof realUi.onCampaignClearLeave === 'function') {
        for (const handler of pendingClearLeave.splice(0)) {
          realUi.onCampaignClearLeave(handler);
        }
      } else {
        pendingClearLeave.length = 0;
      }
    },
  };
}

/** Builds and runs the game. Throws on startup failure so the caller can report it. */
function start() {
  const canvas = document.getElementById('game-canvas');
  if (!canvas) throw new Error('missing #game-canvas');
  const root = document.getElementById('ui-root');
  if (!root) throw new Error('missing #ui-root');
  document.title = TITLE;

  const factories = {
    createMatch, createSim, createRenderer, createInput, createBot, createBossBrain,
    getArena, listArenas, createLocalTransport, createPressBuffer,
  };
  for (const [name, factory] of Object.entries(factories)) {
    if (typeof factory !== 'function') throw new Error(`missing factory ${name}`);
  }

  const artMode = readArtMode(window);
  let assets = null;
  if (artMode === 'v2') {
    try {
      assets = createBrowserAssets({
        fetch: window.fetch.bind(window),
        warn: (message) => console.warn(message),
      });
      const preloading = assets.preload();
      if (preloading && typeof preloading.then === 'function') {
        preloading.then(undefined, () => {});
      }
    } catch {
      assets = null;
    }
  }

  const renderer = assertImplements('Renderer', createBrowserRenderer({
    window,
    canvas,
    createRenderer,
    assets,
  }));
  const input = assertImplements('InputSource', createBrowserInput({
    window,
    createInput,
  }));
  if (typeof input.setTouchControlsActive === 'function') input.setTouchControlsActive(false);

  let audio = null;
  try {
    audio = createAudio({ contextFactory: createAudioContextFactory(), storage: null });
  } catch {
    audio = null;
  }

  // Create play before createUI: createUI can emit option commands while it is still starting.
  const bridge = createUiBridge();
  const debug = readDebugParam();
  const debugOverlay = document.getElementById('debug-overlay');
  if (debugOverlay) debugOverlay.hidden = !debug;
  const play = createPlay({
    input,
    renderer,
    ui: bridge.ui,
    seedSource: () => (Math.random() * 0x100000000) >>> 0,
    factories,
    now: () => performance.now(),
    overlay: debug ? debugOverlay : null,
    controlsHint: document.getElementById('controls-hint'),
    bomb: readBombParam(),
    audio,
    profileStorage: readStorage(window),
    online: {
      localSeats: readLocalSeats(window),
      createSeed: () => (Math.random() * 0x100000000) >>> 0,
      now: () => performance.now(),
      setTimeout: (...args) => window.setTimeout(...args),
      clearTimeout: (handle) => window.clearTimeout(handle),
      WebSocket: window.WebSocket,
      RTCPeerConnection: window.RTCPeerConnection ?? null,
    },
  });

  if (debug) {
    window.fuseRiotReplay = () => JSON.stringify(play.getReplay());
    window.fuseRiotArt = () => JSON.stringify({
      mode: artMode,
      ...(assets ? assets.status() : {}),
    });
  }

  /** Unlocks audio from a user gesture. Safe to repeat; a rejected promise is ignored. */
  function unlockAudio() {
    if (!audio) return;
    try {
      const pending = audio.unlock();
      if (pending && typeof pending.then === 'function') {
        Promise.resolve(pending).then(undefined, () => {});
      }
    } catch {
      // Audio unlock must never stop the game.
    }
  }

  window.addEventListener('keydown', unlockAudio);
  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('touchend', unlockAudio);

  const gamepadDown = new Set();
  /** Unlocks audio when a gamepad button goes down, since some browsers count that gesture. */
  function checkGamepadUnlock() {
    if (!audio) return;
    let pads = [];
    try {
      const navigatorObject = window.navigator;
      pads = typeof navigatorObject?.getGamepads === 'function'
        ? navigatorObject.getGamepads()
        : [];
    } catch {
      return;
    }
    if (!pads) return;
    let pressed = false;
    for (let padIndex = 0; padIndex < pads.length; padIndex += 1) {
      const pad = pads[padIndex];
      if (!pad) continue;
      const buttons = Array.isArray(pad.buttons) ? pad.buttons : [];
      for (let buttonIndex = 0; buttonIndex < buttons.length; buttonIndex += 1) {
        const button = buttons[buttonIndex];
        const down = Boolean(button && (button.pressed === true
          || (typeof button.value === 'number' && button.value > 0.5)));
        const key = `${padIndex}:${buttonIndex}`;
        if (down) {
          if (!gamepadDown.has(key)) {
            gamepadDown.add(key);
            pressed = true;
          }
        } else {
          gamepadDown.delete(key);
        }
      }
    }
    if (pressed) unlockAudio();
  }

  const ui = assertImplements('UI', createUI({
    root,
    onCommand: (command) => play.handleCommand(command),
    storage: readStorage(window),
  }));
  bridge.attach(ui);

  const touchOverlay = createTouchOverlay({
    document,
    window,
    getLayout: () => (typeof input.getTouchLayout === 'function' ? input.getTouchLayout() : null),
  });

  /**
   * Gates touch controls and updates the overlay for the current match and screen.
   *
   * @param {{render?: boolean}} [options] set render false to only update the input gate
   * @returns {void}
   */
  function syncTouchState({ render = true } = {}) {
    const matchActive = play.getMatch() !== null;
    const screen = ui.getScreen();
    const active = touchControlsActive({ matchActive, screen });
    if (typeof input.setTouchControlsActive === 'function') input.setTouchControlsActive(active);
    if (render) touchOverlay.update({ matchActive, screen });
  }

  /** Keeps the drawing buffer matched to the full-window canvas. */
  function resize() {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    renderer.resize(width, height, dpr);
  }
  resize();
  window.addEventListener('resize', resize);

  // Without a match nobody draws, and the canvas would keep the last picture behind the menus.
  let canvasShown = null;
  function syncCanvas() {
    const shown = play.getMatch() !== null;
    if (shown === canvasShown) return;
    canvasShown = shown;
    canvas.style.visibility = shown ? 'visible' : 'hidden';
  }

  let last = performance.now();
  function frame(now) {
    const dtMs = now - last;
    last = now;
    checkGamepadUnlock();
    try {
      syncTouchState({ render: false });
      play.advance(dtMs);
      syncCanvas();
      syncTouchState();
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
