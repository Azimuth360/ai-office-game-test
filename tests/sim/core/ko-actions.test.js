import test from 'node:test';
import assert from 'node:assert/strict';

import { createContext, initRound, stepTick } from '../../../src/sim/step.js';
import { createSim } from '../../../src/sim/index.js';
import * as ko from '../../../src/sim/ko.js';
import {
  createInitialState, createInputFrame, createMatchRules, createSlots, hashState, validate,
} from '../../../src/contracts/types.js';
import { CHAIN, PLAYER, SCORE } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { makeConfig, scriptedInputs } from '../helpers/arena.js';

const neutral = () => Array.from({ length: 8 }, () => createInputFrame());
const ONE_SHOT_ACTIONS = ['place', 'grab', 'throw', 'kick', 'cheer'];

function makeCtx(slotKinds, rulesOver = {}) {
  const slots = createSlots(slotKinds);
  slots.forEach((slot, id) => { slot.team = id; });
  const config = makeConfig({
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true, ...rulesOver }),
  });
  const state = createInitialState(config);
  const ctx = createContext(config, state);
  initRound(ctx);
  return { ctx, state };
}

function addChain(state, multiplier = CHAIN.multiplier[5]) {
  const id = state.nextId++;
  state.chains.push({
    id, ownerId: 1, count: 5, multiplier, ticksLeft: CHAIN.windowTicks,
  });
  return id;
}

function blastKo(mode = 'null') {
  const { ctx, state } = makeCtx(['human', 'human'], { startHearts: 1 });
  const victim = state.players[0];
  const scorer = state.players[1];
  victim.pos = { x: 0, y: 0, z: 0 };
  scorer.pos = { x: 12, y: 0, z: 12 };
  let chainId = null;
  if (mode === 'known') chainId = addChain(state);
  else if (mode === 'unknown') chainId = state.nextId++;
  ko.hurt(ctx, victim, {
    amount: 1, cause: 'blast', byId: scorer.id, blastId: null, chainId,
  });
  const events = stepTick(ctx, neutral());
  return { ctx, state, victim, scorer, events };
}

test('a blast KO scores SCORE.ko times the multiplier of the chain in state.chains', () => {
  const multiplier = CHAIN.multiplier[5];
  const { state, victim, scorer, events } = blastKo('known');
  const koEvent = events.find((e) => e.type === 'player_ko');
  assert.ok(koEvent);
  assert.equal(koEvent.cause, 'blast');
  assert.equal(koEvent.byId, 1);
  assert.equal(victim.alive, false);
  assert.equal(scorer.kos, 1);
  assert.equal(scorer.ringOuts, 0);
  assert.equal(scorer.bonkKos, 0);
  assert.equal(scorer.points, SCORE.ko * multiplier);
  assert.equal(state.aux.ko.cause[0], null);
  assert.equal(state.aux.ko.chainId[0], null);
});

test('a blast KO with a null or unknown chainId scores flat SCORE.ko', () => {
  for (const mode of ['null', 'unknown']) {
    const { scorer, victim } = blastKo(mode);
    assert.equal(victim.alive, false);
    assert.equal(scorer.kos, 1);
    assert.equal(scorer.ringOuts, 0);
    assert.equal(scorer.bonkKos, 0);
    assert.equal(scorer.points, SCORE.ko);
  }
});

test('a ring-out after a chained hit scores flat SCORE.ringOut', () => {
  const { ctx, state } = makeCtx(['human', 'human'], { startHearts: 2 });
  const victim = state.players[0];
  const scorer = state.players[1];
  victim.pos = { x: 0, y: 0, z: 0 };
  scorer.pos = { x: 12, y: 0, z: 12 };
  const chainId = addChain(state);
  ko.hurt(ctx, victim, {
    amount: 1, cause: 'blast', byId: scorer.id, blastId: null, chainId,
  });
  assert.equal(victim.hearts, 1);
  victim.pos = { x: 0, y: ctx.arena.killY - 1, z: 0 };
  const events = stepTick(ctx, neutral());
  const koEvent = events.find((e) => e.type === 'player_ko');
  assert.ok(koEvent);
  assert.equal(koEvent.cause, 'ringOut');
  assert.equal(koEvent.byId, scorer.id);
  assert.equal(victim.alive, false);
  assert.equal(scorer.ringOuts, 1);
  assert.equal(scorer.kos, 0);
  assert.equal(scorer.bonkKos, 0);
  assert.equal(scorer.points, SCORE.ringOut);
  assert.equal(state.aux.ko.chainId[0], null);
});

test('a bonk KO scores flat SCORE.bonkKo even with a chain remembered', () => {
  const { ctx, state } = makeCtx(['human', 'human'], { startHearts: 1 });
  const victim = state.players[0];
  const scorer = state.players[1];
  victim.pos = { x: 0, y: 0, z: 0 };
  scorer.pos = { x: 12, y: 0, z: 12 };
  const chainId = addChain(state);
  ko.hurt(ctx, victim, {
    amount: 1, cause: 'bonk', byId: scorer.id, blastId: null, chainId,
  });
  const events = stepTick(ctx, neutral());
  const koEvent = events.find((e) => e.type === 'player_ko');
  assert.ok(koEvent);
  assert.equal(koEvent.cause, 'bonk');
  assert.equal(koEvent.byId, scorer.id);
  assert.equal(victim.alive, false);
  assert.equal(scorer.bonkKos, 1);
  assert.equal(scorer.kos, 0);
  assert.equal(scorer.ringOuts, 0);
  assert.equal(scorer.points, SCORE.bonkKo);
});

test('a later hit with another cause clears the remembered chainId', () => {
  const { ctx, state } = makeCtx(['human', 'human'], { startHearts: 3 });
  const victim = state.players[0];
  const scorer = state.players[1];
  const chainId = addChain(state);
  ko.hurt(ctx, victim, {
    amount: 1, cause: 'blast', byId: scorer.id, blastId: null, chainId,
  });
  assert.equal(state.aux.ko.cause[victim.id], 'blast');
  assert.equal(state.aux.ko.chainId[victim.id], chainId);
  victim.invulnTicks = 0;
  ko.hurt(ctx, victim, {
    amount: 1, cause: 'hazard', byId: null, blastId: null, chainId: null,
  });
  assert.equal(state.aux.ko.cause[victim.id], 'hazard');
  assert.equal(state.aux.ko.chainId[victim.id], null);
});

function actionSetup() {
  const { ctx, state } = makeCtx(['human']);
  const player = state.players[0];
  player.pos = { x: -4, y: 0, z: -15 };
  player.vel = { x: 0, y: 0, z: 0 };
  player.grounded = true;
  return { ctx, state, player };
}

/** Simulates hold.act or bombs.act setting the action before movement on the next step. */
function setActionDuringAct(ctx, action) {
  const original = ctx.standing;
  ctx.standing = () => {
    ctx.standing = original;
    const players = original();
    for (const player of players) ctx.setAction(player, action);
    return players;
  };
}

test('each one-shot action lasts 12 ticks, then idle or run takes over', () => {
  for (const action of ONE_SHOT_ACTIONS) {
    for (const walking of [false, true]) {
      const { ctx, player } = actionSetup();
      const frames = neutral();
      if (walking) frames[0] = createInputFrame({ moveX: 1, moveZ: 0 });
      setActionDuringAct(ctx, action);
      stepTick(ctx, frames);
      assert.equal(player.action, action, `${action} was set on its first tick`);
      assert.equal(player.actionTicks, 0);
      for (let i = 0; i < 11; i++) {
        stepTick(ctx, frames);
        assert.equal(player.action, action, `${action} (${walking ? 'walking' : 'standing'}) tick ${i + 2}`);
      }
      if (walking) {
        assert.ok(Math.abs(len2(player.vel.x, player.vel.z) - PLAYER.speed) < 1e-6,
          `${action} must not change movement speed`);
      }
      stepTick(ctx, frames);
      assert.equal(player.action, walking ? 'run' : 'idle',
        `${action} should end after 12 ticks when ${walking ? 'walking' : 'standing'}`);
    }
  }
});

test('a throw during a cheer replaces it and restarts the counter', () => {
  const { ctx, player } = actionSetup();
  const frames = neutral();
  setActionDuringAct(ctx, 'cheer');
  stepTick(ctx, frames);
  for (let i = 0; i < 3; i++) {
    stepTick(ctx, frames);
    assert.equal(player.action, 'cheer');
  }
  setActionDuringAct(ctx, 'throw');
  stepTick(ctx, frames);
  assert.equal(player.action, 'throw');
  assert.equal(player.actionTicks, 0);
  for (let i = 0; i < 11; i++) {
    stepTick(ctx, frames);
    assert.equal(player.action, 'throw');
  }
  stepTick(ctx, frames);
  assert.equal(player.action, 'idle');
});

test('a stun ends any one-shot action', () => {
  for (const action of ONE_SHOT_ACTIONS) {
    const { ctx, player } = actionSetup();
    const frames = neutral();
    setActionDuringAct(ctx, action);
    stepTick(ctx, frames);
    assert.equal(player.action, action);
    player.stunTicks = 10;
    stepTick(ctx, frames);
    assert.equal(player.action, 'stunned', `${action} must yield to a stun`);
  }
});

test('footsteps keep the same rate while walking during a one-shot action', () => {
  const collect = (oneShot, ticks) => {
    const { ctx, player } = actionSetup();
    const frames = neutral();
    frames[0] = createInputFrame({ moveX: 1, moveZ: 0 });
    if (oneShot !== null) setActionDuringAct(ctx, oneShot);
    const steps = [];
    for (let tick = 0; tick < ticks; tick++) {
      const events = stepTick(ctx, frames);
      if (events.some((e) => e.type === 'footstep' && e.playerId === 0)) {
        steps.push({ tick, action: player.action });
      }
    }
    return steps;
  };
  const running = collect(null, 12);
  const duringAction = collect('cheer', 12);
  assert.ok(duringAction.some((step) => step.action === 'cheer'));
  assert.deepEqual(duringAction.map((step) => step.tick), running.map((step) => step.tick));
});

test('two equal seeded runs give equal hashes and valid states', () => {
  const run = () => {
    const sim = createSim(makeConfig({ seed: 0x51a7c0de }));
    const hashes = [];
    for (let tick = 0; tick < 900; tick++) {
      sim.step(scriptedInputs(tick));
      if ((tick + 1) % 30 === 0) {
        assert.deepEqual(validate('SimState', sim.getState()), [], `invalid state at tick ${tick + 1}`);
      }
      if ((tick + 1) % 60 === 0) hashes.push(hashState(sim.getState()));
    }
    return { hashes, finalHash: sim.hash(), state: sim.getState() };
  };
  const first = run();
  const second = run();
  assert.equal(first.hashes.length, 15);
  assert.deepEqual(first.hashes, second.hashes);
  assert.equal(first.finalHash, second.finalHash);
  assert.deepEqual(validate('SimState', first.state), []);
});
