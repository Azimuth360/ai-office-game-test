import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON, MAX_PLAYERS, TICK_RATE } from '../../src/contracts/constants.js';
import { assertImplements } from '../../src/contracts/interfaces.js';
import { createInputFrame } from '../../src/contracts/types.js';
import { createGame, OUT_TICKS } from '../../src/app/game.js';
import { formatOverlay } from '../../src/app/overlay.js';

const TICK_MS = 1000 / TICK_RATE;

/** A Node fake of the couch input manager: devices, seats, queued confirms and pending presses. */
function createFakeInput() {
  const devices = new Set();
  const assignments = new Map();
  const assignCalls = [];
  const deviceQueue = [];
  const menuQueue = [];
  const pendingPress = new Map();
  const held = new Map();
  const counts = { pollDevices: 0, pollMenu: 0, sample: 0 };
  const source = {
    counts,
    assignments,
    assignCalls,
    menuQueue,
    addDevice(deviceId) { devices.add(deviceId); },
    confirm(deviceId, { pressBomb = true } = {}) {
      devices.add(deviceId);
      deviceQueue.push({ deviceId, intent: 'confirm' });
      if (pressBomb) {
        pendingPress.set(deviceId, (pendingPress.get(deviceId) ?? 0) | BUTTON.BOMB);
      }
    },
    hold(deviceId, moveX, moveZ) { held.set(deviceId, { moveX, moveZ }); },
    queueMenu(intent) { menuQueue.push(intent); },
    sample() {
      counts.sample += 1;
      const frames = Array.from({ length: MAX_PLAYERS }, () => createInputFrame());
      const assignedDevices = new Set();
      for (const [seat, deviceId] of assignments) {
        assignedDevices.add(deviceId);
        const move = held.get(deviceId) ?? { moveX: 0, moveZ: 0 };
        const pressed = pendingPress.get(deviceId) ?? 0;
        pendingPress.set(deviceId, 0);
        frames[seat] = createInputFrame({
          moveX: move.moveX,
          moveZ: move.moveZ,
          pressed,
        });
      }
      // Like the real input manager, sampling clears pending presses on every active device.
      for (const deviceId of pendingPress.keys()) {
        if (!assignedDevices.has(deviceId)) pendingPress.set(deviceId, 0);
      }
      return frames;
    },
    pollMenu() {
      counts.pollMenu += 1;
      return menuQueue.splice(0);
    },
    pollDevices() {
      counts.pollDevices += 1;
      return deviceQueue.splice(0);
    },
    listDevices() { return [...devices].sort(); },
    assign(seat, deviceId) {
      assignCalls.push([seat, deviceId]);
      if (!Number.isInteger(seat) || seat < 0 || seat >= MAX_PLAYERS) return;
      if (deviceId === null || deviceId === undefined) {
        assignments.delete(seat);
        return;
      }
      for (const [s, id] of [...assignments]) {
        if (s !== seat && id === deviceId) assignments.delete(s);
      }
      assignments.set(seat, deviceId);
    },
    dispose() {},
  };
  return assertImplements('InputSource', source);
}

function createFakeRenderer(drawCalls = 5) {
  const renderer = {
    loads: [],
    renders: 0,
    loadArena(arena) { renderer.loads.push(arena); },
    render() { renderer.renders += 1; },
    resize() {},
    getTimeScale: () => 1,
    getStats: () => ({ geometries: 0, textures: 0, drawCalls, pooledActive: 0 }),
    setReducedMotion() {},
    dispose() {},
  };
  return assertImplements('Renderer', renderer);
}

test('four fake devices take seats 0-3, a fifth and seated confirms are ignored, and joining places no bomb', () => {
  const input = createFakeInput();
  for (let i = 0; i <= MAX_PLAYERS; i++) input.addDevice(`pad:${i}`);
  const renderer = createFakeRenderer(6);
  const game = createGame({ input, renderer, now: () => 0 });
  assert.equal(renderer.loads[0].id, 'mossgear');
  assert.deepEqual(game.getKinds(), ['off', 'off', 'off', 'off']);

  const events = [];
  for (let seat = 0; seat < MAX_PLAYERS; seat++) {
    input.confirm(`pad:${seat}`);
    const frame = game.advance(TICK_MS);
    events.push(...frame.events);
    assert.deepEqual(input.assignCalls.at(-1), [seat, `pad:${seat}`]);
    assert.equal(input.assignments.get(seat), `pad:${seat}`);
    assert.deepEqual(
      game.getKinds(),
      Array.from({ length: MAX_PLAYERS }, (_, id) => (id <= seat ? 'human' : 'off')),
    );
  }
  assert.deepEqual(game.getSeats(), ['pad:0', 'pad:1', 'pad:2', 'pad:3']);
  const fullWalkabout = game.getWalkabout();

  // A fifth device has no seat to take, so it changes nothing and does not restart the walkabout.
  input.confirm('pad:4');
  events.push(...game.advance(TICK_MS).events);
  assert.equal(game.getWalkabout(), fullWalkabout, 'the fifth device must be ignored');
  assert.ok(!game.getSeats().includes('pad:4'));
  assert.equal(input.assignments.size, MAX_PLAYERS);

  // A confirm from an already seated device is ignored too.
  input.confirm('pad:1', { pressBomb: false });
  events.push(...game.advance(TICK_MS).events);
  assert.equal(game.getWalkabout(), fullWalkabout, 'a seated confirm must be ignored');
  assert.deepEqual(game.getSeats(), ['pad:0', 'pad:1', 'pad:2', 'pad:3']);

  for (let i = 0; i < 30; i++) events.push(...game.advance(TICK_MS).events);
  const state = game.getWalkabout().sim.snapshot();
  assert.equal(state.bombs.length, 0, 'the confirm press must not place a bomb');
  assert.equal(events.filter((event) => event.type === 'bomb_placed').length, 0);
  for (let seat = 0; seat < MAX_PLAYERS; seat++) {
    assert.equal(state.players[seat].active, true);
    assert.equal(state.players[seat].kind, 'human');
    assert.equal(state.players[seat].alive, true);
  }
  for (let seat = MAX_PLAYERS; seat < state.players.length; seat++) {
    assert.equal(state.players[seat].active, false);
  }
});

test('pollDevices and pollMenu run once per frame before join, during play and across restarts', () => {
  const input = createFakeInput();
  input.addDevice('pad:0');
  input.addDevice('pad:1');
  const game = createGame({ input, renderer: createFakeRenderer(), now: () => 0 });
  let frames = 0;
  const step = () => {
    input.queueMenu('up');
    game.advance(TICK_MS);
    frames += 1;
    assert.equal(input.counts.pollDevices, frames);
    assert.equal(input.counts.pollMenu, frames);
    assert.equal(input.menuQueue.length, 0);
  };
  for (let i = 0; i < 4; i++) step();
  input.confirm('pad:0');
  step();
  input.confirm('pad:1');
  step();
  for (let i = 0; i < 10; i++) step();
  input.hold('pad:0', -1, 0);
  input.hold('pad:1', 1, 0);
  for (let i = 0; i < 260; i++) step();
  assert.equal(game.getWalkabout().sim.snapshot().tick < 260, true, 'a restart happened during play');
});

test('every joined player must be out for 120 ticks before the walkabout starts again', () => {
  const input = createFakeInput();
  input.addDevice('pad:0');
  input.addDevice('pad:1');
  const game = createGame({ input, renderer: createFakeRenderer(), now: () => 0 });
  input.confirm('pad:0');
  game.advance(TICK_MS);
  input.confirm('pad:1');
  game.advance(TICK_MS);
  assert.deepEqual(game.getWalkabout().sim.snapshot().players.slice(0, 2).map((p) => p.alive), [true, true]);
  const expectedKinds = game.getKinds();

  input.hold('pad:0', -1, 0); // seat 0 spawns at (-13, 0, -13); -x walks off the west edge
  let koTick0 = null;
  for (let i = 0; i < 200 && koTick0 === null; i++) {
    const frame = game.advance(TICK_MS);
    if (!frame.curr.players[0].alive) koTick0 = frame.curr.tick;
  }
  assert.notEqual(koTick0, null, 'seat 0 should fall off the edge');
  const firstWalkabout = game.getWalkabout();
  assert.equal(firstWalkabout.sim.snapshot().players[1].alive, true);

  // One player still standing prevents a restart even after 120 out ticks.
  for (let i = 0; i < OUT_TICKS + 20; i++) {
    game.advance(TICK_MS);
    assert.equal(game.getWalkabout(), firstWalkabout, 'must not restart while one joined player is alive');
  }

  input.hold('pad:1', 1, 0); // seat 1 spawns at (13, 0, -13); +x walks off the east edge
  let koTick1 = null;
  for (let i = 0; i < 200 && koTick1 === null; i++) {
    const frame = game.advance(TICK_MS);
    if (!frame.curr.players[1].alive) koTick1 = frame.curr.tick;
  }
  assert.notEqual(koTick1, null, 'seat 1 should fall off the edge');
  assert.equal(game.getWalkabout(), firstWalkabout, 'the first out tick does not restart yet');

  let restartTick = null;
  for (let i = 0; i < OUT_TICKS + 10; i++) {
    const frame = game.advance(TICK_MS);
    if (game.getWalkabout() !== firstWalkabout) {
      restartTick = frame.curr.tick;
      break;
    }
  }
  assert.equal(restartTick, koTick1 + OUT_TICKS - 1, 'restart after 120 consecutive out ticks');
  assert.deepEqual(game.getKinds(), expectedKinds);
  const fresh = game.getWalkabout().sim.snapshot();
  assert.equal(fresh.tick, 0);
  assert.deepEqual(fresh.players.slice(0, 2).map((p) => p.alive), [true, true]);
});

test('the debug overlay shows the tick, median step time and draw calls', () => {
  const stamps = [0, 2, 10, 14, 20, 120]; // update durations 2, 4 and 100 ms, median 4
  let nextStamp = 0;
  const now = () => stamps[nextStamp++] ?? 120;
  const input = createFakeInput();
  const renderer = createFakeRenderer(9);
  const overlay = { textContent: '' };
  const game = createGame({ input, renderer, overlay, now });

  for (let i = 0; i < 3; i++) {
    const frame = game.advance(TICK_MS);
    assert.equal(frame.curr.tick, i + 1);
  }
  assert.equal(overlay.textContent, formatOverlay({ tick: 3, medianStepMs: 4, drawCalls: 9 }));
  assert.match(overlay.textContent, /tick 3/);
  assert.match(overlay.textContent, /step 4\.000 ms/);
  assert.match(overlay.textContent, /draw 9/);
  assert.equal(renderer.renders, 3);
});
