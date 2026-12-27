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
import { createStepTimer, createWorstFrameTracker } from './stats.js';
import { updateOverlay } from './overlay.js';
import { createSound } from './sound.js';
import { createRecorder } from './replay.js';
import { campaignRegistry } from '../campaigns/index.js';
import {
  comingSoonStages, createProfileStore, isComingSoonStage, lockedKeys, prepareCampaignStart,
} from './campaign.js';

const DEFAULT_SEED = 0x51a7c0de;
const MINI_DEBUG_COUNT = 999999;
export const CONTROLS_HINT_TEXT = 'Space, Enter or gamepad A: join and confirm. '
  + 'In play: move with WASD, arrows or stick, bomb with Space, Enter or A.';

/** Menu intents that play a cue, mapped to the cue name. Pause has no cue. */
const INTENT_CUES = Object.freeze({
  up: 'move', down: 'move', left: 'move', right: 'move', confirm: 'confirm', back: 'back',
});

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
 * Copies a MatchConfig and applies the optional debug setup.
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
  return withDebugBomb(base, bomb);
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
 *   audio?: import('../contracts/interfaces.js').AudioSystem|null,
 *   profileStorage?: {getItem: Function, setItem: Function}|null,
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
    audio = null,
    profileStorage = null,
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
  const sound = createSound(audio);
  const profileStore = createProfileStore(profileStorage, { campaigns: campaignRegistry });

  /**
   * Returns the reward keys locked right now, or [] when no profile storage was injected
   * (an ephemeral harness without a saved profile keeps every arena and preset open).
   *
   * @returns {string[]} locked reward keys for the current profile
   */
  function currentLocked() {
    if (!profileStorage) return [];
    return lockedKeys(campaignRegistry, profileStore.getProfile());
  }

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
  let recorder = null;
  let frameTracker = createWorstFrameTracker(300);
  let activeConfig = null;
  let lastFrame = null;
  let loadedArena = null;
  let matchEnded = false;
  let finalResult = null;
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
   * Replaces a locked Battle choice with an open one: a locked arena becomes the first open
   * arena of listArenas() and a locked preset becomes 'none'. Campaign lobbies are left alone.
   *
   * @param {object} state current LobbyState
   * @returns {object} the next LobbyState, or the same object when nothing changed
   */
  function normalizeLockedLobby(state) {
    if (!state || state.mode !== 'battle') return state;
    const locked = new Set(currentLocked());
    let next = state;
    if (locked.has(`arena:${next.arenaId}`)) {
      const firstOpen = factories.listArenas().find((id) => !locked.has(`arena:${id}`));
      if (typeof firstOpen === 'string' && firstOpen !== next.arenaId) {
        next = reduceLobby(next, { type: 'setArena', seat: null, value: firstOpen });
      }
    }
    const preset = next.rules && typeof next.rules.preset === 'string'
      ? next.rules.preset
      : 'none';
    if (locked.has(`preset:${preset}`)) {
      next = reduceLobby(next, { type: 'setPreset', seat: null, value: 'none' });
    }
    return next;
  }

  /**
   * Pushes the current lobby, start config, devices, arena list and locked rewards to the UI.
   *
   * @param {number} [seedValue] seed for the start config
   * @param {string[]} [devices] current device list, read from input when omitted
   * @param {object} [extra] additional model fields sent in the same update
   * @returns {void}
   */
  function refreshLobbyModel(
    seedValue = currentSeed,
    devices = input.listDevices(),
    extra = null,
  ) {
    const startConfig = canStart(lobby) ? toMatchConfig(lobby, seedValue) : null;
    sentDevices = devices;
    const model = {
      lobby,
      startConfig,
      devices,
      arenas: factories.listArenas(),
      locked: currentLocked(),
    };
    if (extra && typeof extra === 'object') Object.assign(model, extra);
    ui.setModel(model);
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
    const nextRecorder = createRecorder(config);
    const timedMatch = {
      update: (humanInputs) => {
        nextRecorder.record(humanInputs);
        return nextTimer.measure(() => nextMatch.update(humanInputs));
      },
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
    recorder = nextRecorder;
    frameTracker = createWorstFrameTracker(300);
    session = nextSession;
    matchEnded = false;
    finalResult = null;
    lastFrame = null;

    const arena = match.getArena();
    sound.setArena(arena.id);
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
        lobby = normalizeLockedLobby(lobby);
        refreshLobbyModel();
      }
      return;
    }
    if (command.type === 'start') {
      if (command.config && typeof command.config === 'object') {
        const raw = command.config;
        if (raw.mode === 'campaign') {
          if (isComingSoonStage(campaignRegistry, raw.campaignId, raw.stage)) return;
          const previous = profileStore.previousCleared(raw.campaignId, raw.stage);
          beginMatch(prepareCampaignStart(raw, { campaigns: campaignRegistry, previous }));
        } else {
          beginMatch(raw);
        }
      }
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
      putAwayFinishedMatch();
      return;
    }
    if (command.type === 'option') {
      const { key, value } = command;
      if (key === 'musicVolume') sound.setVolume('music', value);
      else if (key === 'sfxVolume') sound.setVolume('sfx', value);
      else if (key === 'muted') sound.setMuted(value === 1);
      else if (key === 'nightMode') sound.setNightMode(value === 1);
      else if (key === 'reducedMotion') renderer.setReducedMotion(value === 1);
      return;
    }
    // Online commands are owned by the UI and its stores.
  }

  /** Disposes the active match and resets the per-match state the same way Quit does. */
  function putAwayFinishedMatch() {
    if (!match) return;
    if (recorder) recorder.finish(match);
    disposeCurrentMatch();
    activeConfig = null;
    matchEnded = false;
    finalResult = null;
    lastFrame = null;
    loadedArena = null;
    currentSeed = nextSeed();
    refreshLobbyModel();
  }

  /**
   * Plays at most one menu cue for this frame's device intents. A lobby join plays 'join'
   * instead of 'confirm' when a seat became human.
   *
   * @param {string} screenBefore screen shown before the intents were handled
   * @param {object[]} entries device intents from pollDevices
   * @param {boolean[]} humansBefore human state of every lobby seat before handling
   * @returns {void}
   */
  function playIntentCues(screenBefore, entries, humansBefore) {
    if (screenBefore === 'hud' || !Array.isArray(entries) || entries.length === 0) return;
    let cue = null;
    for (const entry of entries) {
      const intent = typeof entry === 'string'
        ? entry
        : (entry && typeof entry === 'object' ? entry.intent : null);
      const mapped = INTENT_CUES[intent];
      if (mapped) {
        cue = mapped;
        break;
      }
    }
    if (cue === null) return;
    if (cue === 'confirm' && screenBefore === 'lobby') {
      const turnedHuman = lobby.seats.some((seat, index) =>
        seat && seat.kind === 'human' && !humansBefore[index]);
      if (turnedHuman) cue = 'join';
    }
    sound.playCue(cue);
  }

  /**
   * Music for a finished match from its winner fields: victory for a human winner, menu for
   * a draw or all-bot match, otherwise defeat.
   *
   * @param {object|null} view current MatchView
   * @returns {'victory'|'defeat'|'menu'} music state
   */
  function winnerOutcomeMusic(view) {
    const winnerId = view && view.matchWinnerId !== undefined ? view.matchWinnerId : null;
    const winnerTeam = view && view.matchWinnerTeam !== undefined ? view.matchWinnerTeam : null;
    if (winnerId === null && winnerTeam === null) return 'menu';
    let humans = [];
    let statePlayers = null;
    try {
      const state = match ? match.getState() : null;
      if (state && Array.isArray(state.players)) statePlayers = state.players;
    } catch {
      statePlayers = null;
    }
    if (statePlayers && statePlayers.length > 0) {
      humans = statePlayers.filter((player) =>
        player && player.active !== false && player.kind === 'human');
    } else if (activeConfig && Array.isArray(activeConfig.slots)) {
      for (let seat = 0; seat < MAX_PLAYERS && seat < activeConfig.slots.length; seat += 1) {
        const slot = activeConfig.slots[seat];
        if (slot && slot.kind === 'human') humans.push({ id: seat, team: slot.team });
      }
    }
    if (humans.length === 0) return 'menu';
    if (winnerTeam !== null) {
      return humans.some((player) => player.team === winnerTeam) ? 'victory' : 'defeat';
    }
    if (winnerId !== null) {
      return humans.some((player) => player.id === winnerId) ? 'victory' : 'defeat';
    }
    return 'menu';
  }

  /**
   * Music for a finished match. Campaigns play victory when the stage was cleared and
   * defeat otherwise; Battle keeps the winner-based outcome.
   *
   * @param {object|null} view current MatchView
   * @param {object|null} [result] final MatchResult
   * @returns {'victory'|'defeat'|'menu'} music state
   */
  function outcomeMusic(view, result = null) {
    const mode = view && typeof view.mode === 'string'
      ? view.mode
      : (activeConfig ? activeConfig.mode : null);
    if (mode === 'campaign' && result && typeof result === 'object') {
      if (result.cleared === true) return 'victory';
      const legacy = winnerOutcomeMusic(view);
      if (legacy === 'victory' && view && view.teamMode === 'ffa') return 'victory';
      return 'defeat';
    }
    return winnerOutcomeMusic(view);
  }

  /**
   * Computes the MusicState that fits the current match and screen state.
   *
   * @returns {string} a MusicState
   */
  function desiredMusic() {
    if (!match) return 'menu';
    let view = null;
    try {
      view = match.getView();
    } catch {
      view = null;
    }
    if (!view) return 'menu';
    const phase = view.phase;
    if (matchEnded || phase === 'matchEnd') return outcomeMusic(view, finalResult);
    const mode = view.mode ?? (activeConfig ? activeConfig.mode : null);
    const objectiveKind = view.objective && typeof view.objective === 'object'
      ? view.objective.kind
      : null;
    if (mode === 'campaign' && objectiveKind === 'boss') return 'boss';
    if (phase === 'suddenDeath') return 'suddenDeath';
    if (phase === 'intro' || phase === 'countdown' || phase === 'playing' || phase === 'roundEnd') {
      return 'battle';
    }
    return 'menu';
  }

  /** Forwards the desired music state; createSound calls setMusic only when it changes. */
  function syncMusic() {
    sound.setMusic(desiredMusic());
  }

  /**
   * Runs one frame: drains both input queues once, feeds the UI, and advances or freezes the match.
   *
   * @param {number} dtMs elapsed frame time in milliseconds
   * @returns {object|null} the frame sent to the renderer, or null with no active match
   */
  function advance(dtMs) {
    if (disposed) return null;
    sound.update();
    input.pollMenu();
    const deviceIntents = input.pollDevices();
    const screenBefore = ui.getScreen();
    const humansBefore = lobby.seats.map((seat) => Boolean(seat && seat.kind === 'human'));
    if (Array.isArray(deviceIntents) && deviceIntents.length > 0) ui.handleIntents(deviceIntents);
    playIntentCues(screenBefore, deviceIntents, humansBefore);

    const screen = ui.getScreen();
    if (match && matchEnded && screen !== 'campaign' && screen !== 'results' && screen !== 'hud') {
      putAwayFinishedMatch();
    }
    syncControlsHint(screen);
    const devices = input.listDevices();
    if (!sameDevices(devices, sentDevices)) refreshLobbyModel(currentSeed, devices);

    if (!match) {
      syncMusic();
      return null;
    }
    frameTracker.add(dtMs);
    if (matchEnded || screen !== 'hud') {
      if (lastFrame) {
        renderer.render({ ...lastFrame, events: [] });
        if (overlay) {
          updateOverlay(overlay, {
            tick: lastFrame.curr.tick,
            medianStepMs: timer ? timer.medianMs() : 0,
            worstFrameMs: frameTracker.worstMs(),
            drawCalls: renderer.getStats().drawCalls,
          });
        }
      }
      syncMusic();
      return lastFrame;
    }

    const frame = session.advance(dtMs);
    lastFrame = frame;
    sound.handleEvents(frame.events, frame.curr);

    const arena = match.getArena();
    if (arena !== loadedArena) {
      sound.setArena(arena.id);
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
        worstFrameMs: frameTracker.worstMs(),
        drawCalls: renderer.getStats().drawCalls,
      });
    }

    if (!matchEnded) {
      const result = match.getResult();
      if (result) {
        matchEnded = true;
        finalResult = result;
        if (recorder) recorder.finish(match);
        const view = match.getView();
        const slots = activeConfig && Array.isArray(activeConfig.slots) ? activeConfig.slots : [];
        const outcome = profileStore.finishMatch(result, slots, { debug: Boolean(debugBomb) });
        if (!debugBomb) {
          lobby = normalizeLockedLobby(lobby);
          refreshLobbyModel(currentSeed, input.listDevices(), { profile: outcome.profile });
        }
        if (result.mode === 'campaign') {
          ui.showScreen('campaign', {
            result,
            stars: outcome.stars,
            unlocked: outcome.unlocked,
          });
        } else {
          ui.showScreen('results', { result, view });
        }
      }
    }
    syncMusic();
    return frame;
  }

  lobby = normalizeLockedLobby(lobby);
  refreshLobbyModel(currentSeed);
  ui.setModel({ profile: profileStore.getProfile(), campaigns: campaignRegistry });
  ui.setModel({ comingSoon: comingSoonStages(campaignRegistry) });
  if (typeof ui.onCampaignClearLeave === 'function') {
    ui.onCampaignClearLeave(() => {
      if (disposed) return;
      if (match && matchEnded) putAwayFinishedMatch();
    });
  }
  syncControlsHint(ui.getScreen());

  return {
    advance,
    handleCommand,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (recorder && match) recorder.finish(match);
      disposeCurrentMatch();
      activeConfig = null;
      lastFrame = null;
      loadedArena = null;
      matchEnded = false;
      finalResult = null;
      sound.dispose();
      if (typeof ui.dispose === 'function') ui.dispose();
      if (typeof input.dispose === 'function') input.dispose();
      if (typeof renderer.dispose === 'function') renderer.dispose();
    },
    getMatch: () => match,
    getSession: () => session,
    getLobby: () => lobby,
    getConfig: () => activeConfig,
    getSeed: () => currentSeed,
    getReplay: () => (recorder ? recorder.get(match) : null),
  };
}

export default createBattle;
