/**
 * Online client for one browser: opens the relay socket, creates the room authority, measures
 * round trips and wires the optional direct links. Sockets, timers and the clock are injected;
 * the browser versions are the defaults. Nothing is opened before connect().
 */
import * as constants from '../../contracts/constants.js';
import * as characters from '../../contracts/characters.js';
import { NET, validateNetMessage } from '../../contracts/net.js';
import { hashState } from '../../contracts/types.js';
import { createRoom } from '../room.js';
import { createQuality, pickDelay } from './quality.js';
import { createWebRtcMesh } from './webrtc.js';
import { createRelaySocket } from './websocket.js';

const { CONTRACT_VERSION, MAX_PLAYERS } = constants;

/** Delay in milliseconds before each reconnect try of a guest that fell out of a lobby. */
const RECONNECT_DELAYS_MS = Object.freeze([1000, 2000, 4000, 8000]);

/** How often the client compares the transport phase when nothing calls it back. */
const POLL_MS = 500;

/** Relay words that are a final refusal. `full` is different during a reconnect. */
const FINAL_REASONS = new Set([
  'version', 'no room', 'started', 'wait', 'busy', 'seats', 'too fast', 'bad message', 'not allowed',
]);

/** Every reason a closed status can carry. */
const CLOSED_REASONS = new Set([...FINAL_REASONS, 'full', 'host left', 'left', 'lost']);

/** Message types that only matter to the running match and are dropped while a start waits. */
const MATCH_TYPES = new Set(['input', 'hash', 'drop', 'signal']);

/**
 * Builds the fingerprint of the rules and character data two peers must share.
 * Exported functions are left out because only data changes what the simulation plays.
 * @returns {string} Eight hexadecimal characters from hashState.
 */
function computeRulesHash() {
  const rules = {};
  for (const source of [constants, characters]) {
    for (const [key, value] of Object.entries(source)) {
      if (typeof value !== 'function') rules[key] = value;
    }
  }
  return hashState(rules);
}

const RULES_HASH = computeRulesHash();

/**
 * UTF-8 byte length of a string, matching the relay's limit.
 * @param {string} text Text to measure.
 * @returns {number} Byte count.
 */
function utf8Bytes(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { bytes += 4; i += 1; } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Validates one protocol message without letting deep input overflow the stack.
 * @param {object} msg Candidate message.
 * @returns {boolean} True when the net contract accepts it.
 */
function isNetMessage(msg) {
  try {
    return validateNetMessage(msg).length === 0;
  } catch {
    return false;
  }
}

/**
 * Maps any relay or room word to a closed reason from the contract.
 * @param {*} reason Candidate word.
 * @returns {string} A known reason, or 'lost'.
 */
function normalizeReason(reason) {
  return typeof reason === 'string' && CLOSED_REASONS.has(reason) ? reason : 'lost';
}

/**
 * Tells whether the page lacks the gamepad API because it is not a secure context.
 * @param {object} page A window-like object.
 * @returns {boolean} True when the lobby should show the secure-page hint.
 */
export function gamepadsBlocked(page) {
  if (!page || page.isSecureContext !== false) return false;
  const navigator = page.navigator;
  return !(navigator && typeof navigator.getGamepads === 'function');
}

/**
 * Creates one online client.
 *
 * @param {object} [options]
 * @param {(state: object, action: object) => object} options.reduceLobby Pure lobby reducer.
 * @param {(state: object) => boolean} options.canStart Lobby start predicate.
 * @param {(state: object, seed: number) => object} options.toMatchConfig Lobby to config converter.
 * @param {() => number} [options.createSeed] Returns a new uint for every match.
 * @param {(lobby: object) => void} [options.onLobby] Lobby changed.
 * @param {(info: object) => void} [options.onStart] A match started.
 * @param {() => void} [options.onNextMatch] The host started while this peer was still in the last match.
 * @param {(status: object) => void} [options.onStatus] Phase changed.
 * @param {Function} [options.WebSocket] Relay socket constructor.
 * @param {Function|null} [options.RTCPeerConnection] Direct link constructor; null turns them off.
 * @param {(run: () => void, ms: number) => any} [options.setTimeout] Timer source.
 * @param {(timer: any) => void} [options.clearTimeout] Timer canceller.
 * @param {() => number} [options.now] Milliseconds clock.
 * @returns {{
 *   connect: (args: {relay: string, room: string|null, seats: number}) => void,
 *   dispatch: (action: object) => void,
 *   start: () => void,
 *   endMatch: () => void,
 *   leave: () => void,
 *   getLobby: () => object|null,
 *   getTransport: () => object|null,
 *   status: () => object,
 *   dispose: () => void,
 * }}
 * @throws {Error} When called with no options at all.
 */
export function createOnlineClient(options) {
  if (options === undefined) throw new Error('not implemented until card N1/N3');
  const opts = options ?? {};

  const startTimer = typeof opts.setTimeout === 'function'
    ? opts.setTimeout
    : (run, ms) => globalThis.setTimeout(run, ms);
  const stopTimer = typeof opts.clearTimeout === 'function'
    ? opts.clearTimeout
    : (timer) => globalThis.clearTimeout(timer);
  const now = typeof opts.now === 'function' ? opts.now : () => globalThis.performance.now();
  const reduceLobby = typeof opts.reduceLobby === 'function' ? opts.reduceLobby : (state) => state;
  const canStart = typeof opts.canStart === 'function' ? opts.canStart : () => false;
  const toMatchConfig = typeof opts.toMatchConfig === 'function'
    ? opts.toMatchConfig
    : () => { throw new TypeError('createOnlineClient: toMatchConfig is required'); };
  const notifyLobby = typeof opts.onLobby === 'function' ? opts.onLobby : () => {};
  const notifyStart = typeof opts.onStart === 'function' ? opts.onStart : () => {};
  const notifyNextMatch = typeof opts.onNextMatch === 'function' ? opts.onNextMatch : () => {};
  const notifyStatus = typeof opts.onStatus === 'function' ? opts.onStatus : () => {};

  let fallbackSeed = null;
  const createSeed = typeof opts.createSeed === 'function' ? opts.createSeed : () => {
    if (fallbackSeed === null) fallbackSeed = (Math.floor(Number(now())) >>> 0);
    fallbackSeed = (fallbackSeed + 1) >>> 0;
    return fallbackSeed;
  };

  let disposed = false;
  let closed = false;
  let closedReason = null;
  let connecting = false;
  let ownPeer = null;
  let roomCode = null;
  let wantedSeats = 1;
  let requestedRoom = null;
  let relayUrl = null;
  let socket = null;
  let room = null;
  let mesh = null;
  let quality = null;
  let heldStart = null;
  let lastPhase = 'local';
  let pollTimer = null;
  let retryTimer = null;
  let reconnect = null;
  let leaving = false;

  /**
   * The current NetStatus, reading the lockstep live while a match runs.
   * @returns {object} A NetStatus plus `reason` and `peer`.
   */
  function liveStatus() {
    const rtt = quality === null ? 0 : quality.rttMs();
    if (closed) {
      return {
        phase: 'closed', delayTicks: 0, rttMs: rtt, stalledTicks: 0, waitingFor: [],
        roomCode, reason: closedReason ?? 'lost', peer: ownPeer,
      };
    }
    if (room !== null) {
      const transport = room.getTransport();
      if (transport !== null) {
        const current = transport.status();
        return {
          phase: current.phase,
          delayTicks: current.delayTicks,
          rttMs: rtt,
          stalledTicks: current.stalledTicks,
          waitingFor: Array.isArray(current.waitingFor) ? [...current.waitingFor] : [],
          roomCode: current.roomCode ?? roomCode,
          reason: current.phase === 'closed' ? (closedReason ?? 'lost') : null,
          peer: ownPeer,
        };
      }
      return {
        phase: 'lobby', delayTicks: 0, rttMs: rtt, stalledTicks: 0, waitingFor: [],
        roomCode, reason: null, peer: ownPeer,
      };
    }
    if (connecting) {
      return {
        phase: 'connecting', delayTicks: 0, rttMs: rtt, stalledTicks: 0, waitingFor: [],
        roomCode, reason: null, peer: ownPeer,
      };
    }
    return {
      phase: 'local', delayTicks: 0, rttMs: rtt, stalledTicks: 0, waitingFor: [],
      roomCode: null, reason: null, peer: ownPeer,
    };
  }

  /** Calls onStatus once when the phase differs from the last reported one. */
  function notifyStatusIfChanged() {
    const current = liveStatus();
    if (current.phase === lastPhase) return current;
    lastPhase = current.phase;
    notifyStatus(current);
    return current;
  }

  /** Stops the 500 ms phase poll. */
  function stopPoll() {
    if (pollTimer === null) return;
    stopTimer(pollTimer);
    pollTimer = null;
  }

  /** Stops the pending reconnect wait. */
  function stopRetry() {
    if (retryTimer === null) return;
    stopTimer(retryTimer);
    retryTimer = null;
  }

  /** Arms the phase poll for the next 500 ms. */
  function schedulePoll() {
    if (disposed || closed || room === null || pollTimer !== null) return;
    pollTimer = startTimer(() => {
      pollTimer = null;
      if (disposed || closed || room === null) return;
      const current = liveStatus();
      if (current.phase === 'closed') {
        finishClosed('lost');
        return;
      }
      notifyStatusIfChanged();
      if (!disposed && !closed && room !== null) schedulePoll();
    }, POLL_MS);
  }

  /** Releases the room, mesh, quality tracker and socket without reporting anything. */
  function releaseActive() {
    stopPoll();
    stopRetry();
    if (room !== null) {
      room.dispose();
      room = null;
    }
    if (mesh !== null) {
      mesh.dispose();
      mesh = null;
    }
    if (quality !== null) {
      quality.dispose();
      quality = null;
    }
    if (socket !== null) {
      socket.close();
      socket = null;
    }
    heldStart = null;
  }

  /**
   * Ends the session once, with a reason and the closed callback.
   * @param {string} reason Why it ended.
   * @returns {void}
   */
  function finishClosed(reason) {
    if (closed) return;
    closed = true;
    closedReason = normalizeReason(reason);
    connecting = false;
    reconnect = null;
    releaseActive();
    ownPeer = null;
    if (!disposed) notifyStatusIfChanged();
  }

  /** Handles the room authority closing itself: host left, or this peer left. */
  function handleRoomClosed(reason, sourceRoom) {
    if (disposed || closed) return;
    if (room !== null && room !== sourceRoom) return;
    finishClosed(reason);
  }

  /**
   * Starts a new socket, either the first one or a reconnect try.
   * @param {boolean} isRetry True for a reconnect try.
   * @returns {void}
   */
  function openSocket(isRetry) {
    if (disposed || closed) return;
    const Socket = opts.WebSocket === undefined ? globalThis.WebSocket : opts.WebSocket;
    const targetRoom = isRetry && reconnect !== null ? reconnect.room : requestedRoom;
    const targetSeats = isRetry && reconnect !== null ? reconnect.seats : wantedSeats;
    let handle = null;

    const current = () => handle === socket;

    handle = createRelaySocket({
      url: relayUrl,
      WebSocket: Socket,
      setTimeout: startTimer,
      clearTimeout: stopTimer,
      onOpen: () => {
        if (!current() || disposed || closed) return;
        handle.send({
          type: 'hello',
          protocol: NET.protocol,
          contract: CONTRACT_VERSION,
          rulesHash: RULES_HASH,
          room: targetRoom,
          seats: targetSeats,
        });
      },
      onText: (text) => {
        if (!current() || disposed || closed) return;
        handleText(text);
      },
      onClosed: (reason) => {
        if (!current() || disposed || closed) return;
        handleSocketClosed(reason, handle);
      },
    });
    socket = handle;
  }

  /** Parses and routes one relay text. Rubbish is ignored without throwing. */
  function handleText(text) {
    if (typeof text !== 'string') return;
    if (text.length > NET.maxMessageBytes || utf8Bytes(text) > NET.maxMessageBytes) return;
    let envelope;
    try {
      envelope = JSON.parse(text);
    } catch {
      if (room !== null) room.receiveText(text);
      return;
    }
    if (envelope === null || typeof envelope !== 'object' || Array.isArray(envelope)
      || Object.keys(envelope).length !== 2 || !Object.hasOwn(envelope, 'from')
      || !Object.hasOwn(envelope, 'msg')) {
      if (room !== null) room.receiveText(text);
      return;
    }
    const { from, msg } = envelope;
    if (msg === null || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
      if (room !== null) room.receiveText(text);
      return;
    }
    if (from === -1) {
      if (!isNetMessage(msg)) return;
      handleRelayMessage(msg, socket);
      return;
    }
    if (!Number.isInteger(from) || from < 0 || from >= MAX_PLAYERS) {
      if (room !== null) room.receiveText(text);
      return;
    }
    if (!isNetMessage(msg)) return;
    if (room === null) return;
    handlePeerMessage(from, msg, text);
  }

  /** Handles a relay-owned message, which can only be a welcome or a refusal. */
  function handleRelayMessage(msg, source) {
    if (msg.type === 'welcome') {
      if (!connecting || room !== null) return;
      if (!Number.isInteger(msg.peer) || msg.peer < 0 || msg.peer >= MAX_PLAYERS) return;
      if (!Array.isArray(msg.seats) || msg.seats.length === 0
        || msg.seats.some((seat) => !Number.isInteger(seat) || seat < 0 || seat >= MAX_PLAYERS)) return;
      handleWelcome(msg, source);
      return;
    }
    if (msg.type === 'refused') {
      handleRefused(msg.reason, source);
    }
  }

  /** Handles a welcome: builds the mesh, quality tracker and room, or rejects a hostless room. */
  function handleWelcome(msg, source) {
    const joinedExisting = reconnect !== null || requestedRoom !== null;
    if (joinedExisting && msg.peer === 0) {
      leaving = true;
      try {
        source.send({ type: 'bye' });
      } finally {
        leaving = false;
      }
      finishClosed('host left');
      return;
    }

    stopRetry();
    reconnect = null;
    const self = msg.peer;
    const code = msg.room;
    ownPeer = self;
    roomCode = code;
    wantedSeats = Array.isArray(msg.seats) ? msg.seats.length : wantedSeats;
    connecting = false;
    closed = false;
    closedReason = null;
    heldStart = null;

    const sock = source;
    let meshInstance = null;
    let roomInstance = null;
    let earlyLobby = null;
    let hasEarlyLobby = false;
    const sendRoom = (message) => {
      if (meshInstance !== null && meshInstance.send(message)) return;
      sock.send(message);
    };

    meshInstance = createWebRtcMesh({
      self,
      sendRelay: (message) => sock.send(message),
      onMessage: (from, message) => {
        if (roomInstance !== null) roomInstance.receiveText(JSON.stringify({ from, msg: message }));
      },
      RTCPeerConnection: opts.RTCPeerConnection,
      setTimeout: startTimer,
      clearTimeout: stopTimer,
      now,
    });
    mesh = meshInstance;

    quality = createQuality({
      send: (message) => sock.send(message),
      now,
      setTimeout: startTimer,
      clearTimeout: stopTimer,
    });

    roomInstance = createRoom({
      self,
      room: code,
      seats: msg.seats,
      send: sendRoom,
      now,
      reduceLobby,
      canStart,
      toMatchConfig,
      createSeed,
      chooseDelay: () => pickDelay(quality === null ? [] : quality.medians()),
      onLobby: (lobby) => {
        if (roomInstance === null) {
          earlyLobby = lobby;
          hasEarlyLobby = true;
          return;
        }
        notifyLobby(lobby);
      },
      onStart: (info) => {
        if (meshInstance !== null) meshInstance.beginMatch(info.config.seed);
        notifyStart(info);
        notifyStatusIfChanged();
      },
      onClosed: (reason) => handleRoomClosed(reason, roomInstance),
    });
    room = roomInstance;
    if (hasEarlyLobby) notifyLobby(earlyLobby);

    schedulePoll();
    notifyStatusIfChanged();
  }

  /** Handles a refusal: a full lobby is retried after a drop, every other refusal is final. */
  function handleRefused(reason, source) {
    const mapped = normalizeReason(reason);
    if (reconnect !== null) {
      if (reason === 'full') {
        if (socket === source) socket = null;
        source.close();
        scheduleReconnect();
        return;
      }
      finishClosed(mapped);
      return;
    }
    finishClosed(mapped);
  }

  /** Schedules the next reconnect try, or closes as lost when all four were used. */
  function scheduleReconnect() {
    if (disposed || closed || reconnect === null) return;
    if (reconnect.tries >= RECONNECT_DELAYS_MS.length) {
      finishClosed('lost');
      return;
    }
    if (retryTimer !== null) return;
    const delay = RECONNECT_DELAYS_MS[reconnect.tries];
    retryTimer = startTimer(() => {
      retryTimer = null;
      if (disposed || closed || reconnect === null) return;
      reconnect.tries += 1;
      openSocket(true);
    }, delay);
  }

  /** Disposes the old room and waits for the next reconnect try with the same code and seats. */
  function beginReconnect() {
    const code = roomCode;
    const seats = wantedSeats;
    releaseActive();
    ownPeer = null;
    connecting = true;
    roomCode = code;
    reconnect = { room: code, seats, tries: 0 };
    notifyStatusIfChanged();
    scheduleReconnect();
  }

  /** Handles a socket that closed without this client asking for it. */
  function handleSocketClosed(reason, source) {
    if (disposed || closed || leaving || source !== socket) return;
    const mapped = normalizeReason(reason);
    socket = null;

    if (reconnect !== null) {
      if (FINAL_REASONS.has(mapped)) {
        finishClosed(mapped);
        return;
      }
      scheduleReconnect();
      return;
    }

    if (room !== null) {
      const isGuest = ownPeer !== null && ownPeer !== 0;
      const inLobby = room.getTransport() === null;
      if (mapped !== 'lost') {
        finishClosed(mapped);
        return;
      }
      if (isGuest && inLobby) {
        beginReconnect();
        return;
      }
      finishClosed(mapped);
      return;
    }

    finishClosed(mapped);
  }

  /** Handles one validated message from another peer, with hello, signal, start and bye hooks. */
  function handlePeerMessage(from, msg, text) {
    if (room === null) return;

    if (msg.type === 'hello') {
      if (mesh !== null) mesh.addPeer(from);
      if (quality !== null) quality.addPeer(from);
      room.receiveText(text);
      return;
    }

    if (msg.type === 'signal') {
      if (mesh !== null && mesh.receiveSignal(from, msg)) return;
      if (quality !== null) quality.receiveSignal(from, msg);
      if (heldStart !== null) return;
      if (room !== null) room.receiveText(text);
      return;
    }

    if (from === 0 && msg.type === 'start' && room.getTransport() !== null) {
      heldStart = text;
      notifyNextMatch();
      return;
    }

    if (from === 0 && msg.type === 'lobby' && heldStart !== null) {
      heldStart = null;
    }

    if (heldStart !== null && MATCH_TYPES.has(msg.type)) return;

    if (msg.type === 'bye') {
      const currentRoom = room;
      const currentMesh = mesh;
      const currentQuality = quality;
      currentRoom.receiveText(text);
      if (currentMesh !== null) currentMesh.removePeer(from);
      if (currentQuality !== null) currentQuality.removePeer(from);
      return;
    }

    room.receiveText(text);
  }

  /**
   * Opens the relay and starts a new session. Only this method opens a socket or a peer connection.
   * @param {{relay: string, room: string|null, seats: number}} args Relay address, room to join or null, seat count.
   * @returns {void}
   */
  function connect(args = {}) {
    if (disposed) return;
    const relay = args?.relay;
    const joinRoom = args?.room ?? null;
    const seats = args?.seats ?? 1;

    releaseActive();
    closed = false;
    closedReason = null;
    connecting = true;
    ownPeer = null;
    heldStart = null;
    reconnect = null;
    relayUrl = relay;
    requestedRoom = joinRoom;
    wantedSeats = seats;
    roomCode = joinRoom;

    notifyStatusIfChanged();
    if (disposed || closed) return;
    openSocket(false);
  }

  /** Sends a lobby action to the host authority. */
  function dispatch(action) {
    if (disposed || closed || room === null) return;
    room.dispatch(action);
  }

  /** Host only: asks the room authority to start a match. */
  function start() {
    if (disposed || closed || room === null) return;
    room.start();
    notifyStatusIfChanged();
  }

  /** Ends the running match and immediately enters a start that waited for it. */
  function endMatch() {
    if (disposed || closed || room === null) return;
    const kept = heldStart;
    heldStart = null;
    const currentRoom = room;
    currentRoom.endMatch();
    if (mesh !== null) mesh.endMatch();
    if (kept !== null && room === currentRoom && !closed && !disposed) {
      currentRoom.receiveText(kept);
    }
    if (!disposed && !closed) notifyStatusIfChanged();
  }

  /** Leaves the room. While still connecting this closes immediately with reason 'left'. */
  function leave() {
    if (disposed || closed) return;
    if (room !== null) {
      leaving = true;
      try {
        room.leave();
      } finally {
        leaving = false;
      }
      if (!closed) finishClosed('left');
      return;
    }
    finishClosed('left');
  }

  /** Returns the current lobby, or null before welcome and after closing. */
  function getLobby() {
    return room === null ? null : room.getLobby();
  }

  /** Returns the running lockstep transport, or null outside a match. */
  function getTransport() {
    return room === null ? null : room.getTransport();
  }

  /** Returns a fresh status object with phase, quality, delay, reason and peer. */
  function status() {
    return liveStatus();
  }

  /** Releases everything without callbacks, bye or a close report. Safe to repeat. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    const wasClosed = closed;
    const previousReason = closedReason;
    const previousPhase = lastPhase;
    stopPoll();
    stopRetry();
    if (room !== null) {
      room.dispose();
      room = null;
    }
    if (mesh !== null) {
      mesh.dispose();
      mesh = null;
    }
    if (quality !== null) {
      quality.dispose();
      quality = null;
    }
    if (socket !== null) {
      socket.close();
      socket = null;
    }
    heldStart = null;
    reconnect = null;
    connecting = false;
    ownPeer = null;
    closed = true;
    closedReason = wasClosed ? previousReason : null;
    lastPhase = wasClosed ? previousPhase : 'closed';
  }

  return {
    connect,
    dispatch,
    start,
    endMatch,
    leave,
    getLobby,
    getTransport,
    status,
    dispose,
  };
}

/** Aliases kept for card N3 callers. */
export const createNetClient = createOnlineClient;
export const createClient = createOnlineClient;
