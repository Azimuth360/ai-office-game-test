import test from 'node:test';
import assert from 'node:assert/strict';

import { BOMB, BUTTON, PLAYER } from '../../../src/contracts/constants.js';
import { blastRadiusFor, statsFor } from '../../../src/contracts/battle-rules.js';
import { len2 } from '../../../src/contracts/dmath.js';
import {
  CHAR_IDS, addBombAtFeet, flatArena, framesFor, makeCharSim, neutralFrames, place, stepOne,
} from './helpers.js';

const capOf = (stats) => Math.min(PLAYER.maxHearts, stats.maxHearts);

test('every stat of all six characters: speed, bombs, pump tiers, throw speed and blast radius', () => {
  for (const charId of CHAR_IDS) {
    const stats = statsFor(charId, false);

    // Walking speed.
    {
      const sim = makeCharSim({ chars: [charId], arena: flatArena() });
      const player = sim.getState().players[0];
      place(player, -30, 0, -15);
      const frame = framesFor(0, { moveX: 1, moveZ: 0, held: 0, pressed: 0 });
      for (let tick = 0; tick < 80; tick++) sim.step(frame);
      assert.ok(Math.abs(len2(player.vel.x, player.vel.z) - PLAYER.speed * stats.move) < 1e-9,
        `${charId}: speed ${len2(player.vel.x, player.vel.z)} expected ${PLAYER.speed * stats.move}`);
    }

    // Bomb limit, counted from real placements.
    {
      const sim = makeCharSim({ chars: [charId], arena: flatArena() });
      const state = sim.getState();
      const player = place(state.players[0], -30, 0, -15);
      const expected = Math.min(PLAYER.startBombs + stats.bombs, PLAYER.maxBombs);
      assert.equal(player.stats.bombs, expected, `${charId}: starting bombs`);
      let placed = 0;
      for (let tick = 0; tick < 9; tick++) {
        placed += stepOne(sim, 0, { pressed: BUTTON.BOMB }).filter((e) => e.type === 'bomb_placed').length;
      }
      assert.equal(placed, expected, `${charId}: measured placements`);
    }

    // Pump ticks to Tier 2 and Tier 3.
    {
      const sim = makeCharSim({ chars: [charId], arena: flatArena() });
      const state = sim.getState();
      const player = place(state.players[0], -30, 0, -15);
      addBombAtFeet(state, player, { fuseTicks: 10000 });
      stepOne(sim, 0, { pressed: BUTTON.GRAB });
      const want2 = Math.ceil(BOMB.pumpTicks[1] / stats.pump - 1e-9);
      const want3 = Math.ceil(BOMB.pumpTicks[2] / stats.pump - 1e-9);
      let held = 0;
      let tier2At = null;
      let tier3At = null;
      for (let tick = 0; tick < 200 && tier3At === null; tick++) {
        held += 1;
        const events = stepOne(sim, 0, { held: BUTTON.PUMP });
        for (const event of events) {
          if (event.type === 'bomb_pumped' && event.tier === 2) tier2At = held;
          if (event.type === 'bomb_pumped' && event.tier === 3) tier3At = held;
        }
        assert.ok(Number.isInteger(player.pumpTicks), `${charId}: pumpTicks stays whole`);
      }
      assert.equal(tier2At, want2, `${charId}: tier 2 ticks`);
      assert.equal(tier3At, want3, `${charId}: tier 3 ticks`);
    }

    // Throw speed, sideways and upward.
    {
      const sim = makeCharSim({ chars: [charId], arena: flatArena() });
      const state = sim.getState();
      const player = place(state.players[0], -30, 0, -15, { x: 1, z: 0 });
      addBombAtFeet(state, player, { fuseTicks: 10000 });
      stepOne(sim, 0, { pressed: BUTTON.GRAB });
      const thrown = stepOne(sim, 0, { pressed: BUTTON.BOMB }).find((e) => e.type === 'bomb_thrown');
      assert.ok(thrown, `${charId}: throw`);
      assert.ok(Math.abs(len2(thrown.vel.x, thrown.vel.z) - BOMB.throwSpeed[0] * stats.throwForce) < 1e-9,
        `${charId}: sideways throw speed`);
      assert.ok(Math.abs(thrown.vel.y - BOMB.throwUp[0] * stats.throwForce) < 1e-9,
        `${charId}: upward throw speed`);
    }

    // Blast radius from the contract formula.
    {
      const sim = makeCharSim({ chars: [charId], arena: flatArena() });
      const state = sim.getState();
      const player = place(state.players[0], -30, 0, -15);
      stepOne(sim, 0, { pressed: BUTTON.BOMB });
      const bomb = state.bombs[0];
      assert.ok(bomb, `${charId}: bomb placed`);
      const expected = blastRadiusFor({
        variant: 'standard', tier: 1, fireUps: 0, blastDelta: stats.blastDelta,
      });
      assert.ok(Math.abs(bomb.blastRadius - expected) < 1e-9,
        `${charId}: blast radius ${bomb.blastRadius} expected ${expected}`);
    }
  }
});

test('all six start with their character heart cap, and a heart pickup honours it', () => {
  for (const charId of CHAR_IDS) {
    const stats = statsFor(charId, false);
    const cap = capOf(stats);
    const sim = makeCharSim({ chars: [charId], arena: flatArena(), rules: { startHearts: 1 } });
    const state = sim.getState();
    const player = place(state.players[0], 0, 0, 0);
    assert.equal(player.hearts, Math.min(1, cap), `${charId}: start hearts`);

    player.hearts = cap - 1;
    state.pickups.push({
      id: state.nextId++, kind: 'heart', pos: { ...player.pos }, age: 0,
    });
    sim.step(neutralFrames());
    assert.equal(player.hearts, cap, `${charId}: heart pickup reaches the character cap`);

    state.pickups.push({
      id: state.nextId++, kind: 'heart', pos: { ...player.pos }, age: 0,
    });
    sim.step(neutralFrames());
    assert.equal(player.hearts, cap, `${charId}: heart pickup at the cap never raises or lowers it`);
  }
});

test('overcook still explodes 120 ticks after Tier 3 for every character', () => {
  for (const charId of CHAR_IDS) {
    const sim = makeCharSim({ chars: [charId], arena: flatArena() });
    const state = sim.getState();
    const player = place(state.players[0], -30, 0, -15);
    addBombAtFeet(state, player, { fuseTicks: 10000 });
    stepOne(sim, 0, { pressed: BUTTON.GRAB });
    let tier3Tick = null;
    let blastTick = null;
    for (let tick = 0; tick < 240 && blastTick === null; tick++) {
      const events = stepOne(sim, 0, { held: BUTTON.PUMP });
      for (const event of events) {
        if (event.type === 'bomb_pumped' && event.tier === 3) tier3Tick = event.tick;
        if (event.type === 'blast') blastTick = event.tick;
      }
    }
    assert.ok(tier3Tick !== null, `${charId}: reached Tier 3`);
    assert.ok(blastTick !== null, `${charId}: exploded`);
    assert.equal(blastTick - tier3Tick, BOMB.overcookTicks, `${charId}: overcook ticks`);
  }
});
