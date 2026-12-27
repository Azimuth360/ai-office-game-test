import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import { validate, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, BUTTON, PLAYER, SUDDEN_DEATH } from '../../../src/contracts/constants.js';
import { makeArena } from '../helpers/arena.js';
import { mossgear } from '../../../src/arenas/mossgear.js';
import { tidelock } from '../../../src/arenas/tidelock.js';
import { cinderkettle } from '../../../src/arenas/cinderkettle.js';
import {
  addDueBomb, at, framesForOne, neutralFrames, place, ringArena, simWith,
} from './helpers.js';

const radiusAfter = (start, k) => start - ((start - SUDDEN_DEATH.finalRadius) * k) / SUDDEN_DEATH.steps;

test('ring_changed announces every warn, shrink, final and collapse part, with a linear radius plan', () => {
  const arena = makeArena();
  const sim = simWith({
    arena, players: 0, rules: { roundTicks: 4800 },
  });
  const state = sim.getState();
  const startRadius = arena.ringStartRadius;
  const maxTick = 5150;
  const snaps = [null];
  const events = [];
  for (let tick = 1; tick <= maxTick; tick++) {
    const tickEvents = sim.step(neutralFrames());
    for (const event of tickEvents) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'ring_changed') events.push({ ...event });
    }
    snaps.push({ ...state.ring });
    if (tick % 100 === 0) assert.deepEqual(validate('SimState', state), []);
  }

  const expected = [];
  for (let step = 1; step <= SUDDEN_DEATH.steps; step++) {
    expected.push({
      phase: 'warn', radius: radiusAfter(startRadius, step - 1),
      nextRadius: radiusAfter(startRadius, step), ticks: SUDDEN_DEATH.warnTicks,
    });
    expected.push({
      phase: 'shrink', radius: radiusAfter(startRadius, step - 1),
      nextRadius: radiusAfter(startRadius, step), ticks: SUDDEN_DEATH.shrinkTicks,
    });
  }
  const finalHoldTicks = 600;
  expected.push({
    phase: 'final', radius: SUDDEN_DEATH.finalRadius,
    nextRadius: SUDDEN_DEATH.finalRadius, ticks: finalHoldTicks,
  });
  expected.push({
    phase: 'final', radius: SUDDEN_DEATH.finalRadius, nextRadius: 0, ticks: SUDDEN_DEATH.collapseTicks,
  });

  assert.equal(events.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    const got = events[i];
    const want = expected[i];
    assert.equal(got.phase, want.phase, `event ${i} phase`);
    assert.ok(Math.abs(got.radius - want.radius) < 1e-9, `event ${i} radius ${got.radius} vs ${want.radius}`);
    assert.ok(Math.abs(got.nextRadius - want.nextRadius) < 1e-9, `event ${i} nextRadius`);
    assert.equal(got.ticks, want.ticks, `event ${i} ticks`);
    const snap = snaps[got.tick];
    assert.equal(snap.phase, got.phase);
    assert.equal(snap.ticksLeft, got.ticks);
    assert.ok(Math.abs(snap.radius - got.radius) < 1e-9);
    assert.ok(Math.abs(snap.nextRadius - got.nextRadius) < 1e-9);
  }

  // Warn lengths, shrink lengths and the final hold.
  for (let i = 0; i < events.length - 1; i++) {
    const next = events[i + 1];
    const current = events[i];
    if (current.phase === 'warn') {
      assert.equal(next.tick - current.tick, SUDDEN_DEATH.warnTicks, `warn ${i}`);
      assert.equal(next.phase, 'shrink');
    } else if (current.phase === 'shrink') {
      assert.equal(next.tick - current.tick, SUDDEN_DEATH.shrinkTicks, `shrink ${i}`);
    } else if (current.phase === 'final' && current.nextRadius !== 0) {
      assert.equal(next.tick - current.tick, finalHoldTicks, 'final holds until the clock reaches 0');
      assert.equal(next.nextRadius, 0);
    }
  }

  // Start, middle and end of every part.
  for (let i = 0; i < events.length; i++) {
    const current = events[i];
    const next = events[i + 1] ?? null;
    const start = current.tick;
    if (current.phase === 'warn') {
      const mid = start + Math.floor(SUDDEN_DEATH.warnTicks / 2);
      assert.ok(Math.abs(snaps[mid].radius - current.radius) < 1e-9, 'warn radius holds');
      assert.ok(Math.abs(snaps[next.tick - 1].radius - current.radius) < 1e-9, 'warn end holds');
      assert.ok(Math.abs(snaps[next.tick].radius - current.radius) < 1e-9, 'shrink starts at the old radius');
      assert.ok(Math.abs(snaps[next.tick].nextRadius - current.nextRadius) < 1e-9, 'shrink targets the new radius');
    } else if (current.phase === 'shrink') {
      const duration = SUDDEN_DEATH.shrinkTicks;
      const from = current.radius;
      const to = current.nextRadius;
      const mid = start + Math.floor(duration / 2);
      const expectMid = from + ((to - from) * (mid - start)) / duration;
      assert.ok(Math.abs(snaps[mid].radius - expectMid) < 1e-9, `shrink middle step ${current.nextRadius}`);
      const last = start + duration - 1;
      const expectLast = from + ((to - from) * (last - start)) / duration;
      assert.ok(Math.abs(snaps[last].radius - expectLast) < 1e-9, 'shrink last tick');
      assert.ok(Math.abs(snaps[next.tick].radius - to) < 1e-9, 'shrink end reaches the target');
    } else if (current.phase === 'final' && current.nextRadius !== 0) {
      const mid = start + Math.floor(finalHoldTicks / 2);
      assert.ok(Math.abs(snaps[mid].radius - SUDDEN_DEATH.finalRadius) < 1e-9, 'final holds');
      assert.ok(Math.abs(snaps[next.tick - 1].radius - SUDDEN_DEATH.finalRadius) < 1e-9, 'final end holds');
    } else if (current.phase === 'final' && current.nextRadius === 0) {
      const duration = SUDDEN_DEATH.collapseTicks;
      const mid = start + Math.floor(duration / 2);
      assert.ok(Math.abs(snaps[mid].radius - SUDDEN_DEATH.finalRadius / 2) < 1e-9, 'collapse middle');
      const last = start + duration - 1;
      assert.ok(Math.abs(snaps[last].radius - SUDDEN_DEATH.finalRadius / duration) < 1e-9, 'collapse last tick');
      const end = snaps[start + duration];
      assert.ok(Math.abs(end.radius) < 1e-9, 'collapse reaches zero');
      assert.equal(end.ticksLeft, 0);
      assert.equal(end.phase, 'final');
    }
  }
});

test('ring damage starts after 90 outside ticks, then every 60, and ignores invulnerability from a bomb hit', () => {
  const sim = simWith({
    arena: ringArena(10), players: 1, startHearts: 5, rules: { roundTicks: 2400 },
  });
  const state = sim.getState();
  const player = state.players[0];
  place(player, 20, 0, 0);
  const hurtTicks = [];
  for (let tick = 1; tick <= 260; tick++) {
    const events = sim.step(neutralFrames());
    for (const event of events) assert.deepEqual(validateEvent(event), []);
    for (const event of events) {
      if (event.type === 'player_hurt' && event.cause === 'ring') hurtTicks.push(event.tick);
    }
    if (tick === 90) {
      // Hit the player with a bomb on the tick before ring damage is due.
      addDueBomb(state, player.pos.x, BOMB.radius[0], player.pos.z);
    }
  }
  assert.deepEqual(hurtTicks, [91, 151, 211]);

  // Also check a bomb hit at tick 0-ish cannot delay the rhythm.
  const bombSim = simWith({
    arena: ringArena(10), players: 1, startHearts: 5, rules: { roundTicks: 2400 },
  });
  const bombState = bombSim.getState();
  const victim = bombState.players[0];
  place(victim, 20, 0, 0);
  addDueBomb(bombState, 20, BOMB.radius[0], 0);
  const bombEvents = bombSim.step(neutralFrames());
  const blastHurt = bombEvents.find((event) => event.type === 'player_hurt');
  assert.ok(blastHurt);
  assert.equal(blastHurt.cause, 'blast');
  // The first ring hit is still due at tick 91 despite the blast's invulnerability.
  let firstRingTick = null;
  let secondRingTick = null;
  for (let tick = 2; tick <= 200; tick++) {
    const events = bombSim.step(neutralFrames());
    for (const event of events) {
      if (event.type === 'player_hurt' && event.cause === 'ring') {
        if (firstRingTick === null) firstRingTick = event.tick;
        else if (secondRingTick === null) secondRingTick = event.tick;
      }
    }
  }
  assert.equal(firstRingTick, 91);
  assert.equal(secondRingTick, 151);
  assert.deepEqual(validate('SimState', state), []);
});

test('returning inside the ring resets the grace period', () => {
  const sim = simWith({
    arena: ringArena(10), players: 1, startHearts: 5, rules: { roundTicks: 2400 },
  });
  const state = sim.getState();
  const player = state.players[0];
  place(player, 20, 0, 0);
  for (let tick = 1; tick <= 50; tick++) {
    const events = sim.step(neutralFrames());
    assert.equal(events.some((event) => event.type === 'player_hurt'), false);
  }
  // Step back inside for a tick.
  place(player, 0, 0, 0);
  sim.step(neutralFrames());
  place(player, 20, 0, 0);
  let firstRingTick = null;
  for (let tick = 52; tick <= 160; tick++) {
    const events = sim.step(neutralFrames());
    const hurt = events.find((event) => event.type === 'player_hurt' && event.cause === 'ring');
    if (hurt) {
      firstRingTick = hurt.tick;
      break;
    }
  }
  assert.equal(firstRingTick, 142);
});

test('from 3 and from 5 hearts everyone is out within 900 ticks of the clock reaching zero', () => {
  for (const hearts of [3, 5]) {
    const sim = simWith({
      arena: ringArena(10), players: 4, startHearts: hearts, rules: { roundTicks: 2400 },
    });
    const state = sim.getState();
    [0, 3, 8, 20].forEach((x, id) => place(state.players[id], x, 0, 0));
    let clockZeroTick = null;
    let lastKoTick = null;
    for (let tick = 1; tick <= 2400 + 900; tick++) {
      const events = sim.step(neutralFrames());
      for (const event of events) assert.deepEqual(validateEvent(event), []);
      if (clockZeroTick === null && state.roundTicksLeft === 0) clockZeroTick = tick;
      for (const event of events) {
        if (event.type === 'player_ko') lastKoTick = event.tick;
      }
      if (clockZeroTick !== null && state.players.every((player) => !player.alive)) break;
    }
    assert.equal(clockZeroTick, 2400);
    assert.ok(state.players.every((player) => !player.alive), `${hearts} hearts: everyone is out`);
    assert.ok(lastKoTick !== null && lastKoTick <= clockZeroTick + 900,
      `${hearts} hearts: last KO at ${lastKoTick}`);
    assert.deepEqual(validate('SimState', state), []);
  }
});

/** A deterministic driver that uses movement and every button. */
function allButtonInputs(tick) {
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const frames = [];
  for (let id = 0; id < 8; id++) {
    const phase = Math.floor((tick + id * 7) / 24) % 4;
    const dir = dirs[phase];
    let pressed = 0;
    if ((tick + id) % 5 === 0) pressed |= BUTTON.BOMB;
    if ((tick + id * 3) % 11 === 0) pressed |= BUTTON.GRAB;
    if ((tick + id * 5) % 13 === 0) pressed |= BUTTON.PUMP;
    if ((tick + id * 7) % 17 === 0) pressed |= BUTTON.DETONATE;
    if ((tick + id * 11) % 19 === 0) pressed |= BUTTON.TAUNT;
    frames.push({
      moveX: dir[0], moveZ: dir[1], held: pressed, pressed,
    });
  }
  return frames;
}

test('eight players pressing all buttons give equal hashes for the same seed', () => {
  const arenas = [['mossgear', mossgear], ['tidelock', tidelock], ['cinderkettle', cinderkettle]];
  for (const [name, arena] of arenas) {
    const run = () => {
      const slots = createSlots(Array.from({ length: 8 }, () => 'human'));
      const sim = createSim({
        seed: 0x1234abcd, arena, slots,
        rules: createMatchRules({ chaos: 0, startHearts: 3, roundTicks: 600, classicStats: true }),
        boss: null,
      });
      const hashes = [];
      for (let tick = 0; tick < 600; tick++) {
        const events = sim.step(allButtonInputs(tick));
        for (const event of events) assert.deepEqual(validateEvent(event), []);
        if ((tick + 1) % 60 === 0) hashes.push(sim.hash());
      }
      return hashes;
    };
    const first = run();
    const second = run();
    assert.equal(first.length, 10, `${name}: hash samples`);
    assert.deepEqual(first, second, `${name}: equal hashes`);
  }
});

test('one full round on each real arena with eight players using all buttons is valid', () => {
  const arenas = [['mossgear', mossgear], ['tidelock', tidelock], ['cinderkettle', cinderkettle]];
  const roundTicks = 2400;
  for (const [name, arena] of arenas) {
    const slots = createSlots(Array.from({ length: 8 }, () => 'human'));
    const sim = createSim({
      seed: 0x51a7c0de, arena, slots,
      rules: createMatchRules({ chaos: 0, startHearts: 3, roundTicks, classicStats: true }),
      boss: null,
    });
    const state = sim.getState();
    let events = 0;
    for (let tick = 0; tick < roundTicks + 900; tick++) {
      const tickEvents = sim.step(allButtonInputs(tick));
      events += tickEvents.length;
      for (const event of tickEvents) {
        assert.deepEqual(validateEvent(event), [], `${name} tick ${tick + 1}: ${JSON.stringify(event)}`);
      }
      if ((tick + 1) % 30 === 0) {
        assert.deepEqual(validate('SimState', state), [], `${name} tick ${tick + 1}`);
      }
    }
    assert.ok(events > 0, `${name}: events happened`);
    assert.deepEqual(validate('SimState', state), [], `${name}: final state`);
    for (const player of state.players) {
      assert.ok(Number.isFinite(player.pos.x) && Number.isFinite(player.pos.y) && Number.isFinite(player.pos.z));
    }
  }
});
