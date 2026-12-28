import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LOST_REASON_MESSAGE, REASON_MESSAGES, SECURE_WS_ERROR, checkRelay, defaultRelay,
  delayMs, formatCountdown, formatDelay, formatQuality, formatRoomLine, formatWaitingFor,
  isSecurePage, qualityWord, reasonMessage, roomCodeAriaLabel, seatLine, stallCountdownSeconds,
  waitNoticeTicks, dropAfterTicks,
} from '../../../src/ui/online/messages.js';

test('checkRelay accepts good addresses, trims them and refuses bad ones', () => {
  assert.deepEqual(checkRelay('  ws://localhost:8787  ', false), { url: 'ws://localhost:8787' });
  assert.deepEqual(checkRelay('wss://example.test:443/relay', true), {
    url: 'wss://example.test:443/relay',
  });
  assert.ok(checkRelay('', false).error);
  assert.ok(checkRelay('   ', false).error);
  assert.ok(checkRelay('http://localhost:8787', false).error);
  assert.ok(checkRelay('ws://', false).error);
  assert.ok(checkRelay('ws:///path', false).error);
  assert.ok(checkRelay('ws://:8787', false).error);
  assert.ok(checkRelay('ws://user:secret@localhost:8787', false).error);
  assert.ok(checkRelay('ws://user@localhost:8787', false).error);
  assert.deepEqual(checkRelay('ws://localhost:8787', true), { error: SECURE_WS_ERROR });
});

test('every closed reason has plain words and unknown or missing reasons are safe', () => {
  const expected = {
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
  };
  for (const [reason, text] of Object.entries(expected)) {
    assert.equal(reasonMessage(reason), text);
    assert.equal(REASON_MESSAGES[reason], text);
  }
  for (const bad of ['weird', '', null, undefined, 7, {}, []]) {
    assert.equal(reasonMessage(bad), LOST_REASON_MESSAGE);
    assert.equal(reasonMessage(bad).includes('undefined'), false);
  }
});

test('quality words use the 60, 120 and 200 ms steps', () => {
  assert.equal(qualityWord(0), 'Great');
  assert.equal(qualityWord(60), 'Great');
  assert.equal(qualityWord(61), 'Good');
  assert.equal(qualityWord(120), 'Good');
  assert.equal(qualityWord(121), 'Fair');
  assert.equal(qualityWord(200), 'Fair');
  assert.equal(qualityWord(201), 'Poor');
  assert.equal(formatQuality(85), 'Good, 85 ms');
  assert.equal(formatQuality(undefined), 'Great, 0 ms');
  assert.equal(formatQuality(-5), 'Great, 0 ms');
});

test('delay, countdown and waiting words match the contract numbers', () => {
  assert.equal(formatDelay(3), 'Input delay 3 ticks (50 ms)');
  assert.equal(formatDelay(6), 'Input delay 6 ticks (100 ms)');
  assert.equal(delayMs(1), 17);
  assert.equal(waitNoticeTicks(), 60);
  assert.equal(dropAfterTicks(), 600);
  assert.equal(stallCountdownSeconds(60), 9);
  assert.equal(stallCountdownSeconds(180), 7);
  assert.equal(stallCountdownSeconds(600), 0);
  assert.equal(stallCountdownSeconds(900), 0);
  assert.equal(formatCountdown(180), 'A bot takes over in 7 s');
  assert.equal(formatCountdown(600), 'A bot takes over in 0 s');
  const lobby = {
    seats: [
      { kind: 'human', charId: 'tuggs', deviceId: 'peer:0:0', ready: true },
      { kind: 'human', charId: 'pipla', deviceId: 'peer:1:1', ready: true },
      { kind: 'human', charId: 'mox', deviceId: 'peer:1:2', ready: true },
      { kind: 'off', charId: 'dob' },
    ],
  };
  assert.equal(formatWaitingFor([1], lobby), 'Waiting for P2 Pipla');
  assert.equal(formatWaitingFor([1, 2], lobby), 'Waiting for P2 Pipla and P3 Mox');
  assert.equal(formatWaitingFor([], lobby), 'Waiting for players');
  assert.equal(formatWaitingFor([1], null), 'Waiting for P2');
  assert.equal(formatWaitingFor(undefined, undefined).includes('undefined'), false);
});

test('seat lines show seat, character and connection owner without raw ids', () => {
  const net = { peer: 0 };
  assert.equal(seatLine({ kind: 'human', charId: 'pipla', deviceId: 'peer:1:1', ready: true }, 1, net),
    'P2 Pipla, online, ready');
  assert.equal(seatLine({ kind: 'human', charId: 'pipla', deviceId: 'peer:1:1', ready: false }, 1, net),
    'P2 Pipla, online, not ready');
  assert.equal(seatLine({ kind: 'human', charId: 'tuggs', deviceId: 'peer:0:0', ready: true }, 0, net),
    'P1 Tuggs, this computer');
  assert.equal(seatLine({ kind: 'bot', charId: 'mox' }, 2, net), 'Bot');
  assert.equal(seatLine({ kind: 'off', charId: 'dob' }, 3, net), 'Empty');
  assert.equal(seatLine(null, 3, net), 'Empty');
  assert.equal(seatLine({ kind: 'human', charId: 'pipla', deviceId: 'peer:1:1', ready: true }, 1, null),
    'Pipla, ready');
  assert.equal(seatLine({ kind: 'human', charId: 'unknown', ready: true }, 1, { peer: 0 }),
    'P2 Player, this computer');
});

test('room code labels and the small room line are formatted exactly', () => {
  assert.equal(roomCodeAriaLabel('BCDFG'), 'Room code B C D F G');
  assert.equal(roomCodeAriaLabel(''), 'Room code');
  assert.equal(formatRoomLine({ roomCode: 'BCDFG', rttMs: 85 }, null), 'Room BCDFG, Good, 85 ms');
  assert.equal(formatRoomLine({ rttMs: 85 }, { roomCode: 'BCDFG' }), 'Room BCDFG, Good, 85 ms');
  assert.equal(formatRoomLine({ rttMs: 85 }, null), 'Room, Good, 85 ms');
  assert.equal(formatRoomLine(null, null), 'Room, Great, 0 ms');
});

test('page relay defaults follow http, https and fallbacks', () => {
  const doc = (location) => ({ defaultView: location === null ? null : { location } });
  assert.equal(defaultRelay(doc({ protocol: 'http:', hostname: 'home.test' })), 'ws://home.test:8787');
  assert.equal(defaultRelay(doc({ protocol: 'https:', hostname: 'play.test' })), 'wss://play.test');
  assert.equal(defaultRelay(doc({ protocol: 'file:', hostname: '' })), 'ws://localhost:8787');
  assert.equal(defaultRelay(doc(null)), 'ws://localhost:8787');
  assert.equal(defaultRelay({}), 'ws://localhost:8787');
  assert.equal(isSecurePage(doc({ protocol: 'https:', hostname: 'play.test' })), true);
  assert.equal(isSecurePage(doc({ protocol: 'http:', hostname: 'home.test' })), false);
  assert.equal(isSecurePage({}), false);
  let threw = false;
  const hostile = { get defaultView() { threw = true; throw new Error('no view'); } };
  assert.equal(defaultRelay(hostile), 'ws://localhost:8787');
  assert.equal(isSecurePage(hostile), false);
  assert.equal(threw, true);
});
