import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createContext, initRound, stepTick } from '../../../src/sim/step.js';
import * as ko from '../../../src/sim/ko.js';
import {
  createInitialState, createInputFrame, createMatchRules, createSlots,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, BUTTON, PLAYER, SCORE } from '../../../src/contracts/constants.js';
import { makeConfig } from '../helpers/arena.js';

const neutral = () => Array.from({ length: 8 }, () => createInputFrame());

function makeCtx(slots, rulesOver = {}) {
  const config = makeConfig({
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, ...rulesOver }),
  });
  const state = createInitialState(config);
  const ctx = createContext(config, state);
  initRound(ctx);
  return { ctx, state };
}

test('createContext names a missing export', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const simDir = pathToFileURL(path.join(root, 'src', 'sim') + path.sep);
  const bossUrl = pathToFileURL(path.join(root, 'src', 'sim', 'systems', 'boss.js'));
  const queryKey = 'sim-core-missing-export';
  const indexUrl = `${pathToFileURL(path.join(root, 'src', 'sim', 'index.js')).href}?${queryKey}=1`;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      let url;
      try {
        url = new URL(resolved.url);
      } catch {
        return resolved;
      }
      if (url.protocol !== 'file:' || !url.pathname.startsWith(simDir.pathname)) return resolved;
      if (!url.searchParams.has(queryKey)) url.searchParams.set(queryKey, '1');
      return { ...resolved, url: url.href };
    },
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        return loaded;
      }
      if (parsed.protocol !== 'file:' || parsed.pathname !== bossUrl.pathname) return loaded;
      const source = typeof loaded.source === 'string'
        ? loaded.source
        : new TextDecoder().decode(loaded.source);
      const patched = source.replace('export function blockers', 'function blockers');
      assert.notEqual(patched, source);
      return { ...loaded, source: patched };
    },
  });
  try {
    const { createSim } = await import(indexUrl);
    assert.throws(() => createSim(makeConfig()), (error) => {
      assert.ok(error instanceof TypeError);
      assert.match(error.message, /boss\.js/);
      assert.match(error.message, /blockers/);
      return true;
    });
  } finally {
    hooks.deregister();
  }
});

test('every S1 hook is called once at the right moment', () => {
  const { ctx, state } = makeCtx(createSlots(['human']));
  const calls = [];
  ctx.hooks.beforeHurt = (player, hit) => {
    calls.push({ hook: 'beforeHurt', hearts: player.hearts, amount: hit.amount });
    return hit.amount;
  };
  ctx.hooks.onPlace = (player, bomb) => {
    calls.push({
      hook: 'onPlace',
      playerId: player.id,
      bombId: bomb.id,
      inState: state.bombs.some((b) => b.id === bomb.id),
    });
  };
  ctx.hooks.onBlast = (blast) => {
    calls.push({ hook: 'onBlast', blastId: blast.id, hearts: state.players[0].hearts });
  };
  ctx.hooks.onCrateBroken = (crate, byPlayerId) => {
    calls.push({
      hook: 'onCrateBroken', crateId: crate.id, hp: crate.hp, alive: crate.alive, byPlayerId,
    });
  };
  ctx.hooks.onStun = (player) => {
    calls.push({ hook: 'onStun', playerId: player.id, stunTicks: player.stunTicks });
  };
  ctx.hooks.onKo = (player) => {
    calls.push({ hook: 'onKo', playerId: player.id, alive: player.alive, action: player.action });
  };

  const player = state.players[0];
  player.pos = { x: -7.5, y: 0, z: -12 };
  player.grounded = true;

  // Place a bomb next to crate 201 (1 HP). It hurts the player and breaks the crate at tick 150.
  const press = neutral();
  press[0] = createInputFrame({ pressed: BUTTON.BOMB });
  for (let tick = 0; tick < 160; tick++) {
    const frames = tick === 0 ? press : neutral();
    const events = stepTick(ctx, frames);
    for (const event of events) assert.deepEqual(validateEvent(event), []);
  }

  const order = calls.map((c) => c.hook);
  assert.equal(order.filter((h) => h === 'onPlace').length, 1);
  assert.equal(order.filter((h) => h === 'onBlast').length, 1);
  assert.equal(order.filter((h) => h === 'beforeHurt').length, 1);
  assert.equal(order.filter((h) => h === 'onCrateBroken').length, 1);
  assert.ok(order.indexOf('onPlace') < order.indexOf('onBlast'));
  assert.ok(order.indexOf('onBlast') < order.indexOf('beforeHurt'));
  assert.ok(order.indexOf('beforeHurt') < order.indexOf('onCrateBroken'));

  const onPlace = calls.find((c) => c.hook === 'onPlace');
  assert.equal(onPlace.inState, true);
  assert.equal(onPlace.playerId, 0);
  const onBlast = calls.find((c) => c.hook === 'onBlast');
  assert.equal(onBlast.hearts, 3, 'onBlast runs before damage');
  const beforeHurt = calls.find((c) => c.hook === 'beforeHurt');
  assert.equal(beforeHurt.hearts, 3, 'beforeHurt runs before hearts are lost');
  assert.equal(beforeHurt.amount, 1);
  const onCrack = calls.find((c) => c.hook === 'onCrateBroken');
  assert.equal(onCrack.alive, false);
  assert.equal(onCrack.hp, 0);
  assert.equal(onCrack.byPlayerId, 0);
  assert.equal(state.players[0].hearts, 2);
  assert.equal(state.players[0].alive, true);

  ko.stun(ctx, player, 20, 1);
  assert.equal(calls.filter((c) => c.hook === 'onStun').length, 1);
  const onStun = calls.find((c) => c.hook === 'onStun');
  assert.equal(onStun.stunTicks, 20);
  assert.ok(state.players[0].stunTicks > 0);

  state.players[0].pos.y = ctx.arena.killY - 1;
  stepTick(ctx, neutral());
  assert.equal(calls.filter((c) => c.hook === 'onKo').length, 1);
  const onKo = calls.find((c) => c.hook === 'onKo');
  assert.equal(onKo.alive, false);
  assert.equal(onKo.action, 'ko');
  stepTick(ctx, neutral());
  assert.equal(calls.filter((c) => c.hook === 'onKo').length, 1, 'onKo is not repeated for a dead player');
});

test('beforeHurt returning 0 cancels hearts loss, invulnerability and player_hurt', () => {
  const { ctx, state } = makeCtx(createSlots(['human']));
  ctx.hooks.beforeHurt = () => 0;
  const player = state.players[0];
  player.pos = { x: 0, y: 0, z: 0 };
  state.bombs.push({
    id: state.nextId++, ownerId: 0, tier: 1, variant: 'standard', phase: 'resting',
    pos: { x: 0, y: BOMB.radius[0], z: 0 }, vel: { x: 0, y: 0, z: 0 }, fuseTicks: 0,
    blastRadius: BOMB.blastRadius[0], remote: false, carrierId: null, hops: 0,
  });
  const events = stepTick(ctx, neutral());
  assert.equal(events.some((e) => e.type === 'player_hurt'), false);
  assert.equal(player.hearts, 3);
  assert.equal(player.invulnTicks, 0);
  assert.equal(player.alive, true);
});

test('beforeHurt can raise the hearts lost and ko.hurt never resolves a KO itself', () => {
  const { ctx, state } = makeCtx(createSlots(['human']));
  ctx.hooks.beforeHurt = () => 2;
  const player = state.players[0];
  player.pos = { x: 0, y: 0, z: 0 };
  const lost = ko.hurt(ctx, player, { amount: 1, cause: 'blast', byId: null, blastId: null, chainId: null });
  assert.equal(lost, 2);
  assert.equal(player.hearts, 1);
  assert.equal(player.invulnTicks, PLAYER.invulnTicks);
  assert.equal(player.alive, true);
  ko.hurt(ctx, player, { amount: 1, cause: 'blast', byId: null, blastId: null, chainId: null });
  assert.equal(player.hearts, 1, 'invulnerability holds');
});

test('a bonk KO scores bonkKos and SCORE.bonkKo', () => {
  const slots = createSlots(['human', 'human']);
  slots[0].team = 0;
  slots[1].team = 1;
  const { ctx, state } = makeCtx(slots, { startHearts: 1 });
  state.players[0].pos = { x: 0, y: 0, z: 0 };
  state.players[1].pos = { x: 10, y: 0, z: 10 };
  ko.hurt(ctx, state.players[0], {
    amount: 1, cause: 'bonk', byId: 1, blastId: null, chainId: null,
  });
  assert.equal(state.players[0].hearts, 0);
  assert.equal(state.players[0].alive, true, 'hurt never resolves a KO');
  const events = stepTick(ctx, neutral());
  const koEvent = events.find((e) => e.type === 'player_ko');
  assert.ok(koEvent);
  assert.equal(koEvent.cause, 'bonk');
  assert.equal(koEvent.byId, 1);
  assert.equal(state.players[0].alive, false);
  assert.equal(state.players[1].bonkKos, 1);
  assert.equal(state.players[1].kos, 0);
  assert.equal(state.players[1].points, SCORE.bonkKo);
});
