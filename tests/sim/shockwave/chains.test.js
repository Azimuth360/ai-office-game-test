import test from 'node:test';
import assert from 'node:assert/strict';

import { BLAST, BOMB, BOMB_MINI, BOMB_PHYSICS, CHAIN, SCORE } from '../../../src/contracts/constants.js';
import { shockwaveRadiusFor } from '../../../src/contracts/battle-rules.js';
import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { addBomb, flatArena, neutral, placePlayer, waveSim } from './helpers.js';

const SIZES = [
  { name: 'Mini', variant: 'mini', tier: 1, blastRadius: BOMB_MINI.blastRadius, meshRadius: BOMB_MINI.radius },
  { name: 'T1', variant: 'standard', tier: 1, blastRadius: BOMB.blastRadius[0], meshRadius: BOMB.radius[0] },
  { name: 'T2', variant: 'standard', tier: 2, blastRadius: BOMB.blastRadius[1], meshRadius: BOMB.radius[1] },
  { name: 'T3', variant: 'standard', tier: 3, blastRadius: BOMB.blastRadius[2], meshRadius: BOMB.radius[2] },
];

test('per size, a bomb at 0.8 radius chains five ticks later and one at 1.2 launches on its own fuse', () => {
  for (const size of SIZES) {
    for (const zone of ['chain', 'launch']) {
      const sim = waveSim({ players: 1, arena: flatArena() });
      const state = sim.getState();
      placePlayer(state.players[0], -45, 0, -45);
      const distance = (zone === 'chain' ? 0.8 : 1.2) * size.blastRadius;
      const source = addBomb(state, {
        ownerId: 0, tier: size.tier, variant: size.variant, fuseTicks: 0,
        pos: { x: 0, y: size.meshRadius, z: 0 },
      });
      const ownFuse = size.variant === 'mini' ? BOMB_MINI.fuseTicks : BOMB.fuseTicks;
      const target = addBomb(state, {
        ownerId: 0, tier: size.tier, variant: size.variant, fuseTicks: ownFuse,
        pos: { x: distance, y: size.meshRadius, z: 0 },
      });
      const blasts = {};
      const launches = [];
      let sourceTick = null;
      let targetTick = null;
      for (let tick = 1; tick <= ownFuse + 10 && targetTick === null; tick++) {
        const events = sim.step(neutral());
        for (const event of events) {
          assert.deepEqual(validateEvent(event), []);
          if (event.type === 'blast') {
            if (event.bombId === source.id) {
              sourceTick = tick;
              blasts.source = event;
            }
            if (event.bombId === target.id) {
              targetTick = tick;
              blasts.target = event;
            }
          }
          if (event.type === 'bomb_launched' && event.bombId === target.id) launches.push({ tick, event });
        }
      }
      assert.ok(sourceTick !== null, `${size.name}/${zone}: source should blast`);
      assert.equal(sourceTick, 1, `${size.name}/${zone}: source fuse is zero`);
      assert.ok(targetTick !== null, `${size.name}/${zone}: target should blast`);
      assert.equal(blasts.source.chainIndex, 1);
      assert.equal(blasts.source.multiplier, CHAIN.multiplier[1]);
      if (zone === 'chain') {
        assert.equal(targetTick, sourceTick + CHAIN.staggerTicks, `${size.name}: chain stagger`);
        assert.equal(launches.length, 0, `${size.name}: a chained bomb is not launched`);
        assert.equal(blasts.target.chainId, blasts.source.chainId);
        assert.equal(blasts.target.chainIndex, 2);
        assert.equal(blasts.target.multiplier, CHAIN.multiplier[2]);
      } else {
        assert.equal(targetTick, ownFuse, `${size.name}: launch never changes the fuse`);
        assert.ok(targetTick > sourceTick + CHAIN.staggerTicks);
        assert.equal(launches.length, 1);
        assert.equal(launches[0].tick, 1);
        assert.equal(launches[0].event.byId, 0);
        assert.notEqual(blasts.target.chainId, blasts.source.chainId);
        assert.equal(blasts.target.chainIndex, 1);
        assert.equal(blasts.target.multiplier, CHAIN.multiplier[1]);
      }
    }
  }
});

test('five bombs give exact counts, multipliers, radii, payout, bestChain and Overcharge', () => {
  const sim = waveSim({ players: 1, arena: flatArena() });
  const state = sim.getState();
  placePlayer(state.players[0], -45, 0, -45);
  const baseRadius = BOMB.blastRadius[0];
  const spacing = baseRadius * 0.8;
  const bombs = [];
  for (let i = 0; i < 5; i++) {
    bombs.push(addBomb(state, {
      ownerId: 0, tier: 1, variant: 'standard', fuseTicks: i === 0 ? 0 : 10000,
      pos: { x: -10 + i * spacing, y: BOMB.radius[0], z: 20 },
    }));
  }
  const ids = new Set(bombs.map((bomb) => bomb.id));
  const blasts = [];
  const overcharged = [];
  const ended = [];
  for (let tick = 1; tick <= 120; tick++) {
    const events = sim.step(neutral());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'blast' && event.bombId !== null && ids.has(event.bombId)) blasts.push({ tick, event });
      if (event.type === 'overcharged') overcharged.push({ tick, event });
      if (event.type === 'chain_ended') ended.push({ tick, event });
    }
    if (tick === 21) {
      assert.equal(blasts.length, 5);
      const chain = state.chains.find((c) => c.id === blasts[0].event.chainId);
      assert.ok(chain, 'the chain is live right after its fifth blast');
      assert.equal(chain.count, 5);
      assert.equal(chain.multiplier, CHAIN.multiplier[5]);
      assert.equal(chain.ticksLeft, CHAIN.windowTicks);
      assert.equal(chain.ownerId, 0);
      assert.equal(state.players[0].bestChain, 5);
      assert.equal(state.players[0].overchargeTicks, CHAIN.overchargeTicks);
    }
    if ((tick % 30) === 0) assert.deepEqual(validate('SimState', state), []);
  }

  assert.equal(blasts.length, 5);
  for (let i = 0; i < 5; i++) {
    const count = i + 1;
    const scale = Math.min(1 + CHAIN.radiusPerLink * (count - 1), CHAIN.maxRadiusScale);
    const radius = Math.min(baseRadius * scale, BOMB_PHYSICS.maxBlastRadius);
    assert.equal(blasts[i].tick, 1 + i * CHAIN.staggerTicks);
    assert.equal(blasts[i].event.chainIndex, count);
    assert.equal(blasts[i].event.multiplier, CHAIN.multiplier[Math.min(count, 6)]);
    assert.ok(Math.abs(blasts[i].event.radius - radius) < 1e-12);
    assert.ok(Math.abs(blasts[i].event.shockwaveRadius - shockwaveRadiusFor('standard', 1, radius)) < 1e-12);
    assert.equal(blasts[i].event.chainId, blasts[0].event.chainId);
  }
  assert.equal(overcharged.length, 1);
  assert.equal(overcharged[0].tick, 21);
  assert.deepEqual(overcharged[0].event, { type: 'overcharged', tick: 21, playerId: 0, ticks: CHAIN.overchargeTicks });

  const payout = SCORE.chainLink * 5 * CHAIN.multiplier[5];
  assert.equal(ended.length, 1);
  assert.equal(ended[0].tick, 21 + CHAIN.windowTicks);
  assert.equal(ended[0].event.chainId, blasts[0].event.chainId);
  assert.equal(ended[0].event.ownerId, 0);
  assert.equal(ended[0].event.count, 5);
  assert.equal(ended[0].event.multiplier, CHAIN.multiplier[5]);
  assert.equal(ended[0].event.points, payout);
  assert.equal(state.players[0].points, payout);
  assert.equal(state.players[0].bestChain, 5);
  assert.deepEqual(state.chains, []);
  assert.deepEqual(validate('SimState', state), []);
});

test('forty bombs due together all explode and never exceed 32 active blasts', () => {
  const sim = waveSim({ players: 1, arena: flatArena() });
  const state = sim.getState();
  placePlayer(state.players[0], -45, 0, -45);
  const ids = new Set();
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 8; col++) {
      const bomb = addBomb(state, {
        ownerId: 0, tier: 1, variant: 'standard', fuseTicks: 0,
        pos: { x: -28 + col * 8, y: BOMB.radius[0], z: -16 + row * 8 },
      });
      ids.add(bomb.id);
    }
  }
  assert.equal(ids.size, 40);
  const exploded = new Set();
  let peak = 0;
  let tick = 0;
  while (tick < 140 && (exploded.size < 40 || state.blasts.length > 0 || state.chains.length > 0)) {
    tick += 1;
    const events = sim.step(neutral());
    peak = Math.max(peak, state.blasts.length);
    assert.ok(state.blasts.length <= BLAST.maxActive, `tick ${tick}: ${state.blasts.length} active blasts`);
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'blast' && event.bombId !== null && ids.has(event.bombId)) exploded.add(event.bombId);
    }
    if ((tick % 30) === 0) assert.deepEqual(validate('SimState', state), []);
  }
  assert.equal(exploded.size, 40, 'every due bomb eventually explodes');
  assert.equal(peak, BLAST.maxActive, 'the cap is reached but never exceeded');
  assert.equal(state.bombs.length, 0);
  assert.deepEqual(state.blasts, []);
  assert.deepEqual(state.chains, []);
  assert.deepEqual(validate('SimState', state), []);
});

test('an ownerless chain is adopted by the first bomb with a credit and pays that owner', () => {
  const sim = waveSim({ players: 1, arena: flatArena() });
  const state = sim.getState();
  placePlayer(state.players[0], -45, 0, -45);
  const baseRadius = BOMB.blastRadius[0];
  addBomb(state, {
    ownerId: null, tier: 1, variant: 'standard', fuseTicks: 0,
    pos: { x: 0, y: BOMB.radius[0], z: 0 },
  });
  addBomb(state, {
    ownerId: 0, tier: 1, variant: 'standard', fuseTicks: 10000,
    pos: { x: baseRadius * 0.8, y: BOMB.radius[0], z: 0 },
  });
  let ended = null;
  for (let tick = 1; tick <= 80; tick++) {
    const events = sim.step(neutral());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'chain_ended') ended = { tick, event };
    }
  }
  const payout = SCORE.chainLink * 2 * CHAIN.multiplier[2];
  assert.ok(ended);
  assert.equal(ended.event.ownerId, 0);
  assert.equal(ended.event.count, 2);
  assert.equal(ended.event.points, payout);
  assert.equal(state.players[0].points, payout);
  assert.equal(state.players[0].bestChain, 2);
  assert.deepEqual(state.chains, []);
  assert.deepEqual(validate('SimState', state), []);
});
