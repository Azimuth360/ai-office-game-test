// Pure planning, sharding, statistics and text formatting for the FUSE RIOT campaign report.
// This module has no clock, randomness, I/O or worker code, so every result is a function
// of its arguments only.
import { campaignRegistry } from '../../src/campaigns/index.js';
import { CHARACTER_REGISTRY } from '../../src/contracts/characters.js';
import { ENUMS, MAX_PLAYERS, MAX_SLOTS, TICK_RATE } from '../../src/contracts/constants.js';
import { starCount } from '../../src/modes/profile.js';
import { MAX_UPDATES, median, quantile, wilsonInterval } from './report-lib.mjs';

export { MAX_UPDATES };

/** Default number of seeds for every stage and crew pair. */
export const DEFAULT_SEEDS = 20;
/** Default bot difficulty for every crew seat. */
export const DEFAULT_DIFFICULTY = 'normal';
/** Most worker threads a run will use. */
export const MAX_JOBS = 4;

/** Clear-rate band for a boss stage with a crew of four. */
export const BOSS_CREW4_CLEAR_BAND = Object.freeze({ low: 0.6, high: 0.9 });
/** Clear-rate band for every non-boss stage and crew pair. */
export const CLEAR_BAND = Object.freeze({ low: 0.5, high: 0.95 });
/** Median clear-time band as a multiple of the stage par time. */
export const CLEAR_TIME_PAR_BAND = Object.freeze({ low: 0.4, high: 1.5 });

/** The five ways an attack can hurt a crew member in this report. */
export const HEART_LOSS_CATEGORIES = Object.freeze([
  'ownBomb', 'crewmate', 'rival', 'boss', 'arena',
]);

/** Marker and version of a campaign shard JSON file. */
export const SHARD_FORMAT = 'fuse-riot-campaign-report-shard';
export const SHARD_VERSION = 1;
/** Marker and version of the final campaign report JSON. */
export const REPORT_FORMAT = 'fuse-riot-campaign-report';
export const REPORT_VERSION = 1;

/**
 * The characters a fresh profile can pick, in registry order.
 * @returns {string[]} Starter CharIds.
 */
export function starterCharacters() {
  return Object.values(CHARACTER_REGISTRY)
    .filter((def) => def && (def.unlock === null || def.unlock === undefined))
    .map((def) => def.id);
}

/**
 * The uint32 match seed derived only from stage id, crew size and seed number.
 * @param {string} stageId Stage id from the campaign registry.
 * @param {number} crew Crew size, 1 to 4.
 * @param {number} seedNumber 1-based seed number.
 * @returns {number} A uint32 seed.
 */
export function campaignSeed(stageId, crew, seedNumber) {
  if (typeof stageId !== 'string' || stageId.length === 0) {
    throw new TypeError(`stageId must be a non-empty string, got ${stageId}`);
  }
  if (!Number.isInteger(crew) || crew < 1 || crew > 4) {
    throw new RangeError(`crew must be 1 to 4, got ${crew}`);
  }
  if (!Number.isInteger(seedNumber) || seedNumber < 1) {
    throw new RangeError(`seedNumber must be a whole number above 0, got ${seedNumber}`);
  }
  const text = `${stageId}\u0000${crew}\u0000${seedNumber}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  hash ^= hash >>> 16;
  return hash >>> 0;
}

/**
 * Flattens campaigns into their stages in menu order.
 * @param {object[]} [campaigns] Campaign definitions (default campaignRegistry).
 * @returns {{campaign: object, stage: object, stageIndex: number}[]} Stages in menu order.
 */
export function listCampaignStages(campaigns = campaignRegistry) {
  if (!Array.isArray(campaigns)) throw new TypeError('listCampaignStages: campaigns must be an array');
  const entries = [];
  for (const campaign of campaigns) {
    if (!campaign || !Array.isArray(campaign.stages)) continue;
    for (let stageIndex = 0; stageIndex < campaign.stages.length; stageIndex++) {
      const stage = campaign.stages[stageIndex];
      if (stage) entries.push({ campaign, stage, stageIndex });
    }
  }
  return entries;
}

/**
 * True for a stage whose objective is the boss.
 * @param {object|null|undefined} stage A StageDef or report row.
 * @returns {boolean} Whether the stage is a boss stage.
 */
export function isBossStage(stage) {
  return Boolean(stage) && (stage.objective === 'boss' || stage.isBoss === true);
}

/**
 * True for a non-lastStanding objective that has a numeric target.
 * @param {object|null|undefined} stage A StageDef or report row.
 * @returns {boolean} Whether the objective is a target goal.
 */
export function isTargetGoal(stage) {
  return Boolean(stage) && stage.objective !== 'lastStanding'
    && Number(stage.target) > 0;
}

/**
 * The clear-rate band for a stage and crew, or null when there is no band yet.
 * @param {object} stage A StageDef, plan job or report row.
 * @param {number} crew Crew size, 1 to 4.
 * @returns {{low: number, high: number}|null} The band, or null for boss crews 1 to 3.
 */
export function clearRateBandFor(stage, crew) {
  if (isBossStage(stage)) return crew === 4 ? BOSS_CREW4_CLEAR_BAND : null;
  return CLEAR_BAND;
}

/**
 * Classifies one crew player_hurt event into the report's five hurt categories.
 * @param {object} event A player_hurt event.
 * @param {number} crew The crew size.
 * @returns {'ownBomb'|'crewmate'|'rival'|'boss'|'arena'} The category.
 */
export function hurtCategory(event, crew) {
  if (!event || typeof event !== 'object') return 'arena';
  if (event.cause === 'boss') return 'boss';
  const byId = event.byId;
  if (byId !== null && byId !== undefined) {
    if (byId === event.playerId) return 'ownBomb';
    if (Number.isInteger(byId) && byId >= 0 && byId < crew) return 'crewmate';
    if (Number.isInteger(byId) && byId >= MAX_PLAYERS && byId < MAX_SLOTS) return 'rival';
  }
  return 'arena';
}

/**
 * Builds the deterministic campaign plan. Stages come from the registry in menu order,
 * then crews in ascending order, then seed numbers 1 to seeds. Characters rotate with the
 * seed number so every starter sits on every crew seat equally often.
 *
 * @param {object} [options] Plan options.
 * @param {object[]} [options.campaigns] Campaign registry (default campaignRegistry).
 * @param {number} [options.seeds] Seeds per stage and crew (default 20).
 * @param {string[]} [options.stageIds] Stage ids to include (default every registry stage).
 * @param {number[]} [options.crews] Crew sizes to include (default 1, 2, 3 and 4).
 * @param {string} [options.difficulty] Bot difficulty (default normal).
 * @param {string[]} [options.characters] Characters to rotate (default every starter).
 * @returns {object[]} Plan jobs in stable order.
 */
export function planCampaign(options = {}) {
  const campaigns = options.campaigns ?? campaignRegistry;
  const seeds = options.seeds ?? DEFAULT_SEEDS;
  if (!Number.isInteger(seeds) || seeds < 1) {
    throw new RangeError(`seeds must be a whole number above 0, got ${seeds}`);
  }
  const difficulty = options.difficulty ?? DEFAULT_DIFFICULTY;
  if (!ENUMS.Difficulty.includes(difficulty)) {
    throw new RangeError(`difficulty must be one of ${ENUMS.Difficulty.join(', ')}, got ${difficulty}`);
  }
  const rawCrews = options.crews ?? [1, 2, 3, 4];
  if (!Array.isArray(rawCrews) || rawCrews.length === 0) {
    throw new RangeError('crews must be a non-empty array');
  }
  const crews = [...new Set(rawCrews)].sort((left, right) => left - right);
  for (const crew of crews) {
    if (!Number.isInteger(crew) || crew < 1 || crew > 4) {
      throw new RangeError(`crew must be 1 to 4, got ${crew}`);
    }
  }
  const characters = options.characters ?? starterCharacters();
  if (!Array.isArray(characters) || characters.length < 4) {
    throw new RangeError('characters must contain at least four ids');
  }
  const entries = listCampaignStages(campaigns);
  const knownStageIds = new Set(entries.map((entry) => (
    entry.stage.id ?? entry.stage.stageId
  )));
  let allowedStages = null;
  if (options.stageIds !== null && options.stageIds !== undefined) {
    if (!Array.isArray(options.stageIds) || options.stageIds.length === 0) {
      throw new RangeError('stageIds must be a non-empty array');
    }
    const unknown = options.stageIds.filter((id) => !knownStageIds.has(id));
    if (unknown.length > 0) {
      throw new RangeError(`unknown stage id: ${unknown.join(', ')}`);
    }
    allowedStages = new Set(options.stageIds);
  }

  const plan = [];
  for (const { campaign, stage, stageIndex } of entries) {
    const stageId = stage.id ?? stage.stageId;
    if (typeof stageId !== 'string' || stageId.length === 0) {
      throw new TypeError('planCampaign: every stage needs an id');
    }
    if (allowedStages !== null && !allowedStages.has(stageId)) continue;
    for (const crew of crews) {
      for (let seedNumber = 1; seedNumber <= seeds; seedNumber++) {
        const seats = [];
        for (let seat = 0; seat < crew; seat++) {
          seats.push(characters[(seedNumber - 1 + seat) % characters.length]);
        }
        plan.push({
          matchNumber: plan.length + 1,
          campaignId: campaign.id,
          campaignName: campaign.name ?? campaign.id,
          stageId,
          stageTitle: stage.title ?? stageId,
          stageIndex,
          twist: campaign.twist ?? null,
          arenaId: stage.arenaId,
          objective: stage.objective ?? 'lastStanding',
          target: stage.target ?? 1,
          clockTicks: stage.clockTicks ?? 0,
          parTicks: stage.parTicks ?? 0,
          bossId: stage.bossId ?? null,
          rivals: Array.isArray(stage.rivals) ? stage.rivals.slice() : [],
          difficulty,
          crew,
          seedNumber,
          seed: campaignSeed(stageId, crew, seedNumber),
          seats,
        });
      }
    }
  }
  return plan;
}

/**
 * Builds the shared report metadata from a complete plan. Shards carry the same metadata
 * so merging validates that every part belongs to the same run.
 * @param {object[]} plan A plan from planCampaign.
 * @param {object} [options] Options: seeds, difficulty, maxUpdates, characters.
 * @returns {object} Report metadata.
 */
export function buildMeta(plan, options = {}) {
  const jobs = Array.isArray(plan) ? plan : [];
  const stages = [];
  const seenStages = new Set();
  const crews = [];
  const seenCrews = new Set();
  for (const job of jobs) {
    const key = `${job.campaignId ?? ''}\u0000${job.stageId ?? ''}`;
    if (!seenStages.has(key)) {
      seenStages.add(key);
      stages.push({
        campaignId: job.campaignId ?? null,
        campaignName: job.campaignName ?? job.campaignId ?? '',
        stageId: job.stageId ?? '',
        stageTitle: job.stageTitle ?? job.stageId ?? '',
        stageIndex: job.stageIndex ?? 0,
        twist: job.twist ?? null,
        arenaId: job.arenaId ?? null,
        objective: job.objective ?? 'lastStanding',
        target: job.target ?? 1,
        clockTicks: job.clockTicks ?? 0,
        parTicks: job.parTicks ?? 0,
        bossId: job.bossId ?? null,
        isBoss: isBossStage(job),
      });
    }
    if (!seenCrews.has(job.crew)) {
      seenCrews.add(job.crew);
      crews.push(job.crew);
    }
  }
  crews.sort((left, right) => left - right);
  return {
    matches: jobs.length,
    seeds: options.seeds ?? null,
    difficulty: options.difficulty ?? DEFAULT_DIFFICULTY,
    crews,
    stages,
    characters: options.characters ?? starterCharacters(),
    maxUpdates: options.maxUpdates ?? MAX_UPDATES,
    tickRate: TICK_RATE,
  };
}

/**
 * Selects one interleaved shard of a campaign plan by match number.
 * @param {object[]} plan Plan jobs.
 * @param {number} index 1-based shard index.
 * @param {number} count Total shard count.
 * @returns {object[]} The shard's jobs in plan order.
 */
export function shardPlan(plan, index, count) {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`shard count must be at least 1, got ${count}`);
  }
  if (!Number.isInteger(index) || index < 1 || index > count) {
    throw new RangeError(`shard index must be 1-${count}, got ${index}`);
  }
  return plan.filter((job) => ((job.matchNumber - 1) % count) === (index - 1));
}

/**
 * Selects one interleaved shard of campaign match records by match number.
 * @param {object[]} records Match records.
 * @param {number} index 1-based shard index.
 * @param {number} count Total shard count.
 * @returns {object[]} Selected records sorted by match number.
 */
export function shardRecords(records, index, count) {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`shard count must be at least 1, got ${count}`);
  }
  if (!Number.isInteger(index) || index < 1 || index > count) {
    throw new RangeError(`shard index must be 1-${count}, got ${index}`);
  }
  return records
    .filter((record) => ((record.matchNumber - 1) % count) === (index - 1))
    .slice()
    .sort((left, right) => left.matchNumber - right.matchNumber);
}

/**
 * Wraps one shard's records in the JSON payload printed by --shard.
 * @param {object[]} records The shard's match records.
 * @param {object} meta Report metadata shared by every shard.
 * @param {number} index 1-based shard index.
 * @param {number} count Total shard count.
 * @returns {object} A campaign shard payload.
 */
export function createShardPayload(records, meta, index, count) {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`shard count must be at least 1, got ${count}`);
  }
  if (!Number.isInteger(index) || index < 1 || index > count) {
    throw new RangeError(`shard index must be 1-${count}, got ${index}`);
  }
  const sorted = records.slice().sort((left, right) => left.matchNumber - right.matchNumber);
  return {
    format: SHARD_FORMAT,
    version: SHARD_VERSION,
    meta,
    shard: { index, count },
    records: sorted,
  };
}

/**
 * Merges campaign shard payloads back into one ordered record list and its metadata.
 * @param {object[]} payloads Shard payloads, in any order.
 * @returns {{meta: object, records: object[]}} Merged metadata and records.
 */
export function mergeShardPayloads(payloads) {
  if (!Array.isArray(payloads) || payloads.length === 0) {
    throw new TypeError('mergeShardPayloads: at least one shard is required');
  }
  const first = payloads[0];
  if (!first || first.format !== SHARD_FORMAT || first.version !== SHARD_VERSION) {
    throw new TypeError('mergeShardPayloads: not a campaign-report shard payload');
  }
  const count = first.shard?.count;
  if (!Number.isInteger(count) || count < 1) {
    throw new TypeError('mergeShardPayloads: invalid shard count');
  }
  const metaText = JSON.stringify(first.meta);
  const seen = new Set();
  const records = [];
  for (const payload of payloads) {
    if (!payload || payload.format !== SHARD_FORMAT || payload.version !== SHARD_VERSION) {
      throw new TypeError('mergeShardPayloads: not a campaign-report shard payload');
    }
    if (payload.shard?.count !== count) throw new TypeError('mergeShardPayloads: shard counts differ');
    if (JSON.stringify(payload.meta) !== metaText) {
      throw new TypeError('mergeShardPayloads: shard metadata differs');
    }
    const index = payload.shard?.index;
    if (!Number.isInteger(index) || index < 1 || index > count) {
      throw new TypeError(`mergeShardPayloads: invalid shard index ${index}`);
    }
    if (seen.has(index)) throw new TypeError(`mergeShardPayloads: duplicate shard ${index}`);
    seen.add(index);
    if (!Array.isArray(payload.records)) throw new TypeError('mergeShardPayloads: shard records missing');
    records.push(...payload.records);
  }
  if (seen.size !== count) {
    throw new TypeError(`mergeShardPayloads: expected ${count} shards, got ${seen.size}`);
  }
  records.sort((left, right) => left.matchNumber - right.matchNumber);
  const expected = first.meta?.matches;
  if (Number.isInteger(expected)) {
    if (records.length !== expected) {
      throw new TypeError(`mergeShardPayloads: expected ${expected} records, got ${records.length}`);
    }
    for (let position = 0; position < records.length; position++) {
      if (records[position].matchNumber !== position + 1) {
        throw new TypeError(`mergeShardPayloads: missing or duplicate match ${position + 1}`);
      }
    }
  }
  return { meta: first.meta, records };
}

/**
 * True when a record is a clear.
 * @param {object} record A match record.
 * @returns {boolean} Whether the crew cleared the stage.
 */
function isClearRecord(record) {
  return Boolean(record) && (record.cleared === true || record.outcome === 'clear');
}

/**
 * Normalizes a stage descriptor for report rows.
 * @param {object} source A meta stage or record.
 * @returns {object} Plain stage descriptor.
 */
function stageDescriptor(source) {
  return {
    campaignId: source.campaignId ?? null,
    campaignName: source.campaignName ?? source.campaignId ?? '',
    stageId: source.stageId ?? '',
    stageTitle: source.stageTitle ?? source.stageId ?? '',
    stageIndex: source.stageIndex ?? 0,
    twist: source.twist ?? null,
    arenaId: source.arenaId ?? null,
    objective: source.objective ?? 'lastStanding',
    target: source.target ?? 1,
    clockTicks: source.clockTicks ?? 0,
    parTicks: source.parTicks ?? 0,
    bossId: source.bossId ?? null,
    isBoss: isBossStage(source),
  };
}

/**
 * Builds an object with count keys sorted in a stable alphabetical order.
 * @param {Record<string, number>} counts Cause or reason counts.
 * @returns {Record<string, number>} Sorted counts.
 */
function sortedCounts(counts) {
  const out = {};
  for (const key of Object.keys(counts).sort()) out[key] = counts[key];
  return out;
}

/**
 * Sums one category of hearts lost over a group of records.
 * @param {object[]} records Match records.
 * @param {string} category Hurt category.
 * @returns {number} Total hearts lost in that category.
 */
function sumHeartLoss(records, category) {
  let total = 0;
  for (const record of records) {
    total += Number(record.heartsLost?.[category]) || 0;
  }
  return total;
}

/**
 * Builds the full campaign report from match records. Pure and order-stable.
 * @param {object[]} records Campaign match records.
 * @param {object} [meta] Report metadata from buildMeta.
 * @returns {object} The report object consumed by formatting and JSON.
 */
export function buildCampaignReport(records, meta = {}) {
  const list = Array.isArray(records)
    ? records.slice().sort((left, right) => (Number(left.matchNumber) || 0) - (Number(right.matchNumber) || 0))
    : [];

  const stageMap = new Map();
  const stages = [];
  if (Array.isArray(meta.stages)) {
    for (const source of meta.stages) {
      const stage = stageDescriptor(source);
      const key = `${stage.campaignId ?? ''}\u0000${stage.stageId}`;
      if (!stageMap.has(key)) {
        stageMap.set(key, stage);
        stages.push(stage);
      }
    }
  }
  for (const record of list) {
    const stage = stageDescriptor(record);
    const key = `${stage.campaignId ?? ''}\u0000${stage.stageId}`;
    if (!stageMap.has(key)) {
      stageMap.set(key, stage);
      stages.push(stage);
    }
  }

  const crewSet = new Set();
  if (Array.isArray(meta.crews)) {
    for (const crew of meta.crews) if (Number.isInteger(crew)) crewSet.add(crew);
  } else if (list.length === 0) {
    for (const crew of [1, 2, 3, 4]) crewSet.add(crew);
  }
  for (const record of list) {
    if (Number.isInteger(record.crew)) crewSet.add(record.crew);
  }
  const crews = [...crewSet].sort((left, right) => left - right);

  const groups = new Map();
  for (const record of list) {
    const key = `${record.campaignId ?? ''}\u0000${record.stageId ?? ''}\u0000${record.crew ?? ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }

  const rows = [];
  const timeoutsList = [];
  const totalKoCauses = Object.fromEntries(ENUMS.KoCause.map((cause) => [cause, 0]));
  const totalLossReasons = {};

  for (const stage of stages) {
    const stageKey = `${stage.campaignId ?? ''}\u0000${stage.stageId}`;
    const parSeconds = (Number(stage.parTicks) || 0) / TICK_RATE;
    for (const crew of crews) {
      const key = `${stageKey}\u0000${crew}`;
      const group = groups.get(key) ?? [];
      const matches = group.length;
      const clearRecords = group.filter(isClearRecord);
      const clears = clearRecords.length;
      const losses = matches - clears;
      const clearRate = matches > 0 ? clears / matches : 0;
      const wilson = wilsonInterval(clears, matches);

      const clearSeconds = clearRecords.map((record) => (
        Math.max(0, Number(record.ticks) || 0) / TICK_RATE
      ));
      const clearMedianSeconds = median(clearSeconds);
      const clearP90Seconds = quantile(clearSeconds, 0.9);

      const starCounts = { '1': 0, '2': 0, '3': 0 };
      for (const record of clearRecords) {
        const medals = Array.isArray(record.medals) ? record.medals : [];
        const stars = starCount(true, medals);
        if (stars >= 1 && stars <= 3) starCounts[String(stars)] += 1;
      }
      const starShares = {
        '1': clears > 0 ? starCounts['1'] / clears : 0,
        '2': clears > 0 ? starCounts['2'] / clears : 0,
        '3': clears > 0 ? starCounts['3'] / clears : 0,
      };

      let heartsLeftTotal = 0;
      const lossReasonsMap = {};
      const crewKoCauses = Object.fromEntries(ENUMS.KoCause.map((cause) => [cause, 0]));
      let crewKos = 0;
      for (const record of group) {
        heartsLeftTotal += Number(record.heartsLeft) || 0;
        const causeMap = record.crewKoCauses ?? record.koCauses ?? {};
        for (const cause of ENUMS.KoCause) {
          const amount = Number(causeMap[cause]) || 0;
          crewKoCauses[cause] += amount;
          crewKos += amount;
        }
        if (!isClearRecord(record)) {
          const timedOut = record.timeout === true || record.outcome === 'timeout';
          const reason = timedOut ? 'timeout' : (record.reason ?? 'unknown');
          lossReasonsMap[reason] = (lossReasonsMap[reason] ?? 0) + 1;
          totalLossReasons[reason] = (totalLossReasons[reason] ?? 0) + 1;
        }
      }
      const heartsLostPerMatch = {};
      for (const category of HEART_LOSS_CATEGORIES) {
        const total = sumHeartLoss(group, category);
        heartsLostPerMatch[category] = matches > 0 ? total / matches : 0;
      }

      const targetShares = [];
      let targetLostOnTime = 0;
      if (isTargetGoal(stage)) {
        for (const record of group) {
          if (isClearRecord(record)) continue;
          const timedOut = record.timeout === true || record.outcome === 'timeout';
          if (record.reason !== 'timeUp' && !timedOut) continue;
          const target = Number(record.objectiveTarget) || Number(stage.target) || 0;
          const progress = Number(record.objectiveProgress) || 0;
          if (!(target > 0)) continue;
          targetShares.push(Math.max(0, Math.min(1, progress / target)));
          targetLostOnTime += 1;
        }
      }

      let boss = null;
      if (isBossStage(stage)) {
        let exposedTotal = 0;
        let exposedMatches = 0;
        let damageTotal = 0;
        const lostHp = [];
        for (const record of group) {
          const exposed = Number(record.bossExposed) || 0;
          exposedTotal += exposed;
          if (exposed > 0) exposedMatches += 1;
          damageTotal += Number(record.bossDamage) || 0;
          if (!isClearRecord(record)) lostHp.push(Number(record.bossHpLeft) || 0);
        }
        boss = {
          exposedPerMatch: matches > 0 ? exposedTotal / matches : 0,
          exposedShare: matches > 0 ? exposedMatches / matches : 0,
          damagePerMatch: matches > 0 ? damageTotal / matches : 0,
          hpLeftLostMedian: lostHp.length > 0 ? median(lostHp) : 0,
          losses: lostHp.length,
        };
      }

      for (const cause of ENUMS.KoCause) totalKoCauses[cause] += crewKoCauses[cause];

      rows.push({
        campaignId: stage.campaignId,
        campaignName: stage.campaignName,
        stageId: stage.stageId,
        stageTitle: stage.stageTitle,
        stageIndex: stage.stageIndex,
        objective: stage.objective,
        target: stage.target,
        clockTicks: stage.clockTicks,
        arenaId: stage.arenaId,
        twist: stage.twist,
        bossId: stage.bossId,
        isBoss: stage.isBoss,
        crew,
        matches,
        clears,
        losses,
        timeouts: group.filter((record) => (
          record.timeout === true || record.outcome === 'timeout'
        )).length,
        clearRate,
        wilson,
        parTicks: Number(stage.parTicks) || 0,
        parSeconds,
        clearMedianSeconds,
        clearP90Seconds,
        starCounts,
        starShares,
        heartsLeft: matches > 0 ? heartsLeftTotal / matches : 0,
        lossReasons: sortedCounts(lossReasonsMap),
        heartsLostPerMatch,
        crewKoCauses,
        crewKos,
        crewKosPerMatch: matches > 0 ? crewKos / matches : 0,
        targetLostOnTime,
        medianTargetShare: targetLostOnTime > 0 ? median(targetShares) : 0,
        boss,
      });
    }
  }

  for (const record of list) {
    if (record.timeout === true || record.outcome === 'timeout') {
      timeoutsList.push({
        matchNumber: record.matchNumber ?? null,
        campaignId: record.campaignId ?? null,
        stageId: record.stageId ?? '',
        stageTitle: record.stageTitle ?? record.stageId ?? '',
        crew: record.crew ?? null,
        seedNumber: record.seedNumber ?? null,
        seed: record.seed ?? null,
      });
    }
  }

  const outsideBand = buildOutsideBand(rows);
  const totalClears = list.filter(isClearRecord).length;
  const totalTimeouts = list.filter((record) => (
    record.timeout === true || record.outcome === 'timeout'
  )).length;

  return {
    format: REPORT_FORMAT,
    version: REPORT_VERSION,
    meta: {
      matches: list.length,
      seeds: meta.seeds ?? null,
      difficulty: meta.difficulty ?? DEFAULT_DIFFICULTY,
      crews,
      stages: stages.map((stage) => ({ ...stage })),
      characters: meta.characters ?? starterCharacters(),
      maxUpdates: meta.maxUpdates ?? MAX_UPDATES,
      tickRate: TICK_RATE,
    },
    totals: {
      matches: list.length,
      clears: totalClears,
      losses: list.length - totalClears,
      timeouts: totalTimeouts,
      clearRate: list.length > 0 ? totalClears / list.length : 0,
      wilson: wilsonInterval(totalClears, list.length),
      lossReasons: sortedCounts(totalLossReasons),
      koCauses: totalKoCauses,
      timeoutsList,
    },
    rows,
    outsideBand,
  };
}

/**
 * Builds the "outside the band" block from finished rows. The block is information only.
 * @param {object[]} rows Report rows.
 * @returns {{clearRates: object[], clearTimes: object[], crewDrops: object[], noBandYet: object[]}} The block.
 */
export function buildOutsideBand(rows) {
  const clearRates = [];
  const clearTimes = [];
  const crewDrops = [];
  const noBandYet = [];
  const byStage = new Map();

  for (const row of rows) {
    const key = `${row.campaignId ?? ''}\u0000${row.stageId ?? ''}`;
    if (!byStage.has(key)) byStage.set(key, []);
    byStage.get(key).push(row);
    if (row.matches <= 0) continue;

    const band = clearRateBandFor(row, row.crew);
    if (band === null) {
      if (isBossStage(row)) {
        noBandYet.push({
          kind: 'noBandYet',
          campaignId: row.campaignId,
          stageId: row.stageId,
          stageTitle: row.stageTitle,
          crew: row.crew,
          matches: row.matches,
          clears: row.clears,
          clearRate: row.clearRate,
          wilson: row.wilson,
          band: null,
          intervalOutside: null,
        });
      }
    } else if (row.clearRate < band.low || row.clearRate > band.high) {
      const bound = row.clearRate < band.low ? 'under' : 'over';
      const intervalOutside = row.wilson.high < band.low || row.wilson.low > band.high;
      clearRates.push({
        kind: 'clearRate',
        campaignId: row.campaignId,
        stageId: row.stageId,
        stageTitle: row.stageTitle,
        crew: row.crew,
        matches: row.matches,
        clears: row.clears,
        clearRate: row.clearRate,
        wilson: row.wilson,
        bound,
        band,
        intervalOutside,
      });
    }

    if (row.parSeconds > 0 && row.clears > 0) {
      const ratio = row.clearMedianSeconds / row.parSeconds;
      if (ratio < CLEAR_TIME_PAR_BAND.low || ratio > CLEAR_TIME_PAR_BAND.high) {
        const bound = ratio < CLEAR_TIME_PAR_BAND.low ? 'under' : 'over';
        clearTimes.push({
          kind: 'clearTime',
          campaignId: row.campaignId,
          stageId: row.stageId,
          stageTitle: row.stageTitle,
          crew: row.crew,
          matches: row.matches,
          clears: row.clears,
          medianSeconds: row.clearMedianSeconds,
          parSeconds: row.parSeconds,
          ratio,
          bound,
          band: CLEAR_TIME_PAR_BAND,
          intervalOutside: null,
        });
      }
    }
  }

  for (const stageRows of byStage.values()) {
    const usable = stageRows
      .filter((row) => row.matches > 0)
      .slice()
      .sort((left, right) => left.crew - right.crew);
    for (let smallerIndex = 0; smallerIndex < usable.length; smallerIndex++) {
      for (let biggerIndex = smallerIndex + 1; biggerIndex < usable.length; biggerIndex++) {
        const smaller = usable[smallerIndex];
        const bigger = usable[biggerIndex];
        if (bigger.crew <= smaller.crew) continue;
        if (bigger.wilson.high < smaller.wilson.low) {
          crewDrops.push({
            kind: 'biggerCrewWorse',
            campaignId: smaller.campaignId,
            stageId: smaller.stageId,
            stageTitle: smaller.stageTitle,
            smallerCrew: smaller.crew,
            biggerCrew: bigger.crew,
            smaller: {
              matches: smaller.matches,
              clears: smaller.clears,
              clearRate: smaller.clearRate,
              wilson: smaller.wilson,
            },
            bigger: {
              matches: bigger.matches,
              clears: bigger.clears,
              clearRate: bigger.clearRate,
              wilson: bigger.wilson,
            },
            band: null,
            intervalOutside: true,
          });
        }
      }
    }
  }

  return { clearRates, clearTimes, crewDrops, noBandYet };
}

const percent = (rate) => `${(Number(rate) * 100).toFixed(1)}%`;
const ci = (interval) => `[${percent(interval.low)}, ${percent(interval.high)}]`;
const fixed = (value, digits) => Number(value).toFixed(digits);
const seedText = (seed) => (
  seed === null || seed === undefined ? 'none' : `0x${(Number(seed) >>> 0).toString(16).padStart(8, '0')}`
);

/**
 * Formats cause counts in stable enum order.
 * @param {Record<string, number>} causes Cause counts.
 * @returns {string} Comma-separated counts, or "none".
 */
function formatCauses(causes) {
  const parts = ENUMS.KoCause
    .filter((cause) => (causes?.[cause] ?? 0) > 0)
    .map((cause) => `${cause}: ${causes[cause]}`);
  return parts.length > 0 ? parts.join(', ') : 'none';
}

/**
 * Formats a reason-count object in key order.
 * @param {Record<string, number>} reasons Reason counts.
 * @returns {string} Comma-separated counts, or "none".
 */
function formatCounts(reasons) {
  const keys = Object.keys(reasons ?? {}).sort();
  if (keys.length === 0) return 'none';
  return keys.map((key) => `${key}: ${reasons[key]}`).join(', ');
}

/**
 * Formats a campaign report as Markdown tables and short sections.
 * @param {object} report A report from buildCampaignReport.
 * @returns {string} Markdown text without a trailing newline.
 */
export function formatCampaignReport(report) {
  const lines = [];
  lines.push('# FUSE RIOT campaign report');
  lines.push('');
  lines.push(`- Matches: ${report.totals.matches} across ${report.meta.stages.length} stages `
    + `and crews ${report.meta.crews.join(', ') || 'none'}`);
  lines.push(`- Seeds per stage and crew: ${report.meta.seeds ?? '-'}; `
    + `difficulty: ${report.meta.difficulty}`);
  lines.push('- Every stage starts fresh, with no carried power-ups or hearts. '
    + 'A crew that carries something finds it easier (emberCarry) or harder (oneWick).');
  lines.push(`- A match with no result after ${report.meta.maxUpdates} updates counts as a timeout (a loss).`);
  lines.push(`- Totals: ${report.totals.clears} clears, ${report.totals.losses} losses, `
    + `${report.totals.timeouts} timeouts; loss reasons: ${formatCounts(report.totals.lossReasons)}`);
  if (report.totals.timeoutsList.length === 0) {
    lines.push('- Timeouts: none');
  } else {
    lines.push('- Timeouts:');
    for (const entry of report.totals.timeoutsList) {
      lines.push(`  - match ${entry.matchNumber}: ${entry.stageId} crew ${entry.crew} `
        + `seed ${entry.seedNumber} (${seedText(entry.seed)})`);
    }
  }

  lines.push('');
  lines.push('## Clear rates');
  lines.push('');
  lines.push('| Stage | Crew | Matches | Clears | Clear rate | 95% CI (Wilson) | Par s | Median clear s | 90th pct s | 1-star | 2-star | 3-star | Hearts left | Loss reasons |');
  lines.push('| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const row of report.rows) {
    lines.push(`| ${row.stageId} | ${row.crew} | ${row.matches} | ${row.clears} | ${percent(row.clearRate)} `
      + `| ${ci(row.wilson)} | ${fixed(row.parSeconds, 1)} | ${fixed(row.clearMedianSeconds, 1)} `
      + `| ${fixed(row.clearP90Seconds, 1)} | ${percent(row.starShares['1'])} `
      + `| ${percent(row.starShares['2'])} | ${percent(row.starShares['3'])} `
      + `| ${fixed(row.heartsLeft, 2)} | ${formatCounts(row.lossReasons)} |`);
  }

  lines.push('');
  lines.push('## What hurts the crew');
  lines.push('');
  lines.push('| Stage | Crew | Own bomb/m | Crewmate/m | Rival/m | Boss/m | Arena/m | Crew KO causes |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const row of report.rows) {
    const lost = row.heartsLostPerMatch;
    lines.push(`| ${row.stageId} | ${row.crew} | ${fixed(lost.ownBomb, 2)} | ${fixed(lost.crewmate, 2)} `
      + `| ${fixed(lost.rival, 2)} | ${fixed(lost.boss, 2)} | ${fixed(lost.arena, 2)} `
      + `| ${formatCauses(row.crewKoCauses)} |`);
  }

  lines.push('');
  lines.push('## Target goals lost on time');
  lines.push('');
  const targetRows = report.rows.filter((row) => isTargetGoal(row));
  if (targetRows.length === 0) {
    lines.push('No target goals in this report.');
  } else {
    lines.push('| Stage | Crew | Lost on time | Median target reached |');
    lines.push('| --- | ---: | ---: | ---: |');
    for (const row of targetRows) {
      const share = row.targetLostOnTime > 0 ? percent(row.medianTargetShare) : '-';
      lines.push(`| ${row.stageId} | ${row.crew} | ${row.targetLostOnTime} | ${share} |`);
    }
  }

  lines.push('');
  lines.push('## Boss stages');
  lines.push('');
  const bossRows = report.rows.filter((row) => row.isBoss);
  if (bossRows.length === 0) {
    lines.push('No boss stages in this report.');
  } else {
    lines.push('| Stage | Crew | Matches | Boss exposed/m | Matches exposed | Damage/m | Boss HP left (lost, median) |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const row of bossRows) {
      const boss = row.boss;
      lines.push(`| ${row.stageId} | ${row.crew} | ${row.matches} | ${fixed(boss.exposedPerMatch, 2)} `
        + `| ${percent(boss.exposedShare)} | ${fixed(boss.damagePerMatch, 2)} `
        + `| ${fixed(boss.hpLeftLostMedian, 1)} |`);
    }
  }

  lines.push('');
  lines.push('## Outside the band');
  lines.push('');
  const outside = report.outsideBand;
  const outsideCount = outside.clearRates.length + outside.clearTimes.length
    + outside.crewDrops.length + outside.noBandYet.length;
  if (outsideCount === 0) {
    lines.push('Nothing is outside the band.');
  } else {
    lines.push('| Kind | Stage | Crew | Numbers | Band | Interval alone outside |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const row of outside.clearRates) {
      lines.push(`| clear rate | ${row.stageId} | ${row.crew} | ${row.matches} matches, `
        + `${row.clears} clears, ${percent(row.clearRate)}, 95% CI ${ci(row.wilson)} `
        + `| ${row.bound} ${percent(row.bound === 'under' ? row.band.low : row.band.high)} `
        + `| ${row.intervalOutside ? 'yes' : 'no'} |`);
    }
    for (const row of outside.clearTimes) {
      lines.push(`| clear time | ${row.stageId} | ${row.crew} | median ${fixed(row.medianSeconds, 1)} s, `
        + `par ${fixed(row.parSeconds, 1)} s, ${fixed(row.ratio, 2)}x par `
        + `| ${row.bound} ${row.bound === 'under' ? CLEAR_TIME_PAR_BAND.low : CLEAR_TIME_PAR_BAND.high}x par `
        + `| n/a |`);
    }
    for (const row of outside.crewDrops) {
      const smaller = row.smaller;
      const bigger = row.bigger;
      lines.push(`| bigger crew worse | ${row.stageId} | ${row.biggerCrew} vs ${row.smallerCrew} `
        + `| crew ${row.smallerCrew}: ${smaller.clears}/${smaller.matches}, `
        + `${percent(smaller.clearRate)}, 95% CI ${ci(smaller.wilson)}; `
        + `crew ${row.biggerCrew}: ${bigger.clears}/${bigger.matches}, `
        + `${percent(bigger.clearRate)}, 95% CI ${ci(bigger.wilson)} `
        + '| bigger crew interval below smaller crew | yes |');
    }
    for (const row of outside.noBandYet) {
      lines.push(`| clear rate | ${row.stageId} | ${row.crew} | ${row.matches} matches, `
        + `${row.clears} clears, ${percent(row.clearRate)}, 95% CI ${ci(row.wilson)} `
        + '| no band yet | n/a |');
    }
  }
  return lines.join('\n');
}

/**
 * Serializes a campaign report as stable pretty JSON with a trailing newline.
 * @param {object} report A report from buildCampaignReport.
 * @returns {string} JSON text.
 */
export function campaignReportJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/**
 * Serializes a campaign shard payload as stable pretty JSON with a trailing newline.
 * @param {object} payload A shard payload.
 * @returns {string} JSON text.
 */
export function shardJson(payload) {
  return `${JSON.stringify(payload, null, 2)}\n`;
}
