// Tests for the CX3A campaign report: deterministic plan, pure statistics, band checks,
// sharding and real short campaign matches. Uses only node:test and node:assert/strict
// and touches no files.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena } from '../../src/arenas/index.js';
import { campaignRegistry } from '../../src/campaigns/index.js';
import { CHARACTER_REGISTRY } from '../../src/contracts/characters.js';
import { ENUMS, MAX_SLOTS, TICK_RATE } from '../../src/contracts/constants.js';
import {
  createInputFrame, createMatchRules, createSlots, hashState,
} from '../../src/contracts/types.js';
import { createMatch } from '../../src/modes/index.js';
import { starCount } from '../../src/modes/profile.js';
import { createSim } from '../../src/sim/index.js';
import { median, quantile, wilsonInterval } from './report-lib.mjs';
import {
  BOSS_CREW4_CLEAR_BAND, CLEAR_BAND, CLEAR_TIME_PAR_BAND, DEFAULT_SEEDS, HEART_LOSS_CATEGORIES,
  MAX_UPDATES, buildCampaignReport, buildMeta, campaignReportJson, campaignSeed, clearRateBandFor,
  createShardPayload, formatCampaignReport, hurtCategory, mergeShardPayloads, planCampaign,
  shardJson, shardPlan, shardRecords, starterCharacters,
} from './campaign-lib.mjs';
import { HELP, defaultJobs, parseCampaignArgs, playAll, playMatch } from './campaign-report.mjs';

const MATCH_DEPS = { createSim, createBot, createBossBrain, getArena };

/** Builds a made-up stage descriptor with stable defaults. */
function makeStage(over = {}) {
  return {
    campaignId: 'test-campaign',
    campaignName: 'Test Campaign',
    stageId: 'test-1',
    stageTitle: 'Test Stage',
    stageIndex: 0,
    twist: 'emberCarry',
    arenaId: 'mossgear',
    objective: 'lastStanding',
    target: 1,
    clockTicks: 0,
    parTicks: 3600,
    bossId: null,
    ...over,
  };
}

/** Builds report metadata for made-up stages and crews. */
function metaFor(stages, crews, over = {}) {
  return {
    matches: over.matches ?? 0,
    seeds: over.seeds ?? 1,
    difficulty: over.difficulty ?? 'normal',
    crews,
    stages,
    characters: starterCharacters(),
    maxUpdates: MAX_UPDATES,
    tickRate: TICK_RATE,
    ...over,
  };
}

/** Builds one made-up campaign match record. */
function makeRecord(matchNumber, over = {}) {
  const outcome = over.outcome ?? (over.cleared === false ? 'loss' : 'clear');
  const cleared = over.cleared ?? outcome === 'clear';
  const timeout = over.timeout ?? outcome === 'timeout';
  const medals = over.medals ?? [];
  const ticks = over.ticks ?? (cleared ? 1800 : 3600);
  return {
    matchNumber,
    campaignId: over.campaignId ?? 'test-campaign',
    campaignName: over.campaignName ?? 'Test Campaign',
    stageId: over.stageId ?? 'test-1',
    stageTitle: over.stageTitle ?? 'Test Stage',
    stageIndex: over.stageIndex ?? 0,
    twist: over.twist ?? 'emberCarry',
    arenaId: over.arenaId ?? 'mossgear',
    objective: over.objective ?? 'lastStanding',
    target: over.target ?? 1,
    clockTicks: over.clockTicks ?? 0,
    parTicks: over.parTicks ?? 3600,
    bossId: over.bossId ?? null,
    crew: over.crew ?? 1,
    seedNumber: over.seedNumber ?? matchNumber,
    seed: over.seed ?? matchNumber,
    difficulty: over.difficulty ?? 'normal',
    seats: over.seats ?? ['tuggs'],
    outcome,
    cleared,
    timeout,
    reason: over.reason ?? (timeout ? 'timeout' : cleared ? 'lastStanding' : 'teamWiped'),
    ticks,
    updates: over.updates ?? ticks + 300,
    medals,
    stars: over.stars ?? starCount(cleared, medals),
    heartsLeft: over.heartsLeft ?? 0,
    heartsLost: over.heartsLost ?? {},
    crewKoCauses: over.crewKoCauses ?? {},
    objectiveProgress: over.objectiveProgress ?? 0,
    objectiveTarget: over.objectiveTarget ?? over.target ?? 1,
    bossExposed: over.bossExposed ?? 0,
    bossDamage: over.bossDamage ?? 0,
    bossHpLeft: over.bossHpLeft ?? 0,
    finalHash: over.finalHash ?? '00000000',
  };
}

/** Builds records for one or more crew specs on the same stage. */
function recordsForCrews(stage, specs) {
  let matchNumber = 1;
  const records = [];
  for (const spec of specs) {
    for (let index = 0; index < spec.matches; index++) {
      const cleared = spec.stageClear ?? index < spec.clears;
      records.push(makeRecord(matchNumber++, {
        ...stage,
        crew: spec.crew,
        cleared,
        outcome: cleared ? 'clear' : (spec.outcome ?? 'loss'),
        timeout: spec.timeout ?? false,
        reason: cleared
          ? (stage.objective === 'boss' ? 'bossDown' : 'objective')
          : (spec.reason ?? 'teamWiped'),
        ticks: spec.ticks ?? (cleared ? 1800 : 4000),
        medals: spec.medals ?? [],
        heartsLeft: spec.heartsLeft ?? (cleared ? 1 : 0),
        ...(spec.over ?? {}),
      }));
    }
  }
  return records;
}

/** Asserts that no number anywhere in a JSON-like value is NaN or infinite. */
function assertAllFinite(value, path = 'root') {
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `${path} is not finite: ${value}`);
  } else if (Array.isArray(value)) {
    value.forEach((child, index) => assertAllFinite(child, `${path}[${index}]`));
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) assertAllFinite(child, `${path}.${key}`);
  }
}

test('the plan covers every registry stage and crew with balanced starters and stable seeds', () => {
  const stages = campaignRegistry.flatMap((campaign) => campaign.stages);
  const stageOrder = stages.map((stage) => stage.id);
  const starters = starterCharacters();
  assert.equal(starters.length, 4);
  const seeds = 8;
  const plan = planCampaign({ seeds });
  assert.equal(plan.length, stages.length * 4 * seeds);
  assert.deepEqual(plan, planCampaign({ seeds }), 'plan is deterministic');

  const groups = new Map();
  const seedsSeen = new Set();
  for (let index = 0; index < plan.length; index++) {
    const job = plan[index];
    assert.equal(job.matchNumber, index + 1, 'match numbers run 1..N in order');
    const stagePosition = Math.floor(index / (4 * seeds));
    const withinStage = index % (4 * seeds);
    const crew = Math.floor(withinStage / seeds) + 1;
    const seedNumber = (withinStage % seeds) + 1;
    assert.equal(job.stageId, stageOrder[stagePosition], 'stages stay in menu order');
    assert.equal(job.crew, crew, 'crews stay in ascending order');
    assert.equal(job.seedNumber, seedNumber, 'seeds run 1..seeds');
    const campaign = campaignRegistry.find((entry) => (
      entry.stages.some((stage) => stage.id === job.stageId)
    ));
    const stage = campaign.stages.find((entry) => entry.id === job.stageId);
    assert.equal(job.campaignId, campaign.id);
    assert.equal(job.stageIndex, campaign.stages.indexOf(stage));
    assert.equal(job.arenaId, stage.arenaId);
    assert.equal(job.objective, stage.objective);
    assert.equal(job.target, stage.target);
    assert.equal(job.parTicks, stage.parTicks);
    assert.deepEqual(job.rivals, stage.rivals);
    assert.equal(job.seed, campaignSeed(job.stageId, job.crew, job.seedNumber));
    assert.equal(job.seats.length, job.crew);
    assert.equal(new Set(job.seats).size, job.crew, 'one crew has distinct starters');
    for (const charId of job.seats) assert.ok(starters.includes(charId));
    seedsSeen.add(job.seed);
    const key = `${job.stageId}:${job.crew}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(job);
  }
  assert.equal(groups.size, stages.length * 4, 'every stage and crew pair appears');
  for (const [key, jobs] of groups) {
    assert.equal(jobs.length, seeds, `${key}: equal seed count`);
    const counts = Object.fromEntries(starters.map((id) => [id, [0, 0, 0, 0]]));
    for (const job of jobs) {
      job.seats.forEach((charId, seat) => { counts[charId][seat] += 1; });
    }
    for (const charId of starters) {
      for (let seat = 0; seat < 4; seat++) {
        const expected = seat < jobs[0].crew ? seeds / starters.length : 0;
        assert.equal(counts[charId][seat], expected,
          `${key}: ${charId} on seat ${seat}`);
      }
    }
  }
  assert.equal(seedsSeen.size, plan.length, 'different stage, crew and number give different seeds');

  const defaultPlan = planCampaign();
  assert.equal(defaultPlan.length, stages.length * 4 * DEFAULT_SEEDS);

  const filtered = planCampaign({
    seeds: 2,
    stageIds: [stageOrder[1], stageOrder[0]],
    crews: [4, 2],
  });
  assert.deepEqual([...new Set(filtered.map((job) => job.stageId))],
    [stageOrder[0], stageOrder[1]], 'stage filter keeps registry menu order');
  assert.deepEqual([...new Set(filtered.map((job) => job.crew))], [2, 4],
    'crews are ordered ascending');
  assert.equal(filtered.length, 2 * 2 * 2);
});

test('a made-up registry with one more stage gives one more stage row per crew', () => {
  const first = makeStage({ stageId: 'made-1', stageIndex: 0 });
  const second = makeStage({ stageId: 'made-2', stageIndex: 1 });
  const baseCampaigns = [{
    id: 'made', name: 'Made Up', twist: 'emberCarry', stages: [first],
  }];
  const extraCampaigns = [{
    id: 'made', name: 'Made Up', twist: 'emberCarry', stages: [first, second],
  }];
  const basePlan = planCampaign({ campaigns: baseCampaigns, seeds: 2, crews: [1, 2] });
  const extraPlan = planCampaign({ campaigns: extraCampaigns, seeds: 2, crews: [1, 2] });
  assert.equal(extraPlan.length, basePlan.length + 2 * 2);
  const baseReport = buildCampaignReport([], buildMeta(basePlan, { seeds: 2 }));
  const extraReport = buildCampaignReport([], buildMeta(extraPlan, { seeds: 2 }));
  assert.equal(baseReport.rows.length, 1 * 2);
  assert.equal(extraReport.rows.length, 2 * 2);
  assert.equal(extraReport.rows.length - baseReport.rows.length, 2,
    'one more stage gives one row per crew');
  assert.equal(extraReport.meta.stages.length, baseReport.meta.stages.length + 1);
});

test('made-up results give known rates, stars, clear times and hurt totals', () => {
  const stage = makeStage({ stageId: 'stats-1', parTicks: 3600 });
  const medalsList = [
    [],
    [ENUMS.Medal[0]],
    [ENUMS.Medal[0], ENUMS.Medal[1]],
    [ENUMS.Medal[0], ENUMS.Medal[1], ENUMS.Medal[2]],
    [ENUMS.Medal[0], ENUMS.Medal[1], ENUMS.Medal[2], ENUMS.Medal[3]],
  ];
  const records = [];
  for (let index = 0; index < 10; index++) {
    const cleared = index < 7;
    const ticks = cleared ? (index === 0 ? 3600 : (index === 1 ? 3601 : 1800)) : 4000;
    records.push(makeRecord(index + 1, {
      ...stage,
      crew: 2,
      cleared,
      outcome: cleared ? 'clear' : 'loss',
      reason: cleared ? 'lastStanding' : (index === 8 ? 'timeUp' : 'teamWiped'),
      ticks,
      medals: cleared ? medalsList[index] : [],
      heartsLeft: cleared ? 2 : 0,
      heartsLost: {
        ownBomb: index === 0 ? 2 : 0,
        crewmate: index === 1 ? 1 : 0,
        rival: index === 2 ? 3 : 0,
        boss: 0,
        arena: index === 3 ? 1 : 0,
      },
      crewKoCauses: index < 3 ? { blast: index + 1 } : {},
    }));
  }
  const report = buildCampaignReport(records, metaFor([stage], [2]));
  const row = report.rows[0];
  assert.equal(row.matches, 10);
  assert.equal(row.clears, 7);
  assert.equal(row.losses, 3);
  assert.equal(row.clearRate, 0.7);
  assert.deepEqual(row.wilson, wilsonInterval(7, 10));
  assert.equal(row.parSeconds, 60);
  const clearSeconds = [60, 60 + 1 / 60, 30, 30, 30, 30, 30];
  assert.equal(row.clearMedianSeconds, 30);
  assert.ok(Math.abs(row.clearP90Seconds - quantile(clearSeconds, 0.9)) < 1e-12);
  assert.deepEqual(row.starCounts, { 1: 4, 2: 2, 3: 1 });
  assert.equal(row.starShares['1'], 4 / 7);
  assert.equal(row.starShares['2'], 2 / 7);
  assert.equal(row.starShares['3'], 1 / 7);
  assert.equal(row.heartsLeft, 1.4);
  assert.deepEqual(row.lossReasons, { teamWiped: 2, timeUp: 1 });
  assert.deepEqual(row.heartsLostPerMatch, {
    ownBomb: 0.2, crewmate: 0.1, rival: 0.3, boss: 0, arena: 0.1,
  });
  assert.equal(row.crewKoCauses.blast, 6);
  assert.equal(row.crewKos, 6);
  assert.equal(row.crewKosPerMatch, 0.6);
  assert.equal(report.totals.matches, 10);
  assert.equal(report.totals.clears, 7);
  assert.equal(report.totals.losses, 3);
  assert.equal(report.totals.clearRate, 0.7);
  assert.deepEqual(report.totals.lossReasons, { teamWiped: 2, timeUp: 1 });
  assert.deepEqual(report.totals.koCauses, {
    blast: 6, bonk: 0, ringOut: 0, hazard: 0, ring: 0, boss: 0,
  });
  assertAllFinite(report);
});

test('a clear time at exactly par and one tick over par keeps exact seconds', () => {
  const stage = makeStage({ stageId: 'par-1', parTicks: 6000 });
  const records = [
    makeRecord(1, { ...stage, crew: 1, cleared: true, ticks: 6000 }),
    makeRecord(2, { ...stage, crew: 1, cleared: true, ticks: 6001 }),
  ];
  const row = buildCampaignReport(records, metaFor([stage], [1])).rows[0];
  assert.equal(row.parSeconds, 100);
  assert.equal(row.clearMedianSeconds, (6000 / TICK_RATE + 6001 / TICK_RATE) / 2);
  assert.equal(row.clearP90Seconds, quantile([100, 100 + 1 / 60], 0.9));
  assert.equal(row.clears, 2);
});

test('stars follow the game starCount rule for zero to four medals', () => {
  const stage = makeStage({ stageId: 'stars-1' });
  const medalsFor = [
    [],
    [ENUMS.Medal[0]],
    [ENUMS.Medal[0], ENUMS.Medal[1]],
    [ENUMS.Medal[0], ENUMS.Medal[1], ENUMS.Medal[2]],
    [ENUMS.Medal[0], ENUMS.Medal[1], ENUMS.Medal[2], ENUMS.Medal[3]],
  ];
  const records = medalsFor.map((medals, index) => makeRecord(index + 1, {
    ...stage,
    crew: 1,
    cleared: true,
    medals,
  }));
  const row = buildCampaignReport(records, metaFor([stage], [1])).rows[0];
  assert.equal(starCount(true, []), 1);
  assert.equal(starCount(true, medalsFor[1]), 1);
  assert.equal(starCount(true, medalsFor[2]), 2);
  assert.equal(starCount(true, medalsFor[3]), 2);
  assert.equal(starCount(true, medalsFor[4]), 3);
  assert.deepEqual(row.starCounts, { 1: 2, 2: 2, 3: 1 });
  assert.equal(row.starShares['1'], 2 / 5);
  assert.equal(row.starShares['2'], 2 / 5);
  assert.equal(row.starShares['3'], 1 / 5);
});

test('a pair without any clear and empty input stay finite without NaN', () => {
  const stage = makeStage({ stageId: 'none-1' });
  const records = [0, 1, 2].map((index) => makeRecord(index + 1, {
    ...stage,
    crew: 3,
    cleared: false,
    outcome: 'loss',
    reason: 'teamWiped',
    ticks: 6000,
    medals: [],
  }));
  const report = buildCampaignReport(records, metaFor([stage], [3]));
  const row = report.rows[0];
  assert.equal(row.clears, 0);
  assert.equal(row.clearRate, 0);
  assert.deepEqual(row.wilson, wilsonInterval(0, 3));
  assert.equal(row.clearMedianSeconds, 0);
  assert.equal(row.clearP90Seconds, 0);
  assert.deepEqual(row.starShares, { 1: 0, 2: 0, 3: 0 });
  assert.equal(row.heartsLeft, 0);
  assertAllFinite(report);
  assert.ok(!campaignReportJson(report).includes('NaN'));

  const empty = buildCampaignReport([], metaFor([stage], [1, 2, 3, 4]));
  assert.equal(empty.totals.matches, 0);
  assert.equal(empty.totals.clearRate, 0);
  assert.deepEqual(empty.totals.wilson, { low: 0, high: 0 });
  assert.equal(empty.rows.length, 4);
  for (const emptyRow of empty.rows) {
    assert.equal(emptyRow.matches, 0);
    assert.equal(emptyRow.clearRate, 0);
    assert.deepEqual(emptyRow.wilson, { low: 0, high: 0 });
    assert.equal(emptyRow.clearMedianSeconds, 0);
    assert.equal(emptyRow.heartsLeft, 0);
    assert.equal(emptyRow.boss, null);
  }
  assert.equal(empty.outsideBand.clearRates.length, 0);
  assert.equal(empty.outsideBand.clearTimes.length, 0);
  assert.equal(empty.outsideBand.crewDrops.length, 0);
  assert.equal(empty.outsideBand.noBandYet.length, 0);
  assertAllFinite(empty);
  assert.ok(!campaignReportJson(empty).includes('NaN'));

  const bare = buildCampaignReport([]);
  assert.equal(bare.rows.length, 0);
  assertAllFinite(bare);
});

test('target shares, timeout listing and boss numbers aggregate from events', () => {
  const demolish = makeStage({
    stageId: 'demo-target', objective: 'demolish', target: 40, parTicks: 3000,
  });
  const demolitionRecords = [
    makeRecord(1, {
      ...demolish, crew: 2, cleared: false, outcome: 'loss', reason: 'timeUp',
      objectiveProgress: 10, objectiveTarget: 40,
    }),
    makeRecord(2, {
      ...demolish, crew: 2, cleared: false, outcome: 'loss', reason: 'timeUp',
      objectiveProgress: 30, objectiveTarget: 40,
    }),
    makeRecord(3, {
      ...demolish, crew: 2, cleared: false, outcome: 'loss', reason: 'teamWiped',
      objectiveProgress: 40, objectiveTarget: 40,
    }),
    makeRecord(4, {
      ...demolish, crew: 2, cleared: true, outcome: 'clear', reason: 'objective',
      objectiveProgress: 40, objectiveTarget: 40, ticks: 1000,
    }),
  ];
  const demolitionRow = buildCampaignReport(
    demolitionRecords, metaFor([demolish], [2]),
  ).rows[0];
  assert.equal(demolitionRow.targetLostOnTime, 2);
  assert.equal(demolitionRow.medianTargetShare, median([0.25, 0.75]));

  const bossStage = makeStage({
    stageId: 'boss-target', objective: 'boss', target: 12,
    parTicks: 10800, bossId: 'overwick',
  });
  const bossRecords = [
    makeRecord(5, {
      ...bossStage, crew: 4, cleared: true, outcome: 'clear', reason: 'bossDown',
      ticks: 5400, bossExposed: 3, bossDamage: 12, bossHpLeft: 0,
      objectiveProgress: 12, objectiveTarget: 12,
    }),
    makeRecord(6, {
      ...bossStage, crew: 4, cleared: false, outcome: 'loss', reason: 'timeUp',
      ticks: 9000, bossExposed: 1, bossDamage: 5, bossHpLeft: 7,
      objectiveProgress: 5, objectiveTarget: 12,
    }),
    makeRecord(7, {
      ...bossStage, crew: 4, cleared: false, outcome: 'timeout', timeout: true,
      reason: 'timeout', ticks: MAX_UPDATES, bossExposed: 0, bossDamage: 2,
      bossHpLeft: 10, objectiveProgress: 2, objectiveTarget: 12,
    }),
  ];
  const bossReport = buildCampaignReport(bossRecords, metaFor([bossStage], [4]));
  const bossRow = bossReport.rows[0];
  assert.equal(bossRow.boss.exposedPerMatch, 4 / 3);
  assert.equal(bossRow.boss.exposedShare, 2 / 3);
  assert.equal(bossRow.boss.damagePerMatch, 19 / 3);
  assert.equal(bossRow.boss.hpLeftLostMedian, median([7, 10]));
  assert.equal(bossRow.boss.losses, 2);
  assert.equal(bossRow.targetLostOnTime, 2);
  assert.equal(bossRow.medianTargetShare, median([5 / 12, 2 / 12]));
  assert.equal(bossReport.totals.timeoutsList.length, 1);
  assert.equal(bossReport.totals.timeoutsList[0].stageId, 'boss-target');
  assert.equal(bossReport.totals.timeoutsList[0].crew, 4);
  assert.equal(bossReport.totals.timeoutsList[0].seedNumber, 7);
  const bossText = formatCampaignReport(bossReport);
  assert.ok(bossText.includes('under 60.0%'));
  assert.ok(bossText.includes('| boss-target | 4 | 2 | 29.2% |'));

  assert.equal(hurtCategory({ playerId: 0, byId: 0, cause: 'blast' }, 2), 'ownBomb');
  assert.equal(hurtCategory({ playerId: 0, byId: 1, cause: 'blast' }, 2), 'crewmate');
  assert.equal(hurtCategory({ playerId: 0, byId: 4, cause: 'bonk' }, 2), 'rival');
  assert.equal(hurtCategory({ playerId: 0, byId: null, cause: 'boss' }, 2), 'boss');
  assert.equal(hurtCategory({ playerId: 0, byId: null, cause: 'ring' }, 2), 'arena');
  assert.equal(hurtCategory({ playerId: 0, byId: null, cause: 'hazard' }, 2), 'arena');
});

test('outside the band: clear-rate bands, boss no band yet, clear time and crew drops', () => {
  const normalStage = makeStage({ stageId: 'band-normal' });
  const normalMeta = metaFor([normalStage], [2]);
  let report = buildCampaignReport(
    recordsForCrews(normalStage, [{ crew: 2, matches: 100, clears: 50 }]), normalMeta,
  );
  assert.equal(report.outsideBand.clearRates.length, 0, '50% is inside the low edge');
  assert.equal(report.outsideBand.clearTimes.length, 0, 'default clear time is inside its band');
  assert.equal(clearRateBandFor(normalStage, 2), CLEAR_BAND);

  report = buildCampaignReport(
    recordsForCrews(normalStage, [{ crew: 2, matches: 100, clears: 49 }]), normalMeta,
  );
  let line = report.outsideBand.clearRates[0];
  assert.equal(line.bound, 'under');
  assert.equal(line.clearRate, 0.49);
  assert.equal(line.intervalOutside, false);
  assert.equal(line.band, CLEAR_BAND);

  report = buildCampaignReport(
    recordsForCrews(normalStage, [{ crew: 2, matches: 10, clears: 0 }]), normalMeta,
  );
  line = report.outsideBand.clearRates[0];
  assert.equal(line.bound, 'under');
  assert.equal(line.intervalOutside, true, '0/10 interval lies wholly under the band');

  report = buildCampaignReport(
    recordsForCrews(normalStage, [{ crew: 2, matches: 100, clears: 95 }]), normalMeta,
  );
  assert.equal(report.outsideBand.clearRates.length, 0, '95% is inside the high edge');

  report = buildCampaignReport(
    recordsForCrews(normalStage, [{ crew: 2, matches: 100, clears: 96 }]), normalMeta,
  );
  line = report.outsideBand.clearRates[0];
  assert.equal(line.bound, 'over');
  assert.equal(line.clearRate, 0.96);
  assert.equal(line.intervalOutside, false);

  const bossStage = makeStage({
    stageId: 'band-boss', objective: 'boss', bossId: 'overwick', target: 12,
  });
  const bossMeta = metaFor([bossStage], [4]);
  report = buildCampaignReport(
    recordsForCrews(bossStage, [{ crew: 4, matches: 100, clears: 60 }]), bossMeta,
  );
  assert.equal(report.outsideBand.clearRates.length, 0, 'boss crew 4 at 60% is inside');
  report = buildCampaignReport(
    recordsForCrews(bossStage, [{ crew: 4, matches: 100, clears: 59 }]), bossMeta,
  );
  line = report.outsideBand.clearRates[0];
  assert.equal(line.bound, 'under');
  assert.equal(line.band, BOSS_CREW4_CLEAR_BAND);
  report = buildCampaignReport(
    recordsForCrews(bossStage, [{ crew: 4, matches: 100, clears: 90 }]), bossMeta,
  );
  assert.equal(report.outsideBand.clearRates.length, 0, 'boss crew 4 at 90% is inside');
  report = buildCampaignReport(
    recordsForCrews(bossStage, [{ crew: 4, matches: 100, clears: 91 }]), bossMeta,
  );
  line = report.outsideBand.clearRates[0];
  assert.equal(line.bound, 'over');
  assert.equal(line.band, BOSS_CREW4_CLEAR_BAND);

  for (const crew of [1, 2, 3]) {
    const crewMeta = metaFor([bossStage], [crew]);
    const bossCrewReport = buildCampaignReport(
      recordsForCrews(bossStage, [{ crew, matches: 10, clears: 1 }]), crewMeta,
    );
    assert.equal(bossCrewReport.outsideBand.clearRates.length, 0,
      `boss crew ${crew} has no clear-rate band`);
    assert.equal(bossCrewReport.outsideBand.noBandYet.length, 1);
    assert.equal(bossCrewReport.outsideBand.noBandYet[0].crew, crew);
    assert.equal(bossCrewReport.outsideBand.noBandYet[0].matches, 10);
    assert.equal(bossCrewReport.outsideBand.noBandYet[0].clears, 1);
    const text = formatCampaignReport(bossCrewReport);
    assert.ok(text.includes(`| clear rate | band-boss | ${crew} |`));
    assert.ok(text.includes('no band yet'));
  }

  const timeStage = makeStage({ stageId: 'band-time', parTicks: 6000 });
  const timeMeta = metaFor([timeStage], [2]);
  const clearWithTicks = (ticks) => recordsForCrews(timeStage, [
    { crew: 2, matches: 10, clears: 8, ticks },
  ]);
  report = buildCampaignReport(clearWithTicks(2400), timeMeta);
  assert.equal(report.outsideBand.clearTimes.length, 0, '0.4x par is inside');
  report = buildCampaignReport(clearWithTicks(2399), timeMeta);
  line = report.outsideBand.clearTimes[0];
  assert.equal(line.bound, 'under');
  assert.equal(line.intervalOutside, null);
  assert.equal(line.band, CLEAR_TIME_PAR_BAND);
  assert.ok(line.ratio < CLEAR_TIME_PAR_BAND.low);
  report = buildCampaignReport(clearWithTicks(9000), timeMeta);
  assert.equal(report.outsideBand.clearTimes.length, 0, '1.5x par is inside');
  report = buildCampaignReport(clearWithTicks(9001), timeMeta);
  line = report.outsideBand.clearTimes[0];
  assert.equal(line.bound, 'over');
  assert.ok(line.ratio > CLEAR_TIME_PAR_BAND.high);

  const dropStage = makeStage({ stageId: 'band-drop' });
  const dropMeta = metaFor([dropStage], [1, 2]);
  report = buildCampaignReport(recordsForCrews(dropStage, [
    { crew: 1, matches: 10, clears: 10 },
    { crew: 2, matches: 10, clears: 5 },
  ]), dropMeta);
  assert.equal(report.outsideBand.crewDrops.length, 0, 'touching intervals are not a drop');
  report = buildCampaignReport(recordsForCrews(dropStage, [
    { crew: 1, matches: 10, clears: 10 },
    { crew: 2, matches: 10, clears: 4 },
  ]), dropMeta);
  line = report.outsideBand.crewDrops[0];
  assert.equal(line.smallerCrew, 1);
  assert.equal(line.biggerCrew, 2);
  assert.equal(line.intervalOutside, true);
  assert.equal(line.smaller.clears, 10);
  assert.equal(line.bigger.clears, 4);
  assert.ok(line.bigger.wilson.high < line.smaller.wilson.low);
  assert.ok(formatCampaignReport(report).includes('bigger crew worse'));
});

test('shards 1/3, 2/3 and 3/3 merge to the same report as one run on made-up results', () => {
  const stages = [
    makeStage({ stageId: 'shard-a', stageIndex: 0 }),
    makeStage({
      stageId: 'shard-b', stageIndex: 1, objective: 'boss', bossId: 'overwick', target: 12,
    }),
    makeStage({
      stageId: 'shard-c', stageIndex: 2, objective: 'demolish', target: 36,
    }),
  ];
  const records = [];
  let matchNumber = 1;
  for (const stage of stages) {
    for (const crew of [1, 2, 3, 4]) {
      for (let seedNumber = 1; seedNumber <= 5; seedNumber++) {
        const cleared = seedNumber % 2 === 1;
        records.push(makeRecord(matchNumber++, {
          ...stage,
          crew,
          seedNumber,
          seed: campaignSeed(stage.stageId, crew, seedNumber),
          cleared,
          outcome: cleared ? 'clear' : 'loss',
          reason: cleared ? 'objective' : 'teamWiped',
          ticks: 1200 + seedNumber * 60,
          medals: seedNumber % 3 === 0
            ? [ENUMS.Medal[0], ENUMS.Medal[1]]
            : (cleared ? [ENUMS.Medal[0]] : []),
          heartsLeft: cleared ? 2 : 0,
          heartsLost: { ownBomb: seedNumber, crewmate: 0, rival: 1, boss: 0, arena: 0 },
          crewKoCauses: { blast: seedNumber },
          objectiveProgress: cleared ? (stage.target ?? 1) : seedNumber,
          objectiveTarget: stage.target ?? 1,
        }));
      }
    }
  }
  const meta = metaFor(stages, [1, 2, 3, 4], { matches: records.length });
  const single = campaignReportJson(buildCampaignReport(records, meta));
  const shards = [1, 2, 3].map((index) => createShardPayload(
    shardRecords(records, index, 3), meta, index, 3,
  ));
  assert.equal(shards.reduce((sum, shard) => sum + shard.records.length, 0), records.length);
  const merged = mergeShardPayloads([shards[2], shards[0], shards[1]]);
  assert.deepEqual(merged.meta, meta);
  assert.equal(campaignReportJson(buildCampaignReport(merged.records, merged.meta)), single);
  assert.equal(shardJson(shards[0]).endsWith('\n'), true);
  assert.throws(() => mergeShardPayloads([shards[0], shards[1]]), /expected 3 shards/);
  assert.throws(
    () => mergeShardPayloads([shards[0], shards[1], shards[1]]), /duplicate shard/,
  );

  const campaigns = [{
    id: 'made', name: 'Made Up', twist: 'emberCarry', stages: [stages[0], stages[1]],
  }];
  const plan = planCampaign({ campaigns, seeds: 4, crews: [1, 2] });
  const parts = [1, 2, 3].map((index) => shardPlan(plan, index, 3));
  assert.deepEqual(
    parts.flat().map((job) => job.matchNumber).sort((left, right) => left - right),
    plan.map((job) => job.matchNumber),
  );
  for (const part of parts) {
    assert.deepEqual(
      part.map((job) => job.matchNumber),
      part.map((job) => job.matchNumber).sort((left, right) => left - right),
    );
  }
});

/** Builds the same all-bot campaign config as playMatch for an independent check. */
function bareConfig(job) {
  const slots = createSlots(Array.from({ length: job.crew }, () => 'bot'), 'normal');
  for (let seat = 0; seat < job.crew; seat++) {
    slots[seat].kind = 'bot';
    slots[seat].team = 0;
    slots[seat].charId = job.seats[seat];
    slots[seat].difficulty = 'normal';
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

/** Plays one match beside playMatch, counting the same events by hand. */
function playBeside(job, maxUpdates) {
  const match = createMatch(bareConfig(job), MATCH_DEPS);
  const idle = Array.from({ length: MAX_SLOTS }, () => createInputFrame());
  const heartsLost = Object.fromEntries(HEART_LOSS_CATEGORIES.map((category) => [category, 0]));
  const koCauses = Object.fromEntries(ENUMS.KoCause.map((cause) => [cause, 0]));
  const maxHearts = Array.from({ length: job.crew }, (_, seat) => (
    CHARACTER_REGISTRY[job.seats[seat]]?.stats?.maxHearts ?? 3
  ));
  const previous = Array.from({ length: job.crew }, (_, seat) => (
    Number(match.getState().players?.[seat]?.hearts) || 3
  ));
  let updates = 0;
  let result = null;
  let roundEnd = null;
  let koEvents = 0;
  let bossExposedEvents = 0;
  let bossDamageTotal = 0;
  try {
    while (updates < maxUpdates) {
      updates += 1;
      const events = match.update(idle);
      const working = previous.slice();
      for (const event of events) {
        if (event.type === 'round_end') {
          roundEnd = event;
        } else if (event.type === 'player_ko' && event.playerId >= 0 && event.playerId < job.crew) {
          koEvents += 1;
          koCauses[event.cause] += 1;
        } else if (event.type === 'boss_changed' && event.phase === 'exposed') {
          bossExposedEvents += 1;
        } else if (event.type === 'boss_hit') {
          bossDamageTotal += Number(event.damage) || 0;
        } else if (event.type === 'pickup_taken' && event.kind === 'heart') {
          const seat = event.playerId;
          if (seat >= 0 && seat < job.crew) {
            working[seat] = Math.min(maxHearts[seat], working[seat] + 1);
          }
        } else if (event.type === 'player_hurt' && event.playerId >= 0 && event.playerId < job.crew) {
          const seat = event.playerId;
          const before = working[seat];
          const after = Number(event.hearts);
          const loss = Number.isFinite(after) && before > after ? before - after : 1;
          const byId = event.byId;
          let category = 'arena';
          if (event.cause === 'boss') category = 'boss';
          else if (byId === seat) category = 'ownBomb';
          else if (Number.isInteger(byId) && byId >= 0 && byId < job.crew) category = 'crewmate';
          else if (Number.isInteger(byId) && byId >= 4 && byId < 8) category = 'rival';
          heartsLost[category] += loss;
          if (Number.isFinite(after)) working[seat] = after;
        }
      }
      const state = match.getState();
      for (let seat = 0; seat < job.crew; seat++) {
        const hearts = Number(state.players?.[seat]?.hearts);
        if (Number.isFinite(hearts)) previous[seat] = hearts;
      }
      result = match.getResult();
      if (result !== null) break;
    }
    const finalHash = hashState(match.snapshot());
    const cleared = result !== null
      && (roundEnd?.winnerTeam === 0 || result.winnerTeam === 0);
    return {
      finalHash,
      ticks: result !== null ? Number(result.ticks) || 0 : updates,
      updates,
      result,
      cleared,
      koEvents,
      koCauses,
      bossExposedEvents,
      bossDamageTotal,
      heartsLost,
      medals: Array.isArray(result?.medals) ? result.medals.slice() : [],
    };
  } finally {
    match.dispose();
  }
}

test('real short matches of each goal kind count events, keep state and match across jobs', async () => {
  const allGoalsPlan = planCampaign({ seeds: 1, crews: [1] });
  const byObjective = new Map();
  for (const job of allGoalsPlan) {
    if (!byObjective.has(job.objective)) byObjective.set(job.objective, job);
  }
  const goalJobs = ['lastStanding', 'demolish', 'survive', 'boss']
    .map((objective) => byObjective.get(objective));
  for (const job of goalJobs) assert.ok(job, 'the registry has every goal kind');
  const short = { maxUpdates: 3000, difficulty: 'normal' }; // long enough for a crew KO in one of the four
  let sawHurt = 0;
  let sawKo = 0;
  let sawBossExposed = 0;

  for (const job of goalJobs) {
    const record = playMatch(job, short);
    const beside = playBeside(job, short.maxUpdates);
    assert.equal(record.finalHash, beside.finalHash,
      `${job.stageId}: final hash is unchanged by counting`);
    assert.equal(record.ticks, beside.ticks, `${job.stageId}: ticks`);
    assert.equal(record.updates, beside.updates, `${job.stageId}: updates`);
    assert.equal(record.cleared, beside.cleared, `${job.stageId}: clear`);
    assert.deepEqual(record.medals, beside.medals, `${job.stageId}: medals`);
    assert.equal(record.crewKoCauses ? Object.values(record.crewKoCauses)
      .reduce((sum, value) => sum + value, 0) : 0, beside.koEvents,
    `${job.stageId}: crew KOs match player_ko events`);
    assert.deepEqual(record.crewKoCauses, beside.koCauses, `${job.stageId}: KO causes`);
    assert.equal(record.bossExposed, beside.bossExposedEvents,
      `${job.stageId}: boss exposures match boss_changed events`);
    assert.equal(record.bossDamage, beside.bossDamageTotal,
      `${job.stageId}: boss damage matches boss_hit events`);
    assert.deepEqual(record.heartsLost, beside.heartsLost,
      `${job.stageId}: hearts lost match player_hurt events`);
    sawHurt += Object.values(record.heartsLost).reduce((sum, value) => sum + value, 0);
    sawKo += beside.koEvents;
    sawBossExposed += record.bossExposed;
  }
  assert.ok(sawHurt > 0, 'the short matches include at least one hurt event');
  assert.ok(sawKo > 0, 'the short matches include at least one crew KO');
  assert.ok(sawBossExposed > 0, 'the short matches include at least one boss exposure');

  const goalStages = [...new Set(goalJobs.map((job) => job.stageId))];
  const plan = planCampaign({ seeds: 1, crews: [1], stageIds: goalStages });
  assert.equal(plan.length, 4);
  const meta = buildMeta(plan, { seeds: 1, difficulty: 'normal' });
  const one = await playAll(plan, 1, short);
  const two = await playAll(plan, 2, short);
  assert.equal(
    campaignReportJson(buildCampaignReport(two, meta)),
    campaignReportJson(buildCampaignReport(one, meta)),
    '1 and 2 jobs give the same JSON',
  );
});

test('a crew of bots earns the medals that the same match gives to human seats', () => {
  // The first match that is cleared with a medal, so that new balance numbers do not need a new seed here.
  let job = null;
  let record = null;
  for (job of planCampaign({ seeds: 20, crews: [4], stageIds: ['demo-1'] })) {
    record = playMatch(job);
    if (record.cleared && record.medals.length > 0) break;
  }
  assert.equal(record.cleared, true);
  assert.ok(record.medals.length > 0, 'this clear earns a medal');
  assert.equal(record.stars, starCount(true, record.medals));

  // The same match again, with the four bots sitting on human seats.
  const bots = [];
  createMatch(bareConfig(job), {
    ...MATCH_DEPS,
    createBot(options) {
      bots[options.playerId] = createBot(options);
      return bots[options.playerId];
    },
  });
  const config = bareConfig(job);
  for (let seat = 0; seat < job.crew; seat++) config.slots[seat].kind = 'human';
  const match = createMatch(config, MATCH_DEPS);
  while (match.getResult() === null) {
    const view = match.getView();
    const live = view.phase === 'playing' || view.phase === 'suddenDeath'
      || (view.phase === 'countdown' && view.phaseTicksLeft === 0);
    const state = match.getState();
    match.update(Array.from({ length: 4 }, (_, seat) => (
      live ? bots[seat].think(state) : createInputFrame()
    )));
  }
  const result = match.getResult();
  match.dispose();
  assert.equal(result.cleared, true);
  assert.equal(result.ticks, record.ticks, 'it is the same match');
  assert.deepEqual(record.medals, result.medals);
});

test('the command line rejects wrong arguments, unknown stages and bad crews', () => {
  assert.equal(defaultJobs() >= 1 && defaultJobs() <= 4, true);
  assert.throws(() => parseCampaignArgs(['--nope']), /unknown option/);
  assert.throws(() => parseCampaignArgs(['--seeds', '0']), /whole number/);
  assert.throws(() => parseCampaignArgs(['--seeds']), /needs a value/);
  assert.throws(() => parseCampaignArgs(['--crew', '5']), /crew must be 1 to 4/);
  assert.throws(() => parseCampaignArgs(['--crew', '0']), /crew must be 1 to 4/);
  assert.throws(() => parseCampaignArgs(['--crew', '1,5']), /crew must be 1 to 4/);
  assert.throws(() => parseCampaignArgs(['--stage', 'not-a-stage']), /unknown stage/);
  assert.throws(() => parseCampaignArgs(['--difficulty', 'legend']), /easy, normal, hard/);
  assert.throws(() => parseCampaignArgs(['--jobs', 'x']), /whole number/);
  assert.throws(() => parseCampaignArgs(['--shard', '4/3']), /must not exceed/);
  assert.throws(() => parseCampaignArgs(['--shard', 'zero']), /needs i\/n/);
  assert.throws(() => parseCampaignArgs(['--merge', 'only.json']), /at least two/);
  assert.equal(parseCampaignArgs([]).seeds, DEFAULT_SEEDS);
  assert.equal(parseCampaignArgs([]).difficulty, 'normal');
  assert.deepEqual(parseCampaignArgs(['--crew', '4,1,4']).crews, [4, 1]);
  assert.deepEqual(parseCampaignArgs(['--shard', '2/3']).shard, { index: 2, count: 3 });
  assert.equal(parseCampaignArgs(['--json', '--seeds', '3']).json, true);
  assert.equal(parseCampaignArgs(['--merge', 'a.json', 'b.json', '--json']).json, true);
  assert.ok(HELP.startsWith('Usage: node --import ./tools/three-loader.mjs tests/soak/campaign-report.mjs'));
});
