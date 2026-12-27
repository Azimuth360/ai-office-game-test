// Pure round-win rules. No state, no timers and no floating-point maths.

/**
 * @typedef {object} RoundDecision
 * @property {number|null} winnerId Winning player id in FFA, or null.
 * @property {number|null} winnerTeam Winning team in teams/coop, or null.
 * @property {string} reason A RoundEndReason.
 */

/**
 * The side a player belongs to: the player itself in FFA, otherwise their team.
 * @param {object} player A PlayerState.
 * @param {string} teamMode A TeamMode.
 * @returns {number} The side key.
 */
const sideOf = (player, teamMode) => (teamMode === 'ffa' ? player.id : player.team);

/**
 * True when a player is in the round and still alive.
 * @param {object} player A PlayerState.
 * @returns {boolean} Whether the player is living.
 */
const isLiving = (player) => player.alive === true && player.active !== false;

/**
 * Side keys that have at least one living player.
 * @param {object[]} players PlayerStates.
 * @param {string} teamMode A TeamMode.
 * @returns {Set<number>} Living side keys.
 */
function livingSides(players, teamMode) {
  const sides = new Set();
  for (const player of players) {
    if (player && isLiving(player)) sides.add(sideOf(player, teamMode));
  }
  return sides;
}

/**
 * Builds a lastStanding decision for a side.
 * @param {string} teamMode A TeamMode.
 * @param {number} side The winning side key.
 * @returns {RoundDecision} The decision.
 */
function winBySide(teamMode, side) {
  return teamMode === 'ffa'
    ? { winnerId: side, winnerTeam: null, reason: 'lastStanding' }
    : { winnerId: null, winnerTeam: side, reason: 'lastStanding' };
}

/**
 * Builds a decision with no winner.
 * @param {string} reason The RoundEndReason.
 * @returns {RoundDecision} The decision.
 */
const noWinner = (reason) => ({ winnerId: null, winnerTeam: null, reason });

/**
 * Decides whether a round has ended from the players just before and after one tick.
 *
 * A side is one player in FFA and one team otherwise. With two or more living sides the
 * round continues. With one living side it ends as lastStanding, unless the round started
 * with a single side, which plays on until nobody lives and then draws. If every living
 * side falls on the same tick, the side whose fallen members have the higher summed points
 * wins, and equal sums are a draw. When the clock runs out with several living sides and
 * sudden death off, the round is a timeUp draw.
 *
 * @param {object} input The round state around one tick.
 * @param {string} input.teamMode A TeamMode.
 * @param {object[]} input.before PlayerStates before the tick.
 * @param {object[]} input.after PlayerStates after the tick.
 * @param {boolean} input.timeUp True when the clock reached zero with sudden death off.
 * @returns {RoundDecision|null} A decision, or null while the round continues.
 */
export function decideRound({ teamMode, before, after, timeUp }) {
  const beforeLiving = livingSides(before, teamMode);
  const afterLiving = livingSides(after, teamMode);

  if (beforeLiving.size === 0) {
    return afterLiving.size === 0 ? noWinner('draw') : null;
  }

  // A round that starts with one side has no opponent to outlast: it plays on until
  // nobody lives, and that ending is a draw.
  if (beforeLiving.size === 1) {
    return afterLiving.size === 0 ? noWinner('draw') : null;
  }

  if (afterLiving.size >= 2) {
    return timeUp ? noWinner('timeUp') : null;
  }

  if (afterLiving.size === 1) {
    let winnerSide = null;
    for (const side of afterLiving) winnerSide = side;
    return winBySide(teamMode, winnerSide);
  }

  // Nobody lives now: compare the sides that fell on this tick by the summed points of
  // the members that fell. Points are read from the after tick, where KOs are credited.
  const afterById = new Map();
  for (let i = 0; i < after.length; i++) {
    const player = after[i];
    if (player && player.id !== undefined) afterById.set(player.id, player);
  }
  const fallen = new Map();
  for (let i = 0; i < before.length; i++) {
    const prior = before[i];
    if (!prior || !isLiving(prior)) continue;
    const side = sideOf(prior, teamMode);
    if (afterLiving.has(side)) continue;
    const now = afterById.get(prior.id) ?? after[i];
    if (now && isLiving(now)) continue;
    const points = now && typeof now.points === 'number'
      ? now.points : (typeof prior.points === 'number' ? prior.points : 0);
    fallen.set(side, (fallen.get(side) ?? 0) + points);
  }

  let winnerSide = null;
  let bestValue = 0;
  let tied = false;
  let first = true;
  for (const [side, value] of fallen) {
    if (first || value > bestValue) {
      winnerSide = side;
      bestValue = value;
      tied = false;
      first = false;
    } else if (value === bestValue) {
      tied = true;
    }
  }
  if (winnerSide === null || tied) return noWinner('draw');
  return winBySide(teamMode, winnerSide);
}
