// Round objective hook. M1 implements lastStanding; C1 extends this module.
import { decideRound } from './teams.js';

/**
 * Counts the sides still living in a players array.
 * @param {object[]} players PlayerStates.
 * @param {string} teamMode A TeamMode.
 * @returns {number} The number of living sides.
 */
function countLivingSides(players, teamMode) {
  const sides = new Set();
  for (const player of players) {
    if (!player || player.alive !== true || player.active === false) continue;
    sides.add(teamMode === 'ffa' ? player.id : player.team);
  }
  return sides.size;
}

/**
 * @typedef {object} Objective
 * @property {(input: {before: object[], state: object, events: object[], timeUp: boolean}) => (object|null)} update
 *   Observes one live tick and returns a round decision or null.
 * @property {() => (object|null)} view Returns an ObjectiveView, or null in battle mode.
 */

/**
 * Creates the objective state machine for one round.
 *
 * Battle mode passes no objective (`null`): lastStanding still ends the round, but the
 * view is null so the HUD shows no objective pill. Campaign mode passes the stage
 * objective, which is also exposed through view().
 *
 * @param {{kind: string, target: number, clockTicks: number}|null} objective The round objective.
 * @param {{teamMode: string, mode?: string}} options The match team mode.
 * @returns {Objective} The objective hook.
 */
export function createObjective(objective, { teamMode, mode, battle: battleOption } = {}) {
  const battle = objective === null || objective === undefined || mode === 'battle'
    || battleOption === true;
  if (battle) {
    return {
      update({ before, state, timeUp }) {
        return decideRound({ teamMode, before, after: state.players, timeUp: Boolean(timeUp) });
      },
      view() {
        return null;
      },
    };
  }

  const kind = objective.kind ?? 'lastStanding';
  const target = objective.target ?? 1;
  const clockTicks = objective.clockTicks ?? 0;
  let progress = 0;
  let ticksLeft = clockTicks > 0 ? clockTicks : null;

  return {
    /**
     * Updates the objective from one live tick.
     * @param {{before: object[], state: object, events: object[], timeUp: boolean}} input Tick data.
     * @returns {object|null} A round decision or null.
     */
    update({ before, state, events, timeUp }) {
      const players = Array.isArray(state.players) ? state.players : [];
      if (clockTicks > 0) ticksLeft = typeof state.roundTicksLeft === 'number' ? state.roundTicksLeft : ticksLeft;
      progress = countLivingSides(players, teamMode);
      // M1 only has lastStanding. Other campaign objectives arrive with C1 and can use
      // the same update/view contract without changing match.js.
      return decideRound({ teamMode, before, after: players, timeUp: Boolean(timeUp) });
    },
    /**
     * Returns the HUD view for this objective.
     * @returns {{kind: string, progress: number, target: number, ticksLeft: number|null}} The view.
     */
    view() {
      return { kind, progress, target, ticksLeft };
    },
  };
}
