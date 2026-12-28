// Pure words and formatting helpers for the online screens and overlay.
// No DOM nodes, sockets, timers or browser globals live here.

import { CHARACTER_NAMES, TICK_RATE } from '../../contracts/constants.js';
import { NET } from '../../contracts/net.js';

const PEER_DEVICE = /^peer:([0-9]+):([0-9]+)$/;

/** Shown when a closed phase carries no reason we know. */
export const LOST_REASON_MESSAGE = 'The connection was lost';

/** Exact hint shown when a secure page is given a plain ws:// address. */
export const SECURE_WS_ERROR = 'This page is secure, so the address must start with wss://';

/** Player-facing text for every closed reason the relay or app may send. */
export const REASON_MESSAGES = Object.freeze({
  'no room': 'No room has this code',
  full: 'The room is full',
  started: 'This room has already started. Ask for a new room',
  wait: 'Too many tries. Wait a moment',
  version: 'The two computers run different versions of the game. Reload both pages',
  busy: 'The relay is busy',
  seats: 'Take a seat before you go online',
  'too fast': 'The relay ended the connection',
  'bad message': 'The relay ended the connection',
  'not allowed': 'The relay ended the connection',
  'host left': 'The host has left',
  left: 'You left the room',
});

/** Alias kept descriptive for callers that read the reason table. */
export const REASONS = REASON_MESSAGES;

/**
 * Turns a raw closed reason into plain words. Unknown and missing reasons become the lost text.
 *
 * @param {*} reason raw reason from NetStatus
 * @returns {string} player-facing sentence
 */
export function reasonMessage(reason) {
  if (typeof reason === 'string' && Object.hasOwn(REASON_MESSAGES, reason)) {
    return REASON_MESSAGES[reason];
  }
  return LOST_REASON_MESSAGE;
}

/** Alias for reasonMessage. */
export const reasonText = reasonMessage;

/**
 * Clamps a value to a finite non-negative number.
 *
 * @param {*} value candidate number
 * @returns {number} safe number, 0 when unusable
 */
function safeNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Connection quality word for a round-trip time.
 *
 * @param {*} rttMs round-trip milliseconds
 * @returns {'Great'|'Good'|'Fair'|'Poor'} quality word
 */
export function qualityWord(rttMs) {
  const rtt = safeNumber(rttMs);
  if (rtt <= 60) return 'Great';
  if (rtt <= 120) return 'Good';
  if (rtt <= 200) return 'Fair';
  return 'Poor';
}

/**
 * Formats the connection quality as word and milliseconds, for example "Good, 85 ms".
 *
 * @param {*} rttMs round-trip milliseconds
 * @returns {string} player-facing quality line
 */
export function formatQuality(rttMs) {
  const rtt = safeNumber(rttMs);
  return `${qualityWord(rtt)}, ${Math.round(rtt)} ms`;
}

/**
 * Converts input delay ticks to milliseconds.
 *
 * @param {*} delayTicks delay in ticks
 * @returns {number} delay in whole milliseconds
 */
export function delayMs(delayTicks) {
  const ticks = Number.isFinite(delayTicks) && delayTicks > 0 ? Math.trunc(delayTicks) : 0;
  return Math.round((ticks * 1000) / TICK_RATE);
}

/**
 * Formats the input delay, for example "Input delay 3 ticks (50 ms)".
 *
 * @param {*} delayTicks delay in ticks
 * @returns {string} player-facing delay line
 */
export function formatDelay(delayTicks) {
  const ticks = Number.isFinite(delayTicks) && delayTicks > 0 ? Math.trunc(delayTicks) : 0;
  return `Input delay ${ticks} ticks (${delayMs(ticks)} ms)`;
}

/**
 * Number of stalled ticks before the waiting notice appears.
 *
 * @returns {number} whole ticks
 */
export function waitNoticeTicks() {
  return Math.ceil((NET.waitNoticeMs * TICK_RATE) / 1000);
}

/**
 * Number of stalled ticks before a bot takes over.
 *
 * @returns {number} whole ticks
 */
export function dropAfterTicks() {
  return Math.ceil((NET.dropAfterMs * TICK_RATE) / 1000);
}

/**
 * Whole seconds left before a bot takes over, never below zero.
 *
 * @param {*} stalledTicks ticks since the stall began
 * @returns {number} seconds remaining
 */
export function stallCountdownSeconds(stalledTicks) {
  const ticks = safeNumber(stalledTicks);
  return Math.max(0, Math.ceil((dropAfterTicks() - ticks) / TICK_RATE));
}

/**
 * Formats the bot takeover countdown, for example "A bot takes over in 7 s".
 *
 * @param {*} stalledTicks ticks since the stall began
 * @returns {string} player-facing countdown line
 */
export function formatCountdown(stalledTicks) {
  return `A bot takes over in ${stallCountdownSeconds(stalledTicks)} s`;
}

/**
 * Reads the known short character name, or null for an unknown id.
 *
 * @param {*} charId character id
 * @returns {string|null} short name such as Pipla, or null
 */
function knownCharacterName(charId) {
  if (typeof charId !== 'string' || !Object.hasOwn(CHARACTER_NAMES, charId)) return null;
  const full = CHARACTER_NAMES[charId];
  if (typeof full !== 'string' || full === '') return null;
  return full.split(' ')[0];
}

/**
 * Short character name for a seat, with a safe fallback.
 *
 * @param {*} charId character id
 * @returns {string} readable short name
 */
export function characterShortName(charId) {
  return knownCharacterName(charId) ?? 'Player';
}

/**
 * Reads the owning peer number from a seat device id, or null.
 *
 * @param {*} seat LobbySeat-shaped object
 * @returns {number|null} peer number when the device id names one
 */
export function peerOfSeat(seat) {
  if (!seat || typeof seat !== 'object' || typeof seat.deviceId !== 'string') return null;
  const match = PEER_DEVICE.exec(seat.deviceId);
  if (!match) return null;
  const peer = Number(match[1]);
  return Number.isInteger(peer) && peer >= 0 ? peer : null;
}

/**
 * Builds one room seat line, for example "P2 Pipla, online, ready" or "Bot".
 *
 * @param {*} seat LobbySeat-shaped object, missing for an empty seat
 * @param {number} index seat number 0-3
 * @param {*} net NetStatus or null
 * @returns {string} player-facing seat line
 */
export function seatLine(seat, index, net) {
  const seatIndex = Number.isInteger(index) && index >= 0 ? index : 0;
  const safeSeat = seat && typeof seat === 'object' ? seat : { kind: 'off' };
  if (safeSeat.kind === 'bot') return 'Bot';
  if (safeSeat.kind !== 'human') return 'Empty';
  const name = characterShortName(safeSeat.charId);
  const ready = safeSeat.ready === true ? 'ready' : 'not ready';
  const ownPeer = net && typeof net === 'object' && Number.isInteger(net.peer) ? net.peer : null;
  if (ownPeer === null) return `${name}, ${ready}`;
  const peer = peerOfSeat(safeSeat);
  if (peer === null || peer === ownPeer) {
    return `P${seatIndex + 1} ${name}, this computer`;
  }
  return `P${seatIndex + 1} ${name}, online, ${ready}`;
}

/**
 * Picks the room code carried by the net status or lobby.
 *
 * @param {*} net NetStatus or null
 * @param {*} lobby LobbyState or null
 * @returns {string} room code, or an empty string when absent
 */
export function roomCodeOf(net, lobby) {
  if (net && typeof net === 'object' && typeof net.roomCode === 'string' && net.roomCode !== '') {
    return net.roomCode;
  }
  if (lobby && typeof lobby === 'object' && typeof lobby.roomCode === 'string' && lobby.roomCode !== '') {
    return lobby.roomCode;
  }
  return '';
}

/**
 * Builds the accessible room code label, for example "Room code B C D F G".
 *
 * @param {*} code room code
 * @returns {string} aria-label text
 */
export function roomCodeAriaLabel(code) {
  const letters = typeof code === 'string' ? [...code] : [];
  return letters.length > 0 ? `Room code ${letters.join(' ')}` : 'Room code';
}

/**
 * Builds the waiting line from the missing seat numbers.
 *
 * @param {*} waitingFor array of seat numbers
 * @param {*} lobby LobbyState or null
 * @returns {string} player-facing waiting line
 */
export function formatWaitingFor(waitingFor, lobby) {
  const list = Array.isArray(waitingFor) ? waitingFor : [];
  const seats = lobby && typeof lobby === 'object' && Array.isArray(lobby.seats) ? lobby.seats : [];
  const names = [];
  const seen = new Set();
  for (const raw of list) {
    if (!Number.isInteger(raw) || raw < 0 || seen.has(raw)) continue;
    seen.add(raw);
    const seat = seats[raw];
    const name = seat && typeof seat === 'object' ? knownCharacterName(seat.charId) : null;
    names.push(name === null ? `P${raw + 1}` : `P${raw + 1} ${name}`);
  }
  if (names.length === 0) return 'Waiting for players';
  if (names.length === 1) return `Waiting for ${names[0]}`;
  if (names.length === 2) return `Waiting for ${names[0]} and ${names[1]}`;
  return `Waiting for ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Builds the small lobby line shown over other screens, for example
 * "Room BCDFG, Good, 85 ms".
 *
 * @param {*} net NetStatus or null
 * @param {*} lobby LobbyState or null
 * @returns {string} player-facing room line
 */
export function formatRoomLine(net, lobby) {
  const safeNet = net && typeof net === 'object' ? net : {};
  const code = roomCodeOf(safeNet, lobby);
  const quality = formatQuality(safeNet.rttMs);
  return code === '' ? `Room, ${quality}` : `Room ${code}, ${quality}`;
}

/**
 * Checks and normalizes a relay address.
 *
 * @param {*} text raw address text
 * @param {*} secure true when the current page is https
 * @returns {{url: string}|{error: string}} normalized url or player-facing error
 */
export function checkRelay(text, secure) {
  if (typeof text !== 'string') return { error: 'Enter a relay address' };
  const trimmed = text.trim();
  if (trimmed === '') return { error: 'Enter a relay address' };
  const match = /^(wss?):\/\/(.*)$/i.exec(trimmed);
  if (match === null) return { error: 'The address must start with ws:// or wss://' };
  const scheme = match[1].toLowerCase();
  if (secure === true && scheme === 'ws') {
    return { error: SECURE_WS_ERROR };
  }
  if (/\s/.test(trimmed)) return { error: 'The address cannot contain spaces' };
  const rest = match[2];
  const slash = rest.search(/[/?#]/);
  const authority = slash === -1 ? rest : rest.slice(0, slash);
  if (authority === '') return { error: 'The address needs a host' };
  if (authority.includes('@')) {
    return { error: 'The address cannot include a user name or password' };
  }
  let host = '';
  let port = '';
  const bracketed = authority.startsWith('[');
  if (bracketed) {
    const end = authority.indexOf(']');
    if (end < 0) return { error: 'The address needs a host' };
    host = authority.slice(1, end);
    const tail = authority.slice(end + 1);
    if (tail !== '') {
      if (!tail.startsWith(':')) return { error: 'The address needs a valid port' };
      port = tail.slice(1);
    }
  } else {
    const colon = authority.lastIndexOf(':');
    if (colon >= 0) {
      host = authority.slice(0, colon);
      port = authority.slice(colon + 1);
    } else {
      host = authority;
    }
  }
  if (host === '') return { error: 'The address needs a host' };
  if (port === '' && authority.endsWith(':')) return { error: 'The address needs a valid port' };
  if (port !== '') {
    if (!/^[0-9]+$/.test(port)) return { error: 'The address needs a valid port' };
    const portNumber = Number(port);
    if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      return { error: 'The address needs a valid port' };
    }
  }
  if (!bracketed && !/^[A-Za-z0-9._:-]+$/.test(host)) {
    return { error: 'The address needs a host' };
  }
  return { url: `${scheme}://${rest}` };
}

/**
 * Reads the page location from the owning document, if any.
 *
 * @param {*} doc owning document
 * @returns {object|null} location-like object or null
 */
function pageLocation(doc) {
  try {
    const view = doc && typeof doc === 'object' ? doc.defaultView : null;
    const location = view && typeof view === 'object' ? view.location : null;
    return location && typeof location === 'object' ? location : null;
  } catch {
    return null;
  }
}

/**
 * True when the owning page is served over https.
 *
 * @param {*} doc owning document
 * @returns {boolean} whether plain ws:// must be refused
 */
export function isSecurePage(doc) {
  const location = pageLocation(doc);
  return Boolean(location && location.protocol === 'https:');
}

/**
 * Default relay address for the page's location.
 *
 * @param {*} doc owning document
 * @returns {string} relay address
 */
export function defaultRelay(doc) {
  const location = pageLocation(doc);
  const hostname = location && typeof location.hostname === 'string' ? location.hostname : '';
  if (hostname !== '') {
    if (location.protocol === 'https:') return `wss://${hostname}`;
    if (location.protocol === 'http:') return `ws://${hostname}:8787`;
  }
  return 'ws://localhost:8787';
}
