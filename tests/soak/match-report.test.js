// Tests for the Q1 match report: deterministic plan, pure statistics, sharding and real
// short matches. Uses only node:test and node:assert/strict and touches no files.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBot } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { ENUMS, MAX_SLOTS } from '../../src/contracts/constants.js';
import {
  createInputFrame, createMatchRules, createSlots, hashState,
} from '../../src/contracts/types.js';
import { createMatch } from '../../src/modes/index.js';
import { createSim } from '../../src/sim/index.js';
import {
  DEFAULT_MATCHES, MAX_UPDATES, WIN_BAND, buildReport, combinationsOfFour,
  computePlaces, createShardPayload, formatReport, isSelfKo, matchSeed, median, mergeShardPayloads,
  planMatches, quantile, reportJson, shardJson, shardPlan, shardRecords, wilsonInterval,
} from './report-lib.mjs';
import {
  HELP, defaultJobs, parseReportArgs, playAll, playMatch,
} from './match-report.mjs';

const ARENAS = [...listArenas()];
const CHARS = [...ENUMS.CharId];
const SHORT = { roundTicks: 1200 };

/** Builds report metadata with the real arena and character lists. */
function metaFor(matches, over = {}) {
  return {
    matches,
    difficulty: 'normal',
    classicStats: false,
    arenas: ARENAS,
    characters: CHARS,
    maxUpdates: MAX_UPDATES,
    ...over,
  };
}

/** Builds one made-up match record with four players on the given seats. */
function makeRecord(matchNumber, over = {}) {
  const seats = over.seats ?? CHARS.slice(0, 4);
  const arenaId = over.arenaId ?? ARENAS[(matchNumber - 1) % ARENAS.length];
  const outcome = over.outcome ?? 'win';
  const winnerSeat = outcome === 'win' ? (over.winnerSeat ?? 0) : null;
  const players = over.players ?? seats.map((charId, seat) => ({
    seat,
    charId,
    place: winnerSeat === seat ? 1 : ((seat - (winnerSeat ?? 0) + 4) % 4) + 1,
    koed: winnerSeat === seat ? 0 : 1,
    kos: (matchNumber + seat) % 3,
    ringOuts: (matchNumber + seat + 1) % 2,
    bonkKos: (matchNumber + seat) % 2,
    selfKos: seat === 0 && matchNumber % 5 === 0 ? 1 : 0,
    hearts: winnerSeat === seat ? 2 : 0,
    bestChain: (matchNumber + seat) % 4,
  }));
  const ticks = over.ticks ?? (outcome === 'timeout' ? MAX_UPDATES : 1800 + (matchNumber % 4) * 600);
  return {
    matchNumber,
    arenaId,
    seed: matchSeed(matchNumber),
    difficulty: 'normal',
    classicStats: false,
    seats: seats.slice(),
    outcome,
    winnerSeat,
    winnerCharId: winnerSeat === null ? null : seats[winnerSeat],
    ticks,
    updates: ticks + 300,
    reachedRing: over.reachedRing ?? (matchNumber % 3 === 0),
    blasts: over.blasts ?? (matchNumber % 5),
    koCauses: over.koCauses ?? (outcome === 'timeout' ? {} : {
      blast: matchNumber % 3,
      ringOut: matchNumber % 2,
      ring: matchNumber % 4 === 0 ? 1 : 0,
    }),
    koCount: 0,
    finalHash: '00000000',
    players,
  };
}

/** Builds a deterministic set of varied made-up records. */
function madeUpRecords(count) {
  return Array.from({ length: count }, (_, index) => {
    const matchNumber = index + 1;
    const outcome = matchNumber % 29 === 0 ? 'timeout'
      : (matchNumber % 10 === 0 ? 'draw' : 'win');
    const seats = Array.from({ length: 4 }, (_, seat) => CHARS[(matchNumber + seat) % CHARS.length]);
    return makeRecord(matchNumber, {
      seats,
      outcome,
      winnerSeat: matchNumber % 4,
      players: seats.map((charId, seat) => ({
        seat,
        charId,
        place: outcome === 'win' && seat === matchNumber % 4 ? 1 : (seat + 1),
        koed: outcome === 'win' && seat === matchNumber % 4 ? 0 : 1,
        kos: (matchNumber + seat) % 4,
        ringOuts: (matchNumber + seat) % 3,
        bonkKos: (matchNumber + seat) % 2,
        selfKos: matchNumber % 7 === 0 && seat === 1 ? 1 : 0,
        hearts: outcome === 'win' && seat === matchNumber % 4 ? 3 : 0,
        bestChain: (matchNumber * 2 + seat) % 6,
      })),
    });
  });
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

/** Builds the same all-bot config as playMatch, for independent state checks. */
function bareConfig(job) {
  const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'normal');
  for (let seat = 0; seat < 4; seat++) slots[seat].charId = job.seats[seat];
  return {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: job.arenaId,
    seed: job.seed,
    slots,
    roundsToWin: 1,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ chaos: 0, classicStats: false, ...SHORT }),
  };
}

test('the plan is balanced, deterministic and stable for 15, 30, 60 and 200 matches', () => {
  const combos = combinationsOfFour(CHARS);
  assert.equal(combos.length, 15);
  const plan200 = planMatches({ matches: DEFAULT_MATCHES, arenas: ARENAS, characters: CHARS });
  assert.equal(plan200.length, 200);

  for (const matches of [15, 30, 60, 200]) {
    const plan = matches === 200
      ? plan200
      : planMatches({ matches, arenas: ARENAS, characters: CHARS });
    assert.equal(plan.length, matches);
    assert.deepEqual(plan, planMatches({ matches, arenas: ARENAS, characters: CHARS }),
      `${matches}: plan is deterministic`);
    assert.deepEqual(plan, plan200.slice(0, matches), `${matches}: stable prefix order`);

    const groupCounts = new Map();
    const arenaCounts = new Map();
    const charMatches = Object.fromEntries(CHARS.map((id) => [id, 0]));
    const seatCounts = Object.fromEntries(CHARS.map((id) => [id, [0, 0, 0, 0]]));
    for (let index = 0; index < plan.length; index++) {
      const job = plan[index];
      assert.equal(job.matchNumber, index + 1, 'match numbers are 1..N in order');
      assert.equal(job.seed, matchSeed(job.matchNumber), 'seed comes from the match number');
      assert.ok(ARENAS.includes(job.arenaId), 'arena comes from listArenas() without graybox');
      assert.equal(job.seats.length, 4);
      assert.equal(new Set(job.seats).size, 4, 'no character appears twice in a match');
      for (const charId of job.seats) assert.ok(CHARS.includes(charId));
      const key = job.seats.slice().sort().join(',');
      assert.ok(combos.some((combo) => combo.slice().sort().join(',') === key), 'seats form a valid group');
      groupCounts.set(key, (groupCounts.get(key) ?? 0) + 1);
      arenaCounts.set(job.arenaId, (arenaCounts.get(job.arenaId) ?? 0) + 1);
      job.seats.forEach((charId, seat) => {
        seatCounts[charId][seat] += 1;
        charMatches[charId] += 1;
      });
    }
    assert.equal(groupCounts.size, 15, 'all 15 groups appear');
    const groupValues = [...groupCounts.values()];
    assert.ok(Math.max(...groupValues) - Math.min(...groupValues) <= 1,
      `${matches}: all 15 groups come up equally often as far as possible`);
    assert.equal(arenaCounts.size, ARENAS.length, 'every arena appears');
    const arenaValues = [...arenaCounts.values()];
    assert.ok(Math.max(...arenaValues) - Math.min(...arenaValues) <= 1,
      `${matches}: arenas are spread within one match`);
    const appearances = Object.values(charMatches);
    assert.ok(Math.max(...appearances) - Math.min(...appearances) <= 1,
      `${matches}: characters get near-equal numbers of matches`);
    for (const charId of CHARS) {
      const counts = seatCounts[charId];
      assert.ok(Math.max(...counts) - Math.min(...counts) <= 2,
        `${matches}: ${charId} seat counts ${counts.join(',')} differ by at most 2`);
    }
  }
  assert.equal(plan200.filter((job) => job.arenaId === ARENAS[0]).length, 34);
  assert.equal(plan200.filter((job) => job.arenaId === ARENAS[1]).length, 34);
  for (const arenaId of ARENAS.slice(2)) {
    assert.equal(plan200.filter((job) => job.arenaId === arenaId).length, 33);
  }
});

test('every group meets every arena, so no character is judged on friendlier arenas', () => {
  const pairs = new Set();
  for (const job of planMatches({ matches: 90, arenas: ARENAS, characters: CHARS })) {
    pairs.add(`${job.seats.slice().sort().join()} ${job.arenaId}`);
  }
  assert.equal(pairs.size, 90, '15 groups on 6 arenas, each pair once');

  const counts = new Map(CHARS.flatMap((id) => ARENAS.map((arenaId) => [`${id} ${arenaId}`, 0])));
  for (const job of planMatches({ matches: 200, arenas: ARENAS, characters: CHARS })) {
    for (const id of job.seats) counts.set(`${id} ${job.arenaId}`, counts.get(`${id} ${job.arenaId}`) + 1);
  }
  const values = [...counts.values()];
  assert.ok(Math.max(...values) - Math.min(...values) <= 4, `matches per character and arena: ${values}`);
});

test('a self KO needs an own hit inside the credit time and nobody else credited', () => {
  const ko = { playerId: 2, byId: null, tick: 1000 };
  assert.equal(isSelfKo(ko, { byId: 2, tick: 1000 }, 180), true);
  assert.equal(isSelfKo(ko, { byId: 2, tick: 821 }, 180), true);
  assert.equal(isSelfKo(ko, { byId: 2, tick: 820 }, 180), false);
  assert.equal(isSelfKo(ko, { byId: 1, tick: 1000 }, 180), false);
  assert.equal(isSelfKo(ko, null, 180), false);
  assert.equal(isSelfKo({ ...ko, byId: 1 }, { byId: 2, tick: 990 }, 180), false);
});

test('a round without a winner is counted as a draw and not played again', () => {
  const job = planMatches({ matches: 1, arenas: ARENAS, characters: CHARS })[0];
  // Everybody starts far below the arena: all four fall out on the first live tick, with equal points.
  const createFallingSim = (...args) => {
    const sim = createSim(...args);
    for (const player of sim.getState().players) player.pos.y = -1000;
    return sim;
  };
  const deps = { createSim: createFallingSim, createBot, getArena };
  const record = playMatch(job, SHORT, deps);
  assert.equal(record.outcome, 'draw');
  assert.equal(record.winnerSeat, null);
  assert.equal(record.koCount, 4);
  assert.deepEqual(record.koCauses, { ringOut: 4 });
  assert.deepEqual(record.players.map((player) => player.place), [1, 1, 1, 1]);
  assert.deepEqual(record.players.map((player) => player.selfKos), [0, 0, 0, 0]);
  assert.equal(record.ticks, 1);
  assert.equal(buildReport([record], metaFor(1)).totals.draws, 1);
});

test('Wilson intervals match two hand-worked values and n=0 stays finite', () => {
  const eightOfTen = wilsonInterval(8, 10);
  assert.ok(Math.abs(eightOfTen.low - 0.49015684672072335) < 1e-12);
  assert.ok(Math.abs(eightOfTen.high - 0.9433190520193067) < 1e-12);
  const oneOfFive = wilsonInterval(1, 5);
  assert.ok(Math.abs(oneOfFive.low - 0.03622316096978745) < 1e-12);
  assert.ok(Math.abs(oneOfFive.high - 0.6244717358814613) < 1e-12);
  assert.deepEqual(wilsonInterval(0, 0), { low: 0, high: 0 });
  assert.deepEqual(wilsonInterval(0, -1), { low: 0, high: 0 });
});

test('places share first among survivors and tie on a double KO', () => {
  assert.deepEqual(
    computePlaces(4, [{ seat: 0, tick: 10 }, { seat: 1, tick: 20 }, { seat: 2, tick: 20 }, { seat: 3, tick: 30 }]),
    [4, 2, 2, 1],
  );
  assert.deepEqual(
    computePlaces(4, [{ seat: 0, tick: 10 }, { seat: 1, tick: 20 }]),
    [4, 3, 1, 1],
  );
  assert.deepEqual(
    computePlaces(4, [{ seat: 0, tick: 5 }, { seat: 1, tick: 5 }, { seat: 2, tick: 5 }, { seat: 3, tick: 5 }]),
    [1, 1, 1, 1],
  );

  const seats = ['tuggs', 'pipla', 'mox', 'dob'];
  const places = computePlaces(4, [{ seat: 0, tick: 10 }, { seat: 1, tick: 20 }, { seat: 2, tick: 20 }, { seat: 3, tick: 30 }]);
  const players = seats.map((charId, seat) => ({
    seat, charId, place: places[seat], koed: seat === 3 ? 0 : 1,
    kos: 0, ringOuts: 0, bonkKos: 0, selfKos: 0, hearts: seat === 3 ? 1 : 0, bestChain: 0,
  }));
  const report = buildReport([
    makeRecord(1, { seats, players, outcome: 'win', winnerSeat: 3 }),
  ], metaFor(1));
  const byChar = Object.fromEntries(report.characters.map((row) => [row.charId, row]));
  assert.equal(byChar.tuggs.meanPlace, 4);
  assert.equal(byChar.pipla.meanPlace, 2);
  assert.equal(byChar.mox.meanPlace, 2);
  assert.equal(byChar.dob.meanPlace, 1);
});

test('medians handle odd and even counts and empty input', () => {
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([9, 1, 5, 3]), 4);
  assert.equal(median([]), 0);
  assert.equal(quantile([], 0.9), 0);
  assert.equal(quantile([1, 2, 3, 4], 0.9), 3.7);
});

test('made-up results give known win rates, draws, timeouts and per-match numbers', () => {
  const seats = ['tuggs', 'pipla', 'mox', 'dob'];
  const balancedPlayers = (winnerSeat, extra = {}) => seats.map((charId, seat) => ({
    seat,
    charId,
    place: winnerSeat === seat ? 1 : ((seat + 2) % 4) + 1,
    koed: winnerSeat === seat ? 0 : 1,
    kos: seat === 0 ? 2 : seat === 1 ? 1 : 0,
    ringOuts: seat === 0 ? 1 : 0,
    bonkKos: seat === 1 ? 1 : 0,
    selfKos: seat === 2 ? 1 : 0,
    hearts: winnerSeat === seat ? 3 : 0,
    bestChain: seat + 1,
    ...extra,
  }));
  const records = [
    makeRecord(1, { arenaId: 'mossgear', seats, outcome: 'win', winnerSeat: 0, players: balancedPlayers(0), ticks: 3600 }),
    makeRecord(2, { arenaId: 'mossgear', seats, outcome: 'win', winnerSeat: 1, players: balancedPlayers(1), ticks: 1800 }),
    makeRecord(3, { arenaId: 'mossgear', seats, outcome: 'draw', players: balancedPlayers(-1), ticks: 7200, reachedRing: true }),
    makeRecord(4, { arenaId: 'mossgear', seats, outcome: 'timeout', players: balancedPlayers(-1), ticks: MAX_UPDATES, reachedRing: true }),
  ];
  const report = buildReport(records, metaFor(4));
  assert.equal(report.totals.matches, 4);
  assert.equal(report.totals.wins, 2);
  assert.equal(report.totals.draws, 1);
  assert.equal(report.totals.timeouts, 1);
  assert.equal(report.totals.wins + report.totals.draws + report.totals.timeouts, 4);
  assert.equal(report.totals.timeoutsList.length, 1);
  assert.equal(report.totals.timeoutsList[0].matchNumber, 4);

  const byChar = Object.fromEntries(report.characters.map((row) => [row.charId, row]));
  assert.equal(byChar.tuggs.matches, 4);
  assert.equal(byChar.tuggs.wins, 1);
  assert.equal(byChar.tuggs.winRate, 0.25);
  assert.equal(byChar.pipla.wins, 1);
  assert.equal(byChar.mox.wins, 0);
  assert.equal(byChar.dob.wins, 0);
  assert.equal(byChar.tuggs.kosPerMatch, 2);
  assert.equal(byChar.tuggs.ringOutsPerMatch, 1);
  assert.equal(byChar.pipla.bonkKosPerMatch, 1);
  assert.equal(byChar.mox.selfKos, 4);
  assert.equal(byChar.tuggs.heartsLeft, 3 / 4);
  assert.equal(byChar.tuggs.bestChain, 1);

  const arena = report.arenas.find((row) => row.arenaId === 'mossgear');
  assert.equal(arena.matches, 4);
  assert.equal(arena.draws, 1);
  assert.equal(arena.timeouts, 1);
  assert.equal(arena.medianSeconds, median([60, 30, 120, 1200]));
  assert.equal(arena.p90Seconds, quantile([60, 30, 120, 1200], 0.9));
  assert.equal(arena.reachedRingShare, 0.5);
  assert.equal(arena.seats[0].wins, 1);
  assert.equal(arena.seats[1].wins, 1);
  assert.equal(arena.seats[0].winRate, 0.25);
  assert.equal(report.totals.roundLengthMedianSeconds, median([60, 30, 120, 1200]));
  assert.equal(report.totals.blastsPerMatch, report.totals.blasts / 4);
  assert.equal(report.longest[0].matchNumber, 4);
  assert.ok(formatReport(report).includes('## Outside the band'));
});

test('empty input produces finite zeroes instead of NaN', () => {
  const report = buildReport([], metaFor(0));
  assertAllFinite(report);
  assert.equal(report.totals.matches, 0);
  assert.equal(report.totals.wins, 0);
  assert.equal(report.totals.draws, 0);
  assert.equal(report.totals.timeouts, 0);
  assert.equal(report.totals.blastsPerMatch, 0);
  assert.equal(report.totals.roundLengthMedianSeconds, 0);
  assert.equal(report.totals.roundLengthP90Seconds, 0);
  assert.equal(report.totals.reachedRingShare, 0);
  for (const row of report.characters) {
    assert.equal(row.matches, 0);
    assert.equal(row.winRate, 0);
    assert.deepEqual(row.wilson, { low: 0, high: 0 });
    assert.equal(row.meanPlace, 0);
    assert.equal(row.heartsLeft, 0);
    assert.equal(row.bestChain, 0);
  }
  for (const row of report.seats) {
    assert.equal(row.matches, 0);
    assert.equal(row.winRate, 0);
    assert.deepEqual(row.wilson, { low: 0, high: 0 });
  }
  for (const row of report.arenas) {
    assert.equal(row.matches, 0);
    assert.equal(row.medianSeconds, 0);
    assert.equal(row.p90Seconds, 0);
  }
  assert.equal(report.outsideBand.characters.length, 0);
  assert.equal(report.outsideBand.seats.length, 0);
  assert.equal(report.outsideBand.arenas.length, 0);
  assert.ok(!JSON.stringify(report).includes('NaN'));
});

test('outside-band entries carry numbers and whether the Wilson interval alone is outside', () => {
  const records = Array.from({ length: 10 }, (_, index) => makeRecord(index + 1, {
    seats: ['tuggs', 'pipla', 'mox', 'dob'],
    outcome: 'win',
    winnerSeat: 0,
  }));
  const report = buildReport(records, metaFor(10));
  const tuggs = report.outsideBand.characters.find((row) => row.id === 'tuggs');
  assert.ok(tuggs, 'tuggs wins 100% and is over the band');
  assert.equal(tuggs.matches, 10);
  assert.equal(tuggs.wins, 10);
  assert.equal(tuggs.bound, 'over');
  assert.equal(tuggs.winRate, 1);
  assert.equal(tuggs.intervalOutside, true);
  assert.equal(tuggs.wilson.low > WIN_BAND.high, true);
  const seat0 = report.outsideBand.seats.find((row) => row.seat === 0);
  assert.equal(seat0.bound, 'over');
  assert.equal(seat0.intervalOutside, true);
  const shortArena = makeRecord(1, { arenaId: 'mossgear', ticks: 300 });
  const shortReport = buildReport(
    Array.from({ length: 10 }, (_, index) => ({ ...shortArena, matchNumber: index + 1 })),
    metaFor(10, { arenas: ['mossgear'] }),
  );
  assert.equal(shortReport.outsideBand.arenas[0].bound, 'under');
  assert.equal(shortReport.outsideBand.arenas[0].medianSeconds, 5);
});

test('shards 1/3, 2/3 and 3/3 merge to the same JSON as one run on 60 made-up results', () => {
  const records = madeUpRecords(60);
  const meta = metaFor(60);
  const single = reportJson(buildReport(records, meta));
  const shards = [1, 2, 3].map((index) => createShardPayload(
    shardRecords(records, index, 3),
    meta,
    index,
    3,
  ));
  assert.equal(shards.reduce((sum, shard) => sum + shard.records.length, 0), 60);
  const merged = mergeShardPayloads([shards[2], shards[0], shards[1]]);
  assert.deepEqual(merged.meta, meta);
  assert.equal(reportJson(buildReport(merged.records, merged.meta)), single);
  assert.equal(shardJson(shards[0]).endsWith('\n'), true);
  assert.throws(() => mergeShardPayloads([shards[0], shards[1]]), /expected 3 shards/);
  assert.throws(() => mergeShardPayloads([shards[0], shards[1], shards[1]]), /duplicate shard/);
});

test('shards merge to the same JSON on three real short matches', () => {
  const plan = planMatches({ matches: 3, arenas: ARENAS, characters: CHARS });
  const records = plan.map((job) => playMatch(job, SHORT));
  const meta = metaFor(3);
  const single = reportJson(buildReport(records, meta));
  const shards = [1, 2, 3].map((index) => createShardPayload(
    shardRecords(records, index, 3),
    meta,
    index,
    3,
  ));
  assert.deepEqual(shards.map((shard) => shard.records.length), [1, 1, 1]);
  const merged = mergeShardPayloads(shards);
  assert.equal(reportJson(buildReport(merged.records, merged.meta)), single);
  const report = buildReport(records, meta);
  assert.equal(report.totals.wins + report.totals.draws + report.totals.timeouts, 3);
  assert.equal(report.totals.matches, 3);
});

test('real matches with 1 and 2 worker threads give the same JSON', async () => {
  const plan = planMatches({ matches: 2, arenas: ARENAS, characters: CHARS });
  const one = await playAll(plan, 1, { ...SHORT });
  const two = await playAll(plan, 2, { ...SHORT });
  const meta = metaFor(2);
  assert.equal(reportJson(buildReport(two, meta)), reportJson(buildReport(one, meta)));
});

test('counting does not change a match: same final hash and every counted KO is a player_ko event', () => {
  const job = planMatches({ matches: 1, arenas: ARENAS, characters: CHARS })[0];
  const beforeJob = JSON.stringify(job);
  const options = { ...SHORT, difficulty: 'normal', classicStats: false };
  const record = playMatch(job, options);
  assert.equal(JSON.stringify(job), beforeJob, 'the plan entry is not mutated');

  const match = createMatch(bareConfig(job), { createSim, createBot, getArena });
  const idle = Array.from({ length: MAX_SLOTS }, () => createInputFrame());
  let updates = 0;
  let koEvents = 0;
  let blastEvents = 0;
  let result = null;
  while (updates < MAX_UPDATES) {
    const events = match.update(idle);
    updates += 1;
    for (const event of events) {
      if (event.type === 'player_ko') koEvents += 1;
      if (event.type === 'blast') blastEvents += 1;
    }
    result = match.getResult();
    if (result !== null) break;
  }
  const withoutCounting = hashState(match.snapshot());
  const ticks = result !== null ? result.ticks : updates;
  match.dispose();

  assert.equal(record.finalHash, withoutCounting, 'final state hash is unchanged by counting');
  assert.equal(record.koCount, koEvents, 'counted KOs equal player_ko events');
  assert.equal(Object.values(record.koCauses).reduce((sum, value) => sum + value, 0), koEvents);
  assert.equal(record.players.reduce((sum, player) => sum + player.koed, 0), koEvents);
  assert.equal(record.blasts, blastEvents);
  assert.equal(record.ticks, ticks);
  assert.equal(record.updates, updates);
});

test('the command line rejects wrong arguments and help mentions the usage', () => {
  assert.equal(defaultJobs() >= 1 && defaultJobs() <= 4, true);
  assert.throws(() => parseReportArgs(['--nope']), /unknown option/);
  assert.throws(() => parseReportArgs(['--matches', '0']), /whole number/);
  assert.throws(() => parseReportArgs(['--matches']), /needs a value/);
  assert.throws(() => parseReportArgs(['--difficulty', 'legend']), /easy, normal, hard/);
  assert.throws(() => parseReportArgs(['--jobs', 'x']), /whole number/);
  assert.throws(() => parseReportArgs(['--shard', '4/3']), /must not exceed/);
  assert.throws(() => parseReportArgs(['--shard', 'zero']), /needs i\/n/);
  assert.throws(() => parseReportArgs(['--merge', 'only.json']), /at least two/);
  assert.equal(parseReportArgs([]).matches, DEFAULT_MATCHES);
  assert.equal(parseReportArgs([]).difficulty, 'normal');
  assert.equal(parseReportArgs(['--merge', 'a.json', 'b.json']).json, false, 'merge prints the tables');
  assert.equal(parseReportArgs(['--merge', 'a.json', 'b.json', '--json']).json, true);
  assert.equal(parseReportArgs(['--classic', '--matches', '7']).classic, true);
  assert.deepEqual(parseReportArgs(['--shard', '2/3']).shard, { index: 2, count: 3 });
  assert.ok(HELP.startsWith('Usage: node --import ./tools/three-loader.mjs tests/soak/match-report.mjs'));
});

test('shardPlan covers every job once and preserves plan order', () => {
  const plan = planMatches({ matches: 30, arenas: ARENAS, characters: CHARS });
  const parts = [1, 2, 3].map((index) => shardPlan(plan, index, 3));
  const all = parts.flat().map((job) => job.matchNumber).sort((a, b) => a - b);
  assert.deepEqual(all, plan.map((job) => job.matchNumber));
  for (const part of parts) {
    assert.deepEqual(part.map((job) => job.matchNumber), [...part.map((job) => job.matchNumber)].sort((a, b) => a - b));
  }
});
