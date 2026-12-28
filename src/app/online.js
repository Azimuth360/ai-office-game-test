// Online session app: owns the net client, the running match, the frame loop and the UI model.
// No DOM, clocks, sockets or other globals live here; every device and factory is injected.
import { MAX_PLAYERS } from '../contracts/constants.js';
import { NET } from '../contracts/net.js';
import { createInputFrame, hashState } from '../contracts/types.js';
import { createOnlineClient } from '../net/client/index.js';
import { createPressBuffer } from '../net/index.js';
import { createMatch, reduceLobby, canStart, toMatchConfig } from '../modes/index.js';
import { createSim } from '../sim/index.js';
import { createBot, createBossBrain } from '../ai/index.js';
import { getArena, listArenas } from '../arenas/index.js';
import { createSession } from './session.js';
import { createSound } from './sound.js';

const MODEL_SEED = 1;
const END_WAIT_TICKS = 60; // after the result, wait at most this long for frames that may never come
const MATCH_PHASES = new Set(['playing', 'stalled', 'desync']);
const END_PHASES = new Set(['closed', 'desync']);

/**
 * Builds a fresh local NetStatus-shaped object used before a client exists.
 * @returns {object} a local status
 */
function localStatus() {
  return {
    phase: 'local', delayTicks: 0, rttMs: 0, stalledTicks: 0, waitingFor: [],
    roomCode: null, reason: null, peer: null,
  };
}

/**
 * Compares two waiting lists exactly.
 * @param {*} left first list
 * @param {*} right second list
 * @returns {boolean} true when both list the same seats in the same order
 */
function sameSeats(left, right) {
  const a = Array.isArray(left) ? left : [];
  const b = Array.isArray(right) ? right : [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Compares two NetStatus objects for any visible change.
 * @param {object|null} before previous pushed status
 * @param {object} after current status
 * @returns {boolean} true when the model should be refreshed
 */
function netChanged(before, after) {
  if (!before || !after) return true;
  if (before.phase !== after.phase) return true;
  if (before.reason !== after.reason) return true;
  if (before.peer !== after.peer) return true;
  if (before.roomCode !== after.roomCode) return true;
  if (before.delayTicks !== after.delayTicks) return true;
  if (before.rttMs !== after.rttMs) return true;
  if (before.stalledTicks !== after.stalledTicks) return true;
  return !sameSeats(before.waitingFor, after.waitingFor);
}

/**
 * Compares the parts of the net model that matter while a match is running.
 * rttMs is ignored and stalledTicks only refreshes in steps of fifteen.
 * @param {object|null} before previous pushed status
 * @param {object} after current status
 * @returns {boolean} true when the match model should be refreshed
 */
function matchNetChanged(before, after) {
  if (!before || !after) return true;
  if (before.phase !== after.phase) return true;
  if (before.reason !== after.reason) return true;
  if (before.peer !== after.peer) return true;
  if (before.roomCode !== after.roomCode) return true;
  if (before.delayTicks !== after.delayTicks) return true;
  if (!sameSeats(before.waitingFor, after.waitingFor)) return true;
  const beforeBucket = Math.floor((Number(before.stalledTicks) || 0) / 15);
  const afterBucket = Math.floor((Number(after.stalledTicks) || 0) / 15);
  return beforeBucket !== afterBucket;
}

/**
 * Creates the online session controller for one computer.
 *
 * @param {object} options injected devices, factories and callbacks
 * @param {object} options.input InputSource with menu and device polling
 * @param {object} options.renderer Renderer
 * @param {object} options.ui UI
 * @param {object|null} [options.sound] sound controller from createSound, or null
 * @param {Function} [options.createClient] online client factory, defaults to createOnlineClient
 * @param {Function} [options.reduceLobby] pure lobby reducer
 * @param {Function} [options.canStart] lobby start predicate
 * @param {Function} [options.toMatchConfig] lobby to MatchConfig converter
 * @param {object} [options.factories] match/sim/bot/arena/press buffer factories
 * @param {Function} [options.createSeed] uint seed factory
 * @param {Function} [options.now] injected clock for the net client
 * @param {Function} [options.setTimeout] injected timer source
 * @param {Function} [options.clearTimeout] injected timer canceller
 * @param {Function} [options.WebSocket] relay socket constructor
 * @param {Function|null} [options.RTCPeerConnection] direct link constructor
 * @param {number} [options.localSeats] local seats to take, 1 to 4
 * @returns {{
 *   handleCommand: (command: object) => boolean,
 *   advance: (dtMs: number) => object|null,
 *   observeIntents: (entries: object[]) => void,
 *   isActive: () => boolean,
 *   getStatus: () => object,
 *   getMatch: () => object|null,
 *   dispose: () => void,
 * }} online session controller
 */
export function createOnline(options = {}) {
  const { input, renderer, ui } = options;
  const reduce = typeof options.reduceLobby === 'function' ? options.reduceLobby : reduceLobby;
  const canBegin = typeof options.canStart === 'function' ? options.canStart : canStart;
  const toConfig = typeof options.toMatchConfig === 'function' ? options.toMatchConfig : toMatchConfig;
  const supplied = options.factories ?? {};
  const factories = {
    createMatch: supplied.createMatch ?? options.createMatch ?? createMatch,
    createSim: supplied.createSim ?? options.createSim ?? createSim,
    createBot: supplied.createBot ?? options.createBot ?? createBot,
    createBossBrain: supplied.createBossBrain ?? options.createBossBrain ?? createBossBrain,
    getArena: supplied.getArena ?? options.getArena ?? getArena,
    listArenas: supplied.listArenas ?? options.listArenas ?? listArenas,
    createPressBuffer: supplied.createPressBuffer ?? options.createPressBuffer ?? createPressBuffer,
  };
  for (const [name, factory] of Object.entries(factories)) {
    if (typeof factory !== 'function') throw new TypeError(`missing factory ${name}`);
  }

  const rawSeats = Number(options.localSeats ?? 1);
  const localSeats = Number.isInteger(rawSeats) && rawSeats >= 1 && rawSeats <= MAX_PLAYERS ? rawSeats : 1;
  const sound = options.sound ?? createSound(null);
  const createClient = typeof options.createClient === 'function' ? options.createClient : createOnlineClient;

  let disposed = false;
  let engaged = false;
  let client = null;

  // device mapping for the UI copy of the lobby
  let openerDevice = null;
  let lastConfirmDevice = null;
  /** @type {Map<number, string>} seat index -> local device id */
  const seatDevices = new Map();
  /** @type {string[]} local devices that confirmed while an extra own seat is unmapped */
  const pendingConfirms = [];

  // model flushing
  let modelDirty = false;
  let lastPushedNet = null;
  let frameSerial = 0;
  let lastFlushFrame = -1;
  let inAdvance = false;

  // match state
  let match = null;
  let matchInfo = null;
  let session = null;
  let transport = null;
  let pressBuffer = null;
  let loadedArena = null;
  let lastFrame = null;
  let matchEnded = false;
  let resultShown = false;
  let resultUpdate = null;
  let resultEndAt = null;
  let sessionStopped = false;
  let putAwayAtEnd = false; // the player left the results before everybody had the last tick
  let quitFromResults = false; // the screen that follows tells whether the player also leaves the room
  let desyncHandled = false;
  let closedHandled = false;

  /**
   * Calls one sound method without letting a missing or broken sound stop the frame.
   * @param {string} method method name
   * @param {...*} args method arguments
   * @returns {*} the result or undefined
   */
  function soundCall(method, ...args) {
    if (!sound || typeof sound[method] !== 'function') return undefined;
    try {
      return sound[method](...args);
    } catch {
      return undefined;
    }
  }

  /** @returns {object} the current client status, or a local one */
  function statusNow() {
    if (client !== null && typeof client.status === 'function') {
      try {
        return client.status();
      } catch {
        return localStatus();
      }
    }
    return localStatus();
  }

  /** @returns {object|null} the current raw lobby from the client */
  function lobbyNow() {
    if (client === null || typeof client.getLobby !== 'function') return null;
    try {
      return client.getLobby();
    } catch {
      return null;
    }
  }

  /** @returns {string[]} the current local input devices */
  function listLocalDevices() {
    if (!input || typeof input.listDevices !== 'function') return [];
    try {
      const list = input.listDevices();
      return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && id.length > 0) : [];
    } catch {
      return [];
    }
  }

  /**
   * Marks the UI model as changed.
   * @returns {void}
   */
  function markModelDirty() {
    modelDirty = true;
  }

  /**
   * Reads own human seats from a raw lobby for this peer.
   * @param {object|null} lobby raw lobby state
   * @param {number|null} peer this peer number
   * @returns {number[]} seat indexes owned by this peer
   */
  function ownSeatsOf(lobby, peer) {
    if (!lobby || !Array.isArray(lobby.seats) || !Number.isInteger(peer)) return [];
    const seats = [];
    for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
      const entry = lobby.seats[seat];
      if (entry && entry.kind === 'human' && entry.deviceId === `peer:${peer}:${seat}`) seats.push(seat);
    }
    return seats;
  }

  /**
   * Maps own online seats to local device ids. The first own seat takes the device
   * that opened the room; further own seats take fresh devices on their first confirm.
   * @returns {boolean} true when the mapping changed
   */
  function syncSeatDevices() {
    const lobby = lobbyNow();
    const status = statusNow();
    const peer = Number.isInteger(status.peer) ? status.peer : null;
    const ownSeats = ownSeatsOf(lobby, peer);
    let changed = false;
    for (const seat of [...seatDevices.keys()]) {
      if (!ownSeats.includes(seat)) {
        seatDevices.delete(seat);
        changed = true;
      }
    }
    if (ownSeats.length > 0 && !seatDevices.has(ownSeats[0]) && openerDevice !== null) {
      seatDevices.set(ownSeats[0], openerDevice);
      changed = true;
    }
    const used = () => new Set(seatDevices.values());
    for (const seat of ownSeats) {
      if (seatDevices.has(seat)) continue;
      while (pendingConfirms.length > 0) {
        const device = pendingConfirms.shift();
        if (typeof device !== 'string' || device.length === 0) continue;
        if (device === openerDevice || used().has(device)) continue;
        seatDevices.set(seat, device);
        changed = true;
        break;
      }
    }
    return changed;
  }

  /**
   * Picks the local device id assigned to one own seat.
   * @param {number} seat seat index
   * @returns {string} a local device id
   */
  function deviceForSeat(seat) {
    if (seatDevices.has(seat)) return seatDevices.get(seat);
    const used = new Set(seatDevices.values());
    const devices = listLocalDevices();
    for (const device of devices) {
      if (!used.has(device)) return device;
    }
    if (openerDevice !== null && !used.has(openerDevice)) return openerDevice;
    if (devices.length > 0) return devices[0];
    return openerDevice ?? `local-${seat}`;
  }

  /**
   * Builds a UI-only copy of the lobby with own seat device ids replaced by local ones.
   * The copy is never sent over the net.
   * @param {object|null} lobby raw lobby
   * @param {number|null} peer this peer number
   * @returns {object|null} a fresh lobby copy
   */
  function uiLobbyCopy(lobby, peer) {
    if (!lobby || !Array.isArray(lobby.seats)) return lobby ?? null;
    const seats = lobby.seats.map((entry, seat) => {
      const copy = entry && typeof entry === 'object' ? { ...entry } : entry;
      if (copy && copy.kind === 'human' && copy.deviceId === `peer:${peer}:${seat}`) {
        const local = seatDevices.get(seat);
        if (typeof local === 'string' && local.length > 0) copy.deviceId = local;
      }
      return copy;
    });
    const copy = { ...lobby, seats };
    if (lobby.rules && typeof lobby.rules === 'object') {
      copy.rules = {
        ...lobby.rules,
        mutators: Array.isArray(lobby.rules.mutators) ? [...lobby.rules.mutators] : [],
      };
    }
    return copy;
  }

  /**
   * Builds the host start configuration when the lobby can start.
   * @param {object|null} lobby raw lobby
   * @param {object} status current net status
   * @returns {object|null} a valid MatchConfig or null
   */
  function buildStartConfig(lobby, status) {
    if (!lobby || status.peer !== 0) return null;
    let startable = false;
    try {
      startable = Boolean(canBegin(lobby));
    } catch {
      startable = false;
    }
    if (!startable) return null;
    try {
      return toConfig(lobby, MODEL_SEED);
    } catch {
      return null;
    }
  }

  /**
   * Pushes the current model to the UI at most once per frame while advancing.
   * @param {boolean} [force] push even when inactive (final status after leaving)
   * @returns {void}
   */
  function flushModel(force = false) {
    if (disposed) return;
    if (!engaged && !force && !modelDirty) return;
    if (inAdvance && lastFlushFrame === frameSerial) return;
    if (!modelDirty && !force && lastPushedNet !== null) return;
    const status = statusNow();
    const inMatchPhase = MATCH_PHASES.has(status.phase);
    if (inMatchPhase && lastPushedNet !== null && !matchNetChanged(lastPushedNet, status)) return;
    if (lastPushedNet !== null && !inMatchPhase && !netChanged(lastPushedNet, status) && !modelDirty) return;

    const rawLobby = lobbyNow();
    const peer = Number.isInteger(status.peer) ? status.peer : null;
    const lobby = uiLobbyCopy(rawLobby, peer);
    const startConfig = buildStartConfig(rawLobby, status);
    let arenas = [];
    try {
      arenas = factories.listArenas();
    } catch {
      arenas = [];
    }
    if (ui && typeof ui.setModel === 'function') {
      ui.setModel({ net: status, lobby, startConfig, arenas });
    }
    lastPushedNet = status;
    modelDirty = false;
    if (inAdvance) lastFlushFrame = frameSerial;
  }

  /**
   * Detects net status changes each frame, including rtt and stall counters.
   * @returns {void}
   */
  function detectModelChanges() {
    if (client === null || disposed) return;
    const status = statusNow();
    if (lastPushedNet === null) {
      if (engaged) markModelDirty();
      return;
    }
    if (MATCH_PHASES.has(status.phase) && lastPushedNet.phase !== 'closed') {
      if (matchNetChanged(lastPushedNet, status)) markModelDirty();
    } else if (netChanged(lastPushedNet, status)) {
      markModelDirty();
    }
  }

  /**
   * Handles a final net phase: puts the local match away and keeps or drops the
   * online session according to the reason.
   * @param {object} status final net status
   * @returns {void}
   */
  function handleEndPhase(status) {
    if (!status || !END_PHASES.has(status.phase)) return;
    if (status.phase === 'closed') {
      if (closedHandled) {
        if (status.reason === 'left') engaged = false;
        return;
      }
      closedHandled = true;
    } else if (status.phase === 'desync') {
      if (desyncHandled) return;
      desyncHandled = true;
    }
    disposeLocalMatch();
    lastFrame = null;
    markModelDirty();
    if (status.phase === 'closed' && status.reason === 'left') engaged = false;
  }

  /**
   * Checks the client for a desync or closed phase without waiting for a callback.
   * @returns {boolean} true when the session is in a final phase
   */
  function syncClientEnd() {
    if (client === null || disposed) return false;
    const status = statusNow();
    if (END_PHASES.has(status.phase)) {
      handleEndPhase(status);
      return true;
    }
    desyncHandled = false;
    closedHandled = false;
    return false;
  }

  /**
   * Disposes the local match wrapper and clears per-match refs. Transport disposal is
   * left to the client/room except when the whole online session is disposed.
   * @returns {void}
   */
  function disposeLocalMatch() {
    if (session !== null) session = null;
    if (match !== null && typeof match.dispose === 'function') {
      try {
        match.dispose();
      } catch {
        // Disposing a match must not stop the session.
      }
    }
    match = null;
    matchInfo = null;
    transport = null;
    pressBuffer = null;
    loadedArena = null;
    lastFrame = null;
    matchEnded = false;
    resultShown = false;
    resultUpdate = null;
    resultEndAt = null;
    sessionStopped = false;
    putAwayAtEnd = false;
  }

  /**
   * Puts a finished match away and stays in the room. The others may still need this peer's last frames.
   * @returns {void}
   */
  function putAwayFinishedMatch() {
    if (sessionStopped) disposeLocalMatch();
    else putAwayAtEnd = true;
  }

  /**
   * After Quit on the results screen: Lobby stays in the room, Title leaves it. Both send the same command, so
   * only the screen that opened next tells them apart.
   * @returns {void}
   */
  function settleQuit() {
    if (!quitFromResults) return;
    quitFromResults = false;
    if (engaged && ui && typeof ui.getScreen === 'function' && ui.getScreen() === 'title') leaveRoom();
  }

  /**
   * Updates the renderer, sound and arena state when the round arena object changes.
   * @param {object} arena current ArenaDef
   * @returns {void}
   */
  function applyArena(arena) {
    if (!arena || arena === loadedArena) return;
    loadedArena = arena;
    soundCall('setArena', arena.id);
    if (renderer && typeof renderer.loadArena === 'function') renderer.loadArena(arena);
  }

  /**
   * Creates the Normal bots that take a dropped human seat from its agreed tick.
   * @param {object} arena arena of the current round
   * @param {number} seed match seed
   * @returns {object[]} four bots
   */
  function createStandBots(arena, seed) {
    const bots = [];
    for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
      bots.push(factories.createBot({
        playerId: seat,
        difficulty: 'normal',
        seed: (seed + seat) >>> 0,
        arena,
      }));
    }
    return bots;
  }

  /**
   * Starts a match from a room start notification.
   * @param {{config: object, delayTicks: number, owners: (number|null)[], transport: object}} info start info
   * @returns {void}
   */
  function beginMatch(info) {
    disposeLocalMatch();
    if (disposed || !info || !info.config || !info.transport) return;
    const config = info.config;
    const owners = Array.isArray(info.owners) ? info.owners : [];
    const solvedStatus = statusNow();
    const self = Number.isInteger(solvedStatus.peer) ? solvedStatus.peer : null;
    syncSeatDevices();

    for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
      if (owners[seat] === self && self !== null) input.assign(seat, deviceForSeat(seat));
      else input.assign(seat, null);
    }
    // One ignored sample: presses made in the menus must not reach the game.
    if (input && typeof input.sample === 'function') input.sample();

    const inner = factories.createMatch(config, {
      createSim: factories.createSim,
      createBot: factories.createBot,
      createBossBrain: factories.createBossBrain,
      getArena: factories.getArena,
    });
    const nextPressBuffer = factories.createPressBuffer();
    const activeTransport = info.transport;
    const infoState = {
      config,
      owners,
      self,
      delayTicks: Number.isInteger(info.delayTicks) ? info.delayTicks : 1,
      updates: 0,
      resultAt: null,
      bots: null,
      botsArena: null,
    };
    let innerArena = null;
    const ensureBots = () => {
      let arena = null;
      try {
        arena = inner.getArena();
      } catch {
        arena = innerArena;
      }
      if (arena && (infoState.bots === null || arena !== infoState.botsArena)) {
        infoState.bots = createStandBots(arena, config.seed);
        infoState.botsArena = arena;
      }
      innerArena = arena;
    };
    ensureBots();

    const wrapped = {
      update(humanInputs) {
        const t = infoState.updates;
        const arena = (() => {
          try {
            return inner.getArena();
          } catch {
            return innerArena;
          }
        })();
        if (arena && (infoState.bots === null || arena !== infoState.botsArena)) {
          infoState.bots = createStandBots(arena, config.seed);
          infoState.botsArena = arena;
        }
        innerArena = arena;
        const state = inner.getState();
        const effective = humanInputs.map((frame, seat) => {
          if (seat >= MAX_PLAYERS || owners[seat] === null || owners[seat] === undefined) return frame;
          const at = activeTransport.droppedAt(seat);
          return at !== null && t >= at ? infoState.bots[seat].think(state) : frame;
        });
        const events = inner.update(effective);
        infoState.updates += 1;
        if ((t + 1) % NET.hashEvery === 0) activeTransport.reportHash(t, hashState(inner.getState()));
        if (infoState.resultAt === null) {
          try {
            if (inner.getResult()) infoState.resultAt = t;
          } catch {
            // A match without a result reader simply keeps running.
          }
        }
        return events;
      },
      snapshot: () => inner.snapshot(),
      getState: () => inner.getState(),
      getView: () => inner.getView(),
      getResult: () => inner.getResult(),
      getArena: () => inner.getArena(),
      getConfig: () => config,
      dispose: () => inner.dispose(),
      updateCount: () => infoState.updates,
      __info: infoState,
    };

    const sessionInput = {
      sample() {
        const screen = ui && typeof ui.getScreen === 'function' ? ui.getScreen() : 'hud';
        const sampled = input && typeof input.sample === 'function' ? input.sample() : null;
        const frames = new Array(MAX_PLAYERS).fill(null);
        const menuOpen = screen !== 'hud';
        for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
          if (owners[seat] !== self || self === null) continue;
          const frame = sampled && Array.isArray(sampled) ? sampled[seat] : null;
          if (menuOpen) frames[seat] = createInputFrame();
          else frames[seat] = frame && typeof frame === 'object' ? frame : createInputFrame();
        }
        return frames;
      },
    };

    const nextSession = createSession({
      match: wrapped,
      input: sessionInput,
      transport: activeTransport,
      pressBuffer: nextPressBuffer,
    });

    matchInfo = infoState;
    match = wrapped;
    session = nextSession;
    transport = activeTransport;
    pressBuffer = nextPressBuffer;
    matchEnded = false;
    resultShown = false;
    resultUpdate = null;
    resultEndAt = null;
    sessionStopped = false;
    lastFrame = null;

    if (ui && typeof ui.showScreen === 'function') ui.showScreen('hud');
    applyArena(wrapped.getArena());
    markModelDirty();
  }

  /**
   * The host started the next match while this peer still had the old one.
   * @returns {void}
   */
  function handleNextMatch() {
    if (disposed) return;
    disposeLocalMatch();
    if (client !== null && typeof client.endMatch === 'function') {
      try {
        client.endMatch();
      } catch {
        // A broken client must not throw from a callback.
      }
    }
    markModelDirty();
  }

  /**
   * Handles a client status callback.
   * @param {object} status net status
   * @returns {void}
   */
  function handleStatus(status) {
    if (disposed) return;
    if (status && END_PHASES.has(status.phase)) {
      handleEndPhase(status);
      return;
    }
    desyncHandled = false;
    closedHandled = false;
    markModelDirty();
  }

  /**
   * Handles a lobby callback.
   * @returns {void}
   */
  function handleLobby() {
    if (disposed) return;
    syncSeatDevices();
    markModelDirty();
  }

  /**
   * Handles a match start callback.
   * @param {object} info start info
   * @returns {void}
   */
  function handleStart(info) {
    if (disposed) return;
    beginMatch(info);
  }

  /**
   * Creates the online client with the injected options and callbacks.
   * @returns {void}
   */
  function createClientInstance() {
    const clientOptions = {
      reduceLobby: reduce,
      canStart: canBegin,
      toMatchConfig: toConfig,
      createSeed: options.createSeed,
      WebSocket: options.WebSocket,
      RTCPeerConnection: options.RTCPeerConnection,
      setTimeout: options.setTimeout,
      clearTimeout: options.clearTimeout,
      now: options.now,
      onLobby: handleLobby,
      onStart: handleStart,
      onNextMatch: handleNextMatch,
      onStatus: handleStatus,
    };
    client = createClient(clientOptions);
  }

  /**
   * Leaves the current online room and puts the match away.
   * @returns {void}
   */
  function leaveRoom() {
    disposeLocalMatch();
    if (client !== null && typeof client.leave === 'function') {
      try {
        client.leave();
      } catch {
        // Leaving must not throw.
      }
    }
    engaged = false;
    markModelDirty();
    // A closed room still gives the UI its final status once.
    syncSeatDevices();
    if (!inAdvance && (client !== null || lastPushedNet !== null)) flushModel(true);
  }

  /**
   * Ends the match after everyone reached the last tick and stops the session.
   * @returns {void}
   */
  function finishRunningMatch() {
    if (sessionStopped) return;
    sessionStopped = true;
    session = null;
    transport = null;
    pressBuffer = null;
    if (client !== null && typeof client.endMatch === 'function') {
      try {
        client.endMatch();
      } catch {
        // endMatch must not throw from the frame loop.
      }
    }
    if (putAwayAtEnd) disposeLocalMatch();
    markModelDirty();
  }

  /**
   * Plays the current match's music state through the sound controller.
   * @returns {void}
   */
  function syncMusic() {
    if (!match) {
      soundCall('setMusic', 'menu');
      return;
    }
    let view = null;
    try {
      view = match.getView();
    } catch {
      view = null;
    }
    if (!view) {
      soundCall('setMusic', 'menu');
      return;
    }
    let result = null;
    try {
      result = match.getResult();
    } catch {
      result = null;
    }
    if (matchEnded || view.phase === 'matchEnd' || result) {
      const winnerId = view.matchWinnerId ?? null;
      const winnerTeam = view.matchWinnerTeam ?? null;
      if (winnerId === null && winnerTeam === null) {
        soundCall('setMusic', 'menu');
        return;
      }
      // Every computer plays the music of its own seats: one hears victory while another hears defeat.
      const { config, owners, self } = matchInfo;
      const won = owners.some((owner, seat) => owner === self
        && (winnerTeam !== null ? config.slots[seat].team === winnerTeam : seat === winnerId));
      soundCall('setMusic', won ? 'victory' : 'defeat');
      return;
    }
    if (view.phase === 'suddenDeath') soundCall('setMusic', 'suddenDeath');
    else if (['intro', 'countdown', 'playing', 'roundEnd'].includes(view.phase)) soundCall('setMusic', 'battle');
    else soundCall('setMusic', 'menu');
  }

  /**
   * Records confirm intents so own seats learn their local devices. While no room is open the app hands in the
   * intents that it polls itself. Otherwise the room would open for the first device in the list, not for the one
   * that the player holds.
   * @param {*} entries device intents from pollDevices
   * @returns {void}
   */
  function observeIntents(entries) {
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      const intent = typeof entry === 'string' ? entry : (entry && typeof entry === 'object' ? entry.intent : null);
      const deviceId = entry && typeof entry === 'object' ? entry.deviceId : null;
      if (typeof deviceId !== 'string' || deviceId.length === 0) continue;
      if (intent !== 'confirm') continue;
      lastConfirmDevice = deviceId;
      if (client === null || !engaged) continue;
      const before = syncSeatDevices();
      const used = new Set(seatDevices.values());
      if (deviceId !== openerDevice && !used.has(deviceId)
        && !pendingConfirms.includes(deviceId)) {
        pendingConfirms.push(deviceId);
        if (syncSeatDevices()) markModelDirty();
      }
      if (before) markModelDirty();
    }
  }

  /**
   * Handles one validated UI command. Returns true when the online part consumed it.
   * @param {object} command a UICommand
   * @returns {boolean} true when handled here
   */
  function handleCommand(command) {
    if (disposed || !command || typeof command !== 'object') return false;
    const type = command.type;

    if (type === 'online') {
      if (command.relay !== null && command.relay !== undefined) {
        if (client === null) createClientInstance();
        const devices = listLocalDevices();
        // A tap on the menu is no confirm of any device. Then the player holds the touch screen, not the
        // keyboard, which is always first in the list.
        const tappedBy = lastConfirmDevice === null && devices.includes('touch') ? 'touch' : devices[0];
        const openedBy = lastConfirmDevice !== null && (devices.length === 0 || devices.includes(lastConfirmDevice))
          ? lastConfirmDevice
          : (tappedBy ?? lastConfirmDevice ?? 'local-0');
        openerDevice = openedBy;
        lastConfirmDevice = null;
        seatDevices.clear();
        pendingConfirms.length = 0;
        disposeLocalMatch();
        engaged = true;
        desyncHandled = false;
        closedHandled = false;
        markModelDirty();
        if (typeof client.connect === 'function') {
          try {
            client.connect({
              relay: command.relay,
              room: command.room ?? null,
              seats: localSeats,
            });
          } catch {
            // A broken client connect must not throw from a command.
          }
        }
        if (!inAdvance) flushModel(true);
        return true;
      }
      leaveRoom();
      return true;
    }

    if (type === 'option') return false;

    const status = statusNow();
    const roomActive = engaged && client !== null && status.phase !== 'local'
      && status.phase !== 'closed';
    const matchContext = match !== null || (client !== null && typeof client.getTransport === 'function'
      && client.getTransport() !== null);

    if (type === 'lobby') {
      if (!roomActive) return false;
      if (command.lobby && typeof command.lobby === 'object' && typeof client.dispatch === 'function') {
        try {
          client.dispatch(command.lobby);
        } catch {
          // Invalid lobby actions are ignored by the room authority.
        }
      }
      if (!inAdvance) flushModel(true);
      return true;
    }

    if (type === 'start') {
      if (!roomActive) return false;
      if (typeof client.start === 'function') {
        try {
          client.start();
        } catch {
          // Only the host's start works; the room decides.
        }
      }
      if (!inAdvance) flushModel(true);
      return true;
    }

    if (type === 'restart') {
      if (!roomActive) return false;
      if (status.peer !== 0) {
        // Only the host restarts. A running match goes on, or this peer would drop out of it.
        if (matchEnded) putAwayFinishedMatch();
        return true;
      }
      disposeLocalMatch();
      if (modeHasRoomMatch(matchContext)) {
        if (typeof client.endMatch === 'function') {
          try {
            client.endMatch();
          } catch {
            // Ignore a failed end before a restart.
          }
        }
      }
      if (typeof client.start === 'function') {
        try {
          client.start();
        } catch {
          // Only the host's start works; the room decides.
        }
      }
      markModelDirty();
      if (!inAdvance) flushModel(true);
      return true;
    }

    if (type === 'quit') {
      if (roomActive && match !== null && matchEnded) {
        putAwayFinishedMatch();
        quitFromResults = true;
        return true;
      }
      if (roomActive && matchContext) {
        leaveRoom();
        return true;
      }
      return false;
    }

    if (type === 'resume') {
      if (!roomActive && !matchContext) return false;
      // Online play never pauses. One ignored sample: the press that closed the menu must not reach the game.
      if (match !== null && input && typeof input.sample === 'function') input.sample();
      return true;
    }

    return false;
  }

  /**
   * Tells whether a room match is still running on the client.
   * @param {boolean} matchContext whether a local match exists
   * @returns {boolean} true when the client has a transport
   */
  function modeHasRoomMatch(matchContext) {
    if (client !== null && typeof client.getTransport === 'function') {
      try {
        return client.getTransport() !== null;
      } catch {
        return matchContext;
      }
    }
    return matchContext;
  }

  /**
   * One frame of the online session.
   * @param {number} dtMs elapsed frame time in milliseconds
   * @returns {object|null} the frame sent to the renderer, or null
   */
  function advance(dtMs) {
    if (disposed) return null;
    if (!engaged && !modelDirty && lastPushedNet !== null) return null;
    frameSerial += 1;
    inAdvance = true;
    try {
      soundCall('update');
      if (input && typeof input.pollMenu === 'function') {
        try {
          input.pollMenu();
        } catch {
          // Input polling errors must not stop the frame.
        }
      }
      let deviceIntents = [];
      if (input && typeof input.pollDevices === 'function') {
        try {
          const polled = input.pollDevices();
          if (Array.isArray(polled)) deviceIntents = polled;
        } catch {
          deviceIntents = [];
        }
      }
      observeIntents(deviceIntents);
      syncClientEnd();
      if (syncSeatDevices()) markModelDirty();
      detectModelChanges();
      flushModel();

      if (ui && typeof ui.handleIntents === 'function' && deviceIntents.length > 0) {
        ui.handleIntents(deviceIntents);
      }
      settleQuit();

      if (!engaged && client === null) {
        if (modelDirty) flushModel(true);
        return null;
      }

      syncClientEnd();
      if (syncSeatDevices()) markModelDirty();
      detectModelChanges();

      if (!match) {
        // Restart and Rematch open the HUD by themselves. Without a new match the room's lobby is the place to wait.
        if (engaged && statusNow().phase === 'lobby' && ui && typeof ui.getScreen === 'function'
          && ui.getScreen() === 'hud') ui.showScreen('lobby');
        syncMusic();
        flushModel();
        return null;
      }

      const screen = ui && typeof ui.getScreen === 'function' ? ui.getScreen() : 'hud';
      if (sessionStopped || session === null) {
        if (lastFrame && renderer && typeof renderer.render === 'function') {
          renderer.render({ ...lastFrame, events: [] });
        }
        syncMusic();
        flushModel();
        return lastFrame;
      }

      const frame = session.advance(dtMs);
      if (syncClientEnd()) {
        detectModelChanges();
        flushModel();
        return null;
      }
      let view = null;
      try {
        view = match.getView();
      } catch {
        view = null;
      }

      // A frame can run some ticks and then wait for a late seat, so its events always count.
      // In a frame that only waits, the session returns the held picture and no events.
      const events = matchEnded ? [] : frame.events;
      lastFrame = frame;
      if (events.length > 0) soundCall('handleEvents', events, frame.curr);
      applyArena(match.getArena());
      if (renderer && typeof renderer.render === 'function') renderer.render({ ...frame, events });
      if (!matchEnded && ui) {
        if (events.length > 0 && typeof ui.handleEvents === 'function') ui.handleEvents(events);
        if (view !== null && typeof ui.update === 'function') ui.update(frame.curr, view);
      }

      if (!matchEnded) {
        let result = null;
        try {
          result = match.getResult();
        } catch {
          result = null;
        }
        if (result) {
          matchEnded = true;
          resultUpdate = matchInfo && matchInfo.resultAt !== null ? matchInfo.resultAt : (matchInfo ? matchInfo.updates - 1 : 0);
          const delayTicks = matchInfo ? matchInfo.delayTicks : 1;
          // Taking tick T proves that everybody has all frames up to T - delayTicks - 1. So after this many
          // updates nobody can still lack a frame up to the result. Later frames change nothing.
          resultEndAt = resultUpdate + delayTicks + 2;
          if (!resultShown) {
            resultShown = true;
            if (ui && typeof ui.showScreen === 'function') ui.showScreen('results', { result, view });
          }
        }
      }

      if (matchEnded && !sessionStopped) {
        const updates = matchInfo ? matchInfo.updates : 0;
        const status = transport.status();
        // Someone who ended first sends nothing more. If a direct link lost the last frames, they never come.
        const alone = status.phase === 'stalled' && status.stalledTicks >= END_WAIT_TICKS;
        if (updates >= resultEndAt || alone) finishRunningMatch();
      }

      syncClientEnd();
      if (syncSeatDevices()) markModelDirty();
      detectModelChanges();
      syncMusic();
      flushModel();
      return sessionStopped ? lastFrame : frame;
    } finally {
      inAdvance = false;
    }
  }

  /**
   * One frame, and the final status when the player left the room in it. The app stops calling `advance` after
   * that, so a status held back by the limit of one model per frame would never arrive.
   * @param {number} dtMs elapsed frame time in milliseconds
   * @returns {object|null} the frame sent to the renderer, or null
   */
  function advanceAndReport(dtMs) {
    const frame = advance(dtMs);
    if (!disposed && !engaged && modelDirty) flushModel(true);
    return frame;
  }

  /**
   * Releases the client, match and transport without calling any callbacks.
   * @returns {void}
   */
  function dispose() {
    if (disposed) return;
    disposed = true;
    const oldTransport = transport;
    disposeLocalMatch();
    if (client !== null) {
      try {
        if (typeof client.dispose === 'function') client.dispose();
      } catch {
        // Disposing must not throw.
      }
      client = null;
    }
    if (oldTransport !== null && oldTransport !== undefined && typeof oldTransport.dispose === 'function') {
      try {
        oldTransport.dispose();
      } catch {
        // Lockstep disposal is safe to repeat.
      }
    }
    engaged = false;
    modelDirty = false;
  }

  // The client opens nothing until connect(), so build it with the session.
  createClientInstance();

  return {
    handleCommand,
    advance: advanceAndReport,
    observeIntents,
    isActive: () => engaged && !disposed,
    getStatus: () => statusNow(),
    getMatch: () => match,
    dispose,
  };
}

export default createOnline;
