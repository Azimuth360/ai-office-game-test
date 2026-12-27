import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOMB, BOMB_MINI, BOMB_PHYSICS, BONK, BUTTON, DT, GRAVITY, MUTATORS, PLAYER,
} from '../../../src/contracts/constants.js';
import { createMatchRules, validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import * as effective from '../../../src/sim/effective.js';
import {
  activeMutator, addBomb, buildSim, flatArena, framesFor, makeArena, neutralFrames, place,
} from './helpers.js';

const EPS = 1e-9;
const near = (actual, expected, tolerance = 1e-6) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `expected ${expected}, got ${actual}`,
);

/** Forces a mutator on in a real sim before the first tick. */
function force(sim, id, ticksLeft = MUTATORS[id].ticks) {
  sim.getState().mutators.push({ id, ticksLeft });
  return sim;
}

test('moonBoots scales player, bomb and debris gravity, with the lower parasol factor winning', () => {
  const sim = buildSim({
    arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['moonBoots'] },
  });
  const state = sim.getState();
  const rules = createMatchRules({ chaos: 3, mutators: ['moonBoots'], classicStats: true });
  const ctx = { state, rules };
  const player = place(state.players[0], 0, 5, 0);
  player.grounded = false;
  player.vel = { x: 0, y: 0, z: 0 };
  const bomb = addBomb(state, { pos: { x: 5, y: 1, z: 5 }, phase: 'airborne' });
  const debris = { id: 900, kind: 'crateShard', pos: { x: 1, y: 3, z: 1 }, vel: { x: 0, y: 0, z: 0 }, ttl: 100, grounded: false };
  state.aux.perks.drift = [{ playerId: player.id, untilTick: 100 }];
  state.mutators = [{ id: 'moonBoots', ticksLeft: MUTATORS.moonBoots.ticks }];

  const scaled = GRAVITY * MUTATORS.moonBoots.gravityScale;
  assert.equal(effective.gravity(ctx, player), scaled, 'parasol 0.5 vs moonBoots 0.45 uses the lower one');
  assert.equal(effective.gravity(ctx, bomb), scaled);
  assert.equal(effective.gravity(ctx, debris), scaled);
  assert.equal(effective.bombGravity(ctx, bomb), scaled);

  sim.step(neutralFrames());
  near(player.vel.y, -scaled * DT, 1e-6);

  state.mutators = [];
  player.grounded = false;
  player.vel = { x: 0, y: 0, z: 0 };
  state.aux.perks.drift = [{ playerId: player.id, untilTick: 1000 }];
  assert.equal(effective.gravity(ctx, player), GRAVITY * 0.5, 'parasol alone keeps its own factor');
});

test('popcornRain warns on ground points, drops full-fuse Tier 1 bombs, and finishes pending drops after it ends', () => {
  const sim = buildSim({
    arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['popcornRain'] },
  });
  const state = sim.getState();
  place(state.players[0], 0, 0, 0);
  state.mutators.push({ id: 'popcornRain', ticksLeft: MUTATORS.popcornRain.ticks });
  const warnings = [];
  const spawns = [];
  for (let tick = 1; tick <= 650; tick++) {
    const before = new Set(state.bombs.map((bomb) => bomb.id));
    const events = sim.step(neutralFrames());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'drop_warned') warnings.push({ tick, event });
    }
    for (const bomb of state.bombs) {
      if (before.has(bomb.id)) continue;
      spawns.push({ tick, bomb: structuredClone(bomb) });
    }
  }
  const every = MUTATORS.popcornRain.everyTicks;
  assert.equal(warnings.length, 13, '13 warnings fit in the 600 active ticks');
  warnings.forEach((entry, index) => {
    assert.equal(entry.event.tick, (index + 1) * every);
    assert.equal(entry.event.ticks, MUTATORS.popcornRain.telegraphTicks);
    const pos = entry.event.pos;
    assert.ok(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z));
    assert.ok(pos.x >= -60 && pos.x <= 60 && pos.z >= -60 && pos.z <= 60);
    assert.ok(Math.hypot(pos.x, pos.z) < 70, 'inside the ring');
    assert.equal(pos.y, 0);
  });
  assert.equal(spawns.length, warnings.length);
  for (let i = 0; i < spawns.length; i++) {
    const warning = warnings[i].event;
    const spawn = spawns[i];
    assert.equal(spawn.tick, warnings[i].tick + MUTATORS.popcornRain.telegraphTicks);
    const bomb = spawn.bomb;
    assert.equal(bomb.ownerId, null);
    assert.equal(bomb.tier, 1);
    assert.equal(bomb.variant, 'standard');
    assert.equal(bomb.phase, 'airborne');
    assert.equal(bomb.fuseTicks, BOMB.fuseTicks);
    assert.equal(bomb.blastRadius, BOMB.blastRadius[0]);
    assert.equal(bomb.vel.x, 0);
    assert.equal(bomb.vel.z, 0);
    near(bomb.pos.x, warning.pos.x);
    near(bomb.pos.z, warning.pos.z);
    near(bomb.pos.y, warning.pos.y + MUTATORS.popcornRain.dropHeight - GRAVITY * DT * DT, 1e-6);
  }
  assert.ok(spawns.at(-1).tick > 600, 'the last warned drop lands after the rain has ended');
  assert.deepEqual(validate('SimState', state), []);
});

test('popcornRain skips a drop after 12 blocked tries and never exceeds maxActiveBombs', () => {
  {
    const sim = buildSim({
      arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['popcornRain'] },
    });
    const state = sim.getState();
    state.ring.radius = 0;
    state.mutators.push({ id: 'popcornRain', ticksLeft: 100 });
    const events = [];
    for (let tick = 1; tick <= 60; tick++) events.push(...sim.step(neutralFrames()));
    assert.equal(events.some((event) => event.type === 'drop_warned'), false);
    assert.equal(state.bombs.length, 0);
  }
  {
    const sim = buildSim({
      arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['popcornRain'] },
    });
    const state = sim.getState();
    const starter = state.nextId;
    for (let i = 0; i < BOMB_PHYSICS.maxActiveBombs; i++) {
      addBomb(state, {
        ownerId: null, fuseTicks: 10000,
        pos: { x: -50 + (i % 12) * 8, y: BOMB.radius[0], z: -50 + Math.floor(i / 12) * 8 },
      });
    }
    assert.equal(state.bombs.length, BOMB_PHYSICS.maxActiveBombs);
    state.mutators.push({ id: 'popcornRain', ticksLeft: 200 });
    for (let tick = 1; tick <= 110; tick++) sim.step(neutralFrames());
    assert.equal(state.bombs.length, BOMB_PHYSICS.maxActiveBombs);
    assert.equal(state.bombs.some((bomb) => bomb.id >= starter + BOMB_PHYSICS.maxActiveBombs), false);
  }
});

test('magnetMayhem pulls loose bombs to the nearest standing player, moves resting bombs and skips touches', () => {
  {
    const sim = buildSim({
      arena: flatArena(), players: 2, rules: { chaos: 3, mutators: ['magnetMayhem'] },
    });
    const state = sim.getState();
    const rules = createMatchRules({ chaos: 3, mutators: ['magnetMayhem'], classicStats: true });
    const ctx = { state, rules };
    place(state.players[0], 5, 0, 0);
    place(state.players[1], -5, 0, 0);
    const bomb = addBomb(state, { pos: { x: 0, y: BOMB.radius[0], z: 0 }, fuseTicks: 10000 });
    force(sim, 'magnetMayhem');
    sim.step(neutralFrames());
    const step = MUTATORS.magnetMayhem.accel * DT;
    near(bomb.vel.x, step);
    near(bomb.vel.z, 0);
    assert.ok(bomb.pos.x > 0, 'the resting bomb moved toward lower-id player 0');
    assert.equal(effective.traction(ctx, bomb), 0, 'a pulled bomb has no traction');
    assert.deepEqual(validate('SimState', state), []);
  }
  {
    const sim = buildSim({
      arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['magnetMayhem'] },
    });
    const state = sim.getState();
    const p = place(state.players[0], 0, 0, 0);
    const bomb = addBomb(state, {
      pos: { x: p.pos.x, y: p.pos.y + BOMB.radius[0], z: p.pos.z }, fuseTicks: 10000,
    });
    force(sim, 'magnetMayhem');
    sim.step(neutralFrames());
    near(bomb.vel.x, 0);
    near(bomb.vel.z, 0);
  }
});

test('magnetMayhem caps lodestone: a magnet-pulled bomb gets only the magnet acceleration', () => {
  {
    const sim = buildSim({
      arena: flatArena(), players: 2, chars: ['mox', 'tuggs'], classicStats: false,
      rules: { chaos: 3, mutators: ['magnetMayhem'] },
    });
    const state = sim.getState();
    place(state.players[0], 2, 0, 0);
    place(state.players[1], -30, 0, 0);
    const bomb = addBomb(state, { pos: { x: 0, y: BOMB.radius[0], z: 0 }, fuseTicks: 10000 });
    force(sim, 'magnetMayhem');
    sim.step(neutralFrames());
    near(bomb.vel.x, MUTATORS.magnetMayhem.accel * DT);
  }
  {
    const sim = buildSim({
      arena: flatArena(), players: 2, chars: ['mox', 'tuggs'], classicStats: false,
    });
    const state = sim.getState();
    place(state.players[0], 2, 0, 0);
    place(state.players[1], -30, 0, 0);
    const bomb = addBomb(state, { pos: { x: 0, y: BOMB.radius[0], z: 0 }, fuseTicks: 10000 });
    sim.step(neutralFrames());
    near(bomb.vel.x, 1.5 * DT);
  }
});

test('greasedFloor scales acceleration and traction for players, bombs and debris', () => {
  const scale = MUTATORS.greasedFloor.tractionScale;
  const sim = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['greasedFloor'] } });
  const state = sim.getState();
  const rules = createMatchRules({ chaos: 3, mutators: ['greasedFloor'], classicStats: true });
  const ctx = { state, rules };
  const player = place(state.players[0], 0, 0, 0);
  const bomb = addBomb(state, { pos: { x: 10, y: BOMB.radius[0], z: 10 }, phase: 'sliding', vel: { x: 2, y: 0, z: 0 }, fuseTicks: 10000 });
  const debris = { id: 900, kind: 'crateShard', pos: { x: 20, y: 0.2, z: 20 }, vel: { x: 2, y: 0, z: 0 }, ttl: 100, grounded: true };
  state.debris.push(debris);
  force(sim, 'greasedFloor');
  assert.equal(effective.acceleration(ctx, player), PLAYER.accel * scale);
  assert.equal(effective.acceleration(ctx, bomb), PLAYER.accel * scale);
  assert.equal(effective.traction(ctx, player), PLAYER.decel * scale);
  assert.equal(effective.traction(ctx, bomb), PLAYER.decel * scale);
  assert.equal(effective.traction(ctx, debris), PLAYER.decel * scale);

  sim.step(framesFor(0, { moveX: 1 }));
  near(player.vel.x, PLAYER.accel * scale * DT);
  const drop = PLAYER.decel * scale * DT;
  sim.step(neutralFrames());
  near(player.vel.x, PLAYER.accel * scale * DT - drop);
  near(bomb.vel.x, 2 - 2 * drop);
  near(debris.vel.x, 2 - 2 * drop);
});

test('hotPotato halves new fuses and lets carried bombs keep burning down', () => {
  const sim = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['hotPotato'] } });
  const state = sim.getState();
  const rules = createMatchRules({ chaos: 3, mutators: ['hotPotato'], classicStats: true });
  const ctx = { state, rules };
  const player = place(state.players[0], 0, 0, 0);
  const carried = addBomb(state, { phase: 'carried', carrierId: 0, fuseTicks: 100 });
  player.carryingId = carried.id;
  force(sim, 'hotPotato');
  assert.equal(effective.fuseTicks(ctx, player, 'standard'), Math.floor(BOMB.fuseTicks * 0.5));
  assert.equal(effective.fuseTicks(ctx, player, 'mini'), Math.floor(BOMB_MINI.fuseTicks * 0.5));
  assert.equal(effective.fuseRuns(ctx, carried), true);

  const fresh = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['hotPotato'] } });
  const freshState = fresh.getState();
  place(freshState.players[0], 0, 0, 0);
  force(fresh, 'hotPotato');
  fresh.step(framesFor(0, { pressed: BUTTON.BOMB }));
  const placed = freshState.bombs[0];
  assert.equal(placed.fuseTicks, Math.floor(BOMB.fuseTicks * 0.5));
  fresh.step(framesFor(0, { pressed: BUTTON.GRAB }));
  assert.equal(freshState.players[0].carryingId, placed.id);
  assert.equal(placed.fuseTicks, 74, 'the carried fuse ticks down on the grab tick');
  for (let tick = 0; tick < 3; tick++) fresh.step(neutralFrames());
  assert.equal(placed.fuseTicks, 71);

  const plain = buildSim({ arena: flatArena(), players: 1 });
  const plainState = plain.getState();
  place(plainState.players[0], 0, 0, 0);
  plain.step(framesFor(0, { pressed: BUTTON.BOMB }));
  const plainBomb = plainState.bombs[0];
  plain.step(framesFor(0, { pressed: BUTTON.GRAB }));
  const held = plainBomb.fuseTicks;
  for (let tick = 0; tick < 3; tick++) plain.step(neutralFrames());
  assert.equal(plainBomb.fuseTicks, held, 'without hotPotato a carried fuse pauses');
});

test('tiltQuake pushes loose bombs, debris and airborne players one cardinal way and turns 90 degrees', () => {
  const sim = buildSim({
    arena: flatArena(), players: 2, rules: { chaos: 3, mutators: ['tiltQuake'] },
  });
  const state = sim.getState();
  const rules = createMatchRules({ chaos: 3, mutators: ['tiltQuake'], classicStats: true });
  const ctx = { state, rules };
  const airborne = place(state.players[0], 0, 10, 0);
  airborne.grounded = false;
  airborne.vel = { x: 0, y: 0, z: 0 };
  const grounded = place(state.players[1], -20, 0, -20);
  const bomb = addBomb(state, { pos: { x: 10, y: BOMB.radius[0], z: 10 }, fuseTicks: 100000 });
  const debris = { id: 900, kind: 'crateShard', pos: { x: 20, y: 5, z: 20 }, vel: { x: 0, y: 0, z: 0 }, ttl: 100, grounded: false };
  state.debris.push(debris);
  force(sim, 'tiltQuake');
  sim.step(neutralFrames());

  const step = MUTATORS.tiltQuake.accel * DT;
  const dir = { x: bomb.vel.x / step, z: bomb.vel.z / step };
  assert.ok(Math.abs(Math.abs(dir.x) + Math.abs(dir.z) - 1) < 1e-6, 'a cardinal direction');
  near(airborne.vel.x, dir.x * step);
  near(airborne.vel.z, dir.z * step);
  near(debris.vel.x, dir.x * step);
  near(debris.vel.z, dir.z * step);
  near(bomb.vel.x, dir.x * step);
  near(bomb.vel.z, dir.z * step);
  near(grounded.vel.x, 0);
  near(grounded.vel.z, 0);
  assert.equal(effective.traction(ctx, bomb), 0, 'bombs under tiltQuake have no traction');

  state.bombs = [];
  state.debris = [];
  state.players[0].alive = false;
  state.players[1].alive = false;
  for (let tick = 0; tick < 119; tick++) sim.step(neutralFrames());
  const turned = addBomb(state, { pos: { x: 10, y: BOMB.radius[0], z: 10 }, fuseTicks: 100000 });
  sim.step(neutralFrames());
  const next = { x: turned.vel.x / step, z: turned.vel.z / step };
  assert.ok(Math.abs(Math.abs(next.x) + Math.abs(next.z) - 1) < 1e-6);
  near(dir.x * next.x + dir.z * next.z, 0, 1e-6, 'turned a quarter turn');
});

test('twinFuse places one free copy behind the facing player with the same stats and event', () => {
  const sim = buildSim({
    arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['twinFuse'] },
  });
  const state = sim.getState();
  const rules = createMatchRules({ chaos: 3, mutators: ['twinFuse'], classicStats: true });
  const ctx = { state, rules };
  const player = place(state.players[0], 0, 0, 0, { x: 1, z: 0 });
  force(sim, 'twinFuse');
  const events = sim.step(framesFor(0, { pressed: BUTTON.BOMB }));
  for (const event of events) assert.deepEqual(validateEvent(event), []);
  assert.equal(state.bombs.length, 2, 'the copy never makes another copy');
  const [original, copy] = state.bombs;
  assert.equal(original.pos.x, 0);
  assert.equal(original.pos.z, 0);
  near(copy.pos.x, -MUTATORS.twinFuse.offset);
  near(copy.pos.z, 0);
  near(copy.pos.y, BOMB.radius[0]);
  assert.ok(copy.id > original.id);
  assert.equal(copy.ownerId, original.ownerId);
  assert.equal(copy.tier, original.tier);
  assert.equal(copy.variant, original.variant);
  assert.equal(copy.fuseTicks, original.fuseTicks);
  assert.equal(copy.blastRadius, original.blastRadius);
  assert.equal(copy.phase, 'resting');
  assert.equal(copy.carrierId, null);
  const placed = events.filter((event) => event.type === 'bomb_placed');
  assert.equal(placed.length, 2);
  assert.equal(placed[1].bombId, copy.id);
  near(placed[1].pos.x, -MUTATORS.twinFuse.offset);
  assert.equal(effective.bombLimit(ctx, player), 2, 'one base bomb plus one live copy');
  assert.deepEqual(validate('SimState', state), []);
});

test('twinFuse refuses copies over a void, inside obstacles or at the bomb cap', () => {
  {
    const sim = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['twinFuse'] } });
    const state = sim.getState();
    place(state.players[0], -59.5, 0, 0, { x: 1, z: 0 });
    force(sim, 'twinFuse');
    const events = sim.step(framesFor(0, { pressed: BUTTON.BOMB }));
    assert.equal(state.bombs.length, 1, 'no ground behind the edge');
    assert.equal(events.filter((event) => event.type === 'bomb_placed').length, 1);
  }
  for (const kind of ['solid', 'crate', 'prop']) {
    const arena = flatArena();
    if (kind === 'solid') {
      arena.solids.push({
        id: 102, kind: 'wall', min: { x: -2.4, y: 0, z: -1 }, max: { x: -2, y: 2, z: 1 },
        destructible: false, coverClass: 'none', maxHp: 0, toppleable: false,
      });
    } else if (kind === 'crate') {
      arena.crates = [{ id: 201, pos: { x: -2, y: 0, z: 0 }, loot: null, maxHp: 1 }];
    } else {
      arena.props = [{ id: 301, kind: 'barrel', pos: { x: -2, y: 0, z: 0 } }];
    }
    const sim = buildSim({ arena, players: 1, rules: { chaos: 3, mutators: ['twinFuse'] } });
    const state = sim.getState();
    place(state.players[0], 0, 0, 0, { x: 1, z: 0 });
    force(sim, 'twinFuse');
    const events = sim.step(framesFor(0, { pressed: BUTTON.BOMB }));
    assert.equal(state.bombs.length, 1, `blocked by ${kind}`);
    assert.equal(events.filter((event) => event.type === 'bomb_placed').length, 1);
  }
  {
    const sim = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 3, mutators: ['twinFuse'] } });
    const state = sim.getState();
    place(state.players[0], 0, 0, 0, { x: 1, z: 0 });
    for (let i = 0; i < BOMB_PHYSICS.maxActiveBombs - 1; i++) {
      addBomb(state, {
        ownerId: null, fuseTicks: 10000,
        pos: { x: 30 + (i % 10), y: BOMB.radius[0], z: 30 + Math.floor(i / 10) * 2 },
      });
    }
    force(sim, 'twinFuse');
    const events = sim.step(framesFor(0, { pressed: BUTTON.BOMB }));
    assert.equal(state.bombs.length, BOMB_PHYSICS.maxActiveBombs);
    assert.equal(events.filter((event) => event.type === 'bomb_placed').length, 1);
  }
});

test('bigNoggin widens the bonk head and makes the first bonk cost a heart', () => {
  const sim = buildSim({
    arena: flatArena(), players: 3, rules: { chaos: 3, mutators: ['bigNoggin'] },
  });
  const state = sim.getState();
  const rules = createMatchRules({ chaos: 3, mutators: ['bigNoggin'], classicStats: true });
  const ctx = { state, rules };
  const p0 = place(state.players[0], -10, 0, -15, { x: 1, z: 0 });
  const p1 = place(state.players[1], -6, 0, -15);
  place(state.players[2], -5, 0, -15);
  addBomb(state, {
    ownerId: 0, fuseTicks: 10000, pos: { x: p0.pos.x, y: p0.pos.y + BOMB.radius[0], z: p0.pos.z },
  });
  force(sim, 'bigNoggin');
  assert.equal(effective.bonkHeadScale(ctx), MUTATORS.bigNoggin.headScale);
  assert.equal(effective.bonkDamageFromHop(ctx), 1);

  sim.step(framesFor(0, { pressed: BUTTON.GRAB }));
  sim.step(framesFor(0, { pressed: BUTTON.BOMB }));
  let bonk = null;
  let hurts = [];
  for (let tick = 0; tick < 120 && bonk === null; tick++) {
    const events = sim.step(neutralFrames());
    bonk = events.find((event) => event.type === 'head_bonk') ?? null;
    if (bonk !== null) hurts = events.filter((event) => event.type === 'player_hurt' && event.cause === 'bonk');
  }
  assert.ok(bonk, 'the thrown bomb bonked a rival');
  assert.equal(bonk.hops, 1);
  assert.equal(hurts.length, 1, 'the very first bonk takes a heart');
  assert.equal(hurts[0].playerId, bonk.playerId);
  assert.equal(p1.hearts, 2);
  assert.equal(activeMutator(state, 'bigNoggin'), true);
  assert.deepEqual(validate('SimState', state), []);
  assert.equal(BONK.damageFromHop, 2, 'the contract constant is untouched');
});
