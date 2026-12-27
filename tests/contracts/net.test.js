import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NET, NET_SCHEMAS, isRoomCode, packFrame, unpackFrame, validateNetMessage,
} from '../../src/contracts/net.js';
import {
  createInputFrame, createLobbyState, createMatchRules, createSlots, rngNext, validate,
} from '../../src/contracts/types.js';

const makeMatchConfig = (over = {}) => ({
  mode: 'battle', teamMode: 'ffa', arenaId: 'mossgear', seed: 123456789,
  slots: createSlots(['human']), roundsToWin: 3, campaignId: null, stage: 0, rules: createMatchRules(),
  ...over,
});

const VALID_MESSAGES = {
  hello: {
    type: 'hello', protocol: NET.protocol, contract: 2, rulesHash: 'deadbeef', room: null, seats: 4,
  },
  welcome: { type: 'welcome', peer: 0, room: 'BCD23', seats: [0, 1, 2, 3] },
  refused: { type: 'refused', reason: 'room full' },
  lobby: { type: 'lobby', state: createLobbyState() },
  action: { type: 'action', action: { type: 'setReady', seat: 0, value: true } },
  start: { type: 'start', config: makeMatchConfig(), delayTicks: 3 },
  input: { type: 'input', seat: 0, firstTick: 100, frames: [0, 123] },
  hash: { type: 'hash', tick: 60, hash: 'deadbeef' },
  drop: { type: 'drop', seat: 1, atTick: 120 },
  signal: { type: 'signal', to: 1, data: { sdp: 'offer', nested: [1, true, null] } },
  bye: { type: 'bye' },
};

const INVALID_MESSAGES = {
  hello: { ...VALID_MESSAGES.hello, protocol: -1 },
  welcome: { ...VALID_MESSAGES.welcome, room: 7 },
  refused: { ...VALID_MESSAGES.refused, reason: 5 },
  lobby: { type: 'lobby', state: { ...createLobbyState(), extra: 1 } },
  action: { type: 'action', action: { type: 'notAnAction', seat: 0, value: true } },
  start: { ...VALID_MESSAGES.start, delayTicks: -1 },
  input: { ...VALID_MESSAGES.input, frames: [-1] },
  hash: { ...VALID_MESSAGES.hash, tick: 'soon' },
  drop: { ...VALID_MESSAGES.drop, seat: -1 },
  signal: { ...VALID_MESSAGES.signal, to: null },
  bye: { type: 'bye', extra: 1 },
};

test('10,000 seeded frames unpack to valid frames and repack to the same number', () => {
  const holder = { rng: 0x51a7c0de };
  for (let i = 0; i < 10000; i++) {
    const angle = rngNext(holder) * Math.PI * 2;
    const magnitude = rngNext(holder);
    const frame = createInputFrame({
      moveX: Math.cos(angle) * magnitude,
      moveZ: Math.sin(angle) * magnitude,
      held: Math.floor(rngNext(holder) * 256),
      pressed: Math.floor(rngNext(holder) * 256),
    });
    const packed = packFrame(frame);
    assert.ok(Number.isInteger(packed) && packed >= 0 && packed <= 0xffffffff);
    const unpacked = unpackFrame(packed);
    assert.deepEqual(validate('InputFrame', unpacked), [], `frame ${i} should be valid`);
    assert.equal(packFrame(unpacked), packed, `frame ${i} should repack identically`);
  }
});

test('every net message type has a valid and an invalid case', () => {
  assert.deepEqual(
    Object.keys(VALID_MESSAGES).sort(),
    Object.keys(NET_SCHEMAS).sort(),
  );
  assert.deepEqual(
    Object.keys(INVALID_MESSAGES).sort(),
    Object.keys(NET_SCHEMAS).sort(),
  );
  for (const type of Object.keys(NET_SCHEMAS)) {
    assert.equal(VALID_MESSAGES[type].type, type);
    assert.deepEqual(validateNetMessage(VALID_MESSAGES[type]), [], `${type} valid case`);
    assert.ok(validateNetMessage(INVALID_MESSAGES[type]).length > 0, `${type} invalid case`);
  }
  assert.ok(validateNetMessage(null).length > 0);
  assert.ok(validateNetMessage({ type: 'not-a-message' }).some((e) => /unknown type/.test(e)));
});

test('a lobby message survives JSON round-tripping', () => {
  const message = VALID_MESSAGES.lobby;
  const text = JSON.stringify(message);
  const parsed = JSON.parse(text);
  assert.deepEqual(parsed, message);
  assert.deepEqual(validateNetMessage(parsed), []);
});

test('isRoomCode accepts valid codes and rejects lowercase, vowels and wrong lengths', () => {
  assert.equal(isRoomCode('BCD23'), true);
  assert.equal(isRoomCode('bcd23'), false);
  for (const vowel of ['A', 'E', 'I', 'O', 'U']) {
    assert.equal(isRoomCode(`B${vowel}D23`), false, `vowel ${vowel}`);
  }
  assert.equal(isRoomCode('BCD2'), false);
  assert.equal(isRoomCode('BCD234'), false);
  assert.equal(isRoomCode(''), false);
  assert.equal(isRoomCode(12345), false);
});
