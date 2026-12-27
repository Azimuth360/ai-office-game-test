import test from 'node:test';
import assert from 'node:assert/strict';

import { el } from '../../../src/ui/dom.js';
import {
  PromptTiming, createLobbyPrompts, createPromptsOverlay,
} from '../../../src/ui/lobby/prompts.js';
import { validate } from '../../../src/contracts/types.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import { makeLobby, visibleText } from '../helpers/fixtures.js';

/**
 * A tiny deterministic clock for overlay timer tests.
 *
 * @returns {object} clock controller
 */
function makeClock() {
  let time = 0;
  let nextId = 1;
  const timers = new Map();
  let created = 0;
  let unrefs = 0;

  const now = () => time;
  const setTimer = (fn, ms) => {
    const id = {
      id: nextId,
      unref() { unrefs += 1; },
    };
    nextId += 1;
    created += 1;
    timers.set(id, { fn, due: time + ms });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const advance = (ms) => {
    const target = time + ms;
    for (let guard = 0; guard < 1000; guard += 1) {
      let next = null;
      let nextDue = Infinity;
      for (const [id, entry] of timers) {
        if (entry.due <= target && entry.due < nextDue) {
          next = id;
          nextDue = entry.due;
        }
      }
      if (next === null) break;
      time = Math.max(time, nextDue);
      const entry = timers.get(next);
      timers.delete(next);
      entry.fn();
    }
    time = target;
  };
  return {
    now, setTimer, clearTimer, advance,
    get time() { return time; },
    get created() { return created; },
    get unrefs() { return unrefs; },
    get timerCount() { return timers.size; },
  };
}

function makeOverlay(clock, commands = []) {
  const { document: doc } = createFakeDom();
  const ctx = {
    el: (tag, className, text) => el(doc, tag, className, text),
    emit: (partial) => commands.push({
      type: partial.type,
      config: partial.config ?? null,
      key: partial.key ?? null,
      value: partial.value ?? null,
      lobby: partial.lobby
        ? {
          type: partial.lobby.type,
          seat: partial.lobby.seat ?? null,
          value: partial.lobby.value ?? null,
        }
        : null,
      relay: partial.relay ?? null,
      room: partial.room ?? null,
    }),
  };
  const overlay = createPromptsOverlay(ctx, {
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  return { overlay, doc, ctx };
}

test('timing only loses devices that were listed before; a return at 9.9 s earns Welcome back for 2 s', () => {
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'pad:0' },
    1: { kind: 'human', deviceId: 'pointer' },
  }, { botFill: false });
  const timing = new PromptTiming();

  // Listing happens first; pointer was never listed and must never be lost.
  assert.deepEqual(timing.update(0, lobby, ['pad:0']), []);
  assert.equal(timing.lines(0).length, 0);
  assert.equal(timing.nextDelay(0), null);

  assert.deepEqual(timing.update(1000, lobby, []), []);
  const lost = timing.lines(1000);
  assert.equal(lost.length, 1);
  assert.equal(lost[0].kind, 'lost');
  assert.equal(lost[0].seat, 0);
  assert.equal(lost[0].seconds, 10);
  assert.ok(lost[0].text.includes('Seat 1: Gamepad 1 lost. Reconnect it to keep the seat.'));
  assert.ok(lost[0].text.includes('10 s left'));
  assert.equal(lost.some((line) => line.seat === 1), false);

  // 9.9 s after the loss (loss started at 1000, deadline is 11000).
  const returned = timing.update(10900, lobby, ['pad:0']);
  assert.deepEqual(returned, []);
  const welcome = timing.lines(10900);
  assert.equal(welcome.length, 1);
  assert.equal(welcome[0].kind, 'welcome');
  assert.match(welcome[0].text, /Welcome back/);
  assert.equal(welcome[0].text.includes('Gamepad 1'), true);
  assert.equal(timing.watches.length, 0);
  assert.equal(timing.nextDelay(10900), 2000);

  // After two seconds the welcome line is gone and nothing is scheduled.
  assert.deepEqual(timing.update(12900, lobby, ['pad:0']), []);
  assert.equal(timing.lines(12900).length, 0);
  assert.equal(timing.nextDelay(12900), null);
});

test('a device missing at 10 s emits exactly one leave; returning at 9.9 s never emits one', () => {
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'pad:0' },
  }, { botFill: false });

  const backTiming = new PromptTiming();
  backTiming.update(0, lobby, ['pad:0']);
  backTiming.update(100, lobby, []); // deadline 10100
  assert.deepEqual(backTiming.update(10000, lobby, ['pad:0']), []); // 9.9 s later
  assert.equal(backTiming.lines(10000)[0].kind, 'welcome');

  const goneTiming = new PromptTiming();
  goneTiming.update(0, lobby, ['pad:0']);
  goneTiming.update(100, lobby, []); // deadline 10100
  assert.deepEqual(goneTiming.update(10099, lobby, []), []);
  assert.equal(goneTiming.lines(10099)[0].kind, 'lost');
  const leaves = goneTiming.update(10100, lobby, []);
  assert.deepEqual(leaves, [{ type: 'leave', seat: 0, value: null }]);
  assert.equal(goneTiming.lines(10100).length, 0);
  assert.equal(goneTiming.nextDelay(10100), null);
  // Repeated refreshes and ticks never repeat the leave.
  assert.deepEqual(goneTiming.update(11000, lobby, []), []);
  assert.deepEqual(goneTiming.update(20000, lobby, []), []);
});

test('two losses at once are tracked independently and each emits one leave at its deadline', () => {
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'pad:0' },
    1: { kind: 'human', deviceId: 'pad:1' },
    2: { kind: 'human', deviceId: 'kb:left' },
  }, { botFill: false });
  const timing = new PromptTiming();
  timing.update(0, lobby, ['pad:0', 'pad:1', 'kb:left']);
  assert.deepEqual(timing.update(100, lobby, ['kb:left']), []);
  const both = timing.lines(100);
  assert.equal(both.length, 2);
  assert.deepEqual(both.map((line) => line.seat), [0, 1]);
  assert.ok(both[0].text.includes('Seat 1: Gamepad 1 lost.'));
  assert.ok(both[1].text.includes('Seat 2: Gamepad 2 lost.'));

  // Seat 1's device returns; seat 2 stays lost.
  assert.deepEqual(timing.update(5100, lobby, ['kb:left', 'pad:0']), []);
  const mixed = timing.lines(5100);
  assert.equal(mixed.length, 2);
  assert.equal(mixed.some((line) => line.kind === 'lost' && line.seat === 1), true);
  assert.equal(mixed.some((line) => line.kind === 'welcome' && line.seat === 0), true);

  // Seat 2 reaches its deadline at 10100.
  assert.deepEqual(
    timing.update(10100, lobby, ['kb:left', 'pad:0']),
    [{ type: 'leave', seat: 1, value: null }],
  );
  assert.equal(timing.lines(10100).length, 0);
  assert.equal(timing.nextDelay(10100), null);
});

test('a seat given up or taken by another device cancels its watch silently', () => {
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'pad:0' },
    1: { kind: 'human', deviceId: 'pad:1' },
  }, { botFill: false });
  const timing = new PromptTiming();
  timing.update(0, lobby, ['pad:0', 'pad:1']);
  timing.update(100, lobby, []);
  assert.equal(timing.watches.length, 2);

  const changed = makeLobby({
    0: { kind: 'off', deviceId: null },
    1: { kind: 'human', deviceId: 'pad:9' },
  }, { botFill: false });
  assert.deepEqual(timing.update(500, changed, []), []);
  assert.equal(timing.watches.length, 0);
  assert.equal(timing.lines(500).length, 0);
  assert.equal(timing.nextDelay(500), null);
  // No late leave command for either old watch.
  assert.deepEqual(timing.update(10200, changed, []), []);
  assert.deepEqual(timing.update(20000, changed, []), []);
});

test('overlay shows a lost line, keeps the seat on return, fades Welcome back and leaves no timer behind', () => {
  const clock = makeClock();
  const commands = [];
  const { overlay, doc } = makeOverlay(clock, commands);
  assert.equal(overlay.root.ownerDocument, doc);
  assert.equal(overlay.root.hidden, true);
  assert.equal(createLobbyPrompts, createPromptsOverlay);

  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'pad:0' },
  }, { botFill: false });

  overlay.refresh({ lobby, devices: ['pad:0'] });
  assert.equal(overlay.root.hidden, true);
  assert.equal(clock.timerCount, 0);
  assert.equal(clock.created, 0);
  assert.equal(clock.unrefs, 0);

  overlay.refresh({ lobby, devices: [] });
  assert.equal(overlay.root.hidden, false);
  const lostText = visibleText(overlay.root);
  assert.ok(lostText.includes('Seat 1: Gamepad 1 lost. Reconnect it to keep the seat.'));
  assert.ok(lostText.includes('10 s left'));
  assert.equal(clock.created, 1);
  assert.equal(clock.unrefs, 1);

  clock.advance(1000);
  assert.equal(overlay.root.hidden, false);
  assert.ok(visibleText(overlay.root).includes('9 s left'));
  assert.equal(clock.unrefs, clock.created);

  clock.advance(8900); // 9.9 s after the loss; the next wake is the 10 s deadline.
  assert.ok(visibleText(overlay.root).includes('1 s left'));

  overlay.refresh({ lobby, devices: ['pad:0'] });
  assert.equal(commands.length, 0);
  assert.equal(overlay.root.hidden, false);
  const welcomeText = visibleText(overlay.root);
  assert.ok(welcomeText.includes('Welcome back'));
  assert.equal(welcomeText.includes('lost'), false);
  // The old lost timer was cleared and only the welcome fade timer remains.
  assert.equal(clock.unrefs, clock.created);

  clock.advance(2000);
  assert.equal(overlay.root.hidden, true);
  assert.equal(overlay.root.children.length, 0);
  assert.equal(commands.length, 0);
  const createdAtEnd = clock.created;
  clock.advance(5000);
  assert.equal(clock.created, createdAtEnd, 'no timer is scheduled after the last line is gone');
  assert.equal(commands.length, 0);
  assert.equal(clock.unrefs, clock.created);
});

test('overlay emits exactly one leave at 10 s and stops all timers afterwards', () => {
  const clock = makeClock();
  const commands = [];
  const { overlay } = makeOverlay(clock, commands);
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'pad:0' },
  }, { botFill: false });
  overlay.refresh({ lobby, devices: ['pad:0'] });
  overlay.refresh({ lobby, devices: [] });
  assert.equal(overlay.root.hidden, false);

  clock.advance(10000);
  assert.equal(overlay.root.hidden, true);
  assert.equal(overlay.root.children.length, 0);
  assert.equal(commands.length, 1);
  const leave = commands[0];
  assert.equal(leave.type, 'lobby');
  assert.deepEqual(leave.lobby, { type: 'leave', seat: 0, value: null });
  assert.deepEqual(validate('UICommand', leave), []);
  assert.deepEqual(validate('LobbyAction', leave.lobby), []);
  assert.equal(clock.unrefs, clock.created);

  const createdAtEnd = clock.created;
  clock.advance(20000);
  assert.equal(commands.length, 1, 'no second leave');
  assert.equal(clock.created, createdAtEnd, 'no timer survives the last line');
  assert.equal(clock.unrefs, clock.created);
});

test('overlay shows two loss lines and emits one leave per seat at the same deadline', () => {
  const clock = makeClock();
  const commands = [];
  const { overlay } = makeOverlay(clock, commands);
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'pad:0' },
    1: { kind: 'human', deviceId: 'pad:1' },
  }, { botFill: false });
  overlay.refresh({ lobby, devices: ['pad:0', 'pad:1'] });
  overlay.refresh({ lobby, devices: [] });
  const text = visibleText(overlay.root);
  assert.ok(text.includes('Seat 1: Gamepad 1 lost.'));
  assert.ok(text.includes('Seat 2: Gamepad 2 lost.'));

  clock.advance(10000);
  assert.equal(commands.length, 2);
  assert.deepEqual(commands.map((command) => command.lobby.seat).sort(), [0, 1]);
  for (const command of commands) {
    assert.equal(command.lobby.type, 'leave');
    assert.deepEqual(validate('UICommand', command), []);
  }
  assert.equal(overlay.root.hidden, true);
  assert.equal(clock.unrefs, clock.created);
  const createdAtEnd = clock.created;
  clock.advance(5000);
  assert.equal(clock.created, createdAtEnd);
  assert.equal(commands.length, 2);
});

test('minimal ctx and null lobby or devices are safe', () => {
  const { document: doc } = createFakeDom();
  const clock = makeClock();
  const minimalCtx = { el: (tag, className, text) => el(doc, tag, className, text) };
  const overlay = createPromptsOverlay(minimalCtx, {
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  assert.equal(overlay.root.hidden, true);
  assert.doesNotThrow(() => overlay.refresh({ lobby: null, devices: null }));
  assert.doesNotThrow(() => overlay.refresh(null));
  assert.doesNotThrow(() => overlay.refresh({}));
  assert.doesNotThrow(() => overlay.refresh());
  assert.doesNotThrow(() => overlay.refresh({ lobby: { seats: [{ kind: 'human', deviceId: 'pad:0' }] }, devices: null }));
  assert.doesNotThrow(() => overlay.update());
  assert.doesNotThrow(() => overlay.handleEvents());
  assert.equal(overlay.root.hidden, true);
  assert.equal(clock.created, 0);
});
