import test from 'node:test';
import assert from 'node:assert/strict';

import { decideRound } from '../../../src/modes/teams.js';

/**
 * Builds a PlayerState-shaped fixture.
 * @param {number} id Player id.
 * @param {number} team Team value.
 * @param {boolean} alive Whether the player lives after the tick.
 * @param {number} points Points after the tick.
 * @param {object} [over] Extra fields.
 * @returns {object} A player fixture.
 */
function player(id, team, alive, points = 0, over = {}) {
  return { id, team, alive, active: true, points, ...over };
}

/**
 * Shallow-copies players with some marked dead.
 * @param {object[]} players Before players.
 * @param {number[]} deadIds Ids that die on this tick.
 * @param {object} [stats] Stat overrides keyed by id.
 * @returns {object[]} After players.
 */
function afterTick(players, deadIds, stats = {}) {
  return players.map((p) => {
    const update = stats[p.id] ?? {};
    const dead = deadIds.includes(p.id);
    return { ...p, ...update, alive: dead ? false : p.alive, active: update.active ?? p.active };
  });
}

test('decideRound table: 2v2, 3v1, co-op, simultaneous KOs, one side and timeUp', () => {
  const cap = (label, teamMode, before, after, timeUp, expected) => ({
    label, teamMode, before, after, timeUp, expected,
  });

  const teams222 = [
    player(0, 0, true, 10), player(1, 1, true, 20),
    player(2, 0, true, 30), player(3, 1, true, 40),
    player(4, 2, false, 0, { active: false }),
  ];
  const teams31 = [
    player(0, 0, true, 10), player(1, 0, true, 20), player(2, 0, true, 30),
    player(3, 1, true, 50),
  ];
  const coop = [
    player(0, 0, true, 15), player(1, 0, true, 25),
    player(4, 1, true, 20), player(5, 1, true, 35),
  ];
  const ffa = [
    player(0, 0, true, 100), player(1, 1, true, 90),
    player(2, 2, true, 50), player(3, 3, true, 25),
  ];

  const rows = [
    cap('2v2 both alive', 'teams', teams222, teams222, false, null),
    cap('2v2 team 1 wiped', 'teams', teams222, afterTick(teams222, [1, 3]),
      false, { winnerId: null, winnerTeam: 0, reason: 'lastStanding' }),
    cap('2v2 team 0 wiped', 'teams', teams222, afterTick(teams222, [0, 2]),
      false, { winnerId: null, winnerTeam: 1, reason: 'lastStanding' }),
    cap('2v2 simultaneous, higher summed points', 'teams', teams222,
      afterTick(teams222, [0, 1, 2, 3], {
        0: { points: 100 }, 2: { points: 20 }, 1: { points: 80 }, 3: { points: 35 },
      }),
      false, { winnerId: null, winnerTeam: 0, reason: 'lastStanding' }),
    cap('2v2 simultaneous, equal summed points is a draw', 'teams', teams222,
      afterTick(teams222, [0, 1, 2, 3], {
        0: { points: 50 }, 2: { points: 50 }, 1: { points: 60 }, 3: { points: 40 },
      }),
      false, { winnerId: null, winnerTeam: null, reason: 'draw' }),
    cap('3v1 all alive', 'teams', teams31, teams31, false, null),
    cap('3v1 lone player survives', 'teams', teams31, afterTick(teams31, [0, 1, 2]),
      false, { winnerId: null, winnerTeam: 1, reason: 'lastStanding' }),
    cap('3v1 team of three wiped', 'teams', teams31, afterTick(teams31, [0, 1, 2]),
      false, { winnerId: null, winnerTeam: 1, reason: 'lastStanding' }),
    cap('3v1 simultaneous, lone player has more points', 'teams', teams31,
      afterTick(teams31, [0, 1, 2, 3], {
        0: { points: 10 }, 1: { points: 10 }, 2: { points: 10 }, 3: { points: 50 },
      }),
      false, { winnerId: null, winnerTeam: 1, reason: 'lastStanding' }),
    cap('3v1 simultaneous, team points win', 'teams', teams31,
      afterTick(teams31, [0, 1, 2, 3], {
        0: { points: 20 }, 1: { points: 20 }, 2: { points: 20 }, 3: { points: 50 },
      }),
      false, { winnerId: null, winnerTeam: 0, reason: 'lastStanding' }),
    cap('3v1 simultaneous, tie is a draw', 'teams', teams31,
      afterTick(teams31, [0, 1, 2, 3], {
        0: { points: 20 }, 1: { points: 15 }, 2: { points: 15 }, 3: { points: 50 },
      }),
      false, { winnerId: null, winnerTeam: null, reason: 'draw' }),
    cap('co-op both sides alive', 'coop', coop, coop, false, null),
    cap('co-op rivals wiped', 'coop', coop, afterTick(coop, [4, 5]),
      false, { winnerId: null, winnerTeam: 0, reason: 'lastStanding' }),
    cap('co-op party wiped', 'coop', coop, afterTick(coop, [0, 1]),
      false, { winnerId: null, winnerTeam: 1, reason: 'lastStanding' }),
    cap('co-op simultaneous, party points win', 'coop', coop,
      afterTick(coop, [0, 1, 4, 5], {
        0: { points: 50 }, 1: { points: 60 }, 4: { points: 40 }, 5: { points: 30 },
      }),
      false, { winnerId: null, winnerTeam: 0, reason: 'lastStanding' }),
    cap('co-op simultaneous, tie is a draw', 'coop', coop,
      afterTick(coop, [0, 1, 4, 5], {
        0: { points: 50 }, 1: { points: 50 }, 4: { points: 60 }, 5: { points: 40 },
      }),
      false, { winnerId: null, winnerTeam: null, reason: 'draw' }),
    cap('FFA one alive is lastStanding', 'ffa', ffa, afterTick(ffa, [1, 2, 3]),
      false, { winnerId: 0, winnerTeam: null, reason: 'lastStanding' }),
    cap('FFA two alive keeps playing', 'ffa', ffa, afterTick(ffa, [2, 3]), false, null),
    cap('FFA simultaneous, unique highest points wins', 'ffa', ffa,
      afterTick(ffa, [0, 1, 2, 3]),
      false, { winnerId: 0, winnerTeam: null, reason: 'lastStanding' }),
    cap('FFA simultaneous, top two tied is a draw', 'ffa',
      [player(0, 0, true, 100), player(1, 1, true, 100), player(2, 2, true, 50)],
      [player(0, 0, false, 100), player(1, 1, false, 100), player(2, 2, false, 50)],
      false, { winnerId: null, winnerTeam: null, reason: 'draw' }),
    cap('FFA simultaneous, all zero is a draw', 'ffa', ffa,
      afterTick(ffa, [0, 1, 2, 3], {
        0: { points: 0 }, 1: { points: 0 }, 2: { points: 0 }, 3: { points: 0 },
      }),
      false, { winnerId: null, winnerTeam: null, reason: 'draw' }),
    cap('one FFA side alive plays on', 'ffa', [player(0, 0, true, 99)],
      [player(0, 0, true, 99)], false, null),
    cap('one FFA side dies with points is still a draw', 'ffa', [player(0, 0, true, 99)],
      [player(0, 0, false, 500)], false,
      { winnerId: null, winnerTeam: null, reason: 'draw' }),
    cap('one team side alive plays on', 'teams',
      [player(0, 0, true, 10), player(1, 0, true, 20)],
      [player(0, 0, true, 10), player(1, 0, true, 20)], false, null),
    cap('only one team side at start, both fall -> draw', 'teams',
      [player(0, 0, true, 10), player(1, 0, true, 20), player(2, 1, false, 0, { active: false })],
      [player(0, 0, false, 100), player(1, 0, false, 100), player(2, 1, false, 0, { active: false })],
      false, { winnerId: null, winnerTeam: null, reason: 'draw' }),
    cap('timeUp with several FFA sides alive is a draw', 'ffa', ffa, ffa, true,
      { winnerId: null, winnerTeam: null, reason: 'timeUp' }),
    cap('timeUp with several team sides alive is a draw', 'teams', teams222, teams222, true,
      { winnerId: null, winnerTeam: null, reason: 'timeUp' }),
    cap('timeUp with one living side is lastStanding', 'ffa', ffa, afterTick(ffa, [1, 2, 3]), true,
      { winnerId: 0, winnerTeam: null, reason: 'lastStanding' }),
    cap('timeUp with a wiped side and one survivor is lastStanding', 'teams', teams31,
      afterTick(teams31, [3]), true,
      { winnerId: null, winnerTeam: 0, reason: 'lastStanding' }),
    cap('dead before the tick does not count as falling', 'teams',
      [player(0, 0, true, 0), player(1, 1, true, 0), player(2, 0, false, 999)],
      afterTick(
        [player(0, 0, true, 0), player(1, 1, true, 0), player(2, 0, false, 999)],
        [0, 1],
        { 0: { points: 10 }, 1: { points: 20 } },
      ),
      false, { winnerId: null, winnerTeam: 1, reason: 'lastStanding' }),
  ];

  for (const row of rows) {
    const actual = decideRound({
      teamMode: row.teamMode,
      before: row.before,
      after: row.after,
      timeUp: row.timeUp,
    });
    assert.deepEqual(actual, row.expected, row.label);
  }
});

test('decideRound handles a one-side round with dead inactive opponents', () => {
  const before = [
    player(0, 0, true, 5),
    player(1, 1, false, 5, { active: false }),
  ];
  const stillAlive = [player(0, 0, true, 5), player(1, 1, false, 5, { active: false })];
  assert.equal(decideRound({ teamMode: 'teams', before, after: stillAlive, timeUp: true }), null);
  const dead = [player(0, 0, false, 5), player(1, 1, false, 5, { active: false })];
  assert.deepEqual(
    decideRound({ teamMode: 'teams', before, after: dead, timeUp: false }),
    { winnerId: null, winnerTeam: null, reason: 'draw' },
  );
});
