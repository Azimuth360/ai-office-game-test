/**
 * Room authority for online lobbies and matches over the room relay.
 *
 * The host (peer 0) owns the lobby. Other peers send lobby actions to it and only change their
 * local lobby when a validated `lobby` message arrives. Match messages are forwarded to the
 * lockstep transport of the running match. No sockets, clocks or random sources live here: the
 * caller injects `now`, the lobby functions, the seed and the delay chooser.
 */
import { MAX_PLAYERS } from '../contracts/constants.js';
import { NET, validateNetMessage } from '../contracts/net.js';
import { createLobbyState, validate } from '../contracts/types.js';
import { createLockstep, HOST_PEER } from './lockstep.js';

/** Lobby actions a non-host peer may use on a seat it owns. */
const NON_HOST_ACTIONS = new Set(['setChar', 'setPalette', 'setTeam', 'setAssist', 'setReady']);
const PEER_DEVICE = /^peer:([0-9]+):([0-9]+)$/;

/** UTF-8 byte length of a string, counting lone surrogates as three bytes. */
function utf8Bytes(text) {
  let n = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { n += 4; i += 1; } else n += 3;
    } else n += 3;
  }
  return n;
}

const isDelay = (value) => Number.isInteger(value) && value >= 1 && value <= NET.delayTicks.max;
const isUint = (value) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

/**
 * Reads the peer owning a seat from its LobbyState device id.
 * @param {object|null} lobby The lobby state.
 * @param {number} seatIndex Seat number 0-3.
 * @returns {number|null} The owning peer, or null for a bot, empty or foreign seat.
 */
function ownerAt(lobby, seatIndex) {
  if (!lobby || !Array.isArray(lobby.seats)) return null;
  const seat = lobby.seats[seatIndex];
  if (!seat || seat.kind !== 'human' || typeof seat.deviceId !== 'string') return null;
  const match = PEER_DEVICE.exec(seat.deviceId);
  if (!match) return null;
  const peer = Number(match[1]);
  const seatNumber = Number(match[2]);
  if (!Number.isInteger(peer) || peer < 0 || peer >= MAX_PLAYERS) return null;
  if (seatNumber !== seatIndex) return null;
  return peer;
}

/**
 * Validates and parses one relay envelope. Any problem returns null, never throws.
 * @param {string} text Raw relay text.
 * @returns {{from: number, msg: object}|null} The parsed envelope, or null.
 */
function parseEnvelope(text) {
  if (typeof text !== 'string') return null;
  if (text.length > NET.maxMessageBytes || utf8Bytes(text) > NET.maxMessageBytes) return null;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (Object.keys(parsed).length !== 2 || !Object.hasOwn(parsed, 'from') || !Object.hasOwn(parsed, 'msg')) return null;
  const { from, msg } = parsed;
  if (!Number.isInteger(from) || (from !== -1 && (from < 0 || from >= MAX_PLAYERS))) return null;
  if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) return null;
  try {
    if (validateNetMessage(msg).length !== 0) return null;
  } catch {
    return null;
  }
  return { from, msg };
}

/**
 * Creates a room for one online lobby and its matches.
 *
 * @param {object} [options]
 * @param {number} options.self This peer's number from welcome.
 * @param {string} options.room Room code from welcome.
 * @param {number[]} options.seats Seat numbers this peer owns, from welcome.
 * @param {(msg: object) => void} options.send Sends one protocol message to the relay.
 * @param {() => number} options.now Injected milliseconds clock.
 * @param {(state: object, action: object) => object} options.reduceLobby Pure lobby reducer.
 * @param {(state: object) => boolean} options.canStart Lobby start predicate.
 * @param {(state: object, seed: number) => object} options.toMatchConfig Lobby to MatchConfig converter.
 * @param {() => number} options.createSeed Returns a uint match seed.
 * @param {() => number} options.chooseDelay Returns a delay of 1 to NET.delayTicks.max.
 * @param {(state: object) => void} [options.onLobby] Called when the local lobby changes.
 * @param {(info: {config: object, delayTicks: number, owners: (number|null)[], transport: object}) => void} [options.onStart]
 * @param {(reason: string) => void} [options.onClosed]
 * @returns {{
 *   receiveText: (text: string) => void,
 *   dispatch: (action: object) => void,
 *   start: () => void,
 *   endMatch: () => void,
 *   leave: () => void,
 *   getLobby: () => object|null,
 *   getOwners: () => (number|null)[],
 *   getTransport: () => object|null,
 *   dispose: () => void,
 * }}
 */
export function createRoom(options) {
  if (options === undefined) throw new Error('not implemented until card N1/N3');
  const {
    self, room, seats, send, now, reduceLobby, canStart, toMatchConfig,
    createSeed, chooseDelay, onLobby, onStart, onClosed,
  } = options;
  const isHost = self === HOST_PEER;
  const sendMsg = typeof send === 'function' ? send : () => {};
  const clock = typeof now === 'function' ? now : () => 0;
  const notifyLobby = typeof onLobby === 'function' ? onLobby : () => {};
  const notifyStart = typeof onStart === 'function' ? onStart : () => {};
  const notifyClosed = typeof onClosed === 'function' ? onClosed : () => {};

  let lobby = null;
  let match = null;
  let closed = false;
  const waitingByes = new Set();

  /**
   * Reads the four seat owners from the current lobby.
   * @returns {(number|null)[]} Peer number per seat, or null.
   */
  function getOwners() {
    return Array.from({ length: MAX_PLAYERS }, (_, seat) => ownerAt(lobby, seat));
  }

  /**
   * Sends the current lobby state to the relay.
   * @returns {void}
   */
  function sendLobby() {
    sendMsg({ type: 'lobby', state: lobby });
  }

  /**
   * Leaves every seat currently owned by `peer` in the host lobby.
   * @param {number} peer Peer number.
   * @returns {boolean} Whether the lobby changed.
   */
  function leavePeerSeats(peer) {
    let changed = false;
    for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
      if (ownerAt(lobby, seat) !== peer) continue;
      const next = reduceLobby(lobby, { type: 'leave', seat, value: null });
      if (next !== lobby) {
        lobby = next;
        changed = true;
      }
    }
    return changed;
  }

  /** @param {number} peer @returns {boolean} */
  function peerJoined(peer) {
    for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
      if (ownerAt(lobby, seat) === peer) return true;
    }
    return false;
  }

  /**
   * Host-side hello: the relay gives a newcomer the lowest free seats.
   * @param {number} from Newcomer peer number.
   * @param {object} msg A validated hello.
   * @returns {void}
   */
  function handleHello(from, msg) {
    if (!isHost || closed || from === HOST_PEER || from < 0) return;
    if (match !== null || !lobby || peerJoined(from)) return;
    const count = msg.seats;
    if (!Number.isInteger(count) || count < 1 || count > MAX_PLAYERS) return;
    const free = [];
    for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
      if (lobby.seats[seat].kind !== 'human') free.push(seat);
    }
    if (free.length < count) return;
    let nextLobby = lobby;
    for (let i = 0; i < count; i += 1) {
      const seat = free[i];
      const joined = reduceLobby(nextLobby, { type: 'join', seat, value: `peer:${from}:${seat}` });
      if (joined === nextLobby) return;
      nextLobby = joined;
    }
    lobby = nextLobby;
    sendLobby();
    notifyLobby(lobby);
  }

  /**
   * Applies one lobby action through the host authority.
   * @param {number} from Peer that sent or dispatched the action.
   * @param {object} action A LobbyAction-shaped object.
   * @returns {boolean} Whether the lobby changed.
   */
  function applyAction(from, action) {
    if (closed || !isHost || match !== null) return false;
    if (action === null || typeof action !== 'object' || Array.isArray(action)) return false;
    if (typeof action.type !== 'string') return false;
    if (action.type === 'join' || action.type === 'leave') return false;
    if (from !== HOST_PEER) {
      if (!NON_HOST_ACTIONS.has(action.type)) return false;
      if (!Number.isInteger(action.seat) || action.seat < 0 || action.seat >= MAX_PLAYERS) return false;
      if (ownerAt(lobby, action.seat) !== from) return false;
    }
    const next = reduceLobby(lobby, action);
    if (next === lobby) return false;
    lobby = next;
    sendLobby();
    notifyLobby(lobby);
    return true;
  }

  /**
   * Disposes the running lockstep and calls the closed callback once.
   * @param {string} reason Why the room closed.
   * @returns {void}
   */
  function closeRoom(reason) {
    if (closed) return;
    closed = true;
    if (match !== null) match.transport.dispose();
    notifyClosed(reason);
  }

  /**
   * Starts a match with owners from the current lobby and a fresh lockstep.
   * @param {object} config A valid MatchConfig.
   * @param {number} delayTicks Delay 1 to NET.delayTicks.max.
   * @returns {boolean} Whether the match started.
   */
  function startMatch(config, delayTicks) {
    const owners = getOwners();
    if (!owners.includes(self) || !owners.includes(HOST_PEER)) return false;
    let transport;
    try {
      transport = createLockstep({
        self, owners, delayTicks, send: sendMsg, now: clock, roomCode: room,
      });
    } catch {
      return false;
    }
    match = { config, delayTicks, owners, transport };
    notifyStart({ config, delayTicks, owners, transport });
    return true;
  }

  /**
   * Handles a validated bye message.
   * @param {number} from Peer number.
   * @param {object} msg The bye message.
   * @returns {void}
   */
  function handleBye(from, msg) {
    if (!isHost && from === HOST_PEER) {
      if (match !== null) match.transport.receive(from, msg);
      closeRoom('host left');
      return;
    }
    if (match !== null) {
      match.transport.receive(from, msg);
      if (isHost && from !== HOST_PEER) waitingByes.add(from);
      return;
    }
    if (isHost && from !== HOST_PEER && from >= 0) {
      const changed = leavePeerSeats(from);
      if (changed) {
        sendLobby();
        notifyLobby(lobby);
      }
    }
  }

  /**
   * Receives one relay envelope. Rubbish is ignored without throwing or changing state.
   * @param {string} text Raw envelope text from the relay.
   * @returns {void}
   */
  function receiveText(text) {
    if (closed) return;
    const envelope = parseEnvelope(text);
    if (envelope === null) return;
    const { from, msg } = envelope;

    if (msg.type === 'hello') {
      if (isHost) handleHello(from, msg);
      return;
    }
    if (msg.type === 'lobby') {
      if (!isHost && from === HOST_PEER) {
        try {
          if (validate('LobbyState', msg.state).length !== 0) return;
        } catch {
          return;
        }
        lobby = msg.state;
        notifyLobby(lobby);
      }
      return;
    }
    if (msg.type === 'start') {
      if (!isHost && from === HOST_PEER && match === null && !closed) {
        try {
          if (validate('MatchConfig', msg.config).length !== 0) return;
        } catch {
          return;
        }
        if (!isDelay(msg.delayTicks)) return;
        startMatch(msg.config, msg.delayTicks);
      }
      return;
    }
    if (msg.type === 'action') {
      if (isHost) applyAction(from, msg.action);
      return;
    }
    if (msg.type === 'bye') {
      handleBye(from, msg);
      return;
    }
    if (msg.type === 'welcome' || msg.type === 'refused') return;
    if (match === null || from < 0) return; // match messages before start are lost
    if (msg.type === 'input' || msg.type === 'hash' || msg.type === 'drop') {
      match.transport.receive(from, msg);
      return;
    }
    if (msg.type === 'signal') {
      const data = msg.data;
      if (data !== null && typeof data === 'object' && !Array.isArray(data) && Object.hasOwn(data, 'lockstep')) {
        match.transport.receive(from, msg);
      }
    }
  }

  /**
   * Sends one lobby action (non-host) or applies it through the host authority.
   * @param {object} action A LobbyAction.
   * @returns {void}
   */
  function dispatch(action) {
    if (closed) return;
    if (isHost) {
      applyAction(HOST_PEER, action);
      return;
    }
    if (action === null || typeof action !== 'object' || Array.isArray(action)) return;
    let valid = false;
    try {
      valid = validate('LobbyAction', action).length === 0;
    } catch {
      valid = false;
    }
    if (!valid) return;
    sendMsg({ type: 'action', action });
  }

  /**
   * Host only: starts the match when the lobby allows it and none is running.
   * @returns {void}
   */
  function start() {
    if (closed || !isHost || match !== null) return;
    if (!lobby || typeof canStart !== 'function' || !canStart(lobby)) return;
    if (typeof createSeed !== 'function' || typeof toMatchConfig !== 'function'
      || typeof chooseDelay !== 'function') return;
    const seed = createSeed();
    if (!isUint(seed)) return;
    let config;
    try {
      config = toMatchConfig(lobby, seed);
      if (validate('MatchConfig', config).length !== 0) return;
    } catch {
      return;
    }
    const delayTicks = chooseDelay();
    if (!isDelay(delayTicks)) return;
    const owners = getOwners();
    if (!owners.includes(self) || !owners.includes(HOST_PEER)) return;
    sendMsg({ type: 'start', config, delayTicks });
    startMatch(config, delayTicks);
  }

  /**
   * Ends the running match. The host applies byes that waited and sends the lobby again.
   * @returns {void}
   */
  function endMatch() {
    if (closed || match === null) return;
    match.transport.dispose();
    match = null;
    if (!isHost) return;
    let changed = false;
    for (const peer of waitingByes) changed = leavePeerSeats(peer) || changed;
    waitingByes.clear();
    sendLobby();
    if (changed) notifyLobby(lobby);
  }

  /**
   * Leaves the room: sends bye, disposes the lockstep and closes. Safe to call once.
   * @returns {void}
   */
  function leave() {
    if (closed) return;
    sendMsg({ type: 'bye' });
    closeRoom('left');
  }

  /**
   * Releases the lockstep and closes the room without sending bye.
   * @returns {void}
   */
  function dispose() {
    if (closed) {
      if (match !== null) match.transport.dispose();
      return;
    }
    closed = true;
    if (match !== null) match.transport.dispose();
  }

  if (isHost) {
    lobby = createLobbyState({ roomCode: room });
    if (Array.isArray(seats)) {
      for (const seat of seats) {
        if (!Number.isInteger(seat) || seat < 0 || seat >= MAX_PLAYERS) continue;
        const joined = reduceLobby(lobby, { type: 'join', seat, value: `peer:${self}:${seat}` });
        if (joined !== lobby) lobby = joined;
      }
    }
    notifyLobby(lobby);
  }

  return {
    receiveText,
    dispatch,
    start,
    endMatch,
    leave,
    getLobby: () => lobby,
    getOwners,
    getTransport: () => (match === null ? null : match.transport),
    dispose,
  };
}

/** Aliases kept for card N1 callers that use the authority name. */
export const createRoomAuthority = createRoom;
export const createRoomManager = createRoom;
