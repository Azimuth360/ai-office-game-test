// Long real-match soak for J3 bots and the shrinking ring. Verify runs only *.test.js, so run this by hand:
//   node --import ./tools/three-loader.mjs --test tests/integration/j3-matches.soak.js
import test from 'node:test';
import assert from 'node:assert/strict';

import { MAX_SLOTS } from '../../src/contracts/constants.js';
import { validateEvent } from '../../src/contracts/events.js';
import {
  createInputFrame, createMatchRules, createSlots, validate,
} from '../../src/contracts/types.js';
import { createMatch } from '../../src/modes/index.js';
import { createSim } from '../../src/sim/index.js';
import { createBot } from '../../src/ai/index.js';
import { getArena } from '../../src/arenas/index.js';

const MAX_TICKS = 72000;
const ARENAS = ['mossgear', 'tidelock', 'cinderkettle'];
const MATCH_SEEDS = [0x51a7c0de, 0x0badf00d, 0x12345678, 0xc0ffee42];
const DUEL_COUNT = 40;
const MATCH_DEPS = { createSim, createBot, getArena };

/** Returns eight fresh idle InputFrames for match.update. */
function idleSlots() {
  return Array.from({ length: MAX_SLOTS }, () => createInputFrame());
}

/** Builds an all-bot Battle MatchConfig. */
function botConfig(arenaId, seed, slots, roundsToWin) {
  const config = {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId,
    seed,
    slots,
    roundsToWin,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ chaos: 0 }),
  };
  assert.deepEqual(validate('MatchConfig', config), []);
  return config;
}

/** Formats KO causes as a stable comma-separated list. */
function formatKoCauses(koCauses) {
  const entries = Object.entries(koCauses).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return 'none';
  return entries.map(([cause, count]) => `${cause}:${count}`).join(',');
}

/**
 * Runs one real match until it ends, validating every event and every 60th snapshot.
 *
 * @param {object} config valid MatchConfig
 * @param {string} label match description for assertion messages
 * @returns {{ticks: number, view: object, result: object, koCauses: object}} report
 */
function runMatch(config, label) {
  const match = createMatch(config, MATCH_DEPS);
  const koCauses = {};
  let ticks = 0;
  let result = null;
  while (ticks < MAX_TICKS) {
    const events = match.update(idleSlots());
    ticks += 1;
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], `${label}: invalid event ${JSON.stringify(event)}`);
      if (event.type === 'player_ko') {
        koCauses[event.cause] = (koCauses[event.cause] ?? 0) + 1;
      }
    }
    if (ticks % 60 === 0) {
      assert.deepEqual(validate('SimState', match.snapshot()), [], `${label}: invalid snapshot at tick ${ticks}`);
    }
    result = match.getResult();
    if (result) break;
  }
  assert.ok(result, `${label}: match did not end within ${MAX_TICKS} ticks`);
  assert.deepEqual(validate('MatchResult', result), [], `${label}: invalid MatchResult`);
  assert.deepEqual(validate('SimState', match.snapshot()), [], `${label}: invalid final snapshot`);
  const view = match.getView();
  assert.deepEqual(validate('MatchView', view), [], `${label}: invalid MatchView`);
  match.dispose();
  return { ticks, view, result, koCauses };
}

test('J3 soak: 12 all-bot matches and 40 seeded Hard/Easy duels', () => {
  const reports = [];
  for (const arenaId of ARENAS) {
    for (const seed of MATCH_SEEDS) {
      const config = botConfig(
        arenaId,
        seed,
        createSlots(['bot', 'bot', 'bot', 'bot'], 'normal'),
        3,
      );
      const report = runMatch(config, `match arena=${arenaId} seed=${seed}`);
      assert.ok(report.ticks <= MAX_TICKS, 'match ended within the tick bound');
      const row = {
        arena: arenaId,
        seed,
        ticks: report.ticks,
        rounds: report.view.round,
        winner: report.view.matchWinnerId,
        koCauses: report.koCauses,
      };
      reports.push(row);
      console.log(
        `[j3 soak] arena=${row.arena} seed=0x${row.seed.toString(16).padStart(8, '0')} `
        + `ticks=${row.ticks} rounds=${row.rounds} winner=${row.winner} `
        + `ko=${formatKoCauses(row.koCauses)}`,
      );
    }
  }
  assert.equal(reports.length, 12);

  let hardWins = 0;
  let easyWins = 0;
  let draws = 0;
  for (let i = 0; i < DUEL_COUNT; i += 1) {
    const arenaId = ARENAS[i % ARENAS.length];
    const seed = ((0x51a7c0de + Math.imul(i + 1, 0x9e3779b1)) >>> 0);
    const hardSeat = i % 2;
    const easySeat = 1 - hardSeat;
    const slots = createSlots(['bot', 'bot'], 'normal');
    slots[hardSeat].difficulty = 'hard';
    slots[easySeat].difficulty = 'easy';
    const config = botConfig(arenaId, seed, slots, 1);
    const report = runMatch(
      config,
      `duel arena=${arenaId} seed=${seed} hardSeat=${hardSeat}`,
    );
    const winnerId = report.view.matchWinnerId;
    if (winnerId === null) draws += 1;
    else if (winnerId === hardSeat) hardWins += 1;
    else if (winnerId === easySeat) easyWins += 1;
    else assert.fail(`duel winner ${winnerId} is neither bot seat`);
  }
  console.log(
    `[j3 soak] duels=${DUEL_COUNT} hardWins=${hardWins} easyWins=${easyWins} draws=${draws}`,
  );
  assert.equal(hardWins + easyWins + draws, DUEL_COUNT);
});
