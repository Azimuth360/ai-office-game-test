import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOMB, BOMB_MINI, BRIDGE, BUTTON, DT, GRAVITY, PERKS, PLAYER,
} from '../../../src/contracts/constants.js';
import { blastRadiusFor, statsFor } from '../../../src/contracts/battle-rules.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { createPressBuffer } from '../../../src/net/press-buffer.js';
import { stepTick } from '../../../src/sim/step.js';
import * as effective from '../../../src/sim/effective.js';
import {
  addBomb, addBombAtFeet, flatArena, framesFor, makeArena, makeCharSim, makeCtxFor,
  inputFrame, neutralFrames, place, stepOne,
} from './helpers.js';

const triggers = (events, perkId) => events.filter(
  (event) => event.type === 'perk_triggered' && event.perkId === perkId,
);

test('kettleGuard blocks the first blast with a stun and lets the second blast hurt', () => {
  const sim = makeCharSim({ chars: ['tuggs'], arena: flatArena() });
  const state = sim.getState();
  const player = place(state.players[0], 0, 0, 0);
  addBombAtFeet(state, player, { fuseTicks: 0 });
  const first = sim.step(neutralFrames());
  assert.equal(triggers(first, 'kettleGuard').length, 1);
  assert.ok(first.some((event) => event.type === 'player_stunned' && event.playerId === 0
    && event.ticks === PERKS.kettleGuard.stunTicks));
  assert.equal(player.hearts, 3);
  assert.equal(player.perkCharges, 0);

  addBombAtFeet(state, player, { fuseTicks: 0 });
  const second = sim.step(neutralFrames());
  assert.equal(triggers(second, 'kettleGuard').length, 0);
  assert.ok(second.some((event) => event.type === 'player_hurt' && event.playerId === 0));
  assert.equal(player.hearts, 2);
});

test('lanternFlare scales the next Tier 3 throw in all directions and is used up', () => {
  const sim = makeCharSim({ chars: ['pipla'], arena: flatArena() });
  const state = sim.getState();
  const player = place(state.players[0], -30, 0, -15, { x: 1, z: 0 });
  addBombAtFeet(state, player, { fuseTicks: 10000 });
  stepOne(sim, 0, { pressed: BUTTON.GRAB });
  const stats = statsFor('pipla', false);
  const tier3Ticks = Math.ceil(BOMB.pumpTicks[2] / stats.pump - 1e-9);
  let pumped = [];
  for (let tick = 0; tick < tier3Ticks; tick++) {
    pumped = pumped.concat(stepOne(sim, 0, { held: BUTTON.PUMP }));
  }
  assert.equal(state.bombs[0].tier, 3);
  assert.equal(triggers(pumped, 'lanternFlare').length, 0, 'emits at the throw, not the pump');

  const events = stepOne(sim, 0, { pressed: BUTTON.BOMB });
  const thrown = events.find((event) => event.type === 'bomb_thrown');
  const scale = PERKS.lanternFlare.throwScale;
  assert.ok(Math.abs(len2(thrown.vel.x, thrown.vel.z)
    - BOMB.throwSpeed[2] * stats.throwForce * scale) < 1e-9);
  assert.ok(Math.abs(thrown.vel.y - BOMB.throwUp[2] * stats.throwForce * scale) < 1e-9);
  assert.equal(triggers(events, 'lanternFlare').length, 1);
});

test('lanternFlare does not scale a Tier 2 throw', () => {
  const sim = makeCharSim({ chars: ['pipla'], arena: flatArena() });
  const state = sim.getState();
  const player = place(state.players[0], -30, 0, -15, { x: 1, z: 0 });
  addBombAtFeet(state, player, { fuseTicks: 10000 });
  stepOne(sim, 0, { pressed: BUTTON.GRAB });
  const stats = statsFor('pipla', false);
  const tier2Ticks = Math.ceil(BOMB.pumpTicks[1] / stats.pump - 1e-9);
  for (let tick = 0; tick < tier2Ticks; tick++) stepOne(sim, 0, { held: BUTTON.PUMP });
  assert.equal(state.bombs[0].tier, 2);
  const events = stepOne(sim, 0, { pressed: BUTTON.BOMB });
  const thrown = events.find((event) => event.type === 'bomb_thrown');
  assert.ok(Math.abs(len2(thrown.vel.x, thrown.vel.z) - BOMB.throwSpeed[1] * stats.throwForce) < 1e-9);
  assert.ok(Math.abs(thrown.vel.y - BOMB.throwUp[1] * stats.throwForce) < 1e-9);
  assert.equal(triggers(events, 'lanternFlare').length, 0);
});

test('lodestone pulls a resting bomb into sliding, keeps its velocity against traction, and emits on a new pull', () => {
  const sim = makeCharSim({ chars: ['mox'], arena: flatArena() });
  const state = sim.getState();
  const player = place(state.players[0], 0, 0, 0);
  const bomb = addBomb(state, {
    ownerId: 0, pos: { x: 2, y: BOMB.radius[0], z: 0 }, fuseTicks: 10000,
  });
  const step = PERKS.lodestone.accel * DT;

  const first = sim.step(neutralFrames());
  assert.ok(Math.abs(bomb.vel.x + step) < 1e-9, `vel.x ${bomb.vel.x}`);
  assert.ok(Math.abs(bomb.vel.z) < 1e-9);
  assert.equal(bomb.phase, 'sliding');
  assert.deepEqual(state.aux.perks.pulled, [bomb.id]);
  assert.equal(triggers(first, 'lodestone').length, 1);

  const second = sim.step(neutralFrames());
  assert.ok(Math.abs(bomb.vel.x + step * 2) < 1e-9, 'pull keeps accelerating without traction');
  assert.equal(triggers(second, 'lodestone').length, 0, 'continuous pull emits once');

  // A tick with no pull ends the pulse, and the next pull emits again.
  player.pos.x = 20;
  sim.step(neutralFrames());
  assert.deepEqual(state.aux.perks.pulled, []);
  player.pos.x = 0;
  const again = sim.step(neutralFrames());
  assert.equal(triggers(again, 'lodestone').length, 1);
});

test('lodestone does not pull at 2.6 m, while stunned, or a bomb already touching mox', () => {
  {
    const sim = makeCharSim({ chars: ['mox'], arena: flatArena() });
    const state = sim.getState();
    place(state.players[0], 0, 0, 0);
    const bomb = addBomb(state, {
      ownerId: 0, pos: { x: 2.6, y: BOMB.radius[0], z: 0 }, fuseTicks: 10000,
    });
    const events = sim.step(neutralFrames());
    assert.equal(bomb.vel.x, 0);
    assert.equal(bomb.phase, 'resting');
    assert.equal(triggers(events, 'lodestone').length, 0);
  }
  {
    const sim = makeCharSim({ chars: ['mox'], arena: flatArena() });
    const state = sim.getState();
    const player = place(state.players[0], 0, 0, 0);
    player.stunTicks = 5;
    const bomb = addBomb(state, {
      ownerId: 0, pos: { x: 2, y: BOMB.radius[0], z: 0 }, fuseTicks: 10000,
    });
    const events = sim.step(neutralFrames());
    assert.equal(bomb.vel.x, 0);
    assert.equal(bomb.phase, 'resting');
    assert.equal(triggers(events, 'lodestone').length, 0);
  }
  {
    const sim = makeCharSim({ chars: ['mox'], arena: flatArena() });
    const state = sim.getState();
    place(state.players[0], 0, 0, 0);
    const bomb = addBomb(state, {
      ownerId: 0, pos: { x: 0.5, y: BOMB.radius[0], z: 0 }, fuseTicks: 10000,
    });
    const events = sim.step(neutralFrames());
    assert.equal(bomb.vel.x, 0);
    assert.equal(bomb.phase, 'resting');
    assert.equal(triggers(events, 'lodestone').length, 0);
  }
});

test('parasolDrift starts on launch, scales only falling player gravity, ends on landing and expires', () => {
  const { ctx, state, player } = makeCtxFor({ charId: 'dob', arena: flatArena() });
  player.pos = { x: 0, y: 50, z: 0 };
  player.vel = { x: 3, y: -1, z: -2 };
  player.grounded = false;
  ctx.hooks.onLaunch(player);
  assert.equal(player.perkCooldown, PERKS.parasolDrift.cooldownTicks);
  assert.equal(triggers(ctx.events, 'parasolDrift').length, 1);
  assert.equal(state.aux.perks.drift[0].untilTick, state.tick + PERKS.parasolDrift.maxTicks);

  assert.equal(effective.gravity(ctx, player), GRAVITY * PERKS.parasolDrift.gravityScale);
  player.vel.y = 2;
  assert.equal(effective.gravity(ctx, player), GRAVITY, 'rising is not scaled');
  player.vel.y = -1;

  // Bombs and debris that share a player id never use the player's parasol.
  assert.equal(effective.gravity(ctx, { id: player.id, ownerId: player.id, tier: 1, variant: 'standard' }), GRAVITY);
  assert.equal(effective.gravity(ctx, { id: player.id, kind: 'crateShard', grounded: false }), GRAVITY);

  // Sideways speed is untouched through a tick.
  stepTick(ctx, neutralFrames());
  assert.equal(player.vel.x, 3);
  assert.equal(player.vel.z, -2);

  // The drift lasts maxTicks after the launch and then expires.
  const { ctx: timed, state: timedState, player: timedPlayer } = makeCtxFor({
    charId: 'dob', arena: flatArena(),
  });
  timedPlayer.pos = { x: 0, y: 50, z: 0 };
  timedPlayer.vel = { x: 0, y: 0, z: 0 };
  timedPlayer.grounded = false;
  timed.hooks.onLaunch(timedPlayer);
  for (let tick = 1; tick <= PERKS.parasolDrift.maxTicks; tick++) {
    stepTick(timed, neutralFrames());
    assert.equal(timedState.aux.perks.drift.length, 1, `drift alive at tick ${tick}`);
  }
  stepTick(timed, neutralFrames());
  assert.equal(timedState.aux.perks.drift.length, 0, 'drift expired after maxTicks');

  // Landing ends it.
  const { ctx: landed, state: landedState, player: landedPlayer } = makeCtxFor({
    charId: 'dob', arena: flatArena(),
  });
  landedPlayer.pos = { x: 0, y: 50, z: 0 };
  landedPlayer.grounded = false;
  landed.hooks.onLaunch(landedPlayer);
  landedPlayer.grounded = true;
  stepTick(landed, neutralFrames());
  assert.equal(landedState.aux.perks.drift.length, 0);
  landedPlayer.grounded = false;
  landedPlayer.vel.y = -1;
  assert.equal(effective.gravity(landed, landedPlayer), GRAVITY);
});

test('parasolDrift does not start while perkCooldown is 1', () => {
  const { ctx, state, player } = makeCtxFor({ charId: 'dob', arena: flatArena() });
  player.perkCooldown = 1;
  player.grounded = false;
  player.vel = { x: 0, y: -1, z: 0 };
  ctx.hooks.onLaunch(player);
  assert.equal(player.perkCooldown, 1);
  assert.equal(triggers(ctx.events, 'parasolDrift').length, 0);
  assert.equal(state.aux.perks.drift.length, 0);
  assert.equal(effective.gravity(ctx, player), GRAVITY);
});

function fennSetup({ minis = 0 } = {}) {
  const sim = makeCharSim({ chars: ['fenn'], arena: flatArena() });
  const state = sim.getState();
  const player = place(state.players[0], -30, 0, -15, { x: 1, z: 0 });
  const bomb = addBombAtFeet(state, player, { fuseTicks: 10000 });
  stepOne(sim, 0, { pressed: BUTTON.GRAB });
  for (let i = 0; i < minis; i++) {
    addBomb(state, {
      ownerId: 0, variant: 'mini', tier: 1, phase: 'resting', fuseTicks: 10000,
      pos: { x: -25 + i, y: BOMB_MINI.radius, z: -15 },
    });
  }
  return { sim, state, player, bomb };
}

test('quickFlick turns a Tier 1 standard bomb into a mini after 8 held ticks', () => {
  const { sim, player, bomb } = fennSetup();
  const fuse = bomb.fuseTicks;
  const owner = bomb.ownerId;
  const events = [];
  events.push(...stepOne(sim, 0, { pressed: BUTTON.PUMP, held: BUTTON.PUMP }));
  for (let tick = 0; tick < 7; tick++) events.push(...stepOne(sim, 0, { held: BUTTON.PUMP }));
  const release = stepOne(sim, 0, {});
  events.push(...release);

  assert.equal(triggers(release, 'quickFlick').length, 1);
  assert.equal(bomb.variant, 'mini');
  assert.equal(bomb.tier, 1);
  assert.equal(bomb.ownerId, owner);
  assert.equal(bomb.fuseTicks, fuse);
  assert.equal(bomb.phase, 'carried');
  assert.equal(player.pumpTicks, 0);
  const expected = blastRadiusFor({
    variant: 'mini', tier: 1, fireUps: 0, blastDelta: statsFor('fenn', false).blastDelta,
  });
  assert.ok(Math.abs(bomb.blastRadius - expected) < 1e-9, `radius ${bomb.blastRadius}`);
});

test('quickFlick does not trigger after 9 held ticks, a press before the grab, or with 3 minis', () => {
  {
    const { sim, player, bomb } = fennSetup();
    const events = [];
    events.push(...stepOne(sim, 0, { pressed: BUTTON.PUMP, held: BUTTON.PUMP }));
    for (let tick = 0; tick < 8; tick++) events.push(...stepOne(sim, 0, { held: BUTTON.PUMP }));
    events.push(...stepOne(sim, 0, {}));
    assert.equal(bomb.variant, 'standard');
    assert.equal(triggers(events, 'quickFlick').length, 0);
    assert.ok(player.pumpTicks > 0, 'a longer hold pumps as usual');
  }
  {
    const sim = makeCharSim({ chars: ['fenn'], arena: flatArena() });
    const state = sim.getState();
    const player = place(state.players[0], -30, 0, -15, { x: 1, z: 0 });
    const bomb = addBombAtFeet(state, player, { fuseTicks: 10000 });
    stepOne(sim, 0, { pressed: BUTTON.PUMP, held: BUTTON.PUMP });
    stepOne(sim, 0, { pressed: BUTTON.GRAB, held: BUTTON.PUMP });
    for (let tick = 0; tick < 2; tick++) stepOne(sim, 0, { held: BUTTON.PUMP });
    const events = stepOne(sim, 0, {});
    assert.equal(player.carryingId, bomb.id);
    assert.equal(bomb.variant, 'standard');
    assert.equal(triggers(events, 'quickFlick').length, 0);
  }
  {
    const { sim, bomb } = fennSetup({ minis: PERKS.quickFlick.maxMini });
    const events = [];
    events.push(...stepOne(sim, 0, { pressed: BUTTON.PUMP, held: BUTTON.PUMP }));
    events.push(...stepOne(sim, 0, {}));
    assert.equal(bomb.variant, 'standard');
    assert.equal(triggers(events, 'quickFlick').length, 0);
  }
});

test('demolitionCharge promotes a standard Tier 2 blast against cover, crates and bridges only', () => {
  const gildy = makeCtxFor({ charId: 'gildy', arena: flatArena() });
  const mox = makeCtxFor({ charId: 'mox', arena: flatArena() });
  const blast = {
    id: 1, ownerId: 0, tier: 2, variant: 'standard', pos: { x: 0, y: 0.5, z: 0 },
    radius: BOMB.blastRadius[1], shockwaveRadius: 0, age: 0, chainId: 1,
  };
  assert.equal(effective.coverTier(gildy.ctx, blast), PERKS.demolitionCharge.asTier);
  assert.equal(effective.coverTier(mox.ctx, blast), 2);
  assert.equal(effective.coverTier(gildy.ctx, { ...blast, variant: 'mini' }), 2);
  assert.equal(effective.coverTier(gildy.ctx, { ...blast, tier: 1 }), 1);
  assert.equal(effective.coverTier(gildy.ctx, { ...blast, tier: 3 }), 3);
  assert.equal(effective.coverTier(gildy.ctx, { ...blast, ownerId: null }), 2);

  // Heavy pillar 104 has 3 HP: Tier 3 damage topples it, normal Tier 2 only cracks it.
  {
    const sim = makeCharSim({ chars: ['gildy'], arena: makeArena() });
    const state = sim.getState();
    place(state.players[0], -12, 0, -12);
    addBomb(state, {
      ownerId: 0, tier: 2, pos: { x: 4, y: BOMB.radius[1], z: -8.5 }, fuseTicks: 0,
    });
    const events = sim.step(neutralFrames());
    assert.equal(triggers(events, 'demolitionCharge').length, 1);
    assert.ok(events.some((event) => event.type === 'pillar_toppled' && event.solidId === 104));
  }
  {
    const sim = makeCharSim({ chars: ['mox'], arena: makeArena() });
    const state = sim.getState();
    place(state.players[0], -12, 0, -12);
    addBomb(state, {
      ownerId: 0, tier: 2, pos: { x: 4, y: BOMB.radius[1], z: -8.5 }, fuseTicks: 0,
    });
    const events = sim.step(neutralFrames());
    assert.equal(triggers(events, 'demolitionCharge').length, 0);
    assert.ok(events.some((event) => event.type === 'cover_cracked' && event.solidId === 104));
  }

  // A 3 HP crate breaks at Tier 3 cover damage and cracks at Tier 2.
  {
    const arena = makeArena();
    arena.crates = [{ id: 900, pos: { x: 0, y: 0, z: 0 }, loot: null, maxHp: 3 }];
    arena.props = [];
    const sim = makeCharSim({ chars: ['gildy'], arena });
    const state = sim.getState();
    place(state.players[0], -12, 0, -12);
    addBomb(state, {
      ownerId: 0, tier: 2, pos: { x: 0, y: BOMB.radius[1], z: 0 }, fuseTicks: 0,
    });
    const events = sim.step(neutralFrames());
    assert.equal(triggers(events, 'demolitionCharge').length, 1);
    assert.ok(events.some((event) => event.type === 'crate_broken' && event.crateId === 900));
  }
  {
    const arena = makeArena();
    arena.crates = [{ id: 900, pos: { x: 0, y: 0, z: 0 }, loot: null, maxHp: 3 }];
    arena.props = [];
    const sim = makeCharSim({ chars: ['mox'], arena });
    const state = sim.getState();
    place(state.players[0], -12, 0, -12);
    addBomb(state, {
      ownerId: 0, tier: 2, pos: { x: 0, y: BOMB.radius[1], z: 0 }, fuseTicks: 0,
    });
    const events = sim.step(neutralFrames());
    assert.equal(triggers(events, 'demolitionCharge').length, 0);
    assert.ok(events.some((event) => event.type === 'crate_cracked' && event.crateId === 900));
    assert.equal(state.crates[0].hp, 1);
  }

  // Bridge warning goes from Tier 2 (120 ticks) to Tier 3 (30 ticks).
  for (const [charId, wanted] of [['gildy', BRIDGE.urgentTicks], ['mox', BRIDGE.warnTicks]]) {
    const sim = makeCharSim({ chars: [charId], arena: makeArena() });
    const state = sim.getState();
    place(state.players[0], -12, 0, -12);
    addBomb(state, {
      ownerId: 0, tier: 2, pos: { x: 0, y: BOMB.radius[1], z: -5 }, fuseTicks: 0,
    });
    const events = sim.step(neutralFrames());
    const warned = events.find((event) => event.type === 'bridge_warned' && event.solidId === 105);
    assert.ok(warned);
    assert.equal(warned.ticks, wanted, `${charId}: bridge warning`);
  }
});

test('quickFlick counts one press once, through the real press buffer', () => {
  // The buffer repeats a press for six ticks. A press from before the grab must not reach the new bomb.
  const play = (grabAt, pumpFrom, pumpTicks) => {
    const sim = makeCharSim({ chars: ['fenn'], arena: flatArena() });
    const state = sim.getState();
    const player = place(state.players[0], -30, 0, -15, { x: 1, z: 0 });
    const bomb = addBombAtFeet(state, player, { fuseTicks: 10000 });
    const buffer = createPressBuffer();
    for (let tick = 0; tick < 30; tick++) {
      const pressed = (tick === grabAt ? BUTTON.GRAB : 0) | (tick === pumpFrom ? BUTTON.PUMP : 0);
      const held = tick >= pumpFrom && tick < pumpFrom + pumpTicks ? BUTTON.PUMP : 0;
      buffer.consume(sim.step(buffer.apply(framesFor(0, inputFrame({ pressed, held })).slice(0, 4))));
    }
    assert.equal(player.carryingId, bomb.id);
    return bomb.variant;
  };
  assert.equal(play(3, 0, 1), 'standard', 'tapped and released before the grab');
  assert.equal(play(2, 0, 6), 'standard', 'held across the grab');
  assert.equal(play(0, 10, 3), 'mini', 'a tap after the grab');
  assert.equal(play(0, 10, 0), 'mini', 'pressed and released within one tick');
  assert.equal(play(0, 10, 9), 'standard', 'held one tick too long');
});
