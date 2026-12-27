import test from 'node:test';
import assert from 'node:assert/strict';

import { ASSIST, BOMB, BUTTON, PLAYER } from '../../../src/contracts/constants.js';
import { len2, rotate2 } from '../../../src/contracts/dmath.js';
import * as effective from '../../../src/sim/effective.js';
import * as perks from '../../../src/sim/systems/perks.js';
import {
  ASSIST_LEVELS, addBomb, addBombAtFeet, flatArena, framesFor, ledgeArena,
  makeCharSim, makeCtxFor, neutralFrames, place, stepOne,
} from './helpers.js';

test('assist speed, aimAssistDeg, knockback, selfDamage, ledgeGuard and heartsDelta at all four levels', () => {
  // Speed while walking, with Classic Stats on to isolate the assist (assists still apply).
  for (const level of ASSIST_LEVELS) {
    const sim = makeCharSim({
      chars: ['tuggs'], assists: [level], arena: flatArena(),
      rules: { classicStats: true, startHearts: 3 },
    });
    const player = place(sim.getState().players[0], -30, 0, -15);
    const frame = framesFor(0, { moveX: 1, moveZ: 0, held: 0, pressed: 0 });
    for (let tick = 0; tick < 80; tick++) sim.step(frame);
    const expected = PLAYER.speed * ASSIST[level].speed;
    assert.ok(Math.abs(len2(player.vel.x, player.vel.z) - expected) < 1e-9,
      `${level}: speed ${len2(player.vel.x, player.vel.z)} expected ${expected}`);
  }

  // Aim cones: the same rival at 5, 20 and 30 degrees off facing.
  const coneCases = {
    handicap: { 5: false, 20: false, 30: false },
    off: { 5: true, 20: false, 30: false },
    light: { 5: true, 20: true, 30: false },
    full: { 5: true, 20: true, 30: true },
  };
  for (const level of ASSIST_LEVELS) {
    for (const degrees of [5, 20, 30]) {
      const sim = makeCharSim({
        chars: ['tuggs', 'tuggs'], assists: [level, 'off'], arena: flatArena(),
        rules: { classicStats: true, startHearts: 3 },
      });
      const state = sim.getState();
      const player = place(state.players[0], -10, 0, -15, { x: 1, z: 0 });
      const dir = rotate2({ x: 1, z: 0 }, degrees / 360);
      place(state.players[1], -10 + dir.x * 5, 0, -15 + dir.z * 5);
      addBombAtFeet(state, player, { fuseTicks: 10000 });
      stepOne(sim, 0, { pressed: BUTTON.GRAB });
      const thrown = stepOne(sim, 0, { pressed: BUTTON.BOMB }).find((e) => e.type === 'bomb_thrown');
      const aimed = coneCases[level][degrees];
      const expected = aimed ? dir : { x: 1, z: 0 };
      const speed = BOMB.throwSpeed[0];
      assert.ok(Math.abs(thrown.vel.x - expected.x * speed) < 1e-8
        && Math.abs(thrown.vel.z - expected.z * speed) < 1e-8,
      `${level} at ${degrees} deg: vel (${thrown.vel.x}, ${thrown.vel.z}) expected ${JSON.stringify(expected)}`);
    }
  }

  // Knockback scale, measured from a real blast against an off-assist baseline.
  let baseline = null;
  for (const level of ['off', ...ASSIST_LEVELS.filter((value) => value !== 'off')]) {
    const sim = makeCharSim({
      chars: ['tuggs'], assists: [level], arena: flatArena(),
      rules: { classicStats: true, startHearts: 3 },
    });
    const state = sim.getState();
    place(state.players[0], 1.5, 0, 0);
    addBomb(state, {
      ownerId: null, pos: { x: 0, y: BOMB.radius[0], z: 0 }, fuseTicks: 0,
    });
    const events = sim.step(neutralFrames());
    assert.ok(events.some((event) => event.type === 'player_knocked' && event.playerId === 0));
    const speed = len2(state.players[0].vel.x, state.players[0].vel.z);
    if (level === 'off') baseline = speed;
    assert.ok(baseline !== null);
    assert.ok(Math.abs(speed - baseline * ASSIST[level].knockback) < 1e-9,
      `${level}: knockback ${speed} expected ${baseline * ASSIST[level].knockback}`);
  }

  // Self damage and push.
  for (const level of ASSIST_LEVELS) {
    const sim = makeCharSim({
      chars: ['tuggs'], assists: [level], arena: flatArena(),
      rules: { classicStats: true, startHearts: 3 },
    });
    const state = sim.getState();
    const player = place(state.players[0], 0, 0, 0);
    addBombAtFeet(state, player, { fuseTicks: 0 });
    const events = sim.step(neutralFrames());
    assert.ok(events.some((event) => event.type === 'player_knocked' && event.playerId === 0),
      `${level}: the blast still pushes`);
    if (ASSIST[level].selfDamage) {
      assert.ok(events.some((event) => event.type === 'player_hurt' && event.playerId === 0),
        `${level}: own blast hurts`);
      assert.equal(player.hearts, 2);
    } else {
      assert.equal(events.some((event) => event.type === 'player_hurt' && event.playerId === 0), false,
        `${level}: own blast does not hurt`);
      assert.equal(player.hearts, 3);
    }
  }

  // Ledge guard flag at each level.
  for (const level of ASSIST_LEVELS) {
    const { ctx, player } = makeCtxFor({
      charId: 'tuggs', assist: level, arena: flatArena(),
      rules: { classicStats: true, startHearts: 3 },
    });
    place(player, 0, 0, 0);
    assert.equal(effective.ledgeGuard(ctx, player), ASSIST[level].ledgeGuard, `${level}: ledgeGuard`);
  }

  // Starting hearts from heartsDelta at each level, with Classic Stats isolating the assist.
  for (const level of ASSIST_LEVELS) {
    const sim = makeCharSim({
      chars: ['tuggs'], assists: [level], arena: flatArena(),
      rules: { classicStats: true, startHearts: 1 },
    });
    const expected = Math.min(1 + ASSIST[level].heartsDelta, PLAYER.maxHearts);
    assert.equal(sim.getState().players[0].hearts, expected, `${level}: start hearts`);
  }
});

test('fenn with full starts higher than off and never above PLAYER.maxHearts; maxHearts follows stats plus assist', () => {
  const full = makeCharSim({
    chars: ['fenn'], assists: ['full'], arena: flatArena(),
    rules: { startHearts: 1 },
  });
  const off = makeCharSim({
    chars: ['fenn'], assists: ['off'], arena: flatArena(),
    rules: { startHearts: 1 },
  });
  assert.ok(full.getState().players[0].hearts > off.getState().players[0].hearts);
  assert.ok(full.getState().players[0].hearts <= PLAYER.maxHearts);

  const caps = { handicap: 2, off: 2, light: 3, full: 3 };
  for (const level of ASSIST_LEVELS) {
    const { ctx, player } = makeCtxFor({
      charId: 'fenn', assist: level, arena: flatArena(),
    });
    assert.equal(effective.maxHearts(ctx, player), caps[level], `${level}: fenn heart cap`);
  }
});

test('a full-assist player stays on the ledge when walking, then is rung out by a Tier 3 blast near it', () => {
  {
    const sim = makeCharSim({
      chars: ['tuggs'], assists: ['full'], arena: ledgeArena(),
      rules: { classicStats: true, startHearts: 3, suddenDeath: false },
    });
    const player = place(sim.getState().players[0], 4.5, 0, 0);
    const frame = framesFor(0, { moveX: 1, moveZ: 0, held: 0, pressed: 0 });
    for (let tick = 0; tick < 120; tick++) sim.step(frame);
    assert.equal(player.alive, true);
    assert.equal(player.grounded, true);
    assert.ok(player.pos.x <= 6 + 1e-9, `stopped at the ledge, x=${player.pos.x}`);
    assert.ok(player.pos.y >= -1e-9, 'stayed on top');
  }
  {
    const sim = makeCharSim({
      chars: ['tuggs'], assists: ['full'], arena: ledgeArena(),
      rules: { classicStats: true, startHearts: 3, suddenDeath: false },
    });
    const state = sim.getState();
    const player = place(state.players[0], 4.5, 0, 0);
    addBomb(state, {
      ownerId: 0, tier: 3, pos: { x: 3, y: BOMB.radius[2], z: 0 }, fuseTicks: 0,
    });
    let ko = null;
    for (let tick = 0; tick < 300 && ko === null; tick++) {
      ko = sim.step(neutralFrames()).find((event) => event.type === 'player_ko' && event.playerId === 0) ?? null;
    }
    assert.ok(ko, 'the Tier 3 blast near the ledge rings the full-assist player out');
    assert.equal(ko.cause, 'ringOut');
    assert.equal(player.alive, false);
  }
});

test('a launched full-assist player may slide or fall off until standing at walking speed', () => {
  const { ctx, player } = makeCtxFor({
    charId: 'tuggs', assist: 'full', arena: flatArena(),
    rules: { classicStats: true, startHearts: 3 },
  });
  place(player, 0, 0, 0);
  player.grounded = false;
  player.vel = { x: 2, y: -1, z: 0 };
  ctx.hooks.onLaunch(player);
  const guardedAfterTick = (vel, grounded) => {
    player.vel = vel;
    player.grounded = grounded;
    perks.tick(ctx);
    return effective.ledgeGuard(ctx, player);
  };
  assert.equal(guardedAfterTick({ x: 2, y: -1, z: 0 }, false), false, 'falling');
  assert.equal(guardedAfterTick({ x: 2, y: 1, z: 0 }, false), false, 'rising');
  assert.equal(guardedAfterTick({ x: PLAYER.speed + 1, y: 0, z: 0 }, true), false, 'landed, still sliding');
  assert.equal(guardedAfterTick({ x: PLAYER.speed, y: 0, z: 0 }, true), true, 'back at walking speed');
});

test('startHearts and loadout are not raised twice, and a round above PLAYER.maxHearts keeps its hearts', () => {
  {
    const sim = makeCharSim({
      chars: ['tuggs'], assists: ['full'], arena: flatArena(),
      rules: { startHearts: 1 }, slotOver: [{ startHearts: 2 }],
    });
    assert.equal(sim.getState().players[0].hearts, 2, 'slot.startHearts is only clamped, not raised');
  }
  {
    const sim = makeCharSim({
      chars: ['gildy'], assists: ['off'], arena: flatArena(),
      rules: { startHearts: 3 },
      slotOver: [{
        loadout: { bombs: 3, fire: 1, speed: 2, kick: false, remote: false, megaCore: false, mini: 0 },
      }],
    });
    const player = sim.getState().players[0];
    assert.equal(player.stats.bombs, 3, 'loadout bombs already include the character bonus');
    assert.equal(player.stats.fire, 1);
    assert.equal(player.stats.speed, 2);
  }
  {
    const sim = makeCharSim({
      chars: ['tuggs'], assists: ['off'], arena: flatArena(),
      rules: { startHearts: 3 },
      slotOver: [{
        loadout: { bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0 },
      }],
    });
    assert.equal(sim.getState().players[0].stats.bombs, 1, 'loadout keeps its bombs count');
  }
  {
    const sim = makeCharSim({
      chars: ['fenn'], assists: ['full'], arena: flatArena(),
      rules: { startHearts: 5 },
    });
    assert.equal(sim.getState().players[0].hearts, 5, 'rules.startHearts above the cap is kept');
  }
});
