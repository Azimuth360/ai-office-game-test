import test from 'node:test';
import assert from 'node:assert/strict';

import { createContext, initRound } from '../../../src/sim/step.js';
import * as blasts from '../../../src/sim/blasts.js';
import { BLAST, BOMB, PLAYER } from '../../../src/contracts/constants.js';
import { shockwaveRadiusFor } from '../../../src/contracts/battle-rules.js';
import {
  createInputFrame, createMatchRules, createSlots, createInitialState, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { makeArena } from '../helpers/arena.js';

function contextFor(slots, over = {}) {
  const config = {
    seed: 1,
    arena: makeArena(),
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true, ...over }),
    boss: null,
  };
  const state = createInitialState(config);
  const ctx = createContext(config, state);
  initRound(ctx);
  return { ctx, state };
}

function directBlast(ctx, over = {}) {
  return {
    id: ctx.newId(),
    ownerId: null,
    tier: 1,
    variant: 'standard',
    pos: { x: 0, y: 0.65, z: -15 },
    radius: BOMB.blastRadius[0],
    shockwaveRadius: 0,
    age: 0,
    chainId: ctx.newId(),
    ...over,
  };
}

test('a player at 0.99 of the radius is hurt and at 1.05 is not, measured to the nearest body point', () => {
  const slots = createSlots(['human', 'human']);
  const { ctx, state } = contextFor(slots);
  const radius = BOMB.blastRadius[0];
  const blast = directBlast(ctx, { pos: { x: 0, y: 0.65, z: -15 }, radius });
  state.players[0].pos = { x: radius * 0.99 + PLAYER.radius, y: 0, z: -15 };
  state.players[1].pos = { x: radius * 1.05 + PLAYER.radius, y: 0, z: -15 };

  blasts.hurtPlayers(ctx, blast);
  assert.equal(state.players[0].hearts, 2);
  assert.equal(state.players[1].hearts, 3);
  assert.equal(state.players[0].invulnTicks, PLAYER.invulnTicks);
  assert.ok(ctx.events.some((e) => e.type === 'player_hurt' && e.playerId === 0 && e.hearts === 2));

  // The same blast never hurts the same player twice, even with invulnerability cleared.
  state.players[0].invulnTicks = 0;
  blasts.hurtPlayers(ctx, blast);
  assert.equal(state.players[0].hearts, 2);
});

test('a tier 3 core hit costs two hearts and an outer hit costs one', () => {
  const slots = createSlots(['human', 'human']);
  const { ctx, state } = contextFor(slots);
  const radius = BOMB.blastRadius[2];
  const blast = directBlast(ctx, {
    tier: 3, variant: 'standard', pos: { x: 0, y: 0.65, z: -15 }, radius,
  });
  const coreDistance = radius * BLAST.coreFraction * 0.5;
  const outerDistance = radius * BLAST.coreFraction + 0.5;
  state.players[0].pos = { x: coreDistance + PLAYER.radius, y: 0, z: -15 };
  state.players[1].pos = { x: outerDistance + PLAYER.radius, y: 0, z: -15 };

  blasts.hurtPlayers(ctx, blast);
  assert.equal(state.players[0].hearts, 1);
  assert.equal(state.players[1].hearts, 2);
});

test('a pillar protects a player while an open player is still hurt by the same blast', () => {
  const slots = createSlots(['human', 'human']);
  const { ctx, state } = contextFor(slots);
  const blast = directBlast(ctx, {
    tier: 3, variant: 'standard', pos: { x: 4.2, y: 0.5, z: -8.5 }, radius: BOMB.blastRadius[2],
  });
  // Pillar box is x 5..6, z -9..-8, y 0..2.
  state.players[0].pos = { x: 7, y: 0, z: -8.5 };
  state.players[1].pos = { x: 4.2, y: 0, z: -11.5 };

  blasts.hurtPlayers(ctx, blast);
  assert.equal(state.players[0].hearts, 3, 'the pillar should block the blast');
  assert.equal(state.players[1].hearts, 2, 'the open player should still be hurt');
});

test('crates never occlude a blast', () => {
  const slots = createSlots(['human']);
  const { ctx, state } = contextFor(slots);
  // Crate 201 is at (-7, 0, -12), between the blast and the player along z.
  const blast = directBlast(ctx, {
    tier: 2, variant: 'standard', pos: { x: -7, y: 0.65, z: -14 }, radius: BOMB.blastRadius[1],
  });
  state.players[0].pos = { x: -7, y: 0, z: -11 };
  blasts.hurtPlayers(ctx, blast);
  assert.equal(state.players[0].hearts, 2);
});

test('invulnerability blocks damage until it expires', () => {
  const slots = createSlots(['human']);
  const { ctx, state } = contextFor(slots);
  state.players[0].pos = { x: 0, y: 0, z: -15 };
  state.players[0].invulnTicks = 10;
  const first = directBlast(ctx);
  blasts.hurtPlayers(ctx, first);
  assert.equal(state.players[0].hearts, 3);

  state.players[0].invulnTicks = 0;
  const second = directBlast(ctx);
  blasts.hurtPlayers(ctx, second);
  assert.equal(state.players[0].hearts, 2);
  assert.equal(state.players[0].invulnTicks, PLAYER.invulnTicks);

  const third = directBlast(ctx);
  blasts.hurtPlayers(ctx, third);
  assert.equal(state.players[0].hearts, 2);
});

test('friendlyFire off blocks teammate damage but still lets your own blast hurt you', () => {
  const slots = createSlots(['human', 'human']);
  slots[0].team = 0;
  slots[1].team = 0;
  const { ctx, state } = contextFor(slots, { friendlyFire: false });
  state.players[0].pos = { x: 0, y: 0, z: -15 };
  state.players[1].pos = { x: 0.5, y: 0, z: -15 };
  const blast = directBlast(ctx, { ownerId: 0, pos: { x: 0, y: 0.65, z: -15 } });
  blasts.hurtPlayers(ctx, blast);
  assert.equal(state.players[0].hearts, 2, 'your own blast hurts you');
  assert.equal(state.players[1].hearts, 3, 'a teammate is protected');

  const friendlySlots = createSlots(['human', 'human']);
  friendlySlots[0].team = 0;
  friendlySlots[1].team = 0;
  const friendly = contextFor(friendlySlots, { friendlyFire: true });
  friendly.state.players[0].pos = { x: 0, y: 0, z: -15 };
  friendly.state.players[1].pos = { x: 0.5, y: 0, z: -15 };
  const friendlyBlast = directBlast(friendly.ctx, { ownerId: 0, pos: { x: 0, y: 0.65, z: -15 } });
  blasts.hurtPlayers(friendly.ctx, friendlyBlast);
  assert.equal(friendly.state.players[0].hearts, 2);
  assert.equal(friendly.state.players[1].hearts, 2);
});

test('detonate builds a BlastState, emits blast and does not push into state.blasts', () => {
  const { ctx, state } = contextFor(createSlots(['human']));
  ctx.events = [];
  const detonation = {
    id: 555, source: 'bomb', ownerId: 0, pos: { x: 1, y: 0.32, z: 2 },
    tier: 2, variant: 'standard', radius: BOMB.blastRadius[1],
  };
  const before = state.blasts.length;
  const blast = blasts.detonate(ctx, detonation);
  assert.equal(state.blasts.length, before);
  assert.equal(blast.radius, BOMB.blastRadius[1]);
  assert.equal(blast.shockwaveRadius, shockwaveRadiusFor('standard', 2, BOMB.blastRadius[1]));
  assert.equal(typeof blast.chainId, 'number');
  assert.deepEqual(blast.pos, detonation.pos);
  assert.notEqual(blast.pos, detonation.pos);
  const event = ctx.events.find((e) => e.type === 'blast');
  assert.ok(event);
  assert.equal(event.blastId, blast.id);
  assert.equal(event.bombId, 555);
  assert.equal(event.propId, null);
  assert.equal(event.chainId, blast.chainId);
  assert.equal(event.chainIndex, 1);
  assert.equal(event.multiplier, 1);
  assert.deepEqual(validateEvent(event), []);
  assert.deepEqual(validate('SimState', state), []);

  const prop = blasts.detonate(ctx, {
    id: 77, source: 'prop', ownerId: null, pos: { x: 0, y: 0, z: 0 },
    tier: 1, variant: 'standard', radius: BOMB.blastRadius[0],
  });
  const propEvent = ctx.events.filter((e) => e.type === 'blast').at(-1);
  assert.equal(propEvent.bombId, null);
  assert.equal(propEvent.propId, 77);
  assert.equal(prop.id, propEvent.blastId);
});

test('input frames used by direct blasts are clean', () => {
  assert.deepEqual(createInputFrame(), { moveX: 0, moveZ: 0, held: 0, pressed: 0 });
});
