import test from 'node:test';
import assert from 'node:assert/strict';

import { createBot } from '../../../src/ai/index.js';
import { getArena } from '../../../src/arenas/index.js';
import {
  createLobbyState, createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { createMatch } from '../../../src/modes/index.js';
import { reduceLobby, toMatchConfig } from '../../../src/modes/lobby.js';
import { createSim } from '../../../src/sim/index.js';

/**
 * Builds a lobby with a seat override.
 * @param {object[]} seats full seat list
 * @returns {object} LobbyState
 */
function withSeats(seats) {
  return createLobbyState({ seats });
}

/**
 * Clones the default four seats and applies per-index patches.
 * @param {(seat: object, index: number) => object} patch seat mapper
 * @returns {object} LobbyState
 */
function patchedLobby(patch) {
  const base = createLobbyState();
  return withSeats(base.seats.map((seat, index) => patch(seat, index)));
}

test('setPalette takes whole numbers 0 to 4 and refuses everything else', () => {
  const joined = reduceLobby(createLobbyState(), {
    type: 'join', value: 'dev-a', seat: null,
  });
  for (let palette = 0; palette <= 4; palette++) {
    const next = reduceLobby(joined, { type: 'setPalette', seat: 0, value: palette });
    assert.notStrictEqual(next, joined, `palette ${palette} is accepted`);
    assert.equal(next.seats[0].palette, palette);
    assert.deepEqual(validate('LobbyState', next), []);
  }
  for (const value of [5, -1, 1.5, NaN, null, '4']) {
    assert.strictEqual(reduceLobby(joined, { type: 'setPalette', seat: 0, value }), joined,
      `palette ${String(value)} is refused`);
  }
  assert.strictEqual(reduceLobby(joined, { type: 'setPalette', seat: 1, value: 4 }), joined);
});

test('resolvePalette keeps a free reward palette, and a duplicate palette 4 falls back to 0', () => {
  const free = patchedLobby((seat, index) => {
    if (index === 0) {
      return { ...seat, kind: 'human', deviceId: 'dev-a', charId: 'tuggs', palette: 0, team: 0 };
    }
    if (index === 1) {
      return { ...seat, kind: 'human', deviceId: 'dev-b', charId: 'pipla', palette: 4, team: 1 };
    }
    return seat;
  });
  assert.deepEqual(validate('LobbyState', free), []);
  const kept = reduceLobby(free, { type: 'setChar', seat: 1, value: 'tuggs' });
  assert.equal(kept.seats[1].charId, 'tuggs');
  assert.equal(kept.seats[1].palette, 4, 'a free palette 4 is kept');

  const joining = patchedLobby((seat, index) => {
    if (index === 0) {
      return { ...seat, kind: 'human', deviceId: 'dev-a', charId: 'tuggs', palette: 4, team: 0 };
    }
    if (index === 1) return { ...seat, kind: 'off', deviceId: null, charId: 'tuggs', palette: 4 };
    return seat;
  });
  assert.deepEqual(validate('LobbyState', joining), []);
  const joined = reduceLobby(joining, { type: 'join', value: 'dev-b', seat: null });
  assert.notStrictEqual(joined, joining);
  assert.equal(joined.seats[1].kind, 'human');
  assert.equal(joined.seats[1].charId, 'tuggs');
  assert.equal(joined.seats[1].palette, 0, 'the later join gets palette 0');

  const changing = patchedLobby((seat, index) => {
    if (index === 0) {
      return { ...seat, kind: 'human', deviceId: 'dev-a', charId: 'tuggs', palette: 4, team: 0 };
    }
    if (index === 1) {
      return { ...seat, kind: 'human', deviceId: 'dev-b', charId: 'pipla', palette: 4, team: 1 };
    }
    return seat;
  });
  assert.deepEqual(validate('LobbyState', changing), []);
  const changed = reduceLobby(changing, { type: 'setChar', seat: 1, value: 'tuggs' });
  assert.notStrictEqual(changed, changing);
  assert.equal(changed.seats[1].charId, 'tuggs');
  assert.equal(changed.seats[1].palette, 0, 'the later character change gets palette 0');
});

test('a real reduceLobby takes palette 4 and toMatchConfig passes it into the slot', () => {
  const joined = reduceLobby(createLobbyState(), {
    type: 'join', value: 'dev-a', seat: null,
  });
  const recoloured = reduceLobby(joined, { type: 'setPalette', seat: 0, value: 4 });
  assert.notStrictEqual(recoloured, joined);
  assert.equal(recoloured.seats[0].palette, 4);
  assert.deepEqual(validate('LobbyState', recoloured), []);
  const config = toMatchConfig(recoloured, 0x51a7c0de);
  assert.deepEqual(validate('MatchConfig', config), []);
  assert.equal(config.slots[0].kind, 'human');
  assert.equal(config.slots[0].palette, 4);
});

/**
 * Builds a real four-bot battle config with the given seat palettes.
 * @param {number[]} palettes palette for seats 0-3
 * @param {number} seed match seed
 * @returns {object} MatchConfig
 */
function fourBotConfig(palettes, seed) {
  const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'normal');
  for (let seat = 0; seat < 4; seat++) slots[seat].palette = palettes[seat];
  return {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    seed,
    slots,
    roundsToWin: 3,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({
      startHearts: 3, chaos: 0, mutators: [], roundTicks: 36000, suddenDeath: false,
    }),
  };
}

/**
 * Runs one real match until the sim reaches 600 ticks and returns its end state.
 * @param {object} config valid MatchConfig
 * @returns {object} SimState at tick 600
 */
function runMatch(config) {
  assert.deepEqual(validate('MatchConfig', config), []);
  const match = createMatch(config, { createSim, createBot, getArena });
  try {
    for (let frame = 0; frame < 1200 && match.getState().tick < 600; frame++) {
      match.update([null, null, null, null]);
    }
    const state = match.getState();
    assert.equal(match.phase, 'playing', 'the round is still running');
    assert.equal(state.tick, 600);
    return {
      palettes: state.players.slice(0, 4).map((player) => player.palette),
      positions: state.players.map((player) => ({
        x: player.pos.x, y: player.pos.y, z: player.pos.z,
      })),
      hearts: state.players.map((player) => player.hearts),
      bombs: structuredClone(state.bombs),
    };
  } finally {
    match.dispose();
  }
}

test('600 ticks of a real match have equal positions, hearts and bombs for reward and starter palettes', () => {
  const seed = 0x51a7c0de;
  const reward = runMatch(fourBotConfig([2, 3, 4, 1], seed));
  const starter = runMatch(fourBotConfig([0, 0, 0, 0], seed));
  assert.deepEqual(reward.palettes, [2, 3, 4, 1]);
  assert.deepEqual(starter.palettes, [0, 0, 0, 0]);
  assert.deepEqual(reward.positions, starter.positions);
  assert.deepEqual(reward.hearts, starter.hearts);
  assert.deepEqual(reward.bombs, starter.bombs);
});
