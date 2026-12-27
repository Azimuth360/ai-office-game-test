#!/usr/bin/env node
// CARD Q1 match-report: 200 real four-player bot matches, reported as Markdown or JSON.
//
//   node --import ./tools/three-loader.mjs tests/soak/match-report.mjs [options]
//
// The plan, statistics and sharding live in report-lib.mjs as pure functions. This file
// runs real matches (optionally on worker threads), prints progress and wall time to
// stderr, and writes no files. stdout is a function of the code and seeds only.
import { readFileSync, realpathSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createBot } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { ENUMS, MAX_SLOTS } from '../../src/contracts/constants.js';
import {
  createInputFrame, createMatchRules, createSlots, hashState,
} from '../../src/contracts/types.js';
import { createMatch } from '../../src/modes/index.js';
import { createSim } from '../../src/sim/index.js';
import {
  DEFAULT_MATCHES, MAX_UPDATES, buildReport, computePlaces, createShardPayload,
  formatReport, mergeShardPayloads, planMatches, reportJson, shardJson, shardPlan,
} from './report-lib.mjs';

const MAX_JOBS = 4;
const DEFAULT_DIFFICULTY = 'normal';
const MATCH_DEPS = { createSim, createBot, getArena };

export const HELP = `Usage: node --import ./tools/three-loader.mjs tests/soak/match-report.mjs [options]

Plays four-player free-for-all bot matches and reports balance numbers.

  --matches N        total matches (default ${DEFAULT_MATCHES})
  --difficulty D     easy, normal or hard (default ${DEFAULT_DIFFICULTY})
  --jobs N           worker threads (default: half the CPU threads, at most ${MAX_JOBS})
  --shard i/n        run shard i of n matches and print its JSON part
  --merge a.json b.json   merge shard JSON parts into the full report JSON
  --classic          set rules.classicStats (equal stats, no perks)
  --json             print only the JSON report on stdout
  --help, -h         show this text

A wrong argument prints this usage and exits with 2.`;

/**
 * Default worker count: half of the CPU threads, at least 1 and at most 4.
 * @returns {number} Worker thread count.
 */
export function defaultJobs() {
  const half = Math.floor(availableParallelism() / 2);
  return Math.max(1, Math.min(MAX_JOBS, half));
}

/**
 * Parses the command line. Throws on any wrong or missing argument.
 * @param {string[]} argv Arguments after the script path.
 * @returns {object} Normalized options.
 */
export function parseReportArgs(argv) {
  const options = {
    matches: DEFAULT_MATCHES,
    difficulty: DEFAULT_DIFFICULTY,
    jobs: defaultJobs(),
    shard: null,
    merge: null,
    classic: false,
    json: false,
    help: false,
  };
  const whole = (name, value) => {
    if (value === undefined || !/^[1-9]\d*$/.test(value)) {
      throw new Error(`${name} needs a whole number above 0, got "${value ?? ''}"`);
    }
    return Number(value);
  };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    if (name === '--help' || name === '-h') { options.help = true; continue; }
    if (name === '--classic') { options.classic = true; continue; }
    if (name === '--json') { options.json = true; continue; }
    if (name === '--matches' || name === '--difficulty' || name === '--jobs' || name === '--shard') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`);
      if (name === '--matches') options.matches = whole(name, value);
      else if (name === '--jobs') options.jobs = whole(name, value);
      else if (name === '--difficulty') {
        if (!ENUMS.Difficulty.includes(value)) {
          throw new Error(`--difficulty must be one of ${ENUMS.Difficulty.join(', ')}, got "${value}"`);
        }
        options.difficulty = value;
      } else {
        const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value);
        if (!match) throw new Error(`--shard needs i/n, got "${value}"`);
        const index = Number(match[1]);
        const count = Number(match[2]);
        if (index > count) throw new Error(`--shard index must not exceed count, got "${value}"`);
        options.shard = { index, count };
      }
      continue;
    }
    if (name === '--merge') {
      const files = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        files.push(argv[++i]);
      }
      if (files.length < 2) throw new Error('--merge needs at least two shard JSON files');
      options.merge = files;
      continue;
    }
    throw new Error(`unknown option "${name}"`);
  }
  if (!options.help && options.shard && options.merge) {
    throw new Error('--shard and --merge cannot be used together');
  }
  if (!options.help && options.merge && options.json === false) {
    // Merging always emits the report JSON, so it matches a single --json run byte for byte.
    options.json = true;
  }
  return options;
}

/**
 * Builds a fresh all-bot Battle MatchConfig for one plan job.
 * @param {object} job A plan entry with matchNumber, arenaId, seed and seats.
 * @param {string} difficulty Bot difficulty.
 * @param {boolean} classicStats Whether rules.classicStats is on.
 * @returns {object} A valid MatchConfig.
 */
function configForJob(job, difficulty, classicStats, roundTicks) {
  const slots = createSlots(['bot', 'bot', 'bot', 'bot'], difficulty);
  for (let seat = 0; seat < 4; seat++) {
    slots[seat].charId = job.seats[seat];
  }
  const rules = roundTicks === undefined || roundTicks === null
    ? createMatchRules({ chaos: 0, classicStats })
    : createMatchRules({ chaos: 0, classicStats, roundTicks });
  return {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: job.arenaId,
    seed: job.seed,
    slots,
    roundsToWin: 1,
    campaignId: null,
    stage: 0,
    rules,
  };
}

/**
 * Plays one real match and returns its counting record. It only observes the match;
 * it does not change its inputs, rules or state, so the final state hash is the same
 * as playing the same match without counting.
 *
 * @param {object} job A plan entry.
 * @param {object} [options] Options: difficulty, classicStats, maxUpdates, roundTicks.
 * @returns {object} The match record used by buildReport.
 */
export function playMatch(job, options = {}) {
  const difficulty = options.difficulty ?? DEFAULT_DIFFICULTY;
  const classicStats = Boolean(options.classicStats);
  const maxUpdates = options.maxUpdates ?? MAX_UPDATES;
  const roundTicks = options.roundTicks;
  const match = createMatch(configForJob(job, difficulty, classicStats, roundTicks), MATCH_DEPS);
  const idle = Array.from({ length: MAX_SLOTS }, () => createInputFrame());
  const koCauses = {};
  const koed = [0, 0, 0, 0];
  const selfKos = [0, 0, 0, 0];
  const selfHurt = [false, false, false, false];
  let koCount = 0;
  let blasts = 0;
  let reachedRing = false;
  let currentKos = [];
  let result = null;
  let updates = 0;

  while (updates < maxUpdates) {
    const events = match.update(idle);
    updates += 1;
    for (const event of events) {
      if (event.type === 'match_phase' && event.phase === 'intro' && event.round > 1) {
        currentKos = [];
        selfHurt.fill(false);
      }
      if (event.type === 'ring_changed' && event.phase !== 'idle') reachedRing = true;
      if (event.type === 'match_phase' && event.phase === 'suddenDeath') reachedRing = true;
      if (event.type === 'blast') blasts += 1;
      if (event.type === 'player_hurt') {
        const seat = event.playerId;
        if (seat >= 0 && seat < 4) {
          selfHurt[seat] = event.byId === seat;
        }
      }
      if (event.type === 'player_ko') {
        koCount += 1;
        const cause = event.cause;
        koCauses[cause] = (koCauses[cause] ?? 0) + 1;
        const seat = event.playerId;
        if (seat >= 0 && seat < 4) {
          koed[seat] += 1;
          if (event.byId === seat || (event.byId === null && selfHurt[seat])) selfKos[seat] += 1;
          currentKos.push({ seat, tick: event.tick });
          selfHurt[seat] = false;
        }
      }
    }
    result = match.getResult();
    if (result !== null) break;
  }

  const finalHash = hashState(match.snapshot());
  const state = match.getState();
  const view = match.getView();
  const resultPlayers = new Map();
  if (result !== null) {
    for (const player of result.players ?? []) resultPlayers.set(player.playerId, player);
  }
  const winnerSeat = result !== null && view.matchWinnerId !== null ? view.matchWinnerId : null;
  const outcome = result === null ? 'timeout' : (winnerSeat === null ? 'draw' : 'win');
  const winnerCharId = winnerSeat !== null ? (job.seats[winnerSeat] ?? null) : null;
  const places = computePlaces(4, currentKos);
  const players = [];
  for (let seat = 0; seat < 4; seat++) {
    const source = resultPlayers.get(seat) ?? state.players?.[seat] ?? {};
    players.push({
      seat,
      charId: source.charId ?? job.seats[seat],
      place: places[seat],
      koed: koed[seat],
      kos: Number(source.kos) || 0,
      ringOuts: Number(source.ringOuts) || 0,
      bonkKos: Number(source.bonkKos) || 0,
      selfKos: selfKos[seat],
      hearts: Number(source.hearts) || 0,
      bestChain: Number(source.bestChain) || 0,
    });
  }
  const ticks = result !== null ? result.ticks : updates;
  match.dispose();
  return {
    matchNumber: job.matchNumber,
    arenaId: job.arenaId,
    seed: job.seed,
    difficulty,
    classicStats,
    seats: job.seats.slice(),
    outcome,
    winnerSeat,
    winnerCharId,
    ticks,
    updates,
    reachedRing,
    blasts,
    koCauses,
    koCount,
    finalHash,
    players,
  };
}

/**
 * Plays jobs in worker threads. Records come back in job order, so thread count changes
 * nothing. The last argument, when given, receives (completed, total) progress updates.
 * @param {object[]} jobs Plan jobs.
 * @param {number} threads Worker thread count.
 * @param {object} [options] Options passed to playMatch.
 * @param {Function} [onProgress] Progress callback.
 * @returns {Promise<object[]>} Match records in job order.
 */
export function playAll(jobs, threads, options = {}, onProgress = null) {
  if (jobs.length === 0) return Promise.resolve([]);
  const records = new Array(jobs.length);
  let next = 0;
  let completed = 0;
  const workerCount = Math.max(1, Math.min(Math.floor(threads), jobs.length));
  const runWorker = () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { matchReportWorker: true } });
    const feed = () => {
      if (next >= jobs.length) { worker.terminate().then(() => resolve(), reject); return; }
      const index = next++;
      worker.postMessage({ index, job: jobs[index], options });
    };
    worker.on('error', reject);
    worker.on('message', ({ index, record }) => {
      records[index] = record;
      completed += 1;
      if (onProgress) onProgress(completed, jobs.length);
      feed();
    });
    feed();
  });
  return Promise.all(Array.from({ length: workerCount }, runWorker)).then(() => records);
}

/**
 * Builds the metadata shared by a full run and all of its shards.
 * @param {object} options Parsed CLI options.
 * @returns {object} Report metadata.
 */
function buildMeta(options) {
  return {
    matches: options.matches,
    difficulty: options.difficulty,
    classicStats: options.classic,
    arenas: [...listArenas()],
    characters: [...ENUMS.CharId],
    maxUpdates: MAX_UPDATES,
  };
}

/**
 * Runs the program and returns its exit code.
 * @returns {Promise<number>} 0 on success, 2 on a wrong argument or failure.
 */
async function main() {
  const started = performance.now();
  let options;
  try {
    options = parseReportArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`match-report: ${error.message}\n\n${HELP}`);
    return 2;
  }
  if (options.help) {
    console.log(HELP);
    return 0;
  }

  if (options.merge !== null) {
    try {
      const payloads = options.merge.map((file) => JSON.parse(readFileSync(file, 'utf8')));
      const merged = mergeShardPayloads(payloads);
      const report = buildReport(merged.records, merged.meta);
      process.stdout.write(reportJson(report));
      console.error(`[match-report] merged ${merged.records.length} matches in `
        + `${((performance.now() - started) / 1000).toFixed(1)} s`);
      return 0;
    } catch (error) {
      console.error(`match-report: ${error.message}`);
      return 2;
    }
  }

  try {
    const meta = buildMeta(options);
    const plan = planMatches({
      matches: options.matches,
      arenas: meta.arenas,
      characters: meta.characters,
    });
    const jobs = options.shard
      ? shardPlan(plan, options.shard.index, options.shard.count)
      : plan;
    const playOptions = {
      difficulty: options.difficulty,
      classicStats: options.classic,
      maxUpdates: MAX_UPDATES,
    };
    console.error(`[match-report] playing ${jobs.length} matches on `
      + `${Math.min(options.jobs, Math.max(1, jobs.length))} threads`);
    const onProgress = (completed, total) => {
      if (completed === total || completed % 10 === 0) {
        console.error(`[match-report] ${completed}/${total} matches`);
      }
    };
    const records = await playAll(jobs, options.jobs, playOptions, onProgress);
    records.sort((a, b) => a.matchNumber - b.matchNumber);
    if (options.shard) {
      const payload = createShardPayload(records, meta, options.shard.index, options.shard.count);
      process.stdout.write(shardJson(payload));
    } else {
      const report = buildReport(records, meta);
      if (options.json) process.stdout.write(reportJson(report));
      else process.stdout.write(`${formatReport(report)}\n`);
    }
    console.error(`[match-report] wall time ${((performance.now() - started) / 1000).toFixed(1)} s`);
    return 0;
  } catch (error) {
    console.error(`match-report: ${error.message}`);
    return 2;
  }
}

if (!isMainThread && workerData?.matchReportWorker === true) {
  parentPort.on('message', ({ index, job, options }) => {
    parentPort.postMessage({ index, record: playMatch(job, options) });
  });
} else if (isMainThread && process.argv[1]
  && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; }, (error) => {
    console.error(`match-report: ${error.message}`);
    process.exitCode = 2;
  });
}
