import test from 'node:test';
import assert from 'node:assert/strict';

import { NET, isRoomCode, validateNetMessage } from '../../../src/contracts/net.js';
import { createLobbyState, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { RELAY_LIMITS, createRoomManager } from '../../../tools/relay/rooms.mjs';

const seededRandomInt = (seed) => {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  return (n) => Math.floor(next() * n);
};

const makeRelay = (options = {}) => {
  let t = options.start ?? 1000000;
  const randomInt = options.randomInt ?? seededRandomInt(options.seed ?? 0x51a7c0de);
  const limits = options.limits ?? RELAY_LIMITS;
  const mgr = createRoomManager({ now: () => t, randomInt, limits });
  return {
    mgr,
    now: () => t,
    advance: (ms) => { t += ms; },
  };
};

const makeMatchConfig = (over = {}) => ({
  mode: 'battle',
  teamMode: 'ffa',
  arenaId: 'mossgear',
  seed: 123456789,
  slots: createSlots(['human']),
  roundsToWin: 3,
  campaignId: null,
  stage: 0,
  rules: createMatchRules(),
  ...over,
});

const validMessages = {
  hello: {
    type: 'hello', protocol: NET.protocol, contract: 1, rulesHash: 'rules-a', room: null, seats: 1,
  },
  welcome: { type: 'welcome', peer: 0, room: 'BCD23', seats: [0] },
  refused: { type: 'refused', reason: 'no room' },
  lobby: { type: 'lobby', state: createLobbyState() },
  action: { type: 'action', action: { type: 'setReady', seat: 0, value: true } },
  start: { type: 'start', config: makeMatchConfig(), delayTicks: 3 },
  input: { type: 'input', seat: 0, firstTick: 10, frames: [0, 123] },
  hash: { type: 'hash', tick: 60, hash: 'deadbeef' },
  drop: { type: 'drop', seat: 0, atTick: 120 },
  signal: { type: 'signal', to: 1, data: { sdp: 'offer', nested: [1, true, null] } },
  bye: { type: 'bye' },
};

const helloText = (over = {}) => JSON.stringify({ ...validMessages.hello, ...over });
const textOf = (msg) => JSON.stringify(msg);

const parsed = (action) => JSON.parse(action.text);
const sends = (actions, to) => actions.filter((a) => a.to === to && typeof a.text === 'string').map(parsed);
const closes = (actions) => actions.filter((a) => Object.hasOwn(a, 'close'));

const openRoom = (relay, id = 'c0', address = 'addr-0', over = {}) => {
  relay.mgr.connect(id, address);
  const actions = relay.mgr.receive(id, helloText(over));
  const welcome = sends(actions, id).find((m) => m.msg.type === 'welcome');
  assert.ok(welcome, 'expected a welcome');
  return { code: welcome.msg.room, welcome, actions };
};

const joinRoom = (relay, id, address, room, over = {}) => {
  relay.mgr.connect(id, address);
  return relay.mgr.receive(id, helloText({ room, ...over }));
};

const assertValidWrapper = (action) => {
  assert.equal(typeof action.text, 'string');
  const wrapper = JSON.parse(action.text);
  assert.deepEqual(Object.keys(wrapper).sort(), ['from', 'msg']);
  assert.ok(Number.isInteger(wrapper.from) && wrapper.from >= -1 && wrapper.from < RELAY_LIMITS.maxPeers);
  assert.deepEqual(validateNetMessage(wrapper.msg), []);
  return wrapper;
};

test('create, join, wanted order of welcome and stored hellos, and seats', () => {
  const relay = makeRelay();
  const { code, welcome } = openRoom(relay, 'c0', 'addr-0', { seats: 2 });
  assert.equal(isRoomCode(code), true);
  assert.equal(code.length, NET.roomCodeLength);
  assert.deepEqual(welcome, { from: -1, msg: { type: 'welcome', peer: 0, room: code, seats: [0, 1] } });
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 1 });

  const actions = joinRoom(relay, 'c1', 'addr-1', code, { seats: 2 });
  assert.equal(actions.length, 3);
  assert.deepEqual(parsed(actions[0]), {
    from: -1, msg: { type: 'welcome', peer: 1, room: code, seats: [2, 3] },
  });
  assert.equal(actions[0].to, 'c1');
  assert.deepEqual(parsed(actions[1]), {
    from: 1,
    msg: { type: 'hello', protocol: NET.protocol, contract: 1, rulesHash: 'rules-a', room: code, seats: 2 },
  });
  assert.equal(actions[1].to, 'c0');
  assert.deepEqual(parsed(actions[2]), {
    from: 0,
    msg: { type: 'hello', protocol: NET.protocol, contract: 1, rulesHash: 'rules-a', room: code, seats: 2 },
  });
  assert.equal(actions[2].to, 'c1');
  for (const action of actions) assertValidWrapper(action);
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 2 });
});

test('passes messages to all other peers and never back to the sender; signal goes only to its target', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0');
  joinRoom(relay, 'c1', 'addr-1', code);
  joinRoom(relay, 'c2', 'addr-2', code);

  const lobby = { type: 'lobby', state: createLobbyState() };
  const lobbyActions = relay.mgr.receive('c0', textOf(lobby));
  assert.deepEqual(lobbyActions.map((a) => a.to).sort(), ['c1', 'c2']);
  for (const action of lobbyActions) {
    assert.equal(parsed(action).from, 0);
    assert.deepEqual(parsed(action).msg, lobby);
  }
  assert.equal(lobbyActions.some((a) => a.to === 'c0'), false);

  const input = { type: 'input', seat: 0, firstTick: 10, frames: [0, 123] };
  const inputActions = relay.mgr.receive('c0', textOf(input));
  assert.deepEqual(inputActions.map((a) => a.to).sort(), ['c1', 'c2']);
  for (const action of inputActions) assert.deepEqual(parsed(action), { from: 0, msg: input });

  const hash = { type: 'hash', tick: 60, hash: 'deadbeef' };
  const hashActions = relay.mgr.receive('c1', textOf(hash));
  assert.deepEqual(hashActions.map((a) => a.to).sort(), ['c0', 'c2']);
  for (const action of hashActions) assert.deepEqual(parsed(action), { from: 1, msg: hash });

  const signal = { type: 'signal', to: 2, data: { sdp: 'offer' } };
  const signalActions = relay.mgr.receive('c0', textOf(signal));
  assert.equal(signalActions.length, 1);
  assert.equal(signalActions[0].to, 'c2');
  assert.deepEqual(parsed(signalActions[0]), { from: 0, msg: signal });

  assert.deepEqual(relay.mgr.receive('c0', textOf({ type: 'signal', to: 99, data: 1 })), []);
  assert.deepEqual(relay.mgr.receive('c0', textOf({ type: 'signal', to: 0, data: 1 })), []);
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 3 });
});

test('the text is rebuilt from the checked object, not copied verbatim', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0');
  joinRoom(relay, 'c1', 'addr-1', code);
  const spaced = '{ "type" : "hash" , "tick" : 5 , "hash" : "abc" }';
  const actions = relay.mgr.receive('c0', spaced);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].text, JSON.stringify({ from: 0, msg: { type: 'hash', tick: 5, hash: 'abc' } }));
});

test('full by peer count and full by seat count', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0', { seats: 1 });
  const joined = [];
  for (let i = 1; i < RELAY_LIMITS.maxPeers; i++) {
    const id = `c${i}`;
    const actions = joinRoom(relay, id, `addr-${i}`, code, { seats: 1 });
    const welcome = sends(actions, id).find((m) => m.msg.type === 'welcome');
    assert.ok(welcome);
    assert.equal(welcome.msg.peer, i);
    assert.deepEqual(welcome.msg.seats, [i]);
    joined.push(id);
  }
  assert.equal(relay.mgr.stats().connections, RELAY_LIMITS.maxPeers);

  relay.mgr.connect('extra', 'addr-extra');
  const fullActions = relay.mgr.receive('extra', helloText({ room: code }));
  assert.deepEqual(parsed(fullActions[0]), { from: -1, msg: { type: 'refused', reason: 'full' } });
  assert.equal(fullActions[0].to, 'extra');
  const close = closes(fullActions);
  assert.equal(close.length, 1);
  assert.equal(close[0].close, 'extra');
  assert.equal(sends(fullActions, joined[0]).some((m) => m.msg.type === 'bye'), false);
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: RELAY_LIMITS.maxPeers });

  const seatsRelay = makeRelay();
  const room = openRoom(seatsRelay, 's0', 's-addr-0', { seats: 3 });
  const refused = joinRoom(seatsRelay, 's1', 's-addr-1', room.code, { seats: 2 });
  assert.deepEqual(parsed(refused[0]), { from: -1, msg: { type: 'refused', reason: 'full' } });
  assert.equal(refused[0].to, 's1');
  assert.equal(closes(refused).length, 1);
  assert.deepEqual(seatsRelay.mgr.stats(), { rooms: 1, connections: 1 });
  const accepted = joinRoom(seatsRelay, 's2', 's-addr-2', room.code, { seats: 1 });
  assert.deepEqual(parsed(accepted[0]), {
    from: -1, msg: { type: 'welcome', peer: 1, room: room.code, seats: [3] },
  });
});

test('peer numbers and seats are reused at their lowest free values', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0', { seats: 1 });
  joinRoom(relay, 'c1', 'addr-1', code, { seats: 2 });
  joinRoom(relay, 'c2', 'addr-2', code, { seats: 1 });

  const byeActions = relay.mgr.receive('c1', textOf({ type: 'bye' }));
  assert.deepEqual(byeActions.filter((a) => a.text).map((a) => a.to).sort(), ['c0', 'c2']);
  for (const action of byeActions.filter((a) => a.text)) {
    assert.deepEqual(parsed(action), { from: 1, msg: { type: 'bye' } });
  }
  const byesClose = closes(byeActions);
  assert.deepEqual(byesClose, [{ close: 'c1', reason: 'bye' }]);

  const joinActions = joinRoom(relay, 'c3', 'addr-3', code, { seats: 2 });
  const welcome = sends(joinActions, 'c3').find((m) => m.msg.type === 'welcome');
  assert.deepEqual(welcome.msg.seats, [1, 2]);
  assert.equal(welcome.msg.peer, 1);
});

test('peer 0 leaving keeps the room alive and the next joiner can take peer 0', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0', { seats: 1 });
  joinRoom(relay, 'c1', 'addr-1', code, { seats: 1 });
  const byeActions = relay.mgr.receive('c0', textOf({ type: 'bye' }));
  assert.deepEqual(byeActions.filter((a) => a.text).map((a) => a.to), ['c1']);
  assert.deepEqual(parsed(byeActions[0]), { from: 0, msg: { type: 'bye' } });
  assert.deepEqual(closes(byeActions), [{ close: 'c0', reason: 'bye' }]);
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 1 });

  const joinActions = joinRoom(relay, 'c2', 'addr-2', code, { seats: 1 });
  const welcome = sends(joinActions, 'c2').find((m) => m.msg.type === 'welcome');
  assert.equal(welcome.msg.peer, 0);
  assert.deepEqual(welcome.msg.seats, [0]);
});

test('contract and rulesHash must match the creator', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0', { contract: 2, rulesHash: 'rules-a' });

  relay.mgr.connect('bad-contract', 'addr-2');
  const wrongContract = relay.mgr.receive('bad-contract', helloText({ room: code, contract: 3, rulesHash: 'rules-a' }));
  assert.deepEqual(parsed(wrongContract[0]), { from: -1, msg: { type: 'refused', reason: 'version' } });
  assert.equal(closes(wrongContract).length, 1);

  relay.mgr.connect('bad-rules', 'addr-3');
  const wrongRules = relay.mgr.receive('bad-rules', helloText({ room: code, contract: 2, rulesHash: 'rules-b' }));
  assert.deepEqual(parsed(wrongRules[0]), { from: -1, msg: { type: 'refused', reason: 'version' } });
  assert.equal(closes(wrongRules).length, 1);

  const good = joinRoom(relay, 'good', 'addr-4', code, { contract: 2, rulesHash: 'rules-a' });
  assert.equal(sends(good, 'good')[0].msg.type, 'welcome');
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 2 });
});

test('protocol and seat limits are refused as version and seats', () => {
  const relay = makeRelay();
  relay.mgr.connect('v', 'addr-v');
  const version = relay.mgr.receive('v', helloText({ protocol: NET.protocol + 1 }));
  assert.deepEqual(parsed(version[0]), { from: -1, msg: { type: 'refused', reason: 'version' } });
  assert.equal(closes(version).length, 1);

  for (const seats of [0, RELAY_LIMITS.maxSeats + 1]) {
    const id = `s${seats}`;
    relay.mgr.connect(id, `addr-${id}`);
    const actions = relay.mgr.receive(id, helloText({ seats }));
    assert.deepEqual(parsed(actions[0]), { from: -1, msg: { type: 'refused', reason: 'seats' } });
    assert.equal(closes(actions).length, 1);
  }
  assert.deepEqual(relay.mgr.stats(), { rooms: 0, connections: 0 });
});

test('start is passed on, the room then refuses joins, and an empty started room becomes joinable again', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0', { seats: 1 });
  joinRoom(relay, 'c1', 'addr-1', code, { seats: 1 });

  const startActions = relay.mgr.receive('c0', textOf(validMessages.start));
  assert.deepEqual(startActions.map((a) => a.to), ['c1']);
  assert.deepEqual(parsed(startActions[0]), { from: 0, msg: validMessages.start });

  relay.mgr.connect('late', 'addr-late');
  const started = relay.mgr.receive('late', helloText({ room: code }));
  assert.deepEqual(parsed(started[0]), { from: -1, msg: { type: 'refused', reason: 'started' } });
  assert.equal(closes(started).length, 1);

  relay.mgr.receive('c0', textOf({ type: 'bye' }));
  relay.mgr.receive('c1', textOf({ type: 'bye' }));
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 0 });

  const rejoin = joinRoom(relay, 'returning', 'addr-returning', code, { seats: 1 });
  assert.deepEqual(sends(rejoin, 'returning')[0].msg, {
    type: 'welcome', peer: 0, room: code, seats: [0],
  });

  const second = joinRoom(relay, 'friend', 'addr-friend', code, { seats: 1 });
  assert.equal(sends(second, 'friend')[0].msg.type, 'welcome');
  const restarted = relay.mgr.receive('returning', textOf(validMessages.start));
  assert.equal(restarted.length, 1);
  assert.equal(restarted[0].to, 'friend');
});

test('empty rooms keep their code until emptyRoomMs, then expire', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0');
  relay.mgr.disconnect('c0');
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 0 });

  relay.advance(RELAY_LIMITS.emptyRoomMs - 1);
  assert.deepEqual(relay.mgr.sweep(), []);
  assert.equal(relay.mgr.stats().rooms, 1);

  const back = joinRoom(relay, 'back', 'addr-back', code);
  assert.equal(sends(back, 'back')[0].msg.type, 'welcome');
  relay.mgr.disconnect('back');

  relay.advance(RELAY_LIMITS.emptyRoomMs - 1);
  relay.mgr.sweep();
  assert.equal(relay.mgr.stats().rooms, 1);

  relay.advance(1);
  relay.mgr.sweep();
  assert.deepEqual(relay.mgr.stats(), { rooms: 0, connections: 0 });

  relay.mgr.connect('too-late', 'addr-late');
  const late = relay.mgr.receive('too-late', helloText({ room: code }));
  assert.deepEqual(parsed(late[0]), { from: -1, msg: { type: 'refused', reason: 'no room' } });
});

test('a room whose creator left still keeps the creator contract and rules', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0', { contract: 4, rulesHash: 'creator-rules' });
  relay.mgr.disconnect('c0');
  const wrong = joinRoom(relay, 'w', 'addr-w', code, { contract: 4, rulesHash: 'other-rules' });
  assert.deepEqual(parsed(wrong[0]), { from: -1, msg: { type: 'refused', reason: 'version' } });
  const right = joinRoom(relay, 'r', 'addr-r', code, { contract: 4, rulesHash: 'creator-rules' });
  assert.equal(sends(right, 'r')[0].msg.type, 'welcome');
});

test('code collisions retry and then give busy after 20 attempts', () => {
  const relay = makeRelay();
  let calls = 0;
  const scripted = (n) => {
    assert.equal(n, NET.roomCodeAlphabet.length);
    calls += 1;
    if (calls <= NET.roomCodeLength) return 0; // first room: all first letter
    if (calls <= NET.roomCodeLength * 3) return 0; // two more collisions
    return 1; // third attempt gets a different code
  };
  const scriptedRelay = makeRelay({ randomInt: scripted });
  const first = openRoom(scriptedRelay, 'a', 'addr-a');
  assert.equal(first.code, NET.roomCodeAlphabet[0].repeat(NET.roomCodeLength));
  const second = openRoom(scriptedRelay, 'b', 'addr-b');
  assert.equal(second.code, NET.roomCodeAlphabet[1].repeat(NET.roomCodeLength));
  assert.notEqual(second.code, first.code);
  assert.equal(scriptedRelay.mgr.stats().rooms, 2);

  let stuck = 0;
  const alwaysFirst = makeRelay({ randomInt: (n) => { assert.equal(n, NET.roomCodeAlphabet.length); return 0; } });
  openRoom(alwaysFirst, 'a', 'addr-a');
  alwaysFirst.mgr.connect('b', 'addr-b');
  const busyText = alwaysFirst.mgr.receive('b', helloText({ room: null }));
  stuck += closes(busyText).length;
  assert.equal(stuck, 1);
  assert.deepEqual(parsed(busyText[0]), { from: -1, msg: { type: 'refused', reason: 'busy' } });
  assert.deepEqual(alwaysFirst.mgr.stats(), { rooms: 1, connections: 1 });

  const limited = makeRelay({ limits: { ...RELAY_LIMITS, maxRooms: 1 } });
  openRoom(limited, 'x', 'addr-x');
  limited.mgr.connect('y', 'addr-y');
  const roomBusy = limited.mgr.receive('y', helloText({ room: null }));
  assert.deepEqual(parsed(roomBusy[0]), { from: -1, msg: { type: 'refused', reason: 'busy' } });
  assert.deepEqual(limited.mgr.stats(), { rooms: 1, connections: 1 });
});

test('ten bad codes from one address cause wait, another address is unaffected, and a minute clears it', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'owner', 'addr-owner', { seats: 1 });

  for (let i = 0; i < RELAY_LIMITS.failedJoinsPerMinute; i++) {
    const id = `bad-${i}`;
    relay.mgr.connect(id, 'addr-attacker');
    const codeGuess = i === 0 ? 'not-a-code' : 'ZZZZZ';
    const actions = relay.mgr.receive(id, helloText({ room: codeGuess }));
    assert.deepEqual(parsed(actions[0]), { from: -1, msg: { type: 'refused', reason: 'no room' } });
    assert.equal(closes(actions).length, 1);
  }

  const waitActions = joinRoom(relay, 'right-code', 'addr-attacker', code, { seats: 1 });
  assert.deepEqual(parsed(waitActions[0]), { from: -1, msg: { type: 'refused', reason: 'wait' } });
  assert.equal(closes(waitActions).length, 1);

  const wrongAfterWait = joinRoom(relay, 'still-wrong', 'addr-attacker', 'ZZZZY', { seats: 1 });
  assert.deepEqual(parsed(wrongAfterWait[0]), { from: -1, msg: { type: 'refused', reason: 'wait' } });

  const innocent = joinRoom(relay, 'innocent', 'addr-innocent', code, { seats: 1 });
  const innocentWelcome = sends(innocent, 'innocent').find((m) => m.msg.type === 'welcome');
  assert.ok(innocentWelcome);
  assert.equal(innocentWelcome.msg.peer, 1);
  relay.mgr.receive('innocent', textOf({ type: 'bye' }));

  // Creating a room is still allowed while an address is at the failure limit.
  const created = openRoom(relay, 'attacker-room', 'addr-attacker', { seats: 1 });
  assert.notEqual(created.code, code);
  assert.equal(relay.mgr.stats().rooms, 2);

  relay.advance(60000);
  const afterMinute = joinRoom(relay, 'later', 'addr-attacker', code, { seats: 1 });
  const laterWelcome = sends(afterMinute, 'later').find((m) => m.msg.type === 'welcome');
  assert.ok(laterWelcome);
  assert.equal(laterWelcome.msg.peer, 1);
});

test('wait itself does not count as a failed join', () => {
  const relay = makeRelay({ limits: { ...RELAY_LIMITS, failedJoinsPerMinute: 1 } });
  const { code } = openRoom(relay, 'owner', 'addr-owner');
  relay.mgr.connect('w1', 'addr-wait');
  const first = relay.mgr.receive('w1', helloText({ room: 'ZZZZZ' }));
  assert.equal(parsed(first[0]).msg.reason, 'no room');
  relay.advance(1000);
  const wait = joinRoom(relay, 'w2', 'addr-wait', code);
  assert.equal(parsed(wait[0]).msg.reason, 'wait');
  relay.advance(59000);
  const accepted = joinRoom(relay, 'w3', 'addr-wait', code);
  assert.equal(sends(accepted, 'w3')[0].msg.type, 'welcome');
});

test('UTF-8 byte size exactly at the limit passes and one byte over is a bad message', () => {
  const byteLength = (s) => Buffer.byteLength(s, 'utf8');
  const sizedSignal = (targetBytes) => {
    const base = textOf({ type: 'signal', to: 1, data: { pad: '' } });
    const extra = targetBytes - byteLength(base);
    const multi = Math.floor(extra / 2);
    const rest = extra - multi * 2;
    return textOf({ type: 'signal', to: 1, data: { pad: `${'é'.repeat(multi)}${'a'.repeat(rest)}` } });
  };

  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0');
  joinRoom(relay, 'c1', 'addr-1', code);

  const exact = sizedSignal(NET.maxMessageBytes);
  assert.equal(byteLength(exact), NET.maxMessageBytes);
  assert.ok(exact.length < NET.maxMessageBytes, 'the test text should have multi-byte characters');
  const exactActions = relay.mgr.receive('c0', exact);
  assert.equal(exactActions.length, 1);
  assert.equal(exactActions[0].to, 'c1');
  const exactWrapper = assertValidWrapper(exactActions[0]);
  assert.equal(exactWrapper.from, 0);
  assert.equal(byteLength(exactWrapper.msg.data.pad), byteLength('é'.repeat(Math.floor(
    (NET.maxMessageBytes - byteLength(textOf({ type: 'signal', to: 1, data: { pad: '' } }))) / 2,
  ))) + ((NET.maxMessageBytes - byteLength(textOf({ type: 'signal', to: 1, data: { pad: '' } }))) % 2));

  const over = sizedSignal(NET.maxMessageBytes + 1);
  assert.equal(byteLength(over), NET.maxMessageBytes + 1);
  assert.ok(over.length < NET.maxMessageBytes, 'the test text should have multi-byte characters');
  const overActions = relay.mgr.receive('c0', over);
  assert.deepEqual(closes(overActions), [{ close: 'c0', reason: 'bad message' }]);
  assert.deepEqual(parsed(overActions[0]), { from: 0, msg: { type: 'bye' } });
  assert.equal(overActions[0].to, 'c1');

  relay.mgr.connect('ascii', 'addr-ascii');
  const asciiOver = relay.mgr.receive('ascii', 'x'.repeat(NET.maxMessageBytes + 1));
  assert.deepEqual(closes(asciiOver), [{ close: 'ascii', reason: 'bad message' }]);
});

test('rate stays open at the burst limit and closes one message over', () => {
  const relay = makeRelay();
  relay.mgr.connect('c0', 'addr-0');
  const helloActions = relay.mgr.receive('c0', helloText({ room: null }));
  assert.equal(helloActions.some((a) => Object.hasOwn(a, 'close')), false);
  const inputText = textOf({ type: 'input', seat: 0, firstTick: 1, frames: [0] });
  for (let i = 1; i < RELAY_LIMITS.burst; i++) {
    const actions = relay.mgr.receive('c0', inputText);
    assert.equal(actions.some((a) => Object.hasOwn(a, 'close')), false, `message ${i} should be allowed`);
  }
  const overActions = relay.mgr.receive('c0', inputText);
  assert.deepEqual(closes(overActions), [{ close: 'c0', reason: 'too fast' }]);
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 0 });

  const refill = makeRelay();
  openRoom(refill, 'c0', 'addr-0');
  for (let i = 0; i < RELAY_LIMITS.burst - 1; i++) refill.mgr.receive('c0', inputText);
  refill.advance(1000);
  for (let i = 0; i < RELAY_LIMITS.messagesPerSecond; i++) {
    const actions = refill.mgr.receive('c0', inputText);
    assert.equal(actions.some((a) => Object.hasOwn(a, 'close')), false, `refilled message ${i}`);
  }
  const refillOver = refill.mgr.receive('c0', inputText);
  assert.deepEqual(closes(refillOver), [{ close: 'c0', reason: 'too fast' }]);
});

test('a connection with no accepted hello is closed after helloWithinMs', () => {
  const relay = makeRelay();
  relay.mgr.connect('silent', 'addr-silent');
  relay.mgr.connect('joined', 'addr-joined');
  relay.mgr.receive('joined', helloText({ room: null }));

  relay.advance(RELAY_LIMITS.helloWithinMs - 1);
  assert.deepEqual(relay.mgr.sweep(), []);
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 2 });

  relay.advance(1);
  const actions = relay.mgr.sweep();
  assert.deepEqual(closes(actions), [{ close: 'silent', reason: 'timeout' }]);
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 1 });

  relay.advance(RELAY_LIMITS.helloWithinMs * 10);
  assert.deepEqual(relay.mgr.sweep(), []);
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 1 });
});

test('who may send what closes with not allowed and tells the others once', () => {
  const relay = makeRelay();
  const { code } = openRoom(relay, 'c0', 'addr-0', { seats: 1 });
  joinRoom(relay, 'c1', 'addr-1', code, { seats: 2 });

  // First message must be hello.
  relay.mgr.connect('first', 'addr-first');
  const firstActions = relay.mgr.receive('first', textOf({ type: 'bye' }));
  assert.deepEqual(closes(firstActions), [{ close: 'first', reason: 'not allowed' }]);

  // A second hello is not allowed and tells the other peer once.
  const secondHello = relay.mgr.receive('c0', helloText({ room: code }));
  assert.deepEqual(closes(secondHello), [{ close: 'c0', reason: 'not allowed' }]);
  const secondByes = secondHello.filter((a) => a.to === 'c1');
  assert.equal(secondByes.length, 1);
  assert.deepEqual(parsed(secondByes[0]), { from: 0, msg: { type: 'bye' } });
  assert.deepEqual(relay.mgr.disconnect('c0'), []);

  // Rebuild with a fresh room for the rest.
  const relay2 = makeRelay();
  const room = openRoom(relay2, 'p0', 'addr-p0', { seats: 1 });
  joinRoom(relay2, 'p1', 'addr-p1', room.code, { seats: 1 });
  joinRoom(relay2, 'p2', 'addr-p2', room.code, { seats: 1 });

  // lobby, start and drop only from peer 0.
  for (const msg of [validMessages.lobby, validMessages.start, validMessages.drop]) {
    const fresh = makeRelay();
    const freshRoom = openRoom(fresh, 'p0', 'addr-p0', { seats: 1 });
    joinRoom(fresh, 'p1', 'addr-p1', freshRoom.code, { seats: 1 });
    joinRoom(fresh, 'p2', 'addr-p2', freshRoom.code, { seats: 1 });
    const actions = fresh.mgr.receive('p1', textOf(msg));
    assert.deepEqual(closes(actions), [{ close: 'p1', reason: 'not allowed' }]);
    assert.equal(actions.filter((a) => a.to === 'p0' || a.to === 'p2').length, 2);
  }
  // Peer 2 also cannot use peer-0-only messages.
  const dropFromP2 = relay2.mgr.receive('p2', textOf(validMessages.drop));
  assert.deepEqual(closes(dropFromP2), [{ close: 'p2', reason: 'not allowed' }]);
  assert.deepEqual(parsed(dropFromP2.find((a) => a.to === 'p0')), { from: 2, msg: { type: 'bye' } });

  // Rejoin a peer with seats 0 and 1, then prove only owned seats are accepted.
  const relay3 = makeRelay();
  const r3 = openRoom(relay3, 'a0', 'addr-a0', { seats: 2 });
  joinRoom(relay3, 'a1', 'addr-a1', r3.code, { seats: 1 });
  const owned = relay3.mgr.receive('a0', textOf({ type: 'input', seat: 1, firstTick: 0, frames: [1] }));
  assert.equal(owned.length, 1);
  assert.equal(owned[0].to, 'a1');
  const unowned = relay3.mgr.receive('a1', textOf({ type: 'input', seat: 0, firstTick: 0, frames: [1] }));
  assert.deepEqual(closes(unowned), [{ close: 'a1', reason: 'not allowed' }]);

  for (const bad of [validMessages.welcome, validMessages.refused]) {
    const relay4 = makeRelay();
    const r4 = openRoom(relay4, 'w0', 'addr-w0');
    const actions = relay4.mgr.receive('w0', textOf(bad));
    assert.deepEqual(closes(actions), [{ close: 'w0', reason: 'not allowed' }]);
    assert.equal(actions.filter((a) => a.to === 'w0' && a.text).length, 0);
  }

  // Rate-limit or malformed messages also notify others exactly once.
  const relay5 = makeRelay();
  const r5 = openRoom(relay5, 'x0', 'addr-x0');
  joinRoom(relay5, 'x1', 'addr-x1', r5.code);
  const bad = relay5.mgr.receive('x0', '{');
  assert.deepEqual(parsed(bad.find((a) => a.to === 'x1')), { from: 0, msg: { type: 'bye' } });
  assert.deepEqual(closes(bad), [{ close: 'x0', reason: 'bad message' }]);
  assert.deepEqual(relay5.mgr.disconnect('x0'), []);
});

test('disconnect is safe for unknown ids and twice, and frees the peer and seats', () => {
  const relay = makeRelay();
  assert.deepEqual(relay.mgr.disconnect('missing'), []);
  const { code } = openRoom(relay, 'c0', 'addr-0', { seats: 2 });
  joinRoom(relay, 'c1', 'addr-1', code, { seats: 1 });

  const actions = relay.mgr.disconnect('c0');
  assert.deepEqual(actions, [{ to: 'c1', text: JSON.stringify({ from: 0, msg: { type: 'bye' } }) }]);
  assert.deepEqual(relay.mgr.disconnect('c0'), []);
  assert.deepEqual(relay.mgr.stats(), { rooms: 1, connections: 1 });

  const rejoin = joinRoom(relay, 'c2', 'addr-2', code, { seats: 2 });
  const welcome = sends(rejoin, 'c2').find((m) => m.msg.type === 'welcome');
  assert.equal(welcome.msg.peer, 0);
  assert.deepEqual(welcome.msg.seats, [0, 1]);
});

test('connections over maxConnections are closed at once', () => {
  const relay = makeRelay({ limits: { ...RELAY_LIMITS, maxConnections: 2 } });
  assert.deepEqual(relay.mgr.connect('a', 'addr-a'), []);
  assert.deepEqual(relay.mgr.connect('b', 'addr-b'), []);
  const third = relay.mgr.connect('c', 'addr-c');
  assert.equal(third.length, 1);
  assert.equal(third[0].close, 'c');
  assert.deepEqual(relay.mgr.stats(), { rooms: 0, connections: 2 });
  relay.mgr.disconnect('a');
  assert.deepEqual(relay.mgr.connect('c', 'addr-c'), []);
  assert.deepEqual(relay.mgr.stats(), { rooms: 0, connections: 2 });
});

test('2,000 seeded random and broken inputs never throw and all relayed messages stay valid inside their room', () => {
  const rand = seededRandomInt(0xdecafbad);
  const relay = makeRelay({ seed: 0x1234567, limits: RELAY_LIMITS });
  const connRoom = new Map();
  const roomMembers = new Map();
  const active = new Set();
  let nextId = 0;

  const observe = (actions) => {
    for (const action of actions) {
      if (Object.hasOwn(action, 'close')) {
        const closedId = action.close;
        active.delete(closedId);
        const code = connRoom.get(closedId);
        if (code !== undefined) {
          const members = roomMembers.get(code);
          if (members) {
            for (const [peerNumber, connId] of [...members]) {
              if (connId === closedId) members.delete(peerNumber);
            }
          }
          connRoom.delete(closedId);
        }
        continue;
      }
      assert.equal(typeof action.to, 'string');
      const wrapper = assertValidWrapper(action);
      const { from, msg } = wrapper;
      if (msg.type === 'welcome') {
        assert.equal(from, -1);
        if (!roomMembers.has(msg.room)) roomMembers.set(msg.room, new Map());
        roomMembers.get(msg.room).set(msg.peer, action.to);
        connRoom.set(action.to, msg.room);
        continue;
      }
      if (msg.type === 'refused') {
        assert.equal(from, -1);
        continue;
      }
      assert.ok(from >= 0, `relay-originated ${msg.type} must come from -1`);
      const code = connRoom.get(action.to);
      assert.notEqual(code, undefined, `message ${msg.type} went to a connection outside every room`);
      const members = roomMembers.get(code);
      assert.ok(members && members.has(from), `message ${msg.type} came from outside the target room`);
      assert.notEqual(members.get(from), action.to, `message ${msg.type} came back to its sender`);
      if (msg.type === 'hello') assert.equal(msg.room, code);
    }
  };

  const makeConn = () => {
    const id = `f${nextId++}`;
    relay.mgr.connect(id, `fuzz-addr-${nextId % 3}`);
    active.add(id);
    return id;
  };

  const makeBrokenText = () => {
    const choice = rand(16);
    if (choice === 0) return '{';
    if (choice === 1) return 'null';
    if (choice === 2) return '[]';
    if (choice === 3) return 'true';
    if (choice === 4) return '123';
    if (choice === 5) return '"a string"';
    if (choice === 6) return '{"type":"__proto__"}';
    if (choice === 7) {
      return '{"__proto__":{"type":"hello","protocol":1,"contract":1,"rulesHash":"fuzz","room":null,"seats":1}}';
    }
    if (choice === 8) return '{"type":"hello","__proto__":{"polluted":true}}';
    if (choice === 9) return '{"type":"toString","toString":"x"}';
    if (choice === 10) return '{"type":"hasOwnProperty"}';
    if (choice === 11) return '[{"type":"bye"}]';
    if (choice === 12) {
      const source = textOf(validMessages[['lobby', 'action', 'hash', 'signal'][rand(4)]]);
      return source.slice(0, 1 + rand(source.length - 1));
    }
    if (choice === 13) return '{"type":"hash","tick":1e999,"hash":"x"}';
    if (choice === 14) {
      const depth = 500 + rand(1500);
      return `{"type":"signal","to":0,"data":${'['.repeat(depth)}${']'.repeat(depth)}}`;
    }
    return `${'é'.repeat(rand(NET.maxMessageBytes / 2 + 50))}`;
  };

  const buildSomeText = () => {
    const kind = rand(12);
    if (kind < 4) return makeBrokenText();
    if (kind === 4) {
      const keys = [...roomMembers.keys()];
      if (keys.length > 0 && rand(2) === 0) {
        const code = keys[rand(keys.length)];
        const over = rand(3) === 0 ? { contract: 2 } : rand(4) === 0 ? { seats: 0 } : {};
        return helloText({ room: code, ...over });
      }
      return helloText({ room: null, contract: 1, rulesHash: 'fuzz', seats: 1 + rand(4) });
    }
    if (kind === 5) return textOf({ type: 'bye' });
    if (kind === 6) return textOf({ type: 'signal', to: rand(6), data: { n: rand(100), arr: [null, true, 'x'] } });
    if (kind === 7) {
      const which = ['lobby', 'start', 'drop'][rand(3)];
      return textOf(validMessages[which]);
    }
    if (kind === 8) return textOf({ type: 'input', seat: rand(5), firstTick: rand(100), frames: [rand(1000)] });
    if (kind === 9) {
      const which = ['action', 'hash', 'input', 'signal', 'drop'][rand(5)];
      return textOf({ ...validMessages[which], seat: rand(4), to: rand(5) });
    }
    if (kind === 10) {
      return JSON.stringify({
        type: 'action', action: { type: 'setReady', seat: rand(4), value: rand(2) === 0 },
      });
    }
    const junk = '{}[],:"\\0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ \n';
    let out = '';
    const len = rand(120);
    for (let i = 0; i < len; i++) out += junk[rand(junk.length)];
    return out;
  };

  for (let i = 0; i < 2000; i++) {
    relay.advance(10);
    let guard = 0;
    while (active.size < 8 && guard < 20) {
      guard += 1;
      const id = makeConn();
      observe(relay.mgr.receive(id, helloText({ room: null, contract: 1, rulesHash: 'fuzz', seats: 1 })));
    }
    const ids = [...active];
    if (ids.length === 0) continue;
    const id = ids[rand(ids.length)];
    const text = buildSomeText();
    let actions;
    try {
      actions = relay.mgr.receive(id, text);
    } catch (error) {
      assert.fail(`receive threw on input ${i} (${String(text).slice(0, 80)}): ${error}`);
    }
    assert.ok(Array.isArray(actions));
    observe(actions);
  }
  assert.deepEqual(relay.mgr.stats().connections, active.size);
});

test('after 1,000 connections come and go and sweep runs, stats are all zero', () => {
  const relay = makeRelay({ seed: 0xfeed });
  for (let i = 0; i < 1000; i++) {
    const id = `c${i}`;
    relay.advance(5);
    relay.mgr.connect(id, `addr-${i % 17}`);
    if (i % 2 === 0) relay.mgr.receive(id, helloText({ room: null, seats: 1 }));
    else relay.mgr.receive(id, helloText({ room: 'ZZZZZ', seats: 1 }));
    relay.mgr.disconnect(id);
    if (i % 20 === 19) {
      relay.advance(RELAY_LIMITS.emptyRoomMs + 60000);
      relay.mgr.sweep();
      assert.deepEqual(relay.mgr.stats(), { rooms: 0, connections: 0 });
    }
  }
  relay.advance(RELAY_LIMITS.emptyRoomMs + 60000);
  relay.mgr.sweep();
  assert.deepEqual(relay.mgr.stats(), { rooms: 0, connections: 0 });
});
