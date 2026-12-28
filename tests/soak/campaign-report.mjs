#!/usr/bin/env node
// CARD CX3A campaign-report: real campaign stages played by bot crews of 1 to 4,
// reported as Markdown tables or JSON.
//
//   node --import ./tools/three-loader.mjs tests/soak/campaign-report.mjs [options]
//
// The plan, statistics and sharding live in campaign-lib.mjs as pure functions. This file
// runs real matches (optionally on worker threads), prints progress and wall time to
// stderr, and writes no files. stdout is a function of the code and seeds only.
import { readFileSync, realpathSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena } from '../../src/arenas/index.js';
import { campaignRegistry } from '../../src/campaigns/index.js';
import { CHARACTER_REGISTRY } from '../../src/contracts/characters.js';
import { ENUMS, MAX_SLOTS } from '../../src/contracts/constants.js';
import {
  createInputFrame, createMatchRules, createSlots, hashState,
} from '../../src/contracts/types.js';
import { createCampaignRun, createMatch } from '../../src/modes/index.js';
import { starCount } from '../../src/modes/profile.js';
import { createSim } from '../../src/sim/index.js';
import {
  DEFAULT_DIFFICULTY, DEFAULT_SEEDS, MAX_JOBS, MAX_UPDATES, buildCampaignReport, buildMeta,
  campaignReportJson, createShardPayload, formatCampaignReport, hurtCategory, mergeShardPayloads,
  planCampaign, shardJson, shardPlan,
} from './campaign-lib.mjs';

/**
 * The game's own campaign run, for a crew of bots. The game gives medals only when a human
 * seat has won, so without this every clear of a bot crew would count as one star.
 * @param {object} config A MatchConfig.
 * @returns {object} The campaign run hooks.
 */
function createBotCampaignRun(config) {
  const run = createCampaignRun(config);
  return { ...run, finish: (result) => run.finish({ ...result, cleared: result.winnerTeam === 0 }) };
}

const CAMPAIGN_DEPS = {
  createSim, createBot, createBossBrain, getArena, createCampaignRun: createBotCampaignRun,
};

export const HELP = `Usage: node --import ./tools/three-loader.mjs tests/soak/campaign-report.mjs [options]

Plays every campaign stage with bot crews of 1 to 4 and reports balance numbers.

  --seeds N          seeds per stage and crew (default ${DEFAULT_SEEDS})
  --stage id,id      only these stage ids from the campaign registry (default all)
  --crew 1,2,3,4     only these crew sizes (default all four)
  --difficulty D     easy, normal or hard (default ${DEFAULT_DIFFICULTY})
  --jobs N           worker threads (default: half the CPU threads, at most ${MAX_JOBS})
  --shard i/n        run shard i of n matches and print its JSON part
  --merge a.json b.json   put all shard parts together to the full report
  --json             print only the JSON report on stdout
  --help, -h         show this text

A wrong argument, an unknown stage or a crew outside 1 to 4 prints this usage and exits with 2.`;

/**
 * The stage ids of the campaign registry in menu order.
 * @returns {string[]} Stage ids.
 */
function registryStageIds() {
  const ids = [];
  for (const campaign of campaignRegistry) {
    if (!campaign || !Array.isArray(campaign.stages)) continue;
    for (const stage of campaign.stages) {
      if (stage && typeof stage.id === 'string') ids.push(stage.id);
    }
  }
  return ids;
}

/**
 * Default worker count: half of the CPU threads, at least 1 and at most 4.
 * @returns {number} Worker thread count.
 */
export function defaultJobs() {
  const half = Math.floor(availableParallelism() / 2);
  return Math.max(1, Math.min(MAX_JOBS, half));
}

/**
 * Parses the command line. Throws on any wrong or missing argument, unknown stage or
 * crew outside 1 to 4.
 * @param {string[]} argv Arguments after the script path.
 * @param {string[]} [stageIds] Known stage ids (default every stage in campaignRegistry).
 * @returns {object} Normalized options.
 */
export function parseCampaignArgs(argv, stageIds = registryStageIds()) {
  const options = {
    seeds: DEFAULT_SEEDS,
    stages: null,
    crews: null,
    difficulty: DEFAULT_DIFFICULTY,
    jobs: defaultJobs(),
    shard: null,
    merge: null,
    json: false,
    help: false,
  };
  const knownStages = new Set(Array.isArray(stageIds) ? stageIds : []);
  const whole = (name, value) => {
    if (value === undefined || !/^[1-9]\d*$/.test(value)) {
      throw new Error(`${name} needs a whole number above 0, got "${value ?? ''}"`);
    }
    return Number(value);
  };
  const nextValue = (name, value) => {
    if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`);
    return value;
  };
  for (let index = 0; index < argv.length; index++) {
    const name = argv[index];
    if (name === '--help' || name === '-h') { options.help = true; continue; }
    if (name === '--json') { options.json = true; continue; }
    if (name === '--seeds' || name === '--stage' || name === '--crew'
      || name === '--difficulty' || name === '--jobs' || name === '--shard') {
      const value = nextValue(name, argv[++index]);
      if (name === '--seeds') {
        options.seeds = whole(name, value);
      } else if (name === '--jobs') {
        options.jobs = whole(name, value);
      } else if (name === '--difficulty') {
        if (!ENUMS.Difficulty.includes(value)) {
          throw new Error(`--difficulty must be one of ${ENUMS.Difficulty.join(', ')}, got "${value}"`);
        }
        options.difficulty = value;
      } else if (name === '--stage') {
        const parts = value.split(',');
        if (parts.some((part) => part.length === 0)) {
          throw new Error(`--stage needs comma-separated stage ids, got "${value}"`);
        }
        for (const id of parts) {
          if (!knownStages.has(id)) throw new Error(`unknown stage "${id}"`);
        }
        options.stages = [...new Set(parts)];
      } else if (name === '--crew') {
        const parts = value.split(',');
        if (parts.some((part) => part.length === 0)) {
          throw new Error(`--crew needs comma-separated crew sizes, got "${value}"`);
        }
        const crews = [];
        for (const part of parts) {
          if (!/^[1-9]\d*$/.test(part)) {
            throw new Error(`crew must be 1 to 4, got "${part}"`);
          }
          const crew = Number(part);
          if (crew < 1 || crew > 4) throw new Error(`crew must be 1 to 4, got "${part}"`);
          crews.push(crew);
        }
        options.crews = [...new Set(crews)];
      } else {
        const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value);
        if (!match) throw new Error(`--shard needs i/n, got "${value}"`);
        const shardIndex = Number(match[1]);
        const shardCount = Number(match[2]);
        if (shardIndex > shardCount) {
          throw new Error(`--shard index must not exceed count, got "${value}"`);
        }
        options.shard = { index: shardIndex, count: shardCount };
      }
      continue;
    }
    if (name === '--merge') {
      const files = [];
      while (index + 1 < argv.length && !argv[index + 1].startsWith('--')) {
        files.push(argv[++index]);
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
  return options;
}

/**
 * Builds a fresh all-bot Campaign MatchConfig for one plan job.
 * @param {object} job A plan entry.
 * @param {string} difficulty Bot difficulty.
 * @returns {object} A valid MatchConfig.
 */
function configForJob(job, difficulty) {
  const slots = createSlots(Array.from({ length: job.crew }, () => 'bot'), difficulty);
  for (let seat = 0; seat < job.crew; seat++) {
    slots[seat].kind = 'bot';
    slots[seat].team = 0;
    slots[seat].charId = job.seats[seat];
    slots[seat].difficulty = difficulty;
    slots[seat].assist = 'off';
    slots[seat].startHearts = null;
    slots[seat].loadout = null;
  }
  return {
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: job.arenaId,
    seed: job.seed,
    slots,
    roundsToWin: 1,
    campaignId: job.campaignId,
    stage: job.stageIndex,
    rules: createMatchRules(),
  };
}

/**
 * Plays one real campaign match and returns its counting record. It only observes the
 * match; it does not change its inputs, rules or state, so the final state hash is the
 * same as playing the same match without counting.
 *
 * @param {object} job A plan entry.
 * @param {object} [options] Options: difficulty, maxUpdates.
 * @param {object} [deps] createSim, createBot, createBossBrain and getArena.
 * @returns {object} The match record used by buildCampaignReport.
 */
export function playMatch(job, options = {}, deps = CAMPAIGN_DEPS) {
  const difficulty = options.difficulty ?? job.difficulty ?? DEFAULT_DIFFICULTY;
  const maxUpdates = options.maxUpdates ?? MAX_UPDATES;
  const match = createMatch(configForJob(job, difficulty), deps);
  const idle = Array.from({ length: MAX_SLOTS }, () => createInputFrame());
  const heartsLost = {
    ownBomb: 0, crewmate: 0, rival: 0, boss: 0, arena: 0,
  };
  const crewKoCauses = Object.fromEntries(ENUMS.KoCause.map((cause) => [cause, 0]));
  let bossExposed = 0;
  let bossDamage = 0;
  let roundEnd = null;
  let result = null;
  let updates = 0;

  try {
    const initialState = match.getState();
    const maxHearts = [];
    const previousHearts = [];
    for (let seat = 0; seat < job.crew; seat++) {
      const character = CHARACTER_REGISTRY[job.seats[seat]];
      maxHearts.push(character?.stats?.maxHearts ?? 3);
      const initial = Number(initialState.players?.[seat]?.hearts);
      previousHearts.push(Number.isFinite(initial) ? initial : 3);
    }

    while (updates < maxUpdates) {
      const events = match.update(idle);
      updates += 1;
      const working = previousHearts.slice();
      for (const event of events) {
        if (!event || typeof event !== 'object') continue;
        if (event.type === 'round_end') {
          roundEnd = event;
        } else if (event.type === 'boss_changed' && event.phase === 'exposed') {
          bossExposed += 1;
        } else if (event.type === 'boss_hit') {
          bossDamage += Number(event.damage) || 0;
        } else if (event.type === 'pickup_taken' && event.kind === 'heart') {
          const seat = event.playerId;
          if (Number.isInteger(seat) && seat >= 0 && seat < job.crew) {
            working[seat] = Math.min(maxHearts[seat], working[seat] + 1);
          }
        } else if (event.type === 'player_hurt') {
          const seat = event.playerId;
          if (!Number.isInteger(seat) || seat < 0 || seat >= job.crew) continue;
          const before = working[seat];
          const after = Number(event.hearts);
          const loss = Number.isFinite(after) && before > after ? before - after : 1;
          heartsLost[hurtCategory(event, job.crew)] += loss;
          if (Number.isFinite(after)) working[seat] = after;
        } else if (event.type === 'player_ko') {
          const seat = event.playerId;
          if (!Number.isInteger(seat) || seat < 0 || seat >= job.crew) continue;
          const cause = ENUMS.KoCause.includes(event.cause) ? event.cause : 'blast';
          crewKoCauses[cause] += 1;
        }
      }
      const currentState = match.getState();
      for (let seat = 0; seat < job.crew; seat++) {
        const hearts = Number(currentState.players?.[seat]?.hearts);
        if (Number.isFinite(hearts)) previousHearts[seat] = hearts;
      }
      result = match.getResult();
      if (result !== null) break;
    }

    const finalHash = hashState(match.snapshot());
    const state = match.getState();
    const view = match.getView();
    const objective = view.objective ?? null;
    const objectiveProgress = objective && Number.isFinite(Number(objective.progress))
      ? Number(objective.progress) : 0;
    const objectiveTarget = objective && Number.isFinite(Number(objective.target))
      ? Number(objective.target) : 0;
    const resultPlayers = new Map();
    if (result !== null) {
      for (const player of result.players ?? []) resultPlayers.set(player.playerId, player);
    }
    let heartsLeft = 0;
    for (let seat = 0; seat < job.crew; seat++) {
      const source = resultPlayers.get(seat) ?? state.players?.[seat] ?? {};
      heartsLeft += Number(source.hearts) || 0;
    }
    const cleared = result !== null
      && (roundEnd?.winnerTeam === 0 || result.winnerTeam === 0);
    let outcome = 'loss';
    let reason = 'unknown';
    if (cleared) {
      outcome = 'clear';
      reason = roundEnd?.reason ?? 'objective';
    } else if (result === null) {
      outcome = 'timeout';
      reason = 'timeout';
    } else {
      reason = roundEnd?.reason ?? 'unknown';
    }
    const medals = Array.isArray(result?.medals) ? result.medals.slice() : [];
    const stars = starCount(cleared, medals);
    const ticks = result !== null ? Number(result.ticks) || 0 : updates;
    const boss = state.boss ?? null;
    const bossHpLeft = boss && Number.isFinite(Number(boss.hp)) ? Number(boss.hp) : 0;

    return {
      matchNumber: job.matchNumber,
      campaignId: job.campaignId,
      campaignName: job.campaignName ?? job.campaignId,
      stageId: job.stageId,
      stageTitle: job.stageTitle ?? job.stageId,
      stageIndex: job.stageIndex,
      twist: job.twist ?? null,
      arenaId: job.arenaId,
      objective: job.objective,
      target: job.target,
      clockTicks: job.clockTicks,
      parTicks: job.parTicks,
      bossId: job.bossId ?? null,
      crew: job.crew,
      seedNumber: job.seedNumber,
      seed: job.seed,
      difficulty,
      seats: job.seats.slice(),
      outcome,
      cleared,
      timeout: outcome === 'timeout',
      reason,
      ticks,
      updates,
      medals,
      stars,
      heartsLeft,
      heartsLost,
      crewKoCauses,
      objectiveProgress,
      objectiveTarget,
      bossExposed,
      bossDamage,
      bossHpLeft,
      finalHash,
    };
  } finally {
    match.dispose();
  }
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
    const worker = new Worker(new URL(import.meta.url), { workerData: { campaignReportWorker: true } });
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
 * Runs the program and returns its exit code.
 * @returns {Promise<number>} 0 on success, 2 on a wrong argument or failure.
 */
async function main() {
  const started = performance.now();
  let options;
  try {
    options = parseCampaignArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`campaign-report: ${error.message}\n\n${HELP}`);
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
      const report = buildCampaignReport(merged.records, merged.meta);
      process.stdout.write(options.json ? campaignReportJson(report) : `${formatCampaignReport(report)}\n`);
      console.error(`[campaign-report] merged ${merged.records.length} matches in `
        + `${((performance.now() - started) / 1000).toFixed(1)} s`);
      return 0;
    } catch (error) {
      console.error(`campaign-report: ${error.message}`);
      return 2;
    }
  }

  try {
    const plan = planCampaign({
      seeds: options.seeds,
      stageIds: options.stages,
      crews: options.crews,
      difficulty: options.difficulty,
    });
    const meta = buildMeta(plan, {
      seeds: options.seeds,
      difficulty: options.difficulty,
      maxUpdates: MAX_UPDATES,
    });
    const jobs = options.shard
      ? shardPlan(plan, options.shard.index, options.shard.count)
      : plan;
    const playOptions = {
      difficulty: options.difficulty,
      maxUpdates: MAX_UPDATES,
    };
    console.error(`[campaign-report] playing ${jobs.length} matches on `
      + `${Math.min(options.jobs, Math.max(1, jobs.length))} threads`);
    const onProgress = (completed, total) => {
      if (completed === total || completed % 10 === 0) {
        console.error(`[campaign-report] ${completed}/${total} matches`);
      }
    };
    const records = await playAll(jobs, options.jobs, playOptions, onProgress);
    records.sort((left, right) => left.matchNumber - right.matchNumber);
    if (options.shard) {
      const payload = createShardPayload(
        records, meta, options.shard.index, options.shard.count,
      );
      process.stdout.write(shardJson(payload));
    } else {
      const report = buildCampaignReport(records, meta);
      if (options.json) process.stdout.write(campaignReportJson(report));
      else process.stdout.write(`${formatCampaignReport(report)}\n`);
    }
    console.error(`[campaign-report] wall time ${((performance.now() - started) / 1000).toFixed(1)} s`);
    return 0;
  } catch (error) {
    console.error(`campaign-report: ${error.message}`);
    return 2;
  }
}

if (!isMainThread && workerData?.campaignReportWorker === true) {
  parentPort.on('message', ({ index, job, options }) => {
    parentPort.postMessage({ index, record: playMatch(job, options) });
  });
} else if (isMainThread && process.argv[1]
  && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; }, (error) => {
    console.error(`campaign-report: ${error.message}`);
    process.exitCode = 2;
  });
}
