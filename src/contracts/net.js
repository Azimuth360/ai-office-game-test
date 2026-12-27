// FROZEN after CX1 (contracts v2). Transport format: frame packing, message shapes, room codes. No sockets here.
import { deepFreeze } from './constants.js';
import { check } from './types.js';

export const NET = deepFreeze({
  protocol: 1, delayTicks: { lan: 3, internet: 6, max: 12 }, hashEvery: 60, maxMessageBytes: 16384,
  waitNoticeMs: 1000, dropAfterMs: 10000, roomCodeLength: 5, roomCodeAlphabet: 'BCDFGHJKLMNPQRSTVWXZ23456789',
});

// Truncating (not rounding) keeps the move vector inside length 1. The nudge makes packing repeatable.
const toByte = (v) => Math.trunc(v * 127 + (v < 0 ? -1e-6 : 1e-6)) & 255;
const fromByte = (b) => ((b << 24) >> 24) / 127;

/** InputFrame -> uint32. */
export const packFrame = (f) => ((toByte(f.moveX) << 24) | (toByte(f.moveZ) << 16)
  | ((f.held & 255) << 8) | (f.pressed & 255)) >>> 0;

export const unpackFrame = (n) => ({
  moveX: fromByte((n >>> 24) & 255), moveZ: fromByte((n >>> 16) & 255), held: (n >>> 8) & 255, pressed: n & 255,
});

export const NET_SCHEMAS = deepFreeze({
  hello: { protocol: 'uint', contract: 'uint', rulesHash: 'str', room: 'str?', seats: 'uint' },
  welcome: { peer: 'uint', room: 'str', seats: ['uint'] },
  refused: { reason: 'str' },
  lobby: { state: 'LobbyState' },
  action: { action: 'LobbyAction' },
  start: { config: 'MatchConfig', delayTicks: 'uint' },
  input: { seat: 'uint', firstTick: 'uint', frames: ['uint'] },
  hash: { tick: 'uint', hash: 'str' },
  drop: { seat: 'uint', atTick: 'uint' },
  signal: { to: 'uint', data: 'json' },
  bye: {},
});

/**
 * Shape check only. Also run validate() on the nested LobbyState or MatchConfig for the cross-field rules.
 * @returns {string[]} empty when valid
 */
export function validateNetMessage(msg) {
  if (msg === null || typeof msg !== 'object') return ['net: expected object'];
  if (!Object.hasOwn(NET_SCHEMAS, msg.type)) return [`net: unknown type "${msg.type}"`];
  return check(msg, { type: 'str', ...NET_SCHEMAS[msg.type] }, msg.type, []);
}

export const isRoomCode = (s) => typeof s === 'string' && s.length === NET.roomCodeLength
  && [...s].every((c) => NET.roomCodeAlphabet.includes(c));
