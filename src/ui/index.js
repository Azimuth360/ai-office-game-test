// FUSE RIOT UI shell. Wires screens, overlays, model, commands and options storage.

import { assertImplements } from '../contracts/interfaces.js';
import { ENUMS } from '../contracts/constants.js';
import { assertValid, createLobbyState, createProfile } from '../contracts/types.js';
import { setClass } from './dom.js';
import { createRouter } from './router.js';
import { createStyles } from './styles.js';
import {
  normalizeOptionValue, normalizeOptions, readOptions, writeOptions,
} from './options-store.js';
import { createTitleScreen } from './screens/title.js';
import { createModeSelectScreen } from './screens/mode-select.js';
import { createPauseScreen } from './screens/pause.js';
import { createOptionsScreen } from './screens/options.js';
import { createLobbyScreen } from './lobby/index.js';
import { createPromptsOverlay } from './lobby/prompts.js';
import { createSetupPanelScreen } from './setup-panel/index.js';
import { createResultsScreen } from './results/index.js';
import { createCampaignScreen } from './campaign/index.js';
import { createOnlineScreen } from './online/index.js';
import { createOnlineOverlay } from './online/overlay.js';
import { createHudScreen } from './hud/index.js';

const MODEL_FIELDS = Object.freeze([
  'lobby', 'startConfig', 'profile', 'campaigns', 'net', 'options', 'devices', 'arenas',
  'comingSoon', 'locked',
]);

const COMMAND_FIELDS = Object.freeze(['config', 'key', 'value', 'lobby', 'relay', 'room']);

/**
 * Expands a partial command into a full UICommand shape. Unused fields are null.
 *
 * @param {object} partial command fields from a screen
 * @returns {object} full command candidate (not yet validated)
 */
function fullCommand(partial) {
  if (!partial || typeof partial !== 'object') throw new TypeError('UI command must be an object');
  const command = { type: partial.type };
  for (const field of COMMAND_FIELDS) {
    command[field] = partial[field] === undefined ? null : partial[field];
  }
  if (command.lobby !== null && typeof command.lobby === 'object' && !Array.isArray(command.lobby)) {
    command.lobby = {
      type: command.lobby.type,
      seat: command.lobby.seat === undefined ? null : command.lobby.seat,
      value: command.lobby.value === undefined ? null : command.lobby.value,
    };
  }
  return command;
}

/**
 * Creates the FUSE RIOT UI shell.
 *
 * @param {{
 *   root: object,
 *   onCommand?: (command: object) => void,
 *   storage?: {getItem?: Function, setItem?: Function}|null,
 * }} args root element, command sink and optional storage
 * @returns {object} the UI interface object
 */
export function createUI({ root, onCommand = null, storage = null } = {}) {
  if (!root || typeof root !== 'object' || !root.ownerDocument) {
    throw new TypeError('createUI needs a root with ownerDocument');
  }
  const doc = root.ownerDocument;
  const loaded = readOptions(storage);
  let savedOptions = { ...loaded.saved };
  let model = {
    lobby: createLobbyState(),
    startConfig: null,
    profile: createProfile(),
    campaigns: [],
    net: null,
    options: loaded.values,
    devices: [],
    arenas: null,
    comingSoon: [],
    locked: [],
  };
  let disposed = false;
  let titleShown = false;

  const style = createStyles(doc);
  root.appendChild(style);
  setClass(root, 'ui-root', true);

  function syncRootClasses() {
    const options = normalizeOptions(model.options);
    setClass(root, 'ui-reduced-motion', options.reducedMotion === 1);
    setClass(root, 'ui-night-mode', options.nightMode === 1);
  }
  syncRootClasses();

  function dispatch(command) {
    const full = fullCommand(command);
    assertValid('UICommand', full);
    if (typeof onCommand === 'function') onCommand(full);
    return full;
  }

  function emit(command) {
    const full = fullCommand(command);
    if (full.type === 'option' && full.key !== null && full.value !== null) {
      const normalized = normalizeOptionValue(full.key, full.value);
      if (normalized !== undefined) full.value = normalized;
    }
    assertValid('UICommand', full);
    if (disposed) return full;
    if (full.type === 'option' && full.key !== null && full.value !== null) {
      const normalized = normalizeOptionValue(full.key, full.value);
      if (normalized !== undefined) {
        full.value = normalized;
        model.options = { ...normalizeOptions(model.options), [full.key]: normalized };
        savedOptions = { ...savedOptions, [full.key]: normalized };
        writeOptions(storage, savedOptions);
        syncRootClasses();
      }
    }
    if (typeof onCommand === 'function') onCommand(full);
    return full;
  }

  /** Emits one option command for each option saved in storage on the first title show. */
  function handleShow(screen) {
    if (screen !== 'title' || titleShown) return;
    titleShown = true;
    for (const key of ENUMS.OptionKey) {
      if (Object.hasOwn(savedOptions, key)) {
        dispatch({ type: 'option', key, value: savedOptions[key] });
      }
    }
  }

  const campaignClearLeaveHandlers = [];
  /**
   * Gives the campaign screen one extra optional hook so leaving its clear view can put
   * the finished match away without emitting a UI command.
   *
   * @param {object} ctx router context
   * @returns {object} campaign screen context
   */
  function campaignScreenContext(ctx) {
    return {
      ...ctx,
      notifyCampaignClearLeave() {
        for (const handler of campaignClearLeaveHandlers.slice()) {
          try {
            handler();
          } catch {
            // A listener fault must not stop the screen.
          }
        }
      },
    };
  }

  const screenFactories = {
    title: createTitleScreen,
    modeSelect: createModeSelectScreen,
    lobby: createLobbyScreen,
    setup: createSetupPanelScreen,
    campaign: (ctx) => createCampaignScreen(campaignScreenContext(ctx)),
    online: createOnlineScreen,
    hud: createHudScreen,
    pause: createPauseScreen,
    results: createResultsScreen,
    options: createOptionsScreen,
  };
  const overlayFactories = [createPromptsOverlay, createOnlineOverlay];

  const router = createRouter({
    root,
    getModel: () => model,
    emit,
    screens: screenFactories,
    overlays: overlayFactories,
    onShow: handleShow,
  });
  router.showScreen('title');

  const ui = {
    showScreen(screen, data) {
      if (disposed) return;
      router.showScreen(screen, data);
    },
    getScreen() {
      return router.getScreen();
    },
    update(state, view) {
      if (disposed) return;
      router.update(state, view);
    },
    handleEvents(events) {
      if (disposed) return;
      router.handleEvents(events);
    },
    handleIntents(intents) {
      if (disposed || intents === null || intents === undefined) return;
      if (typeof intents === 'string') {
        router.onIntent(intents, null);
        return;
      }
      const list = Array.isArray(intents)
        ? intents
        : (typeof intents[Symbol.iterator] === 'function' ? [...intents] : [intents]);
      for (const entry of list) {
        if (typeof entry === 'string') {
          router.onIntent(entry, null);
        } else if (entry && typeof entry === 'object' && typeof entry.intent === 'string') {
          router.onIntent(entry.intent, entry.deviceId === undefined ? null : entry.deviceId);
        }
      }
    },
    setModel(partial) {
      if (disposed || !partial || typeof partial !== 'object') return;
      const next = { ...model };
      for (const field of MODEL_FIELDS) {
        if (Object.hasOwn(partial, field)) next[field] = partial[field];
      }
      model = next;
      syncRootClasses();
      router.refresh();
    },
    onCampaignClearLeave(handler) {
      if (typeof handler === 'function') campaignClearLeaveHandlers.push(handler);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      campaignClearLeaveHandlers.length = 0;
      router.dispose();
      if (style.parentNode === root) root.removeChild(style);
      setClass(root, 'ui-root', false);
      setClass(root, 'ui-reduced-motion', false);
      setClass(root, 'ui-night-mode', false);
    },
  };

  return assertImplements('UI', ui);
}

export default createUI;
