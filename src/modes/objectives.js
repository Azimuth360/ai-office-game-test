// Round objective hook: lastStanding plus the campaign objectives.
import { TICK_RATE } from '../contracts/constants.js';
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
 * True while at least one crew (team 0) player is alive and active.
 * @param {object[]} players PlayerStates.
 * @returns {boolean} Whether the crew still has a living member.
 */
function crewAlive(players) {
  return players.some(
    (player) => player && player.team === 0 && player.alive === true && player.active !== false,
  );
}

/**
 * Builds a campaign objective decision with no winning player id.
 * @param {number} winnerTeam The winning team, 0 for the crew and 1 for the house.
 * @param {string} reason A RoundEndReason.
 * @returns {{winnerId: null, winnerTeam: number, reason: string}} The decision.
 */
const teamDecision = (winnerTeam, reason) => ({ winnerId: null, winnerTeam, reason });

/**
 * Finds one arena entity by id.
 * @param {object[]|undefined} list Arena entity definitions.
 * @param {number} id The entity id.
 * @returns {object|null} The definition, or null.
 */
function entityById(list, id) {
  if (!Array.isArray(list)) return null;
  return list.find((entry) => entry && entry.id === id) ?? null;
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
  if (kind !== 'demolish' && kind !== 'survive' && kind !== 'boss') {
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

  const arena = objective.arena ?? null;
  const timeBonus = objective.timeBonus === true;
  let progress = 0;
  let ticksLeft = clockTicks > 0 ? clockTicks : null;

  if (kind === 'demolish') {
    let score = 0;
    const spentSolids = new Set();

    return {
      /**
       * Tallies destruction by crew seats and runs the objective's own clock.
       * @param {{before: object[], state: object, events: object[], timeUp: boolean}} input Tick data.
       * @returns {object|null} A round decision or null.
       */
      update({ state, events }) {
        const players = Array.isArray(state?.players) ? state.players : [];
        const list = Array.isArray(events) ? events : [];
        let bonus = 0;
        for (const event of list) {
          if (!event || typeof event !== 'object') continue;
          const byId = event.byId;
          const byCrew = Number.isInteger(byId) && byId >= 0 && byId <= 3;
          if (event.type === 'crate_broken') {
            if (!byCrew) continue;
            const crate = entityById(arena?.crates, event.crateId);
            score += crate && typeof crate.maxHp === 'number' && crate.maxHp >= 2 ? 2 : 1;
          } else if (event.type === 'cover_shattered' || event.type === 'pillar_toppled') {
            const solidId = event.solidId;
            if (solidId !== undefined && solidId !== null) {
              if (spentSolids.has(solidId)) continue;
              spentSolids.add(solidId);
            }
            if (!byCrew) continue;
            const solid = entityById(arena?.solids, solidId);
            const heavy = solid !== null && solid.coverClass === 'heavy';
            const isBridge = solid !== null && solid.kind === 'bridge';
            score += heavy ? 5 : 2;
            if ((heavy || isBridge) && timeBonus) bonus += 300;
          } else if (event.type === 'bridge_collapsed') {
            const solidId = event.solidId;
            if (solidId !== undefined && solidId !== null) {
              if (spentSolids.has(solidId)) continue;
              spentSolids.add(solidId);
            }
            if (!byCrew) continue;
            score += 5;
            if (timeBonus) bonus += 300;
          } else if (event.type === 'prop_detonated') {
            if (!byCrew) continue;
            score += 2;
            if (timeBonus) bonus += 120;
          }
        }
        progress = Math.min(target, score);
        if (ticksLeft !== null) ticksLeft = Math.max(0, ticksLeft - 1 + bonus);
        if (target > 0 && progress >= target) return teamDecision(0, 'objective');
        if (!crewAlive(players)) return teamDecision(1, 'teamWiped');
        if (ticksLeft !== null && ticksLeft <= 0) return teamDecision(1, 'timeUp');
        return null;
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

  if (kind === 'survive') {
    let elapsedTicks = 0;

    return {
      /**
       * Counts whole seconds survived on the objective's own clock.
       * @param {{before: object[], state: object, events: object[], timeUp: boolean}} input Tick data.
       * @returns {object|null} A round decision or null.
       */
      update({ state }) {
        const players = Array.isArray(state?.players) ? state.players : [];
        elapsedTicks += 1;
        const stateTick = state && typeof state.tick === 'number' && Number.isFinite(state.tick)
          ? Math.floor(state.tick) : 0;
        const survivedTicks = Math.max(elapsedTicks, stateTick);
        progress = Math.min(target, Math.floor(survivedTicks / TICK_RATE));
        if (ticksLeft !== null) ticksLeft = Math.max(0, ticksLeft - 1);
        if (!crewAlive(players)) return teamDecision(1, 'teamWiped');
        if (ticksLeft !== null && ticksLeft <= 0) return teamDecision(0, 'objective');
        if (ticksLeft === null && target > 0 && progress >= target) return teamDecision(0, 'objective');
        return null;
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

  return {
    /**
     * Tracks boss damage, the crew wipe rule and the boss clock.
     * @param {{before: object[], state: object, events: object[], timeUp: boolean}} input Tick data.
     * @returns {object|null} A round decision or null.
     */
    update({ state }) {
      const players = Array.isArray(state?.players) ? state.players : [];
      const boss = state && state.boss ? state.boss : null;
      if (boss) {
        const maxHp = typeof boss.maxHp === 'number' ? boss.maxHp : target;
        const hp = typeof boss.hp === 'number' ? boss.hp : maxHp;
        progress = Math.min(target, Math.max(0, maxHp - hp));
      }
      if (boss && (boss.hp === 0 || boss.phase === 'down')) return teamDecision(0, 'bossDown');
      if (!crewAlive(players)) return teamDecision(1, 'teamWiped');
      if (ticksLeft !== null) {
        ticksLeft = Math.max(0, ticksLeft - 1);
        if (ticksLeft <= 0) return teamDecision(1, 'timeUp');
      }
      return null;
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
