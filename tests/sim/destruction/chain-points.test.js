// OPUS PACK (S5). Protected. chain_ended says what was really paid.
import test from 'node:test';
import assert from 'node:assert/strict';

import { CHAIN, SCORE } from '../../../src/contracts/constants.js';
import { addBomb, flatArena, neutral, placePlayer, waveSim } from '../shockwave/helpers.js';

/** Sets off a row of Tier 1 bombs as one chain. @returns {{points: number, event: object}} */
function playChain(owners) {
  const sim = waveSim({ players: 1, arena: flatArena() });
  const state = sim.getState();
  placePlayer(state.players[0], -45, 0, -45);
  owners.forEach((ownerId, i) => {
    addBomb(state, { ownerId, fuseTicks: i === 0 ? 0 : 10000, pos: { x: i * 1.5, y: 0.32, z: 0 } });
  });
  const ended = [];
  for (let i = 0; i < 100; i++) ended.push(...sim.step(neutral()).filter((e) => e.type === 'chain_ended'));
  assert.equal(ended.length, 1);
  assert.equal(ended[0].count, owners.length);
  return { points: state.players[0].points, event: ended[0] };
}

test('chain_ended.points is what the owner was paid', () => {
  const cases = [
    [[0], 0], [[null], 0], [[null, null, null], 0],
    [[0, 0], SCORE.chainLink * 2 * CHAIN.multiplier[2]],
    [[null, 0, null], SCORE.chainLink * 3 * CHAIN.multiplier[3]],
  ];
  for (const [owners, paid] of cases) {
    const { points, event } = playChain(owners);
    assert.equal(event.points, paid, `${owners}`);
    assert.equal(points, paid, `${owners}`);
  }
});
