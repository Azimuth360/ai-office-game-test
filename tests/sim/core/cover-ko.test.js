import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import {
  createInputFrame, createMatchRules, createSlots,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, SCORE } from '../../../src/contracts/constants.js';
import { makeConfig } from '../helpers/arena.js';

const neutral = () => Array.from({ length: 8 }, () => createInputFrame());

function twoPlayers(over = {}) {
  const slots = createSlots(['human', 'human']);
  slots[0].team = 0;
  slots[1].team = 1;
  return createSim(makeConfig({
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true, ...over }),
  }));
}

function dropBomb(sim, ownerId, pos, tier = 1) {
  const state = sim.getState();
  const bomb = {
    id: state.nextId++, ownerId, tier, variant: 'standard', phase: 'resting',
    pos: { x: pos.x, y: pos.y + BOMB.radius[tier - 1], z: pos.z },
    vel: { x: 0, y: 0, z: 0 }, fuseTicks: 0, blastRadius: BOMB.blastRadius[tier - 1],
    remote: false, carrierId: null, hops: 0,
  };
  state.bombs.push(bomb);
  return sim.step(neutral());
}

test('a 1 HP crate breaks in one blast and awards SCORE.crate', () => {
  const sim = createSim(makeConfig({
    slots: createSlots(['human']),
    rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true }),
  }));
  const state = sim.getState();
  state.players[0].pos = { x: -12, y: 0, z: -12 };
  const crate = state.crates.find((c) => c.id === 201);
  assert.equal(crate.hp, 1);
  const events = dropBomb(sim, 0, crate.pos).filter((e) => e.type === 'crate_cracked' || e.type === 'crate_broken');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'crate_broken');
  assert.equal(events[0].crateId, 201);
  assert.equal(events[0].byId, 0);
  assert.equal(crate.hp, 0);
  assert.equal(crate.alive, false);
  assert.equal(state.players[0].points, SCORE.crate);
});

test('a 2 HP crate cracks first and breaks on the second blast', () => {
  const sim = createSim(makeConfig({
    slots: createSlots(['human']),
    rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true }),
  }));
  const state = sim.getState();
  state.players[0].pos = { x: -12, y: 0, z: -12 };
  const crate = state.crates.find((c) => c.id === 202);
  assert.equal(crate.hp, 2);

  const first = dropBomb(sim, 0, crate.pos).filter((e) => e.type === 'crate_cracked' || e.type === 'crate_broken');
  assert.equal(first.length, 1);
  assert.equal(first[0].type, 'crate_cracked');
  assert.equal(first[0].crateId, 202);
  assert.equal(crate.hp, 1);
  assert.equal(crate.alive, true);
  assert.equal(state.players[0].points, 0);

  const second = dropBomb(sim, 0, crate.pos).filter((e) => e.type === 'crate_cracked' || e.type === 'crate_broken');
  assert.equal(second.length, 1);
  assert.equal(second[0].type, 'crate_broken');
  assert.equal(second[0].byId, 0);
  assert.equal(crate.hp, 0);
  assert.equal(crate.alive, false);
  assert.equal(state.players[0].points, SCORE.crate);
});

function hurtVictim(sim) {
  const state = sim.getState();
  state.players[0].pos = { x: 0, y: 0, z: 0 };
  state.players[1].pos = { x: 12, y: 0, z: 12 };
  const events = dropBomb(sim, 1, state.players[0].pos).filter((e) => e.type === 'player_hurt');
  assert.equal(events.length, 1);
  assert.equal(events[0].playerId, 0);
  assert.equal(events[0].byId, 1);
  return events[0].tick;
}

test('ring-out credit holds inside 180 ticks and is gone after', () => {
  const inside = twoPlayers();
  const hurtTick = hurtVictim(inside);
  for (let i = 0; i < 120; i++) inside.step(neutral());
  const insideState = inside.getState();
  insideState.players[0].pos = { x: 0, y: -5, z: 0 };
  const insideEvents = inside.step(neutral());
  const insideKo = insideEvents.find((e) => e.type === 'player_ko');
  assert.ok(insideKo);
  assert.equal(insideKo.cause, 'ringOut');
  assert.equal(insideKo.byId, 1);
  assert.equal(insideState.tick - hurtTick, 121);
  assert.equal(insideState.players[0].alive, false);
  assert.equal(insideState.players[1].ringOuts, 1);
  assert.equal(insideState.players[1].kos, 0);
  assert.equal(insideState.players[1].points, SCORE.ringOut);

  const after = twoPlayers();
  const hurtAfter = hurtVictim(after);
  for (let i = 0; i < 180; i++) after.step(neutral());
  const afterState = after.getState();
  afterState.players[0].pos = { x: 0, y: -5, z: 0 };
  const afterEvents = after.step(neutral());
  const afterKo = afterEvents.find((e) => e.type === 'player_ko');
  assert.ok(afterKo);
  assert.equal(afterKo.cause, 'ringOut');
  assert.equal(afterKo.byId, null);
  assert.ok(afterState.tick - hurtAfter >= 180);
  assert.equal(afterState.players[1].ringOuts, 0);
  assert.equal(afterState.players[1].kos, 0);
  assert.equal(afterState.players[1].points, 0);
});

test('self ring-out gives nobody points', () => {
  const sim = twoPlayers();
  const state = sim.getState();
  state.players[0].pos = { x: 0, y: 0, z: 0 };
  state.players[1].pos = { x: 12, y: 0, z: 12 };
  const events = dropBomb(sim, 0, state.players[0].pos).filter((e) => e.type === 'player_hurt');
  assert.equal(events.length, 1);
  assert.equal(events[0].byId, 0);
  state.players[0].pos.y = -5;
  const ko = sim.step(neutral()).find((e) => e.type === 'player_ko');
  assert.ok(ko);
  assert.equal(ko.cause, 'ringOut');
  assert.equal(ko.byId, null);
  for (const player of state.players) {
    assert.equal(player.points, 0);
    assert.equal(player.kos, 0);
    assert.equal(player.ringOuts, 0);
    assert.equal(player.bonkKos, 0);
  }
});

test('a self blast KO gives nobody points', () => {
  const sim = createSim(makeConfig({
    slots: createSlots(['human']),
    rules: createMatchRules({ chaos: 0, startHearts: 1, classicStats: true }),
  }));
  const state = sim.getState();
  state.players[0].pos = { x: 0, y: 0, z: 0 };
  const events = dropBomb(sim, 0, state.players[0].pos);
  for (const event of events) assert.deepEqual(validateEvent(event), []);
  const ko = events.find((e) => e.type === 'player_ko');
  assert.ok(ko);
  assert.equal(ko.cause, 'blast');
  assert.equal(ko.byId, null);
  assert.equal(state.players[0].alive, false);
  assert.equal(state.players[0].kos, 0);
  assert.equal(state.players[0].points, 0);
});

test('a blast KO credits the owner with kos and SCORE.ko', () => {
  const sim = twoPlayers({ startHearts: 1 });
  const state = sim.getState();
  state.players[0].pos = { x: 0, y: 0, z: 0 };
  state.players[1].pos = { x: 12, y: 0, z: 12 };
  const events = dropBomb(sim, 1, state.players[0].pos);
  const ko = events.find((e) => e.type === 'player_ko');
  assert.ok(ko);
  assert.equal(ko.cause, 'blast');
  assert.equal(ko.byId, 1);
  assert.equal(state.players[0].alive, false);
  assert.equal(state.players[0].hearts, 0);
  assert.equal(state.players[1].kos, 1);
  assert.equal(state.players[1].ringOuts, 0);
  assert.equal(state.players[1].bonkKos, 0);
  assert.equal(state.players[1].points, SCORE.ko);
});
