// Connects the couch battle app and the online session app behind one menu.
// No DOM, clock or other global lives here: every device and factory is injected.
import { createBattle } from './battle.js';
import { createOnline } from './online.js';
import { createSound } from './sound.js';

/** Menu intents that play a cue, mapped to the cue name. */
const INTENT_CUES = Object.freeze({
  up: 'move', down: 'move', left: 'move', right: 'move', confirm: 'confirm', back: 'back',
});

/**
 * Builds a command that battle treats as a 'lobby' command while reduceLobby ignores it.
 * setStage -1 is invalid, so the lobby state stays exactly the same.
 *
 * @returns {object} an ignored lobby command
 */
function restoreLobbyCommand() {
  return { type: 'lobby', lobby: { type: 'setStage', seat: null, value: -1 } };
}

/**
 * True for a lobby command that would put the room into campaign mode.
 *
 * @param {object} command a UICommand
 * @returns {boolean} true when the command must go to nobody while a room is open
 */
function isBlockedRoomLobbyCommand(command) {
  if (!command || command.type !== 'lobby') return false;
  const lobby = command.lobby;
  if (!lobby || typeof lobby !== 'object') return false;
  if (lobby.type === 'setCampaign' || lobby.type === 'setStage') return true;
  return lobby.type === 'setMode' && lobby.value === 'campaign';
}

/**
 * Wraps an InputSource so every method reaches the real source with its own `this`.
 * pollDevices gets the real result and then reports it to the supplied observer.
 *
 * @param {object} realInput the real InputSource
 * @param {(entries: object[]) => void} onPollDevices observer for pollDevices results
 * @returns {object} a forwarding InputSource
 */
function wrapInput(realInput, onPollDevices) {
  const bound = new Map();
  const pollDevices = function pollDevices() {
    const result = realInput.pollDevices();
    onPollDevices(result);
    return result;
  };
  return new Proxy(realInput, {
    get(target, property) {
      if (property === 'pollDevices') return pollDevices;
      if (!bound.has(property)) {
        const value = target[property];
        bound.set(property, typeof value === 'function' ? value.bind(target) : value);
      }
      return bound.get(property);
    },
    set(target, property, value) {
      target[property] = value;
      return true;
    },
  });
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
 * Creates the controller that owns one couch game and one online game on the same
 * input, renderer, UI and audio, and lets exactly one of them run.
 *
 * @param {object} [options] everything createBattle takes, plus online and the two factories
 * @param {object} [options.online] online session options: createSeed, now, timers, WebSocket, RTCPeerConnection
 * @param {Function} [options.createBattle] battle factory, defaults to createBattle
 * @param {Function} [options.createOnline] online factory, defaults to createOnline
 * @returns {{
 *   handleCommand: (command: object) => boolean,
 *   advance: (dtMs: number) => object|null,
 *   getMatch: () => object|null,
 *   getReplay: () => object|null,
 *   isOnline: () => boolean,
 *   dispose: () => void,
 * }} play controller
 */
export function createPlay(options = {}) {
  const {
    online: onlineOptions = {},
    createBattle: battleFactory = createBattle,
    createOnline: onlineFactory = createOnline,
    ...battleOptions
  } = options;
  const { input, renderer, ui, audio = null, controlsHint = null } = battleOptions;
  const onlineSound = createSound(audio);
  let disposed = false;
  let frameSerial = 0;
  let lastCueFrame = -1;
  let inOnlineFrame = false;
  let deferredLeave = false;
  let endedRoomShown = false;

  /**
   * Plays at most one menu cue for the online game's device intents of this frame.
   * Nothing plays while the HUD is open.
   *
   * @param {object[]} entries device intents from pollDevices
   * @returns {void}
   */
  function playOnlineCues(entries) {
    if (disposed || !Array.isArray(entries) || entries.length === 0) return;
    if (lastCueFrame === frameSerial) return;
    let screen = 'hud';
    try {
      if (ui && typeof ui.getScreen === 'function') screen = ui.getScreen();
    } catch {
      screen = 'hud';
    }
    if (screen === 'hud') return;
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
    if (cue === null || !onlineSound || typeof onlineSound.playCue !== 'function') return;
    lastCueFrame = frameSerial;
    try {
      onlineSound.playCue(cue);
    } catch {
      // A broken cue must never stop the frame.
    }
  }

  const onlineInput = wrapInput(input, playOnlineCues);
  const online = onlineFactory({
    ...onlineOptions,
    input: onlineInput,
    renderer,
    ui,
    sound: onlineSound,
    factories: onlineOptions.factories ?? battleOptions.factories,
  });
  const battleInput = wrapInput(input, (entries) => {
    if (online && typeof online.observeIntents === 'function') online.observeIntents(entries);
  });
  const battle = battleFactory({ ...battleOptions, input: battleInput, audio });

  let lastActive = false;
  /** @type {string[]|null} device list most recently sent while a room was open */
  let sentOnlineDevices = null;

  /** @returns {boolean} true while an online room is open */
  function isOnlineActive() {
    if (disposed || !online || typeof online.isActive !== 'function') return false;
    return online.isActive() === true;
  }

  /** @returns {string[]} current local devices, tolerating a broken source */
  function readDevices() {
    if (!input || typeof input.listDevices !== 'function') return [];
    try {
      const list = input.listDevices();
      return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
    } catch {
      return [];
    }
  }

  /**
   * Sends the device list to the UI while a room is open, once on entering and whenever it changes.
   *
   * @param {boolean} [force] send even when the list equals the last one sent
   * @returns {void}
   */
  function syncOnlineDevices(force = false) {
    if (!isOnlineActive()) {
      sentOnlineDevices = null;
      return;
    }
    const devices = readDevices();
    if (!force && sentOnlineDevices !== null && sameDevices(devices, sentOnlineDevices)) return;
    sentOnlineDevices = devices.slice();
    if (ui && typeof ui.setModel === 'function') {
      try {
        ui.setModel({ devices: devices.slice() });
      } catch {
        // A broken UI model update must not stop the frame.
      }
    }
  }

  /**
   * Makes the audio play menu music directly, so a sound controller with a stale
   * last-music state cannot leave battle music playing in a menu or lobby.
   *
   * @returns {void}
   */
  function startMenuMusic() {
    if (!audio || typeof audio.setMusic !== 'function') return;
    try {
      audio.setMusic('menu');
    } catch {
      // Audio errors never stop the game.
    }
  }

  /**
   * Hides the controls hint while online and otherwise keeps it on the title only.
   *
   * @returns {void}
   */
  function syncControlsHint() {
    if (!controlsHint) return;
    let screen = 'title';
    try {
      if (ui && typeof ui.getScreen === 'function') screen = ui.getScreen();
    } catch {
      screen = 'title';
    }
    const visible = !isOnlineActive() && screen === 'title';
    if (Boolean(controlsHint.hidden) === !visible) return;
    controlsHint.hidden = !visible;
  }

  /**
   * Leaves a room that has ended (wrong code, relay or host gone) once the player walks away from the
   * Online screen that told about it. "Try again" and Back only change screens, and without this the
   * dead room would keep every frame, so the next couch match would never run.
   *
   * @returns {void}
   */
  function leaveEndedRoom() {
    const status = isOnlineActive() && typeof online.getStatus === 'function'
      ? online.getStatus() : null;
    if (!status || (status.phase !== 'closed' && status.phase !== 'desync')) {
      endedRoomShown = false;
      return;
    }
    if (ui.getScreen() === 'online') {
      endedRoomShown = true;
      return;
    }
    if (!endedRoomShown) return;
    endedRoomShown = false;
    online.handleCommand({ type: 'online', relay: null, room: null });
    updateActivity();
  }

  /**
   * Keeps online-only UI facts in sync: no ended room behind other screens, no campaign screen,
   * current devices, hidden hint.
   *
   * @returns {void}
   */
  function syncRoomState() {
    leaveEndedRoom();
    if (isOnlineActive()) {
      let screen = null;
      try {
        if (ui && typeof ui.getScreen === 'function') screen = ui.getScreen();
      } catch {
        screen = null;
      }
      if (screen === 'campaign' && ui && typeof ui.showScreen === 'function') {
        try {
          ui.showScreen('lobby');
        } catch {
          // A broken screen switch must not stop the room.
        }
      }
      syncOnlineDevices();
    } else {
      sentOnlineDevices = null;
    }
    syncControlsHint();
  }

  /**
   * Puts the couch match away when a room opens, so it keeps no old match or picture.
   *
   * @returns {void}
   */
  function enterRoom() {
    deferredLeave = false;
    if (battle && typeof battle.handleCommand === 'function') {
      battle.handleCommand({ type: 'quit' });
    }
    sentOnlineDevices = null;
    startMenuMusic();
    syncOnlineDevices(true);
  }

  /**
   * Brings back the couch lobby model after a room closes. The lobby command is ignored
   * by reduceLobby, but battle still pushes its lobby, start config and devices again.
   *
   * @returns {void}
   */
  function leaveRoom() {
    if (battle && typeof battle.handleCommand === 'function') {
      battle.handleCommand(restoreLobbyCommand());
    }
    sentOnlineDevices = null;
    startMenuMusic();
  }

  /** Detects online active changes caused by a command or by a frame. @returns {void} */
  function updateActivity() {
    if (disposed) return;
    const active = isOnlineActive();
    if (active === lastActive) return;
    lastActive = active;
    if (active) enterRoom();
    else if (inOnlineFrame) deferredLeave = true;
    else leaveRoom();
  }

  /**
   * Handles one UI command. Options always go to the couch game; every other command goes
   * to online first and falls back to battle when online does not consume it.
   *
   * @param {object} command a UICommand
   * @returns {boolean} true when a game consumed the command
   */
  function handleCommand(command) {
    if (disposed || !command || typeof command !== 'object') return false;
    if (isBlockedRoomLobbyCommand(command) && isOnlineActive()) {
      syncRoomState();
      return true;
    }
    if (command.type === 'option') {
      battle.handleCommand(command);
      updateActivity();
      syncRoomState();
      return true;
    }
    let handled = false;
    if (online && typeof online.handleCommand === 'function') {
      handled = online.handleCommand(command) === true;
    }
    updateActivity();
    if (!handled && battle && typeof battle.handleCommand === 'function') {
      battle.handleCommand(command);
      updateActivity();
    }
    syncRoomState();
    return handled;
  }

  /**
   * Runs one frame on exactly the game that was active at the start of the frame.
   *
   * @param {number} dtMs elapsed frame time in milliseconds
   * @returns {object|null} the frame returned by the running game
   */
  function advance(dtMs) {
    if (disposed) return null;
    frameSerial += 1;
    const onlineActive = isOnlineActive();
    if (onlineActive) syncRoomState();
    let frame = null;
    if (onlineActive) {
      inOnlineFrame = true;
      try {
        frame = online.advance(dtMs) ?? null;
      } finally {
        inOnlineFrame = false;
      }
    } else {
      frame = battle.advance(dtMs) ?? null;
    }
    updateActivity();
    // A leave that happened inside the online frame can be followed by online's own
    // final model flush; restore the couch lobby afterwards so it is the last model.
    if (deferredLeave) {
      deferredLeave = false;
      leaveRoom();
    }
    syncRoomState();
    return frame;
  }

  /** @returns {object|null} the active game's match */
  function getMatch() {
    if (disposed) return null;
    if (isOnlineActive()) {
      return online && typeof online.getMatch === 'function' ? online.getMatch() : null;
    }
    return battle && typeof battle.getMatch === 'function' ? battle.getMatch() : null;
  }

  /** @returns {object|null} the couch replay while the couch game is the active one */
  function getReplay() {
    if (disposed || isOnlineActive()) return null;
    return battle && typeof battle.getReplay === 'function' ? battle.getReplay() : null;
  }

  // Establish the initial state after both games are built.
  lastActive = isOnlineActive();

  return {
    handleCommand,
    advance,
    getMatch,
    getReplay,
    isOnline: () => isOnlineActive(),
    dispose() {
      if (disposed) return;
      disposed = true;
      sentOnlineDevices = null;
      if (online && typeof online.dispose === 'function') {
        try {
          online.dispose();
        } catch {
          // Disposing the online session must never throw.
        }
      }
      if (battle && typeof battle.dispose === 'function') {
        try {
          battle.dispose();
        } catch {
          // Disposing the couch game must never throw.
        }
      }
    },
  };
}

export default createPlay;
