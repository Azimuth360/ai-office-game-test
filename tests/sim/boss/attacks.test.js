// S7 telegraphs, attack areas, pushes, cover, minStage, attack gaps and waxSpit targeting.
import test from 'node:test';
import assert from 'node:assert/strict';

import { PLAYER, SCORE } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import {
  addDueBomb, at, bossDef, bossSim, flatArena, neutralFrames, place, step, wakeBoss,
} from './helpers.js';

const idle = { moveX: 0, moveZ: 0, attack: null, targetPos: null };
const command = (attack, targetPos = null) => (
  { moveX: 0, moveZ: 0, attack, targetPos }
);

function prepare({ kind, stage = 3, players = 1, arena = flatArena(), targetPos = null } = {}) {
  const def = bossDef('overwick');
  const sim = bossSim({ boss: def, arena, players });
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  boss.pos = at(0, 0, 0);
  boss.stage = stage;
  boss.hp = def.stageHp[stage - 1];
  boss.phase = 'hunt';
  boss.attack = null;
  boss.targetPos = null;
  boss.phaseTicks = 0;
  boss.vel = at(0, 0, 0);
  const attack = def.attacks.find((entry) => entry.kind === kind);
  return { sim, state, boss, def, attack, command: command(kind, targetPos) };
}

function startAttack(kind, options = {}) {
  const setup = prepare({ kind, ...options });
  const events = step(setup.sim, neutralFrames(), setup.command);
  assert.equal(setup.boss.phase, 'telegraph', `${kind} telegraph`);
  assert.equal(setup.boss.attack, kind);
  return { ...setup, events };
}

function advanceToAttack(setup) {
  for (let i = 0; i < setup.attack.telegraphTicks - 1; i++) {
    step(setup.sim);
    assert.equal(setup.boss.phase, 'telegraph', `telegraph tick ${i + 1}`);
    assert.equal(setup.boss.phaseTicks, i + 1);
  }
  step(setup.sim);
  assert.equal(setup.boss.phase, 'attack');
  assert.equal(setup.boss.phaseTicks, 0);
}

test('each attack telegraphs for its tooltip ticks and stays still until active', () => {
  for (const kind of ['slam', 'waxSpit', 'spin']) {
    const setup = startAttack(kind, {
      targetPos: kind === 'waxSpit' ? at(4, 0, 0) : null,
    });
    const frozen = { ...setup.boss.pos };
    for (let i = 1; i < setup.attack.telegraphTicks; i++) {
      step(setup.sim, neutralFrames(), idle);
      assert.equal(setup.boss.phase, 'telegraph', `${kind} tick ${i}`);
      assert.equal(setup.boss.phaseTicks, i);
      assert.deepEqual(setup.boss.pos, frozen);
    }
    step(setup.sim);
    assert.equal(setup.boss.phase, 'attack', `${kind} active begins`);
    for (let i = 1; i < setup.attack.activeTicks; i++) {
      step(setup.sim);
      assert.equal(setup.boss.phase, 'attack', `${kind} active tick ${i}`);
      assert.equal(setup.boss.phaseTicks, i);
    }
    step(setup.sim);
    assert.equal(setup.boss.phase, 'hunt', `${kind} ends after activeTicks`);
  }
});

test('each attack area is inclusive at radius + player radius, just inside hurts and just outside does not', () => {
  for (const kind of ['slam', 'waxSpit', 'spin']) {
    const shape = bossDef('overwick').attacks.find((entry) => entry.kind === kind);
    const centre = kind === 'waxSpit' ? at(4, 0, 0) : at(0, 0, 0);
    const setup = prepare({
      kind,
      players: 2,
      targetPos: kind === 'waxSpit' ? centre : null,
    });
    const inDistance = shape.radius + PLAYER.radius - 0.02;
    const outDistance = shape.radius + PLAYER.radius + 0.02;
    const inside = setup.state.players[0];
    const outside = setup.state.players[1];
    place(inside, centre.x + inDistance, 0, centre.z);
    place(outside, centre.x + outDistance, 0, centre.z);
    step(setup.sim, neutralFrames(), setup.command);
    advanceToAttack(setup);
    const events = step(setup.sim);
    assert.equal(inside.hearts, 2, `${kind} inside hurt`);
    assert.equal(outside.hearts, 3, `${kind} outside safe`);
    assert.equal(len2(outside.vel.x, outside.vel.z), 0, `${kind} outside unpushed`);
    const hurt = events.find((e) => e.type === 'player_hurt' && e.playerId === inside.id);
    assert.ok(hurt, `${kind} hurt event`);
    assert.equal(hurt.cause, 'boss');
    assert.equal(hurt.byId, null);
    assert.ok(inside.vel.y >= 4 - 1e-9, `${kind} lift`);
    assert.equal(inside.grounded, false);
    assert.equal(inside.action, 'launched');
    assert.ok(setup.state.aux.perks.launched.includes(inside.id), `${kind} onLaunch hook`);
  }
});

test('one heart per attack even if the player stays in the area, and an invulnerable player is pushed only', () => {
  const setup = prepare({ kind: 'spin', players: 1 });
  const player = setup.state.players[0];
  const centre = { x: 0, z: 0 };
  const distance = setup.attack.radius + PLAYER.radius - 0.1;
  place(player, centre.x + distance, 0, centre.z);
  step(setup.sim, neutralFrames(), setup.command);
  advanceToAttack(setup);
  let hurtEvents = 0;
  for (let i = 0; i < setup.attack.activeTicks; i++) {
    place(player, centre.x + distance, 0, centre.z);
    player.invulnTicks = 0;
    const events = step(setup.sim);
    hurtEvents += events.filter((e) => e.type === 'player_hurt' && e.playerId === player.id).length;
  }
  assert.equal(hurtEvents, 1);
  assert.equal(player.hearts, 2);

  const invuln = prepare({ kind: 'slam', players: 1 });
  const target = invuln.state.players[0];
  place(target, 2, 0, 0);
  step(invuln.sim, neutralFrames(), invuln.command);
  advanceToAttack(invuln);
  target.invulnTicks = 60;
  const events = step(invuln.sim);
  assert.equal(target.hearts, 3, 'invulnerable stays at full hearts');
  assert.equal(events.some((e) => e.type === 'player_hurt'), false);
  assert.ok(target.vel.y >= 4 - 1e-9);
  assert.equal(target.grounded, false);
  assert.equal(target.action, 'launched');
  assert.ok(invuln.state.aux.perks.launched.includes(target.id));
});

test('a wall protects a player behind it from slam and spin', () => {
  for (const kind of ['slam', 'spin']) {
    const wallArena = flatArena();
    wallArena.solids.push({
      id: 230, kind: 'wall', min: at(1.2, 0, -1.5), max: at(1.6, 2, 1.5), destructible: false,
      coverClass: 'heavy', maxHp: 0, toppleable: false,
    });
    const setup = prepare({ kind, players: 1, arena: wallArena });
    const player = setup.state.players[0];
    place(player, 3, 0, 0);
    step(setup.sim, neutralFrames(), setup.command);
    advanceToAttack(setup);
    const events = step(setup.sim);
    assert.equal(player.hearts, 3, `${kind} behind cover`);
    assert.equal(events.some((e) => e.type === 'player_hurt'), false);
    assert.equal(len2(player.vel.x, player.vel.z), 0);
    assert.equal(player.grounded, true);

    const open = prepare({ kind, players: 1 });
    const exposedPlayer = open.state.players[0];
    place(exposedPlayer, 3, 0, 0);
    step(open.sim, neutralFrames(), open.command);
    advanceToAttack(open);
    step(open.sim);
    assert.equal(exposedPlayer.hearts, 2, `${kind} in the open`);
  }
});

test('an exposed boss ignores attack commands', () => {
  const sim = bossSim({ boss: bossDef('overwick') });
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  boss.pos = at(0, 0, 0);
  addDueBomb(state, { x: 0, y: 0.5, z: 0, tier: 2, ownerId: 0 });
  step(sim);
  assert.equal(boss.phase, 'exposed');
  const events = step(sim, neutralFrames(), command('slam'));
  assert.equal(boss.phase, 'exposed');
  assert.equal(boss.attack, null);
  assert.equal(events.some((e) => e.type === 'boss_changed'), false);
});

test('minStage gates attacks by boss stage', () => {
  const def = bossDef('overwick');
  const cases = [
    ['slam', 1, true], ['slam', 2, true], ['slam', 3, true],
    ['waxSpit', 1, false], ['waxSpit', 2, true], ['waxSpit', 3, true],
    ['spin', 1, false], ['spin', 2, false], ['spin', 3, true],
  ];
  for (const [kind, stage, allowed] of cases) {
    const setup = prepare({
      kind, stage, targetPos: kind === 'waxSpit' ? at(4, 0, 0) : null,
    });
    step(setup.sim, neutralFrames(), setup.command);
    assert.equal(setup.boss.phase, allowed ? 'telegraph' : 'hunt',
      `${kind} at stage ${stage}`);
    assert.equal(setup.boss.attack, allowed ? kind : null);
  }
});

test('attacks wait attackGapTicks after an attack or exposure ends', () => {
  const setup = prepare({ kind: 'slam', stage: 1 });
  step(setup.sim, neutralFrames(), setup.command);
  advanceToAttack(setup);
  for (let i = 1; i <= setup.attack.activeTicks; i++) step(setup.sim);
  assert.equal(setup.boss.phase, 'hunt');
  const endTick = setup.state.tick;
  const gap = setup.def.attackGapTicks;
  for (let i = 1; i < gap; i++) {
    step(setup.sim, neutralFrames(), setup.command);
    assert.equal(setup.boss.phase, 'hunt', `gap tick ${i}`);
  }
  step(setup.sim, neutralFrames(), setup.command);
  assert.equal(setup.boss.phase, 'telegraph', 'gap elapsed exactly');
  assert.equal(setup.state.tick, endTick + gap);

  const exposed = bossSim({ boss: bossDef('overwick') });
  const exposedState = exposed.getState();
  const boss = wakeBoss(exposed, exposedState);
  boss.pos = at(0, 0, 0);
  addDueBomb(exposedState, { x: 0, y: 0.5, z: 0, tier: 2, ownerId: 0 });
  step(exposed);
  assert.equal(boss.phase, 'exposed');
  const exposedTicks = bossDef('overwick').exposedTicks[0];
  for (let i = 0; i < exposedTicks - 1; i++) step(exposed);
  step(exposed);
  assert.equal(boss.phase, 'hunt');
  const exposureEnd = exposedState.tick;
  const exposedGap = bossDef('overwick').attackGapTicks;
  for (let i = 1; i < exposedGap; i++) {
    step(exposed, neutralFrames(), command('slam'));
    assert.equal(boss.phase, 'hunt', `exposure gap tick ${i}`);
  }
  step(exposed, neutralFrames(), command('slam'));
  assert.equal(boss.phase, 'telegraph');
  assert.equal(exposedState.tick, exposureEnd + exposedGap);
});

test('waxSpit targets the command target or nearest player, clamped, grounded, or falls back to the boss', () => {
  const commanded = startAttack('waxSpit', { targetPos: at(4, 5, 3) });
  assert.deepEqual(commanded.boss.targetPos, { x: 4, y: 0, z: 3 });
  assert.ok(commanded.boss.facing.x > 0 && commanded.boss.facing.z > 0);
  const fixedTarget = { ...commanded.boss.targetPos };
  step(commanded.sim, neutralFrames(), command('waxSpit', at(8, 0, 8)));
  assert.deepEqual(commanded.boss.targetPos, fixedTarget);

  const nearest = prepare({ kind: 'waxSpit', stage: 2, players: 2 });
  place(nearest.state.players[0], 4, 0, 0);
  place(nearest.state.players[1], -6, 0, 0);
  step(nearest.sim, neutralFrames(), command('waxSpit'));
  assert.equal(nearest.boss.phase, 'telegraph');
  assert.deepEqual(nearest.boss.targetPos, { x: 4, y: 0, z: 0 });

  const range = startAttack('waxSpit', { targetPos: at(30, 0, 0) });
  assert.ok(Math.abs(len2(range.boss.targetPos.x, range.boss.targetPos.z) - 10) < 1e-9);
  assert.equal(range.boss.targetPos.y, 0);

  const boundsSim = prepare({ kind: 'waxSpit', stage: 2 });
  boundsSim.boss.pos = at(58, 0, 0);
  step(boundsSim.sim, neutralFrames(), command('waxSpit', at(100, 0, 0)));
  assert.equal(boundsSim.boss.targetPos.x, 60);
  assert.equal(boundsSim.boss.targetPos.y, 0);

  const smallFloor = bossSim({
    boss: bossDef('overwick'),
    arena: (() => {
      const arena = flatArena();
      arena.solids = [{
        id: 101, kind: 'floor', min: at(-2, -1, -2), max: at(2, 0, 2), destructible: false,
        coverClass: 'none', maxHp: 0, toppleable: false,
      }];
      return arena;
    })(),
  });
  const smallState = smallFloor.getState();
  const smallBoss = smallState.boss;
  place(smallState.players[0], 0, 0, 1.5);
  step(smallFloor);
  assert.equal(smallBoss.phase, 'hunt');
  place(smallState.players[0], -20, 0, -20);
  smallBoss.stage = 2;
  smallBoss.hp = bossDef('overwick').stageHp[1];
  step(smallFloor, neutralFrames(), command('waxSpit', at(5, 0, 0)));
  assert.equal(smallBoss.phase, 'telegraph');
  assert.deepEqual(smallBoss.targetPos, smallBoss.pos);

  for (const kind of ['slam', 'spin']) {
    const setup = startAttack(kind, { targetPos: at(4, 0, 0) });
    assert.equal(setup.boss.targetPos, null);
  }
});
