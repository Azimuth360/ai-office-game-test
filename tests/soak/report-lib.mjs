// Pure planning, sharding, statistics and text formatting for the FUSE RIOT match report.
// This module has no clock, randomness, I/O or worker code, so every result is a function
// of its arguments only.
import { ENUMS, TICK_RATE } from '../../src/contracts/constants.js';

/** Default number of matches in a report. */
export const DEFAULT_MATCHES = 200;
/** A match without a result after this many updates counts as a timeout. */
export const MAX_UPDATES = 72000;
/** Two-sided 95% normal quantile used by the Wilson interval. */
export const WILSON_Z = 1.96;
/** Share band for character and seat win rates. */
export const WIN_BAND = Object.freeze({ low: 0.15, high: 0.35 });
/** Median round-length band in seconds. */
export const ROUND_BAND = Object.freeze({ low: 15, high: 75 });
/** Marker and version of a shard JSON file. */
export const SHARD_FORMAT = 'fuse-riot-match-report-shard';
export const SHARD_VERSION = 1;
/** Marker and version of the final report JSON. */
export const REPORT_FORMAT = 'fuse-riot-match-report';
export const REPORT_VERSION = 1;

const ALL_PERMS = (() => {
  const out = [];
  const permute = (arr, at) => {
    if (at === arr.length) {
      out.push(arr.slice());
      return;
    }
    for (let i = at; i < arr.length; i++) {
      const copy = arr.slice();
      [copy[at], copy[i]] = [copy[i], copy[at]];
      permute(copy, at + 1);
    }
  };
  permute([0, 1, 2, 3], 0);
  return out;
})();

/**
 * All four-character combinations of `characters`, in stable lexicographic order.
 * @param {string[]} characters Character ids in the order to combine.
 * @returns {string[][]} Each combination has four distinct ids.
 */
export function combinationsOfFour(characters) {
  const combos = [];
  const n = characters.length;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      for (let c = b + 1; c < n; c++) {
        for (let d = c + 1; d < n; d++) {
          combos.push([characters[a], characters[b], characters[c], characters[d]]);
        }
      }
    }
  }
  return combos;
}

/**
 * Character combinations ordered in perfect-matching rounds for six characters, so every
 * prefix (and therefore every match count) gives each character as near-equal a number of
 * matches as possible. Other character counts fall back to lexicographic order.
 * @param {string[]} characters Character ids.
 * @returns {string[][]} Four-character combinations in stable order.
 */
function orderedCombinations(characters) {
  const lex = combinationsOfFour(characters);
  if (characters.length !== 6) return lex;
  const byOmitted = new Map();
  for (const combo of lex) {
    const omitted = characters.filter((id) => !combo.includes(id)).slice().sort();
    byOmitted.set(omitted.join('\u0000'), combo);
  }
  const rotation = [0, 1, 2, 3, 4];
  const ordered = [];
  for (let round = 0; round < 5; round++) {
    const pairs = [[5, rotation[0]], [rotation[1], rotation[4]], [rotation[2], rotation[3]]];
    for (const pair of pairs) {
      const key = pair.slice().sort().map((index) => characters[index]).sort().join('\u0000');
      ordered.push(byOmitted.get(key));
    }
    rotation.unshift(rotation.pop());
  }
  return ordered;
}

/**
 * The uint32 match seed derived only from the 1-based match number.
 * @param {number} matchNumber 1-based match number.
 * @returns {number} A uint32 seed.
 */
export function matchSeed(matchNumber) {
  const n = Number(matchNumber);
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`matchNumber must be a whole number above 0, got ${matchNumber}`);
  return (0x51a7c0de + Math.imul(n, 0x9e3779b1)) >>> 0;
}

/**
 * The index of the character group for one match. The six-character order is made of five
 * rounds of three groups, and inside a round one place always leaves out the same character.
 * Six arenas also repeat every two rounds. Turning each round by its own number breaks that
 * tie: every group then meets every arena once in 90 matches.
 * @param {number} index 0-based match index.
 * @param {number} groupCount Number of groups.
 * @param {number} characterCount Number of characters.
 * @returns {number} Index into orderedCombinations.
 */
function groupIndex(index, groupCount, characterCount) {
  if (characterCount !== 6) return index % groupCount;
  const round = Math.floor(index / 3);
  return 3 * (round % 5) + (index + round) % 3;
}

/**
 * Picks the seat order for one combination that keeps each character's seat counts
 * as even as possible. Ties go to the first permutation in stable order.
 * @param {string[]} combo Four character ids.
 * @param {Record<string, number[]>} seatCounts Running counts per character and seat.
 * @returns {string[]} Character ids indexed by seat.
 */
function balancedSeating(combo, seatCounts) {
  let best = null;
  let bestScore = Infinity;
  for (const perm of ALL_PERMS) {
    for (let seat = 0; seat < 4; seat++) seatCounts[combo[perm[seat]]][seat] += 1;
    let score = 0;
    for (const charId of combo) {
      const counts = seatCounts[charId];
      score += Math.max(...counts) - Math.min(...counts);
    }
    for (let seat = 0; seat < 4; seat++) seatCounts[combo[perm[seat]]][seat] -= 1;
    if (score < bestScore) {
      bestScore = score;
      best = perm.map((index) => combo[index]);
    }
  }
  for (let seat = 0; seat < 4; seat++) seatCounts[best[seat]][seat] += 1;
  return best;
}

/**
 * Builds the deterministic match plan. The first `matches` entries are a prefix of any
 * larger plan, and each match number always gets the same seed and character group.
 *
 * @param {object} [options] Plan options.
 * @param {number} [options.matches] Number of matches (default 200).
 * @param {string[]} [options.arenas] Arena ids, cycled evenly (default every non-graybox ArenaId).
 * @param {string[]} [options.characters] Character ids (default all six CharIds).
 * @returns {{matchNumber: number, arenaId: string, seed: number, seats: string[]}[]} The plan.
 */
export function planMatches(options = {}) {
  const matches = options.matches ?? DEFAULT_MATCHES;
  if (!Number.isInteger(matches) || matches < 1) {
    throw new RangeError(`matches must be a whole number above 0, got ${matches}`);
  }
  const arenas = options.arenas ?? ENUMS.ArenaId.filter((id) => id !== 'graybox');
  const characters = options.characters ?? ENUMS.CharId;
  if (!Array.isArray(arenas) || arenas.length === 0) throw new RangeError('planMatches: arenas must not be empty');
  if (!Array.isArray(characters) || characters.length < 4) {
    throw new RangeError('planMatches: at least four characters are needed');
  }
  const combos = orderedCombinations(characters);
  const seatCounts = Object.fromEntries(characters.map((id) => [id, [0, 0, 0, 0]]));
  const plan = [];
  for (let index = 0; index < matches; index++) {
    const matchNumber = index + 1;
    const combo = combos[groupIndex(index, combos.length, characters.length)];
    plan.push({
      matchNumber,
      arenaId: arenas[index % arenas.length],
      seed: matchSeed(matchNumber),
      seats: balancedSeating(combo, seatCounts),
    });
  }
  return plan;
}

/**
 * Selects one shard of a plan. Shards interleave by match number so every arena and
 * character group is spread across them.
 * @param {object[]} plan A plan from planMatches.
 * @param {number} index 1-based shard index.
 * @param {number} count Total shard count.
 * @returns {object[]} The shard's jobs in plan order.
 */
export function shardPlan(plan, index, count) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError(`shard count must be at least 1, got ${count}`);
  if (!Number.isInteger(index) || index < 1 || index > count) {
    throw new RangeError(`shard index must be 1-${count}, got ${index}`);
  }
  return plan.filter((job) => ((job.matchNumber - 1) % count) === (index - 1));
}

/**
 * Selects one interleaved shard of already-built match records.
 * @param {object[]} records Match records.
 * @param {number} index 1-based shard index.
 * @param {number} count Total shard count.
 * @returns {object[]} Selected records sorted by match number.
 */
export function shardRecords(records, index, count) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError(`shard count must be at least 1, got ${count}`);
  if (!Number.isInteger(index) || index < 1 || index > count) {
    throw new RangeError(`shard index must be 1-${count}, got ${index}`);
  }
  return records
    .filter((record) => ((record.matchNumber - 1) % count) === (index - 1))
    .slice()
    .sort((a, b) => a.matchNumber - b.matchNumber);
}

/**
 * Wraps one shard's records in the JSON payload printed by --shard.
 * @param {object[]} records The shard's match records.
 * @param {object} meta Report metadata shared by every shard.
 * @param {number} index 1-based shard index.
 * @param {number} count Total shard count.
 * @returns {object} A shard payload.
 */
export function createShardPayload(records, meta, index, count) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError(`shard count must be at least 1, got ${count}`);
  if (!Number.isInteger(index) || index < 1 || index > count) {
    throw new RangeError(`shard index must be 1-${count}, got ${index}`);
  }
  const sorted = records.slice().sort((a, b) => a.matchNumber - b.matchNumber);
  return {
    format: SHARD_FORMAT,
    version: SHARD_VERSION,
    meta,
    shard: { index, count },
    records: sorted,
  };
}

/**
 * Merges shard payloads back into one ordered record list and its metadata.
 * @param {object[]} payloads Shard payloads, in any order.
 * @returns {{meta: object, records: object[]}} Merged metadata and records.
 */
export function mergeShardPayloads(payloads) {
  if (!Array.isArray(payloads) || payloads.length === 0) {
    throw new TypeError('mergeShardPayloads: at least one shard is required');
  }
  const first = payloads[0];
  if (!first || first.format !== SHARD_FORMAT || first.version !== SHARD_VERSION) {
    throw new TypeError('mergeShardPayloads: not a match-report shard payload');
  }
  const count = first.shard?.count;
  if (!Number.isInteger(count) || count < 1) throw new TypeError('mergeShardPayloads: invalid shard count');
  const metaText = JSON.stringify(first.meta);
  const seen = new Set();
  const records = [];
  for (const payload of payloads) {
    if (!payload || payload.format !== SHARD_FORMAT || payload.version !== SHARD_VERSION) {
      throw new TypeError('mergeShardPayloads: not a match-report shard payload');
    }
    if (payload.shard?.count !== count) throw new TypeError('mergeShardPayloads: shard counts differ');
    if (JSON.stringify(payload.meta) !== metaText) throw new TypeError('mergeShardPayloads: shard metadata differs');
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
  records.sort((a, b) => a.matchNumber - b.matchNumber);
  const expected = first.meta?.matches;
  if (Number.isInteger(expected)) {
    if (records.length !== expected) {
      throw new TypeError(`mergeShardPayloads: expected ${expected} records, got ${records.length}`);
    }
    for (let i = 0; i < records.length; i++) {
      if (records[i].matchNumber !== i + 1) {
        throw new TypeError(`mergeShardPayloads: missing or duplicate match ${i + 1}`);
      }
    }
  }
  return { meta: first.meta, records };
}

/**
 * The 95% Wilson score interval for a win rate.
 * @param {number} wins Number of wins.
 * @param {number} n Number of matches.
 * @param {number} [z] Normal quantile (default 1.96).
 * @returns {{low: number, high: number}} Clamped interval; {low: 0, high: 0} for n <= 0.
 */
export function wilsonInterval(wins, n, z = WILSON_Z) {
  if (!(n > 0)) return { low: 0, high: 0 };
  const p = wins / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n) / denom;
  return {
    low: Math.max(0, center - margin),
    high: Math.min(1, center + margin),
  };
}

/**
 * Linear-interpolated quantile (R-7). Empty input returns 0 instead of NaN.
 * @param {number[]} values Numbers.
 * @param {number} p Fraction in [0, 1].
 * @returns {number} The quantile.
 */
export function quantile(values, p) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const clamped = Math.min(1, Math.max(0, p));
  const position = (sorted.length - 1) * clamped;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const fraction = position - lower;
  return sorted[lower] + (sorted[upper] - sorted[lower]) * fraction;
}

/**
 * Median of a list; the mean of the two middle values for an even count.
 * @param {number[]} values Numbers.
 * @returns {number} The median, or 0 for empty input.
 */
export function median(values) {
  return quantile(values, 0.5);
}

/**
 * Places from elimination ticks. Survivors share first place; players eliminated on the
 * same tick tie. A player's place is 1 plus the number of players who outlasted them.
 * @param {number} seatCount Number of seats (four in the report).
 * @param {{seat: number, tick: number}[]} koEvents One entry per KO, with the tick it happened.
 * @returns {number[]} Place indexed by seat, starting at 1.
 */
export function computePlaces(seatCount, koEvents) {
  const eliminatedAt = new Array(seatCount).fill(null);
  for (const event of koEvents) {
    const seat = event.seat ?? event.playerId;
    if (!Number.isInteger(seat) || seat < 0 || seat >= seatCount) {
      throw new RangeError(`computePlaces: invalid seat ${seat}`);
    }
    if (eliminatedAt[seat] === null) eliminatedAt[seat] = event.tick ?? event.order ?? 0;
  }
  const survivors = eliminatedAt.filter((tick) => tick === null).length;
  return eliminatedAt.map((tick) => {
    if (tick === null) return 1;
    let later = survivors;
    for (const other of eliminatedAt) {
      if (other !== null && other > tick) later += 1;
    }
    return later + 1;
  });
}

/**
 * Whether a KO was the player's own doing. The game never names the player itself in
 * player_ko.byId, so this looks at the last hit: nobody else is credited, and the player hurt
 * itself no longer ago than the game keeps a credit. A fall long after an own blast is a
 * plain fall.
 * @param {{byId: number|null, playerId: number, tick: number}} ko A player_ko event.
 * @param {{byId: number|null, tick: number}|null} lastHit The player's last player_hurt event.
 * @param {number} creditTicks PLAYER.creditTicks.
 * @returns {boolean} True for a self KO.
 */
export function isSelfKo(ko, lastHit, creditTicks) {
  return ko.byId === null && lastHit !== null && lastHit.byId === ko.playerId
    && ko.tick - lastHit.tick < creditTicks;
}

/**
 * Sums KO-cause maps into one map that always contains every KoCause in enum order.
 * @param {{koCauses?: Record<string, number>}[]} records Match records.
 * @returns {Record<string, number>} Cause counts.
 */
export function sumKoCauses(records) {
  const totals = Object.fromEntries(ENUMS.KoCause.map((cause) => [cause, 0]));
  for (const record of records) {
    const causes = record.koCauses ?? {};
    for (const cause of ENUMS.KoCause) {
      totals[cause] += causes[cause] ?? 0;
    }
  }
  return totals;
}

/**
 * Builds the full report from match records. Pure and order-stable.
 * @param {object[]} records Match records.
 * @param {object} [meta] Report metadata: matches, difficulty, classicStats, arenas, characters.
 * @returns {object} The report object printed by --json and consumed by formatting.
 */
export function buildReport(records, meta = {}) {
  const list = Array.isArray(records) ? records.slice().sort((a, b) => a.matchNumber - b.matchNumber) : [];
  const characters = meta.characters ?? ENUMS.CharId;
  const arenas = meta.arenas ?? ENUMS.ArenaId.filter((id) => id !== 'graybox');
  for (const record of list) {
    if (!['win', 'draw', 'timeout'].includes(record.outcome)) {
      throw new TypeError(`buildReport: match ${record.matchNumber} has invalid outcome "${record.outcome}"`);
    }
  }

  const charRows = new Map(characters.map((charId) => [charId, {
    charId, matches: 0, wins: 0, placeSum: 0, kos: 0, ringOuts: 0, bonkKos: 0,
    selfKos: 0, hearts: 0, bestChain: 0,
  }]));
  const seatRows = Array.from({ length: 4 }, (_, seat) => ({ seat, matches: 0, wins: 0 }));
  const arenaRows = new Map(arenas.map((arenaId) => [arenaId, {
    arenaId, records: [], seats: Array.from({ length: 4 }, (_, seat) => ({ seat, matches: 0, wins: 0 })),
  }]));
  const ensureArena = (arenaId) => {
    if (!arenaRows.has(arenaId)) {
      arenaRows.set(arenaId, {
        arenaId, records: [], seats: Array.from({ length: 4 }, (_, seat) => ({ seat, matches: 0, wins: 0 })),
      });
    }
    return arenaRows.get(arenaId);
  };

  let wins = 0;
  let draws = 0;
  let timeouts = 0;
  let reachedRingCount = 0;
  let blastTotal = 0;
  const lengths = [];
  const timeoutList = [];

  for (const record of list) {
    if (record.outcome === 'win') wins += 1;
    else if (record.outcome === 'draw') draws += 1;
    else timeouts += 1;
    const seconds = Math.max(0, Number(record.ticks) || 0) / TICK_RATE;
    lengths.push(seconds);
    if (record.reachedRing) reachedRingCount += 1;
    blastTotal += Number(record.blasts) || 0;
    if (record.outcome === 'timeout') {
      timeoutList.push({
        matchNumber: record.matchNumber, arenaId: record.arenaId, seed: record.seed,
      });
    }
    const winnerSeat = record.outcome === 'win' ? record.winnerSeat : null;
    const winnerChar = winnerSeat !== null && winnerSeat !== undefined
      ? (record.seats?.[winnerSeat] ?? record.winnerCharId ?? null)
      : null;
    for (const row of seatRows) {
      row.matches += 1;
      if (winnerSeat === row.seat) row.wins += 1;
    }
    const arena = ensureArena(record.arenaId);
    arena.records.push(record);
    for (const row of arena.seats) {
      row.matches += 1;
      if (winnerSeat === row.seat) row.wins += 1;
    }
    for (const player of record.players ?? []) {
      const seat = player.seat;
      const charId = player.charId ?? record.seats?.[seat];
      const row = charRows.get(charId);
      if (!row) continue;
      row.matches += 1;
      if (record.outcome === 'win' && winnerChar === charId) row.wins += 1;
      row.placeSum += Number(player.place) || 0;
      row.kos += Number(player.kos) || 0;
      row.ringOuts += Number(player.ringOuts) || 0;
      row.bonkKos += Number(player.bonkKos) || 0;
      row.selfKos += Number(player.selfKos) || 0;
      row.hearts += Number(player.hearts) || 0;
      row.bestChain += Number(player.bestChain) || 0;
    }
  }

  const characterStats = characters.map((charId) => {
    const row = charRows.get(charId);
    const n = row.matches;
    const winRate = n > 0 ? row.wins / n : 0;
    const wilson = wilsonInterval(row.wins, n);
    return {
      charId,
      matches: n,
      wins: row.wins,
      winRate,
      wilson,
      meanPlace: n > 0 ? row.placeSum / n : 0,
      kos: row.kos,
      kosPerMatch: n > 0 ? row.kos / n : 0,
      ringOuts: row.ringOuts,
      ringOutsPerMatch: n > 0 ? row.ringOuts / n : 0,
      bonkKos: row.bonkKos,
      bonkKosPerMatch: n > 0 ? row.bonkKos / n : 0,
      selfKos: row.selfKos,
      selfKosPerMatch: n > 0 ? row.selfKos / n : 0,
      heartsLeft: n > 0 ? row.hearts / n : 0,
      bestChain: n > 0 ? row.bestChain / n : 0,
    };
  });

  const seatStats = seatRows.map((row) => {
    const n = row.matches;
    const winRate = n > 0 ? row.wins / n : 0;
    return { seat: row.seat, matches: n, wins: row.wins, winRate, wilson: wilsonInterval(row.wins, n) };
  });

  const arenaStats = [...arenaRows.values()].map((arena) => {
    const arenaRecords = arena.records;
    const n = arenaRecords.length;
    const arenaLengths = arenaRecords.map((record) => (Math.max(0, Number(record.ticks) || 0) / TICK_RATE));
    const arenaDraws = arenaRecords.filter((record) => record.outcome === 'draw').length;
    const arenaTimeouts = arenaRecords.filter((record) => record.outcome === 'timeout').length;
    const ringReached = arenaRecords.filter((record) => record.reachedRing).length;
    return {
      arenaId: arena.arenaId,
      matches: n,
      medianSeconds: median(arenaLengths),
      p90Seconds: quantile(arenaLengths, 0.9),
      reachedRingShare: n > 0 ? ringReached / n : 0,
      draws: arenaDraws,
      timeouts: arenaTimeouts,
      koCauses: sumKoCauses(arenaRecords),
      seats: arena.seats.map((row) => ({
        seat: row.seat,
        matches: row.matches,
        wins: row.wins,
        winRate: row.matches > 0 ? row.wins / row.matches : 0,
        wilson: wilsonInterval(row.wins, row.matches),
      })),
    };
  });

  const outsideCharacters = characterStats
    .filter((row) => row.matches > 0 && (row.winRate < WIN_BAND.low || row.winRate > WIN_BAND.high))
    .map((row) => {
      const bound = row.winRate < WIN_BAND.low ? 'under' : 'over';
      const intervalOutside = row.wilson.high < WIN_BAND.low || row.wilson.low > WIN_BAND.high;
      return {
        kind: 'character', id: row.charId, matches: row.matches, wins: row.wins,
        winRate: row.winRate, wilson: row.wilson, bound, intervalOutside,
      };
    });
  const outsideSeats = seatStats
    .filter((row) => row.matches > 0 && (row.winRate < WIN_BAND.low || row.winRate > WIN_BAND.high))
    .map((row) => {
      const bound = row.winRate < WIN_BAND.low ? 'under' : 'over';
      const intervalOutside = row.wilson.high < WIN_BAND.low || row.wilson.low > WIN_BAND.high;
      return {
        kind: 'seat', id: `seat ${row.seat}`, seat: row.seat, matches: row.matches, wins: row.wins,
        winRate: row.winRate, wilson: row.wilson, bound, intervalOutside,
      };
    });
  const outsideArenas = arenaStats
    .filter((row) => row.matches > 0 && (row.medianSeconds < ROUND_BAND.low || row.medianSeconds > ROUND_BAND.high))
    .map((row) => {
      const bound = row.medianSeconds < ROUND_BAND.low ? 'under' : 'over';
      return {
        kind: 'arena', id: row.arenaId, matches: row.matches, medianSeconds: row.medianSeconds,
        p90Seconds: row.p90Seconds, bound, intervalOutside: null,
      };
    });

  const sortedLengths = lengths.slice().sort((a, b) => a - b);
  const meanSeconds = lengths.length > 0
    ? lengths.reduce((sum, value) => sum + value, 0) / lengths.length : 0;
  const longest = list
    .slice()
    .sort((a, b) => (Number(b.ticks) || 0) - (Number(a.ticks) || 0) || a.matchNumber - b.matchNumber)
    .slice(0, 10)
    .map((record, index) => ({
      rank: index + 1,
      matchNumber: record.matchNumber,
      arenaId: record.arenaId,
      seed: record.seed,
      ticks: Number(record.ticks) || 0,
      seconds: (Number(record.ticks) || 0) / TICK_RATE,
      outcome: record.outcome,
    }));

  return {
    format: REPORT_FORMAT,
    version: REPORT_VERSION,
    meta: {
      matches: list.length,
      difficulty: meta.difficulty ?? 'normal',
      classicStats: Boolean(meta.classicStats),
      arenas,
      characters,
      maxUpdates: meta.maxUpdates ?? MAX_UPDATES,
      tickRate: TICK_RATE,
    },
    totals: {
      matches: list.length,
      wins,
      draws,
      timeouts,
      koCauses: sumKoCauses(list),
      blasts: blastTotal,
      blastsPerMatch: list.length > 0 ? blastTotal / list.length : 0,
      roundLengthMedianSeconds: median(sortedLengths),
      roundLengthP90Seconds: quantile(sortedLengths, 0.9),
      roundLengthMeanSeconds: meanSeconds,
      reachedRingShare: list.length > 0 ? reachedRingCount / list.length : 0,
      timeoutsList: timeoutList,
    },
    characters: characterStats,
    seats: seatStats,
    arenas: arenaStats,
    outsideBand: {
      characters: outsideCharacters,
      seats: outsideSeats,
      arenas: outsideArenas,
    },
    longest,
  };
}

/**
 * Formats a KO-cause map as a stable comma-separated cell.
 * @param {Record<string, number>} causes Cause counts.
 * @returns {string} e.g. "blast: 3, ringOut: 1", or "none".
 */
export function formatKoCauses(causes) {
  const parts = ENUMS.KoCause
    .filter((cause) => (causes?.[cause] ?? 0) > 0)
    .map((cause) => `${cause}: ${causes[cause]}`);
  return parts.length > 0 ? parts.join(', ') : 'none';
}

const percent = (rate) => `${(rate * 100).toFixed(1)}%`;
const ci = (interval) => `[${percent(interval.low)}, ${percent(interval.high)}]`;
const fixed = (value, digits) => Number(value).toFixed(digits);
const seedText = (seed) => `0x${(Number(seed) >>> 0).toString(16).padStart(8, '0')}`;

/**
 * Formats a report as Markdown tables and short sections.
 * @param {object} report A report from buildReport.
 * @returns {string} Markdown text without a trailing newline.
 */
export function formatReport(report) {
  const t = report.totals;
  const lines = [];
  lines.push('# FUSE RIOT bot match report');
  lines.push('');
  lines.push(`- Matches: ${t.matches}`);
  lines.push(`- Difficulty: ${report.meta.difficulty}; classic stats: ${report.meta.classicStats ? 'on' : 'off'}`);
  lines.push(`- Outcomes: ${t.wins} wins, ${t.draws} draws, ${t.timeouts} timeouts`);
  lines.push(`- KO causes: ${formatKoCauses(t.koCauses)}`);
  lines.push(`- Round length: median ${fixed(t.roundLengthMedianSeconds, 1)} s, `
    + `90th percentile ${fixed(t.roundLengthP90Seconds, 1)} s, mean ${fixed(t.roundLengthMeanSeconds, 1)} s`);
  lines.push(`- Reached the shrinking ring: ${percent(t.reachedRingShare)}`);
  lines.push(`- Blasts per match: ${fixed(t.blastsPerMatch, 2)}`);
  if (t.timeoutsList.length === 0) {
    lines.push('- Timeouts: none');
  } else {
    lines.push('- Timeouts:');
    for (const entry of t.timeoutsList) {
      lines.push(`  - match ${entry.matchNumber}: ${entry.arenaId}, seed ${entry.seed} (${seedText(entry.seed)})`);
    }
  }

  lines.push('');
  lines.push('## Characters');
  lines.push('');
  lines.push('| Character | Matches | Wins | Win rate | 95% CI (Wilson) | Mean place | KOs/m | Ring-outs/m | Bonk KOs/m | Self KOs | Hearts left | Best chain |');
  lines.push('| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const row of report.characters) {
    lines.push(`| ${row.charId} | ${row.matches} | ${row.wins} | ${percent(row.winRate)} | ${ci(row.wilson)} `
      + `| ${fixed(row.meanPlace, 2)} | ${fixed(row.kosPerMatch, 2)} | ${fixed(row.ringOutsPerMatch, 2)} `
      + `| ${fixed(row.bonkKosPerMatch, 2)} | ${row.selfKos} | ${fixed(row.heartsLeft, 2)} `
      + `| ${fixed(row.bestChain, 2)} |`);
  }

  lines.push('');
  lines.push('## Seats');
  lines.push('');
  lines.push('| Seat | Matches | Wins | Win rate | 95% CI (Wilson) |');
  lines.push('| --- | ---: | ---: | ---: | --- |');
  for (const row of report.seats) {
    lines.push(`| ${row.seat} | ${row.matches} | ${row.wins} | ${percent(row.winRate)} | ${ci(row.wilson)} |`);
  }

  lines.push('');
  lines.push('## Arenas');
  lines.push('');
  lines.push('| Arena | Matches | Median s | 90th percentile s | Reached ring | Draws | Timeouts | KO causes | Seat 0 | Seat 1 | Seat 2 | Seat 3 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |');
  for (const row of report.arenas) {
    lines.push(`| ${row.arenaId} | ${row.matches} | ${fixed(row.medianSeconds, 1)} | ${fixed(row.p90Seconds, 1)} `
      + `| ${percent(row.reachedRingShare)} | ${row.draws} | ${row.timeouts} | ${formatKoCauses(row.koCauses)} `
      + `| ${row.seats.map((seat) => percent(seat.winRate)).join(' | ')} |`);
  }

  lines.push('');
  lines.push('## Longest ten matches');
  lines.push('');
  lines.push('| Rank | Match | Arena | Seed | Seconds | Outcome |');
  lines.push('| ---: | ---: | --- | --- | ---: | --- |');
  for (const row of report.longest) {
    lines.push(`| ${row.rank} | ${row.matchNumber} | ${row.arenaId} | ${seedText(row.seed)} `
      + `| ${fixed(row.seconds, 1)} | ${row.outcome} |`);
  }

  lines.push('');
  lines.push('## Outside the band');
  lines.push('');
  const outside = [
    ...report.outsideBand.characters,
    ...report.outsideBand.seats,
    ...report.outsideBand.arenas,
  ];
  if (outside.length === 0) {
    lines.push('Nothing is outside the band.');
  } else {
    lines.push('| Kind | Id | Numbers | Band | Interval alone outside |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const row of report.outsideBand.characters) {
      lines.push(`| character | ${row.id} | ${row.matches} matches, ${row.wins} wins, ${percent(row.winRate)}, `
        + `95% CI ${ci(row.wilson)} | ${row.bound} ${percent(row.bound === 'under' ? WIN_BAND.low : WIN_BAND.high)} `
        + `| ${row.intervalOutside ? 'yes' : 'no'} |`);
    }
    for (const row of report.outsideBand.seats) {
      lines.push(`| seat | ${row.seat} | ${row.matches} matches, ${row.wins} wins, ${percent(row.winRate)}, `
        + `95% CI ${ci(row.wilson)} | ${row.bound} ${percent(row.bound === 'under' ? WIN_BAND.low : WIN_BAND.high)} `
        + `| ${row.intervalOutside ? 'yes' : 'no'} |`);
    }
    for (const row of report.outsideBand.arenas) {
      lines.push(`| arena | ${row.id} | ${row.matches} matches, median ${fixed(row.medianSeconds, 1)} s, `
        + `90th percentile ${fixed(row.p90Seconds, 1)} s `
        + `| ${row.bound} ${row.bound === 'under' ? ROUND_BAND.low : ROUND_BAND.high} s | n/a |`);
    }
  }
  return lines.join('\n');
}

/**
 * Serializes the report as stable pretty JSON with a trailing newline.
 * @param {object} report A report from buildReport.
 * @returns {string} JSON text.
 */
export function reportJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/**
 * Serializes a shard payload as stable pretty JSON with a trailing newline.
 * @param {object} payload A shard payload.
 * @returns {string} JSON text.
 */
export function shardJson(payload) {
  return `${JSON.stringify(payload, null, 2)}\n`;
}
