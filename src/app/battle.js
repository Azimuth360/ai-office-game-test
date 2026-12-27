// Couch battle app: menus, lobby, match rounds, pause, results and rematch without DOM globals.
// Browser objects, resize, animation frames and the error box live in src/main.js.
import { BUTTON, MAX_PLAYERS, PLAYER } from '../contracts/constants.js';
import { makeEvent } from '../contracts/events.js';
import { assertImplements } from '../contracts/interfaces.js';
import { createLobbyState } from '../contracts/types.js';
import { createMatch, reduceLobby, canStart, toMatchConfig } from '../modes/index.js';
import { createSim } from '../sim/index.js';
import { createBot, createBossBrain } from '../ai/index.js';
import { getArena, listArenas } from '../arenas/index.js';
import { createLocalTransport, createPressBuffer } from '../net/index.js';
import { createSession } from './session.js';
import { createStepTimer } from './stats.js';
import { updateOverlay } from './overlay.js';

const DEFAULT_SEED = 0x51a7c0de;
const MINI_DEBUG_COUNT = 999999;
export const CONTROLS_HINT_TEXT = 'Space, Enter or gamepad A: join and confirm. '
  + 'In play: move with WASD, arrows or stick, bomb with Space, Enter or A.';

/** A complete PlayerStats loadout for the mini debug option. */
const MINI_LOADOUT = Object.freeze({
  bombs: PLAYER.startBombs,
  fire: 0,
  speed: 0,
  kick: false,
  remote: false,
  megaCore: false,
  mini: MINI_DEBUG_COUNT,
});

/**
 * Normalizes the debug bomb query value into one of the four accepted sizes.
 *
 * @param {*} value raw query value, number or string
 * @returns {'mini'|'1'|'2'|'3'|null} accepted debug size, or null
 */
export function normalizeDebugBomb(value) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value);
  if (text === 'mini' || text === '1' || text === '2' || text === '3') return text;
  return null;
}

/**
 * TEMPORARY until J3: there is no shrinking ring yet, so a round could run forever.
 * Turning sudden death off makes the clock end the round as a draw. Chaos is pinned to 0 too,
 * because mutators do not exist yet.
 *
 * @param {object} config a valid MatchConfig
 * @returns {object} a fresh MatchConfig with the temporary battle rules
 */
export function withTemporaryRules(config) {
  return {
    ...config,
    rules: {
      ...config.rules,
      suddenDeath: false,
      chaos: 0,
      mutators: Array.isArray(config.rules.mutators) ? [...config.rules.mutators] : [],
    },
  };
}

/**
 * Applies the ?bomb debug option through the match config only, never by editing sim state.
 * Tiers 1-3 use rules.startTier. Mini gives every active slot a complete PlayerStats loadout
 * with a high mini count.
 *
 * @param {object} config a valid MatchConfig
 * @param {*} bomb raw debug value
 * @returns {object} a fresh MatchConfig
 */
export function withDebugBomb(config, bomb) {
  const value = normalizeDebugBomb(bomb);
  if (value === null) return config;
  if (value === 'mini') {
    return {
      ...config,
      slots: config.slots.map((slot) => {
        const copy = { ...slot, loadout: slot.loadout ? { ...slot.loadout } : null };
        if (copy.kind !== 'off') copy.loadout = { ...MINI_LOADOUT };
        return copy;
      }),
    };
  }
  return {
    ...config,
    rules: { ...config.rules, startTier: Number(value) },
  };
}

/**
 * Copies a MatchConfig and applies the temporary battle rules and optional debug setup.
 *
 * @param {object} rawConfig a valid MatchConfig
 * @param {*} bomb raw debug value
 * @returns {object} a fresh prepared MatchConfig
 */
function prepareMatchConfig(rawConfig, bomb) {
  const base = {
    ...rawConfig,
    slots: rawConfig.slots.map((slot) => ({
      ...slot,
      loadout: slot.loadout ? { ...slot.loadout } : null,
    })),
    rules: {
      ...rawConfig.rules,
      mutators: Array.isArray(rawConfig.rules.mutators) ? [...rawConfig.rules.mutators] : [],
    },
  };
  return withDebugBomb(withTemporaryRules(base), bomb);
}

/**
 * Builds the input_consumed events that clear every buffered button for every human seat.
 * They are only handed to pressBuffer.consume, so no reset is needed on resume.
 *
 * @param {number} tick current tick for the event envelope
 * @returns {object[]} one input_consumed event per seat and button
 */
export function pauseReleaseEvents(tick) {
  const safeTick = Number.isInteger(tick) && tick >= 0 ? tick : 0;
  const events = [];
  const buttons = Object.values(BUTTON);
  for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
    for (const button of buttons) {
      events.push(makeEvent('input_consumed', safeTick, { playerId: seat, button }));
    }
  }
  return events;
}

/**
 * Creates the couch battle app. Every frame calls `advance` once.
 *
 * @param {{
 *   input: import('../contracts/interfaces.js').InputSource,
 *   renderer: import('../contracts/interfaces.js').Renderer,
 *   ui: import('../contracts/interfaces.js').UI,
 *   seedSource?: () => number,
 *   factories?: Record<string, Function>,
 *   now?: () => number,
 *   overlay?: {textContent: string}|null,
 *   controlsHint?: {hidden?: boolean, textContent?: string}|null,
 *   getTimeScale?: () => number,
 *   lobby?: object,
 *   bomb?: string|number|null,
 * }} options injected devices and factories
 * @returns {{
 *   advance: (dtMs: number) => object|null,
 *   handleCommand: (command: object) => void,
 *   dispose: () => void,
 *   getMatch: () => object|null,
 *   getSession: () => object|null,
 *   getLobby: () => object,
 *   getConfig: () => object|null,
 *   getSeed: () => number,
 * }} battle app controller
 */
export function createBattle(options = {}) {
  const {
    input,
    renderer,
    ui,
    seedSource = null,
    factories: supplied = {},
    now = () => 0,
    overlay = null,
    controlsHint = null,
    getTimeScale = null,
    lobby: initialLobby = null,
    bomb = null,
  } = options;

  assertImplements('InputSource', input);
  assertImplements('Renderer', renderer);
  assertImplements('UI', ui);

  const factories = {
    createMatch: supplied.createMatch ?? createMatch,
    createSim: supplied.createSim ?? createSim,
    createBot: supplied.createBot ?? createBot,
    createBossBrain: supplied.createBossBrain ?? createBossBrain,
    getArena: supplied.getArena ?? getArena,
    listArenas: supplied.listArenas ?? listArenas,
    createLocalTransport: supplied.createLocalTransport ?? createLocalTransport,
    createPressBuffer: supplied.createPressBuffer ?? createPressBuffer,
  };
  for (const [name, factory] of Object.entries(factories)) {
    if (typeof factory !== 'function') throw new TypeError(`missing factory ${name}`);
  }

  const stepNow = typeof now === 'function' ? now : () => 0;
  const timeScale = typeof getTimeScale === 'function' ? getTimeScale : () => renderer.getTimeScale();
  const debugBomb = normalizeDebugBomb(bomb);

  let fallbackSeed = DEFAULT_SEED;
  /** @returns {number} a uint32 seed from the injected source */
  function nextSeed() {
    const raw = typeof seedSource === 'function'
      ? seedSource()
      : (fallbackSeed = (fallbackSeed + 0x9e3779b1) >>> 0);
    const value = Number(raw);
    return Number.isFinite(value) ? value >>> 0 : 0;
  }

  let lobby = initialLobby ?? createLobbyState();
  let currentSeed = nextSeed();
  let match = null;
  let session = null;
  let transport = null;
  let pressBuffer = null;
  let timer = null;
  let activeConfig = null;
  let lastFrame = null;
  let loadedArena = null;
  let matchEnded = false;
  let disposed = false;
  /** @type {string[]|null} device list sent to the UI most recently */
  let sentDevices = null;
  /** @type {boolean|null} controls hint visibility written most recently */
  let sentHintVisible = null;

  /**
   * Shows the controls hint on the title screen only and writes the element when that changes.
   *
   * @param {string} screen current screen id
   * @returns {void}
   */
  function syncControlsHint(screen) {
    if (!controlsHint) return;
    const visible = screen === 'title';
    if (visible === sentHintVisible) return;
    sentHintVisible = visible;
    controlsHint.hidden = !visible;
    controlsHint.textContent = CONTROLS_HINT_TEXT;
  }

  /**
   * Compares two device lists element by element.
   *
   * @param {string[]} left first list
   * @param {string[]|null} right second list
   * @returns {boolean} true when both lists contain the same ids in the same order
   */
  function sameDevices(left, right) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) return false;
    }
    return true;
  }

  /**
   * Pushes the current lobby, start config, devices and arena list to the UI.
   *
   * @param {number} [seedValue] seed for the start config
   * @param {string[]} [devices] current device list, read from input when omitted
   * @returns {void}
   */
  function refreshLobbyModel(seedValue = currentSeed, devices = input.listDevices()) {
    const startConfig = canStart(lobby) ? toMatchConfig(lobby, seedValue) : null;
    sentDevices = devices;
    ui.setModel({
      lobby,
      startConfig,
      devices,
      arenas: factories.listArenas(),
    });
  }

  /** Disposes the active match and transport and clears per-match state. */
  function disposeCurrentMatch() {
    if (match && typeof match.dispose === 'function') match.dispose();
    if (transport && typeof transport.dispose === 'function') transport.dispose();
    match = null;
    session = null;
    transport = null;
    pressBuffer = null;
    timer = null;
  }

  /**
   * Starts a fresh match: new match, transport, press buffer and session, after disposing the old ones.
   *
   * @param {object} rawConfig valid MatchConfig from the lobby or a restart
   * @returns {void}
   */
  function beginMatch(rawConfig) {
    disposeCurrentMatch();
    const config = prepareMatchConfig(rawConfig, debugBomb);
    activeConfig = config;
    currentSeed = config.seed;

    for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
      const lobbySeat = lobby.seats[seat];
      const deviceId = lobbySeat && lobbySeat.kind === 'human' ? lobbySeat.deviceId : null;
      input.assign(seat, deviceId);
    }
    input.sample(); // one ignored sample: presses made in the menus must not reach the game

    const nextMatch = factories.createMatch(config, {
      createSim: factories.createSim,
      createBot: factories.createBot,
      createBossBrain: factories.createBossBrain,
      getArena: factories.getArena,
    });
    const nextTransport = factories.createLocalTransport();
    const nextPressBuffer = factories.createPressBuffer();
    const nextTimer = createStepTimer(stepNow);
    const timedMatch = {
      update: (humanInputs) => nextTimer.measure(() => nextMatch.update(humanInputs)),
      snapshot: () => nextMatch.snapshot(),
    };
    const nextSession = createSession({
      match: timedMatch,
      input,
      transport: nextTransport,
      pressBuffer: nextPressBuffer,
      getTimeScale: timeScale,
    });

    match = nextMatch;
    transport = nextTransport;
    pressBuffer = nextPressBuffer;
    timer = nextTimer;
    session = nextSession;
    matchEnded = false;
    lastFrame = null;

    const arena = match.getArena();
    renderer.loadArena(arena);
    loadedArena = arena;
  }

  /**
   * Handles one validated UICommand emitted by the UI.
   *
   * @param {object} command a UICommand
   * @returns {void}
   */
  function handleCommand(command) {
    if (disposed || !command || typeof command !== 'object') return;
    if (command.type === 'lobby') {
      if (command.lobby && typeof command.lobby === 'object') {
        lobby = reduceLobby(lobby, command.lobby);
        refreshLobbyModel();
      }
      return;
    }
    if (command.type === 'start') {
      if (command.config && typeof command.config === 'object') beginMatch(command.config);
      return;
    }
    if (command.type === 'resume') {
      if (match && !matchEnded) {
        input.sample(); // one ignored sample: presses from the pause menu must not reach the game
        if (pressBuffer) {
          let tick = 0;
          try {
            const snap = match.snapshot();
            if (snap && Number.isInteger(snap.tick)) tick = snap.tick;
          } catch {
            tick = 0;
          }
          pressBuffer.consume(pauseReleaseEvents(tick));
        }
      }
      return;
    }
    if (command.type === 'restart') {
      if (activeConfig) {
        const newSeed = nextSeed();
        beginMatch(prepareMatchConfig({ ...activeConfig, seed: newSeed }, debugBomb));
      } else if (command.config && typeof command.config === 'object') {
        beginMatch(command.config);
      }
      return;
    }
    if (command.type === 'quit') {
      if (match) {
        disposeCurrentMatch();
        activeConfig = null;
        matchEnded = false;
        lastFrame = null;
        loadedArena = null;
        currentSeed = nextSeed();
        refreshLobbyModel();
      }
      return;
    }
    // Option and online commands are owned by the UI and its stores.
  }

  /**
   * Runs one frame: drains both input queues once, feeds the UI, and advances or freezes the match.
   *
   * @param {number} dtMs elapsed frame time in milliseconds
   * @returns {object|null} the frame sent to the renderer, or null with no active match
   */
  function advance(dtMs) {
    if (disposed) return null;
    input.pollMenu();
    const deviceIntents = input.pollDevices();
    if (Array.isArray(deviceIntents) && deviceIntents.length > 0) ui.handleIntents(deviceIntents);

    const screen = ui.getScreen();
    syncControlsHint(screen);
    const devices = input.listDevices();
    if (!sameDevices(devices, sentDevices)) refreshLobbyModel(currentSeed, devices);

    if (!match) return null;
    if (matchEnded || screen !== 'hud') {
      if (lastFrame) {
        renderer.render({ ...lastFrame, events: [] });
        if (overlay) {
          updateOverlay(overlay, {
            tick: lastFrame.curr.tick,
            medianStepMs: timer ? timer.medianMs() : 0,
            drawCalls: renderer.getStats().drawCalls,
          });
        }
      }
      return lastFrame;
    }

    const frame = session.advance(dtMs);
    lastFrame = frame;

    const arena = match.getArena();
    if (arena !== loadedArena) {
      renderer.loadArena(arena);
      loadedArena = arena;
    }
    renderer.render(frame);

    const view = match.getView();
    ui.handleEvents(frame.events);
    ui.update(frame.curr, view);
    if (overlay) {
      updateOverlay(overlay, {
        tick: frame.curr.tick,
        medianStepMs: timer ? timer.medianMs() : 0,
        drawCalls: renderer.getStats().drawCalls,
      });
    }

    if (!matchEnded) {
      const result = match.getResult();
      if (result) {
        matchEnded = true;
        ui.showScreen('results', { result: match.getResult(), view: match.getView() });
      }
    }
    return frame;
  }

  refreshLobbyModel(currentSeed);
  syncControlsHint(ui.getScreen());

  return {
    advance,
    handleCommand,
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeCurrentMatch();
      activeConfig = null;
      lastFrame = null;
      loadedArena = null;
      matchEnded = false;
      if (typeof ui.dispose === 'function') ui.dispose();
      if (typeof input.dispose === 'function') input.dispose();
      if (typeof renderer.dispose === 'function') renderer.dispose();
    },
    getMatch: () => match,
    getSession: () => session,
    getLobby: () => lobby,
    getConfig: () => activeConfig,
    getSeed: () => currentSeed,
  };
}

export default createBattle;
