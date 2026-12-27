import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
  BOMB, BUTTON, GRAYBOX_ARENA, INPUT_BUFFER_TICKS, PLAYER,
} from '../../src/contracts/constants.js';
import {
  createInputFrame, createMatchRules, createSlots, hashState, validate,
} from '../../src/contracts/types.js';
import { makeEvent, validateEvent } from '../../src/contracts/events.js';
import { assertImplements } from '../../src/contracts/interfaces.js';
import { createGrayboxSim } from '../../src/boot/graybox-sim.js';
import { createGrayboxView } from '../../src/boot/graybox-view.js';
import { createKeyboard } from '../../src/boot/keyboard.js';
import { createPressBuffer } from '../../src/boot/press-buffer.js';
import { createFixedLoop } from '../../src/boot/loop.js';

/** Builds a complete valid graybox SimConfig, with optional overrides. */
function makeConfig(over = {}) {
  return {
    seed: 0x51a7c0de,
    arena: GRAYBOX_ARENA,
    slots: createSlots(['human', 'off', 'off', 'off']),
    rules: createMatchRules({ chaos: 0, startHearts: 3 }),
    boss: null,
    ...over,
  };
}

/** Four neutral InputFrames. */
function neutralInputs() {
  return [createInputFrame(), createInputFrame(), createInputFrame(), createInputFrame()];
}

/** One InputFrame for player 0 and neutral frames for the inactive slots. */
function p1(over = {}) {
  return [createInputFrame(over), createInputFrame(), createInputFrame(), createInputFrame()];
}

/** Steps a sim while validating every emitted event and, optionally, the state. */
function stepChecked(sim, inputs, { checkState = false } = {}) {
  const events = sim.step(inputs);
  for (const event of events) assert.deepEqual(validateEvent(event), []);
  if (checkState) assert.deepEqual(validate('SimState', sim.getState()), []);
  return events;
}

test('graybox sim satisfies Sim and starts from a valid initial state', () => {
  const sim = createGrayboxSim(makeConfig());
  assert.equal(assertImplements('Sim', sim), sim);
  const state = sim.getState();
  assert.equal(state.tick, 0);
  assert.deepEqual(validate('SimState', state), []);
  assert.equal(sim.getState(), state, 'getState returns the live reference');
  assert.match(sim.hash(), /^[0-9a-f]{8}$/);
  assert.equal(sim.hash(), hashState(state));

  const snapshot = sim.snapshot();
  assert.notEqual(snapshot, state);
  assert.deepEqual(snapshot, state);
  snapshot.tick = 999;
  snapshot.players[0].pos.x = 123;
  assert.equal(sim.getState().tick, 0, 'snapshot is an independent deep copy');
  assert.notEqual(sim.getState().players[0].pos.x, 123);
});

test('600 idle ticks keep the state valid', () => {
  const config = makeConfig();
  const sim = createGrayboxSim(config);
  for (let i = 0; i < 600; i++) {
    const events = stepChecked(sim, neutralInputs(), { checkState: i % 60 === 59 });
    assert.deepEqual(events, []);
  }
  const state = sim.getState();
  assert.equal(state.tick, 600);
  assert.equal(state.roundTicksLeft, config.rules.roundTicks - 600);
  assert.deepEqual(validate('SimState', state), []);
  assert.equal(state.bombs.length, 0);
  assert.equal(state.blasts.length, 0);
  assert.equal(state.players[0].pos.x, GRAYBOX_ARENA.spawns[0].x);
  assert.equal(state.players[0].pos.z, GRAYBOX_ARENA.spawns[0].z);
  assert.match(sim.hash(), /^[0-9a-f]{8}$/);
});

test('holding a direction moves the player and never leaves the arena', () => {
  const directions = [
    { moveX: 1, moveZ: 0 },
    { moveX: -1, moveZ: 0 },
    { moveX: 0, moveZ: 1 },
    { moveX: 0, moveZ: -1 },
  ];
  for (const direction of directions) {
    const sim = createGrayboxSim(makeConfig());
    const spawn = GRAYBOX_ARENA.spawns[0];
    let moved = false;
    for (let i = 0; i < 600; i++) {
      stepChecked(sim, p1(direction), { checkState: i % 60 === 59 });
      const player = sim.getState().players[0];
      const { pos } = player;
      assert.ok(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z));
      assert.ok(pos.x >= GRAYBOX_ARENA.boundsMin.x && pos.x <= GRAYBOX_ARENA.boundsMax.x);
      assert.ok(pos.y >= GRAYBOX_ARENA.boundsMin.y && pos.y <= GRAYBOX_ARENA.boundsMax.y);
      assert.ok(pos.z >= GRAYBOX_ARENA.boundsMin.z && pos.z <= GRAYBOX_ARENA.boundsMax.z);
      assert.ok(pos.x >= GRAYBOX_ARENA.boundsMin.x + PLAYER.radius - 1e-9);
      assert.ok(pos.x <= GRAYBOX_ARENA.boundsMax.x - PLAYER.radius + 1e-9);
      assert.ok(pos.z >= GRAYBOX_ARENA.boundsMin.z + PLAYER.radius - 1e-9);
      assert.ok(pos.z <= GRAYBOX_ARENA.boundsMax.z - PLAYER.radius + 1e-9);
      if (Math.hypot(pos.x - spawn.x, pos.z - spawn.z) > 0.5) moved = true;
    }
    assert.ok(moved, `player should move for ${JSON.stringify(direction)}`);
  }

  // Walking right from spawn stops at the floor edge instead of entering the void.
  const sim = createGrayboxSim(makeConfig());
  for (let i = 0; i < 900; i++) stepChecked(sim, p1({ moveX: 1 }));
  const state = sim.getState();
  const player = state.players[0];
  assert.ok(player.pos.x > 5, 'player crossed most of the arena');
  assert.ok(player.pos.x <= 6.5, 'player stays on the floor strip');
  assert.equal(player.pos.y, 0);
  assert.equal(player.grounded, true);
  assert.deepEqual(validate('SimState', state), []);
});

test('climbing the ramp and walking off each open platform edge leaves the player free to move', () => {
  /** Steps until `predicate` holds for player 0, validating state along the way. */
  function advanceUntil(sim, input, predicate, maxTicks, label) {
    const frames = p1(input);
    for (let i = 0; i < maxTicks; i++) {
      if (predicate(sim.getState().players[0])) return;
      stepChecked(sim, frames, { checkState: i % 30 === 29 });
    }
    assert.fail(`player did not ${label} within ${maxTicks} ticks`);
  }

  /** Climbs the ramp from spawn and ends standing near the centre of the platform. */
  function climbOntoPlatform() {
    const sim = createGrayboxSim(makeConfig());
    advanceUntil(sim, { moveX: 1 }, (p) => p.pos.x >= -4, 30, 'reach the ramp approach');
    advanceUntil(sim, { moveZ: 1 }, (p) => p.pos.z >= 0, 100, 'line up with the ramp');
    advanceUntil(sim, { moveX: 1 }, (p) => p.pos.x >= 0, 80, 'climb the ramp onto the platform');
    const player = sim.getState().players[0];
    assert.equal(player.pos.y, 1, 'player is on top of the centre platform');
    assert.ok(player.pos.x >= 0 && player.pos.x <= 0.2);
    assert.ok(player.pos.z >= 0 && player.pos.z <= 0.2);
    return sim;
  }

  /** Holds `input` for 12 more ticks and asserts the player keeps moving outward. */
  function assertKeepsMoving(sim, input, axis, sign) {
    const player = sim.getState().players[0];
    const before = player.pos[axis];
    const frames = p1(input);
    for (let i = 0; i < 12; i++) stepChecked(sim, frames, { checkState: i === 11 });
    const after = sim.getState().players[0].pos[axis];
    assert.equal(sim.getState().players[0].pos.y, 0, 'player dropped to the floor');
    assert.ok(
      sign > 0 ? after > before + 0.5 : after < before - 0.5,
      `player stuck at ${axis}=${before}: moved to ${after}`,
    );
  }

  // Off the +x edge, at z near 0.
  let sim = climbOntoPlatform();
  advanceUntil(sim, { moveX: 1 }, (p) => p.pos.x > 1.5, 80, 'walk off the +x edge');
  assertKeepsMoving(sim, { moveX: 1 }, 'x', 1);

  // Off the -x edge, away from the ramp's z range.
  sim = climbOntoPlatform();
  advanceUntil(sim, { moveZ: 1 }, (p) => p.pos.z >= 1.2, 30, 'approach the -x edge');
  advanceUntil(sim, { moveX: -1 }, (p) => p.pos.x < -1.5, 80, 'walk off the -x edge');
  assertKeepsMoving(sim, { moveX: -1 }, 'x', -1);

  // Off the +z edge, at x near 0.
  sim = climbOntoPlatform();
  advanceUntil(sim, { moveZ: 1 }, (p) => p.pos.z > 1.5, 80, 'walk off the +z edge');
  assertKeepsMoving(sim, { moveZ: 1 }, 'z', 1);

  // Off the -z edge, at x near 0.
  sim = climbOntoPlatform();
  advanceUntil(sim, { moveZ: -1 }, (p) => p.pos.z < -1.5, 80, 'walk off the -z edge');
  assertKeepsMoving(sim, { moveZ: -1 }, 'z', -1);
});

test('a placed tier 1 bomb emits input_consumed and bomb_placed, then blasts exactly 150 ticks later', () => {
  const sim = createGrayboxSim(makeConfig());
  const first = stepChecked(sim, p1({ pressed: BUTTON.BOMB }), { checkState: true });
  assert.deepEqual(first.map((event) => event.type), ['input_consumed', 'bomb_placed']);
  const [consumed, placed] = first;
  assert.equal(consumed.playerId, 0);
  assert.equal(consumed.button, BUTTON.BOMB);
  assert.equal(consumed.tick, 1);
  assert.equal(placed.tick, 1);
  assert.equal(placed.bombId, 1000);
  assert.equal(placed.ownerId, 0);
  assert.equal(placed.tier, 1);
  assert.deepEqual(placed.pos, { x: -5, y: 0.32, z: -5 });

  let state = sim.getState();
  assert.equal(state.bombs.length, 1);
  assert.equal(state.bombs[0].tier, 1);
  assert.equal(state.bombs[0].fuseTicks, BOMB.fuseTicks);
  assert.equal(state.bombs[0].blastRadius, BOMB.blastRadius[0]);
  assert.deepEqual(state.bombs[0].pos, placed.pos);

  let blastEvent = null;
  let stepsAfterPlacement = 0;
  while (!blastEvent && stepsAfterPlacement < 200) {
    stepsAfterPlacement += 1;
    const events = stepChecked(sim, neutralInputs(), { checkState: stepsAfterPlacement === 150 });
    for (const event of events) if (event.type === 'blast') blastEvent = event;
  }
  assert.ok(blastEvent, 'the bomb must blast');
  assert.equal(stepsAfterPlacement, BOMB.fuseTicks);
  assert.equal(blastEvent.tick - placed.tick, 150);
  assert.equal(blastEvent.tick, 151);
  assert.equal(blastEvent.bombId, 1000);
  assert.equal(blastEvent.ownerId, 0);
  assert.equal(blastEvent.radius, BOMB.blastRadius[0]);
  assert.equal(blastEvent.tier, 1);
  assert.equal(blastEvent.chainIndex, 1);
  assert.equal(blastEvent.multiplier, 1);
  assert.ok(Number.isInteger(blastEvent.chainId) && blastEvent.chainId >= 1);
  assert.deepEqual(blastEvent.pos, placed.pos);

  state = sim.getState();
  assert.equal(state.tick, 151);
  assert.equal(state.bombs.length, 0, 'the bomb is removed when it detonates');
  assert.equal(state.blasts.length, 1);
  assert.equal(state.blasts[0].radius, BOMB.blastRadius[0]);
  assert.equal(state.blasts[0].age, 0);
  assert.deepEqual(validate('SimState', state), []);

  // Blasts expire after BLAST.ttlTicks.
  for (let i = 0; i < 30; i++) stepChecked(sim, neutralInputs());
  assert.equal(sim.getState().blasts.length, 0);
  assert.ok(sim.getState().nextId > blastEvent.blastId);
});

test('a crate in range breaks and an unoccluded player is hurt and respawns invulnerable', () => {
  const config = makeConfig();
  const sim = createGrayboxSim(config);
  // Walk right from (-5, -5) to about x = 0 so the bomb sits near crate 1 at (0, 0, -4).
  for (let i = 0; i < 65; i++) stepChecked(sim, p1({ moveX: 1 }));
  let state = sim.getState();
  const player = state.players[0];
  assert.ok(Math.abs(player.pos.x) < 0.1, `expected x near 0, got ${player.pos.x}`);
  assert.equal(player.pos.z, -5);

  const placed = stepChecked(sim, p1({ pressed: BUTTON.BOMB }));
  const placedEvent = placed.find((event) => event.type === 'bomb_placed');
  assert.ok(placedEvent);

  let blastEvents = [];
  let eventsAtBlast = [];
  for (let i = 0; i < 160; i++) {
    const events = stepChecked(sim, neutralInputs());
    if (events.some((event) => event.type === 'blast')) {
      blastEvents = events.filter((event) => event.type === 'blast');
      eventsAtBlast = events;
      break;
    }
  }
  assert.equal(blastEvents.length, 1);
  const blast = blastEvents[0];

  const broken = eventsAtBlast.find((event) => event.type === 'crate_broken');
  assert.ok(broken, 'crate 1 should break');
  assert.equal(broken.crateId, 1);
  assert.equal(broken.byId, 0);
  assert.deepEqual(broken.pos, { x: 0, y: 0, z: -4 });

  const hurt = eventsAtBlast.find((event) => event.type === 'player_hurt');
  assert.ok(hurt, 'the player at the blast centre should be hurt');
  assert.equal(hurt.playerId, 0);
  assert.equal(hurt.byId, 0);
  assert.equal(hurt.cause, 'blast');
  assert.equal(hurt.hearts, config.rules.startHearts - 1);
  assert.ok(Math.abs(hurt.pos.x) < 0.1 && hurt.pos.z === -5);

  state = sim.getState();
  assert.equal(state.tick, blast.tick);
  const crate1 = state.crates.find((crate) => crate.id === 1);
  const crate2 = state.crates.find((crate) => crate.id === 2);
  assert.equal(crate1.alive, false);
  assert.equal(crate2.alive, true, 'only crates in range break');
  const respawned = state.players[0];
  assert.deepEqual(respawned.pos, GRAYBOX_ARENA.spawns[0]);
  assert.equal(respawned.invulnTicks, PLAYER.invulnTicks);
  assert.equal(respawned.hearts, config.rules.startHearts - 1);
  assert.equal(respawned.alive, true);
  assert.deepEqual(validate('SimState', state), []);

  // Invulnerability counts down and blocks a second blast while active.
  stepChecked(sim, neutralInputs());
  assert.equal(sim.getState().players[0].invulnTicks, PLAYER.invulnTicks - 1);
});

test('equal configs and equal input sequences produce equal hashes at every tick', () => {
  const inputAt = (tick) => {
    if (tick === 1) return p1({ pressed: BUTTON.BOMB });
    if (tick === 30) return p1({ pressed: BUTTON.BOMB });
    if (tick >= 80 && tick < 140) return p1({ moveX: 1 });
    if (tick >= 140 && tick < 180) return p1({ moveZ: -1 });
    if (tick === 260) return p1({ pressed: BUTTON.BOMB });
    if (tick >= 260 && tick < 320) return p1({ moveX: -1 });
    return neutralInputs();
  };
  const a = createGrayboxSim(makeConfig());
  const b = createGrayboxSim(makeConfig());
  for (let tick = 1; tick <= 420; tick++) {
    const inputsA = inputAt(tick);
    const inputsB = inputAt(tick);
    stepChecked(a, inputsA, { checkState: tick % 60 === 0 });
    stepChecked(b, inputsB, { checkState: tick % 60 === 0 });
    assert.equal(a.hash(), b.hash(), `hash mismatch at tick ${tick}`);
    assert.deepEqual(a.snapshot(), b.snapshot());
  }
  assert.equal(a.getState().tick, 420);
  assert.match(a.hash(), /^[0-9a-f]{8}$/);

  // A snapshot taken earlier does not change when the sim steps again.
  const before = a.snapshot();
  const beforeHash = hashState(before);
  stepChecked(a, neutralInputs());
  assert.equal(hashState(before), beforeHash);
  assert.equal(before.tick, 420);
  assert.notEqual(a.hash(), beforeHash);
});

test('createFixedLoop runs 60 ticks for 100 slices of 10 ms', () => {
  let ticks = 0;
  let renders = 0;
  const loop = createFixedLoop({
    step: () => { ticks += 1; },
    render: () => { renders += 1; },
    getTimeScale: () => 1,
  });
  for (let i = 0; i < 100; i++) loop.advance(10);
  assert.equal(ticks, 60);
  assert.equal(renders, 100);
});

test('createFixedLoop clamps dt, runs at most five ticks per advance and drops the backlog', () => {
  let ticks = 0;
  const loop = createFixedLoop({
    step: () => { ticks += 1; },
    render: () => {},
    getTimeScale: () => 1,
  });
  assert.equal(loop.advance(1000), 5);
  assert.equal(ticks, 5);
  assert.equal(loop.advance(0), 0, 'the backlog was dropped after the capped advance');
  assert.equal(ticks, 5);

  let ticks2 = 0;
  const loop2 = createFixedLoop({ step: () => { ticks2 += 1; }, render: () => {} });
  assert.equal(loop2.advance(100), 5, '100 ms would be six ticks, capped at five');
  assert.equal(ticks2, 5);

  let ticks3 = 0;
  const loop3 = createFixedLoop({ step: () => { ticks3 += 1; }, render: () => {} });
  assert.equal(loop3.advance(16.6666666667), 1);
  assert.equal(ticks3, 1);
  assert.equal(loop3.advance(-50), 0);
  assert.equal(loop3.advance(Number.NaN), 0);
});

test('createFixedLoop runs no ticks while time scale is zero', () => {
  let ticks = 0;
  let renders = 0;
  const loop = createFixedLoop({
    step: () => { ticks += 1; },
    render: () => { renders += 1; },
    getTimeScale: () => 0,
  });
  for (let i = 0; i < 20; i++) loop.advance(1000);
  assert.equal(ticks, 0);
  assert.equal(renders, 20);
});

test('createFixedLoop scales the accumulator by a nonzero time scale', () => {
  let ticks = 0;
  const loop = createFixedLoop({
    step: () => { ticks += 1; },
    render: () => {},
    getTimeScale: () => 0.5,
  });
  for (let i = 0; i < 100; i++) loop.advance(10); // 1000 ms * 0.5 = 500 ms -> 30 ticks
  assert.equal(ticks, 30);
});

/** Minimal fake target for keyboard tests. */
function makeTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) ?? []) fn(event);
      return event;
    },
  };
}

function keyEvent(code, over = {}) {
  return { code, repeat: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...over };
}

test('keyboard maps WASD and arrows and reports new presses only once', () => {
  const target = makeTarget();
  const keyboard = createKeyboard({ target });
  assert.equal(assertImplements('InputSource', keyboard), keyboard);
  assert.deepEqual(keyboard.listDevices(), ['keyboard']);
  assert.deepEqual(keyboard.pollMenu(), []);
  assert.deepEqual(keyboard.pollDevices(), []);
  assert.equal('handleEvents' in keyboard, false);
  assert.deepEqual(validate('InputFrame', keyboard.sample()[0]), []);

  // Movement via WASD.
  const down = target.dispatch('keydown', keyEvent('KeyD'));
  assert.equal(down.defaultPrevented, true);
  let frames = keyboard.sample();
  assert.equal(frames.length, 4);
  assert.equal(frames[0].moveX, 1);
  assert.equal(frames[0].moveZ, 0);
  assert.deepEqual(frames[1], createInputFrame());
  target.dispatch('keyup', keyEvent('KeyD'));
  assert.equal(keyboard.sample()[0].moveX, 0);

  // Arrows work too, and diagonals have length at most one.
  target.dispatch('keydown', keyEvent('ArrowUp'));
  target.dispatch('keydown', keyEvent('ArrowRight'));
  frames = keyboard.sample();
  assert.ok(frames[0].moveX > 0 && frames[0].moveZ < 0);
  assert.ok(Math.abs(Math.hypot(frames[0].moveX, frames[0].moveZ) - 1) < 1e-9);
  target.dispatch('keyup', keyEvent('ArrowUp'));
  target.dispatch('keyup', keyEvent('ArrowRight'));
  assert.equal(keyboard.sample()[0].moveX, 0);

  // Space reports a new BOMB press on the next sample only; PressBuffer holds it.
  target.dispatch('keydown', keyEvent('Space'));
  frames = keyboard.sample();
  assert.ok((frames[0].held & BUTTON.BOMB) !== 0);
  assert.ok((frames[0].pressed & BUTTON.BOMB) !== 0, 'the new press is reported once');
  frames = keyboard.sample();
  assert.equal(frames[0].pressed & BUTTON.BOMB, 0, 'the press is not repeated while held');
  assert.ok((frames[0].held & BUTTON.BOMB) !== 0, 'the key is still held');

  // Key repeat does not add another press.
  target.dispatch('keydown', keyEvent('Space', { repeat: true }));
  assert.equal(keyboard.sample()[0].pressed & BUTTON.BOMB, 0);
  target.dispatch('keyup', keyEvent('Space'));
  assert.equal(keyboard.sample()[0].held & BUTTON.BOMB, 0);

  // Releasing and pressing again produces a fresh press.
  target.dispatch('keydown', keyEvent('Space'));
  assert.ok((keyboard.sample()[0].pressed & BUTTON.BOMB) !== 0);
  target.dispatch('keyup', keyEvent('Space'));
  assert.equal(keyboard.sample()[0].pressed & BUTTON.BOMB, 0);
  keyboard.dispose();
});

test('press buffer holds each press for six ticks and consume clears only its own bit', () => {
  const buffer = createPressBuffer();
  assert.equal(assertImplements('PressBuffer', buffer), buffer);
  const neutral = () => [createInputFrame(), createInputFrame(), createInputFrame(), createInputFrame()];

  const freshFrame = createInputFrame({
    moveX: 0.5, moveZ: -0.5, held: BUTTON.GRAB, pressed: BUTTON.BOMB,
  });
  const fresh = [freshFrame, ...neutral().slice(1)];
  for (let i = 0; i < INPUT_BUFFER_TICKS; i++) {
    const applied = buffer.apply(i === 0 ? fresh : neutral());
    assert.ok((applied[0].pressed & BUTTON.BOMB) !== 0, `apply ${i + 1} should keep the press`);
    if (i === 0) {
      assert.equal(applied[0].moveX, 0.5);
      assert.equal(applied[0].moveZ, -0.5);
      assert.equal(applied[0].held, BUTTON.GRAB);
      assert.equal(freshFrame.pressed, BUTTON.BOMB, 'the input frame is not mutated');
    }
    assert.deepEqual(applied.slice(1), neutral().slice(1));
  }
  assert.equal(buffer.apply(neutral())[0].pressed & BUTTON.BOMB, 0, 'the press expires after six ticks');

  const both = [createInputFrame({ pressed: BUTTON.BOMB | BUTTON.GRAB }), ...neutral().slice(1)];
  buffer.apply(both);
  buffer.consume([makeEvent('input_consumed', 1, { playerId: 1, button: BUTTON.BOMB })]);
  const isolated = buffer.apply(neutral());
  assert.ok(
    (isolated[0].pressed & BUTTON.BOMB) !== 0,
    'consuming another seat does not clear seat 0 BOMB',
  );
  buffer.consume([makeEvent('input_consumed', 2, { playerId: 0, button: BUTTON.BOMB })]);
  let applied = buffer.apply(neutral());
  assert.equal(applied[0].pressed & BUTTON.BOMB, 0, 'consume cleared BOMB');
  assert.ok((applied[0].pressed & BUTTON.GRAB) !== 0, 'consume leaves other buttons alone');
  buffer.consume([makeEvent('input_consumed', 3, { playerId: 0, button: BUTTON.GRAB })]);
  applied = buffer.apply(neutral());
  assert.equal(applied[0].pressed, 0);

  buffer.apply(both);
  buffer.reset();
  assert.equal(buffer.apply(neutral())[0].pressed, 0, 'reset drops every buffered press');
});

test('keyboard plus press buffer places one bomb and it blasts 150 ticks after placement', () => {
  const target = makeTarget();
  const keyboard = createKeyboard({ target });
  const pressBuffer = createPressBuffer();
  const sim = createGrayboxSim(makeConfig());
  target.dispatch('keydown', keyEvent('Space'));

  const placedEvents = [];
  for (let i = 0; i < 10; i++) {
    const events = stepChecked(sim, pressBuffer.apply(keyboard.sample()));
    pressBuffer.consume(events);
    placedEvents.push(...events.filter((event) => event.type === 'bomb_placed'));
  }
  assert.equal(placedEvents.length, 1);
  assert.equal(placedEvents[0].bombId, 1000);
  assert.equal(placedEvents[0].variant, 'standard');
  target.dispatch('keyup', keyEvent('Space'));

  let blastTick = null;
  for (let tick = 10; tick < 200; tick++) {
    const events = stepChecked(sim, pressBuffer.apply(keyboard.sample()));
    pressBuffer.consume(events);
    const blast = events.find((event) => event.type === 'blast');
    if (blast) {
      blastTick = blast.tick;
      break;
    }
  }
  assert.equal(blastTick, placedEvents[0].tick + BOMB.fuseTicks);
  assert.equal(blastTick, 151);
});

test('keyboard releases everything on blur and stops listening after dispose', () => {
  const target = makeTarget();
  const keyboard = createKeyboard({ target });
  target.dispatch('keydown', keyEvent('KeyW'));
  target.dispatch('keydown', keyEvent('Space'));
  let frame = keyboard.sample()[0];
  assert.ok(frame.moveZ < 0 && (frame.pressed & BUTTON.BOMB) !== 0);
  target.dispatch('blur', {});
  frame = keyboard.sample()[0];
  assert.deepEqual(frame, createInputFrame());

  const listenersAfterBlur = keyboard.sample()[0];
  assert.deepEqual(listenersAfterBlur, createInputFrame());
  keyboard.dispose();
  target.dispatch('keydown', keyEvent('KeyD'));
  assert.equal(keyboard.sample()[0].moveX, 0, 'disposed keyboard ignores events');
});

test('graybox view satisfies Renderer headlessly and draws an exact blast-radius floor ring', () => {
  const fakeCanvas = {
    getContext() { return null; },
    addEventListener() {},
    removeEventListener() {},
    clientWidth: 800,
    clientHeight: 600,
  };
  const view = createGrayboxView({ canvas: fakeCanvas });
  assert.equal(assertImplements('Renderer', view), view);
  assert.equal(view.getTimeScale(), 1);
  assert.deepEqual(Object.keys(view.getStats()).sort(), [
    'drawCalls', 'geometries', 'pooledActive', 'textures',
  ]);

  view.loadArena(GRAYBOX_ARENA);
  view.resize(800, 600, 2);
  view.setReducedMotion(true);
  view.setReducedMotion(false);

  const sim = createGrayboxSim(makeConfig());
  stepChecked(sim, p1({ pressed: BUTTON.BOMB }));
  let blastEvent = null;
  for (let i = 0; i < BOMB.fuseTicks; i++) {
    const events = stepChecked(sim, neutralInputs());
    const found = events.find((event) => event.type === 'blast');
    if (found) blastEvent = found;
  }
  assert.ok(blastEvent);
  const prev = sim.snapshot();
  const curr = sim.snapshot();

  view.render({ prev, curr, alpha: 0, events: [blastEvent], dtMs: 16 });

  // Camera pitch is 50 degrees below horizontal.
  const direction = new THREE.Vector3();
  view.camera.getWorldDirection(direction);
  const pitchDeg = THREE.MathUtils.radToDeg(Math.asin(-direction.y));
  assert.ok(Math.abs(pitchDeg - 50) < 1e-6, `expected 50 degree pitch, got ${pitchDeg}`);

  const rings = [];
  const blastMeshes = [];
  const playerMeshes = [];
  view.scene.traverse((object) => {
    if (!object.isMesh) return;
    if (object.userData.type === 'blastRing') rings.push(object);
    if (object.userData.type === 'blast') blastMeshes.push(object);
    if (object.userData.type === 'player') playerMeshes.push(object);
  });
  assert.equal(rings.length, 1);
  assert.equal(rings[0].geometry.parameters.outerRadius, blastEvent.radius);
  assert.equal(rings[0].userData.radius, blastEvent.radius);
  assert.equal(rings[0].position.y, 0.02);
  assert.equal(blastMeshes.length, 1);
  assert.equal(blastMeshes[0].scale.x, blastEvent.radius);
  assert.ok(playerMeshes.some((mesh) => mesh.visible));

  view.render({ prev: curr, curr, alpha: 0, events: [], dtMs: 1000 });
  assert.equal(view.getStats().pooledActive, 1, 'ring expired; bomb gone; one blast active');

  view.dispose();
  const stats = view.getStats();
  assert.equal(stats.geometries, 0);
  assert.equal(stats.textures, 0);
  assert.equal(stats.pooledActive, 0);
  assert.equal(stats.drawCalls, 0);
  view.dispose();
});
