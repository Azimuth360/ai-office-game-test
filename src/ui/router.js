// Screen router, history and the UI context shared with every screen and overlay.
//
// FACTORY CONTRACTS (later cards own the files below and must keep these shapes):
//
// Every screen factory takes `ctx` and returns:
//   {
//     root,                       // an element the router mounts and shows/hides
//     enter(data),                // called when the screen becomes visible; data is showScreen's second arg
//     leave(),                     // called when the screen is hidden
//     onIntent(intent, deviceId), // MenuIntent string, deviceId string or null
//     refresh(model),             // called after setModel and on show
//   }
// The HUD screen additionally returns:
//   update(state, view), handleEvents(events)
//
// Every overlay factory takes `ctx` and returns:
//   { root, refresh(model), update(state, view), handleEvents(events) }
// Overlays are mounted once in the overlay layer for every screen. Stubs stay hidden.
//
// `ctx` is:
//   {
//     el(tag, className?, text?), // creates an element through root.ownerDocument
//     getModel(),                  // current shallow-merged model
//     go(screen, data),            // navigate and remember the previous screen
//     back(),                      // return to the previous screen, or title
//     emit(command),               // fills unused UICommand fields with null, validates, sends
//   }
//
// Mounted screen factories (src/ui/index.js imports these exports):
//   screens/title.js          createTitleScreen
//   screens/mode-select.js    createModeSelectScreen
//   lobby/index.js            createLobbyScreen        (U2 owns)
//   setup-panel/index.js      createSetupPanelScreen   (stub here)
//   campaign/index.js         createCampaignScreen      (U3 owns; stub here)
//   online/index.js           createOnlineScreen        (U4 owns; stub here)
//   hud/index.js              createHudScreen           (HUD; mounts hud/objective.js)
//   screens/pause.js          createPauseScreen
//   results/index.js          createResultsScreen       (U2 owns)
//   screens/options.js        createOptionsScreen
//
// Mounted overlay factories:
//   lobby/prompts.js          createPromptsOverlay      (U2 owns; stub here)
//   online/overlay.js         createOnlineOverlay       (U4 owns; stub here)

import { ENUMS } from '../contracts/constants.js';
import { el, elementFactory } from './dom.js';

/**
 * Creates the router and mounts every screen and overlay under `root`.
 *
 * @param {{
 *   root: object,
 *   getModel: () => object,
 *   emit: (command: object) => object,
 *   screens: Record<string, (ctx: object) => object>,
 *   overlays?: ((ctx: object) => object)[],
 *   onShow?: (screen: string, data: object|undefined) => void,
 * }} options router options
 * @returns {object} router controller
 */
export function createRouter(options) {
  const { root, getModel, emit, screens, overlays = [], onShow = null } = options;
  const doc = root.ownerDocument;
  const makeEl = elementFactory(doc);

  const stage = makeEl('div', 'ui-stage');
  const overlayLayer = makeEl('div', 'ui-overlay-layer');
  root.appendChild(stage);
  root.appendChild(overlayLayer);

  let current = null;
  let currentData;
  /** @type {{screen: string, data: object|undefined}[]} */
  let history = [];
  let disposed = false;

  const instances = {};
  /** @type {object[]} */
  let overlayInstances = [];

  function go(screen, data) {
    if (!ENUMS.Screen.includes(screen)) {
      throw new TypeError(`unknown screen "${String(screen)}"`);
    }
    if (screen !== current) {
      const existing = history.findIndex((entry) => entry.screen === screen);
      if (existing >= 0) history = history.slice(0, existing);
      else history.push({ screen: current, data: currentData });
    }
    showScreen(screen, data);
  }

  function back() {
    const previous = history.pop();
    if (previous) {
      showScreen(previous.screen, previous.data);
      return;
    }
    if (current !== 'title') showScreen('title');
  }

  const ctx = Object.freeze({
    el: (tag, className, text) => makeEl(tag, className ?? '', text ?? ''),
    getModel: () => getModel(),
    go,
    back,
    emit,
  });

  for (const name of ENUMS.Screen) {
    const factory = screens[name];
    if (typeof factory !== 'function') throw new TypeError(`missing screen factory for "${name}"`);
    const screen = factory(ctx);
    if (!screen || !screen.root) throw new TypeError(`screen "${name}" has no root`);
    screen.root.hidden = true;
    stage.appendChild(screen.root);
    instances[name] = screen;
  }

  overlayInstances = overlays.map((factory) => {
    const overlay = factory(ctx);
    if (!overlay || !overlay.root) throw new TypeError('overlay has no root');
    overlayLayer.appendChild(overlay.root);
    return overlay;
  });

  function refreshOverlays() {
    const model = getModel();
    for (const overlay of overlayInstances) {
      if (typeof overlay.refresh === 'function') overlay.refresh(model);
    }
  }

  /**
   * Shows one Screen enum value. Unknown values throw. Showing title clears history.
   *
   * @param {string} screen Screen enum value
   * @param {object} [data] screen-specific enter data
   * @returns {void}
   */
  function showScreen(screen, data) {
    if (!ENUMS.Screen.includes(screen) || !instances[screen]) {
      throw new TypeError(`unknown screen "${String(screen)}"`);
    }
    if (disposed) return;
    const instance = instances[screen];
    if (current === screen) {
      currentData = data;
      if (typeof instance.enter === 'function') instance.enter(data);
      if (typeof instance.refresh === 'function') instance.refresh(getModel());
      refreshOverlays();
      if (typeof onShow === 'function') onShow(screen, data);
      return;
    }
    const previous = current ? instances[current] : null;
    if (previous) {
      if (typeof previous.leave === 'function') previous.leave();
      previous.root.hidden = true;
    }
    current = screen;
    currentData = data;
    if (screen === 'title') history = [];
    instance.root.hidden = false;
    if (typeof instance.enter === 'function') instance.enter(data);
    if (typeof instance.refresh === 'function') instance.refresh(getModel());
    refreshOverlays();
    if (typeof onShow === 'function') onShow(screen, data);
  }

  function dispatchIntent(intent, deviceId) {
    if (disposed) return;
    const instance = current ? instances[current] : null;
    if (instance && typeof instance.onIntent === 'function') {
      instance.onIntent(intent, deviceId ?? null);
    }
  }

  /**
   * Feeds the HUD (even while another screen is up) and every overlay.
   *
   * @param {object} state SimState
   * @param {object} view MatchView
   * @returns {void}
   */
  function update(state, view) {
    if (disposed) return;
    const currentInstance = current ? instances[current] : null;
    const hud = instances.hud;
    if (hud && hud !== currentInstance && typeof hud.update === 'function') hud.update(state, view);
    if (currentInstance && typeof currentInstance.update === 'function') {
      currentInstance.update(state, view);
    }
    for (const overlay of overlayInstances) {
      if (typeof overlay.update === 'function') overlay.update(state, view);
    }
  }

  /**
   * Feeds events to the HUD (even while another screen is up) and every overlay.
   *
   * @param {object[]} events validated contract events
   * @returns {void}
   */
  function handleEvents(events) {
    if (disposed) return;
    const currentInstance = current ? instances[current] : null;
    const hud = instances.hud;
    if (hud && hud !== currentInstance && typeof hud.handleEvents === 'function') {
      hud.handleEvents(events);
    }
    if (currentInstance && typeof currentInstance.handleEvents === 'function') {
      currentInstance.handleEvents(events);
    }
    for (const overlay of overlayInstances) {
      if (typeof overlay.handleEvents === 'function') overlay.handleEvents(events);
    }
  }

  /** Refreshes the visible screen and every overlay after setModel. */
  function refresh() {
    if (disposed) return;
    const currentInstance = current ? instances[current] : null;
    if (currentInstance && typeof currentInstance.refresh === 'function') {
      currentInstance.refresh(getModel());
    }
    refreshOverlays();
  }

  /** Removes the mounted stage and overlay layer. Safe to call twice. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    const currentInstance = current ? instances[current] : null;
    if (currentInstance && typeof currentInstance.leave === 'function') currentInstance.leave();
    if (stage.parentNode === root) root.removeChild(stage);
    if (overlayLayer.parentNode === root) root.removeChild(overlayLayer);
    current = null;
  }

  return {
    showScreen,
    getScreen: () => current,
    go,
    back,
    onIntent: dispatchIntent,
    update,
    handleEvents,
    refresh,
    dispose,
  };
}
