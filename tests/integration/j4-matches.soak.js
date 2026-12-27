// Long real-match soak for J4: four arenas, replays, destruction and post-match reachability.
// Verify runs only *.test.js, so run this by hand:
//   node --import ./tools/three-loader.mjs --test tests/integration/j4-matches.soak.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import { MAX_SLOTS } from '../../src/contracts/constants.js';
import { validateEvent } from '../../src/contracts/events.js';
import {
  createInputFrame, createMatchRules, createSlots, hashState, validate,
} from '../../src/contracts/types.js';
import { createMatch } from '../../src/modes/index.js';
import { createSim } from '../../src/sim/index.js';
import { createBot } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { createRecorder, playReplay } from '../../src/app/replay.js';
import { buildWalkMap, spawnProblems } from '../arenas/helpers/reach.js';

const MAX_TICKS = 72000;
const ARENAS = ['mossgear', 'tidelock', 'cinderkettle', 'nullspire'];
const MATCH_SEEDS = [0x51a7c0de, 0x0badf00d, 0x12345678, 0xc0ffee42];
const MATCH_DEPS = { createSim, createBot, getArena };

/** Returns eight fresh idle InputFrames for match.update. */
function idleSlots() {
  return Array.from({ length: MAX_SLOTS }, () => createInputFrame());
}

/** Builds an all-bot Battle MatchConfig. */
function botConfig(arenaId, seed, startTier, roundsToWin) {
  const config = {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId,
    seed,
    slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'normal'),
    roundsToWin,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ chaos: 0, startTier }),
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
 * Runs one real all-bot match, validates it, replays it and checks reachability after all
 * destructible solids are removed.
 *
 * @param {object} config valid MatchConfig
 * @param {string} label match description for assertion messages
 * @returns {object} per-match report
 */
function runMatch(config, label) {
  const match = createMatch(config, MATCH_DEPS);
  const recorder = createRecorder(config);
  const idle = idleSlots();
  const koCauses = {};
  let propEvents = 0;
  let ticks = 0;
  let result = null;
  let longestUpdateMs = 0;

  while (ticks < MAX_TICKS) {
    recorder.record(idle);
    const started = performance.now();
    const events = match.update(idle);
    const elapsed = performance.now() - started;
    if (elapsed > longestUpdateMs) longestUpdateMs = elapsed;
    ticks += 1;
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], `${label}: invalid event ${JSON.stringify(event)}`);
      if (event.type === 'player_ko') {
        koCauses[event.cause] = (koCauses[event.cause] ?? 0) + 1;
      } else if (event.type === 'prop_detonated') {
        propEvents += 1;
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
  assert.deepEqual(validate('MatchView', match.getView()), [], `${label}: invalid MatchView`);

  const finalState = match.getState();
  const solidsGone = finalState.solids.filter((solid) => solid.status === 'gone').length;
  const propsSetOff = finalState.props.filter((prop) => prop.status === 'spent').length;
  const replay = recorder.finish(match);
  assert.equal(replay.ticks, ticks, `${label}: replay records every tick`);
  assert.equal(replay.hash, hashState(finalState), `${label}: replay hash matches live state`);
  const parsed = JSON.parse(JSON.stringify(replay));
  const playback = playReplay(parsed, MATCH_DEPS);
  assert.equal(playback.ticks, ticks, `${label}: replayed tick count`);
  assert.equal(playback.hash, replay.hash, `${label}: replay produces the same hash`);

  // Every destructible solid is gone; all spawns must still be clear and reach each other.
  const arena = match.getArena();
  const removed = arena.solids.filter((solid) => solid.destructible).map((solid) => solid.id);
  const map = buildWalkMap(arena, { removed });
  const problems = spawnProblems(map);
  assert.deepEqual(problems, [], `${label}: spawn reachability after removal: ${problems.join('; ')}`);

  match.dispose();
  return { ticks, solidsGone, propsSetOff, propEvents, koCauses, longestUpdateMs };
}

test('J4 soak: 16 all-bot matches on four arenas with replays and reachability', () => {
  assert.deepEqual(listArenas(), ARENAS);
  const reports = [];
  for (let arenaIndex = 0; arenaIndex < ARENAS.length; arenaIndex += 1) {
    const arenaId = ARENAS[arenaIndex];
    for (let seedIndex = 0; seedIndex < MATCH_SEEDS.length; seedIndex += 1) {
      const seed = MATCH_SEEDS[seedIndex];
      const startTier = seedIndex < MATCH_SEEDS.length / 2 ? 3 : 1;
      const config = botConfig(arenaId, seed, startTier, 2);
      const label = `match arena=${arenaId} seed=${seed} tier=${startTier}`;
      const report = runMatch(config, label);
      assert.ok(report.ticks <= MAX_TICKS, `${label}: ended within the tick bound`);
      const row = { arena: arenaId, seed, startTier, ...report };
      reports.push(row);
      console.log(
        `[j4 soak] arena=${row.arena} seed=0x${row.seed.toString(16).padStart(8, '0')} `
        + `tier=${row.startTier} ticks=${row.ticks} solidsGone=${row.solidsGone} `
        + `propsSetOff=${row.propsSetOff} ko=${formatKoCauses(row.koCauses)} `
        + `longestUpdateMs=${row.longestUpdateMs.toFixed(3)}`,
      );
    }
  }
  assert.equal(reports.length, 16);
  assert.equal(reports.filter((row) => row.arena === 'mossgear').length, 4);
  assert.equal(reports.filter((row) => row.arena === 'tidelock').length, 4);
  assert.equal(reports.filter((row) => row.arena === 'cinderkettle').length, 4);
  assert.equal(reports.filter((row) => row.arena === 'nullspire').length, 4);
  assert.equal(reports.filter((row) => row.startTier === 3).length, 8);
});
