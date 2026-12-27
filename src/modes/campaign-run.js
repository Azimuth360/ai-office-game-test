// Campaign run hook: stage setup, twists, objectives and medals for one match.
import { ENUMS, MAX_PLAYERS, MAX_SLOTS, deepFreeze } from '../contracts/constants.js';
import { campaignRegistry } from '../campaigns/index.js';
import { bosses } from '../campaigns/bosses.js';
import { starCount } from './profile.js';

/**
 * Copies one PlayerSlot into a fresh plain object.
 * @param {object|undefined} slot A PlayerSlot-shaped source.
 * @param {number} index The seat index, used for a fallback look.
 * @returns {object} A fresh PlayerSlot.
 */
function cloneSlot(slot, index) {
  const fallback = {
    kind: 'off',
    charId: ENUMS.CharId[index % ENUMS.CharId.length],
    palette: Math.floor(index / ENUMS.CharId.length),
    team: index,
    difficulty: 'normal',
    assist: 'off',
    startHearts: null,
    loadout: null,
  };
  const source = slot && typeof slot === 'object' ? slot : fallback;
  return {
    kind: source.kind ?? fallback.kind,
    charId: source.charId ?? fallback.charId,
    palette: source.palette ?? fallback.palette,
    team: source.team ?? fallback.team,
    difficulty: source.difficulty ?? fallback.difficulty,
    assist: source.assist ?? fallback.assist,
    startHearts: source.startHearts ?? null,
    loadout: source.loadout ? { ...source.loadout } : null,
  };
}

/**
 * Lists the crew seats (0-3) that are not off.
 * @param {object[]|undefined} slots PlayerSlots.
 * @returns {Set<number>} Crew seat indexes.
 */
function crewSeatsOf(slots) {
  const seats = new Set();
  if (!Array.isArray(slots)) return seats;
  for (let seat = 0; seat < MAX_PLAYERS && seat < slots.length; seat++) {
    const slot = slots[seat];
    if (slot && slot.kind !== 'off') seats.add(seat);
  }
  return seats;
}

/**
 * Removes a stage's pre-collapsed solids from an arena without changing the source.
 * @param {object} arena The base ArenaDef.
 * @param {number[]} removedSolids Solid ids already gone at stage start.
 * @returns {object} The same arena when nothing is removed, otherwise a filtered copy.
 */
function withoutRemovedSolids(arena, removedSolids) {
  if (!arena || !Array.isArray(removedSolids) || removedSolids.length === 0) return arena;
  if (!Array.isArray(arena.solids)) return arena;
  const removed = new Set(removedSolids);
  const solids = arena.solids.filter((solid) => !removed.has(solid?.id));
  return solids.length === arena.solids.length ? arena : { ...arena, solids };
}

/**
 * Replaces heart loot with null on an arena's crates without mutating the source.
 * @param {object} arena The ArenaDef.
 * @returns {object} The same arena when there is no heart loot, otherwise a copy.
 */
function withoutHeartLoot(arena) {
  if (!arena || !Array.isArray(arena.crates)) return arena;
  let changed = false;
  const crates = arena.crates.map((crate) => {
    if (!crate || crate.loot !== 'heart') return crate;
    changed = true;
    return { ...crate, loot: null };
  });
  return changed ? { ...arena, crates } : arena;
}

/**
 * Builds the scaled, skill-adjusted BossDef copy for a round.
 * @param {object} def The base BossDef.
 * @param {number} crewCount Number of active crew members.
 * @param {number} bossSkill How many stages earlier attacks unlock.
 * @returns {object} A frozen BossDef copy.
 */
function scaleBoss(def, crewCount, bossSkill) {
  let factor = 1;
  for (let member = 1; member < crewCount; member++) factor *= def.coopHpScale;
  const skill = Number.isInteger(bossSkill) && bossSkill > 0 ? bossSkill : 0;
  return deepFreeze({
    ...def,
    maxHp: Math.round(def.maxHp * factor),
    stageHp: def.stageHp.map((hp) => Math.round(hp * factor)),
    exposeTier: [...def.exposeTier],
    exposedTicks: [...def.exposedTicks],
    attacks: def.attacks.map((entry) => ({
      ...entry,
      minStage: Math.max(1, entry.minStage - skill),
    })),
    triggers: def.triggers.map((entry) => ({ ...entry })),
  });
}

/**
 * Carries crew progress from a cleared stage into the next stage, according to the
 * campaign twist. Pure: neither the slots nor the result are changed.
 *
 * @param {object|null} campaign The CampaignDef.
 * @param {number} stageIndex The 0-based index of the stage being started.
 * @param {object[]} slots The party PlayerSlots.
 * @param {object|null} previousResult The MatchResult of the previous stage, if any.
 * @returns {object[]} Fresh PlayerSlots with the twist applied.
 */
export function carrySlots(campaign, stageIndex, slots, previousResult) {
  const source = Array.isArray(slots) ? slots : [];
  const next = source.map((slot, seat) => cloneSlot(slot, seat));
  if (!campaign || typeof campaign !== 'object') return next;
  if (!Number.isInteger(stageIndex) || stageIndex <= 0) return next;
  if (!previousResult || typeof previousResult !== 'object') return next;
  if (previousResult.cleared !== true || previousResult.campaignId !== campaign.id
    || previousResult.stage !== stageIndex - 1) return next;

  const twist = campaign.twist;
  if (twist !== 'emberCarry' && twist !== 'oneWick') return next;
  const players = Array.isArray(previousResult.players) ? previousResult.players : [];
  for (let seat = 0; seat < MAX_PLAYERS && seat < next.length; seat++) {
    const slot = next[seat];
    if (!slot || slot.kind === 'off') continue;
    const player = players.find((entry) => entry && entry.playerId === seat);
    if (!player) continue;
    if (twist === 'emberCarry') {
      if (player.stats && typeof player.stats === 'object') {
        slot.loadout = { ...player.stats, megaCore: false };
      }
    } else if (twist === 'oneWick') {
      const hearts = typeof player.hearts === 'number' && Number.isFinite(player.hearts)
        ? Math.floor(player.hearts) : 0;
      slot.startHearts = Math.max(1, hearts);
    }
  }
  return next;
}

/**
 * Creates the campaign run state for one match.
 *
 * The match calls this module only in campaign mode. It uses every field returned by
 * setupRound() to build the round's sim, creates the objective from the returned
 * objective, forwards each tick's state and events to onTick(), and calls finish() once
 * at matchEnd. Events returned by finish() are [type, payload] pairs and are emitted by
 * the match after match_end.
 *
 * @param {object} config The validated MatchConfig.
 * @param {{campaigns?: object[]}} [deps] Optional campaign list injection for tests.
 * @returns {{
 *   setupRound: (round: number, base: object) => object,
 *   onTick: (state: object, events: object[]) => void,
 *   finish: (result: object) => {medals: string[], events: [string, object][]}
 * }} The campaign run hooks.
 */
export function createCampaignRun(config, { campaigns = campaignRegistry } = {}) {
  const list = Array.isArray(campaigns) ? campaigns : [];
  const campaign = list.find((entry) => entry && entry.id === config.campaignId) ?? null;
  const stageIndex = config.stage;
  const stage = campaign && Array.isArray(campaign.stages)
    && Number.isInteger(stageIndex) && stageIndex >= 0
    ? campaign.stages[stageIndex] ?? null
    : null;
  const valid = Boolean(campaign && stage && config.arenaId === stage.arenaId);

  let crewSeats = crewSeatsOf(config.slots);
  let touched = false;
  let sawChain = false;
  let sawBonk = false;
  let brokenCrateIds = new Set();
  let roundTicks = 0;
  let roundArena = null;

  /**
   * Clears every per-round medal counter.
   * @param {object[]|undefined} slots The round's slots.
   * @returns {void}
   */
  function resetCounters(slots) {
    crewSeats = crewSeatsOf(slots);
    touched = false;
    sawChain = false;
    sawBonk = false;
    brokenCrateIds = new Set();
    roundTicks = 0;
  }

  /**
   * True when the round broke at least 80% of the arena's crates.
   * @returns {boolean} Whether the wrecker medal is earned.
   */
  function wreckerEarned() {
    const crates = roundArena && Array.isArray(roundArena.crates) ? roundArena.crates : [];
    if (crates.length === 0) return false;
    const broken = new Set(brokenCrateIds);
    let count = 0;
    for (const crate of crates) {
      if (crate && broken.has(crate.id)) count += 1;
    }
    return count * 5 >= crates.length * 4;
  }

  return {
    /**
     * Builds the stage's round setup and resets all medal counting.
     * Unknown campaigns, stages and arena mismatches pass the base through unchanged.
     * @param {number} round The round number, starting at 1.
     * @param {object} base The match's base round setup.
     * @returns {object} The round setup the match will use.
     */
    setupRound(round, base) {
      if (!valid) {
        resetCounters(config.slots);
        roundArena = null;
        return base;
      }

      const source = Array.isArray(base?.slots) ? base.slots : [];
      const slots = [];
      for (let seat = 0; seat < MAX_SLOTS; seat++) {
        slots.push(cloneSlot(source[seat], seat));
      }
      let crewCount = 0;
      for (let seat = 0; seat < MAX_PLAYERS; seat++) {
        if (slots[seat].kind !== 'off') {
          slots[seat].team = 0;
          crewCount += 1;
        }
      }
      const rivals = Array.isArray(stage.rivals) ? stage.rivals : [];
      const rivalCount = crewCount > 0 ? (rivals[crewCount - 1] ?? 0) : 0;
      for (let seat = MAX_PLAYERS; seat < MAX_SLOTS; seat++) {
        const slot = slots[seat];
        if (seat - MAX_PLAYERS < rivalCount) {
          slot.kind = 'bot';
          slot.team = 1;
          slot.difficulty = stage.difficulty;
          slot.startHearts = stage.difficulty === 'hard' ? 2 : 1;
          slot.loadout = null;
        } else {
          slot.kind = 'off';
        }
      }

      const baseRules = base?.rules && typeof base.rules === 'object' ? base.rules : {};
      const stageRules = stage.rules && typeof stage.rules === 'object' ? stage.rules : {};
      const rules = {
        ...stageRules,
        mutators: Array.isArray(stageRules.mutators) ? [...stageRules.mutators] : [],
        classicStats: baseRules.classicStats,
      };
      if (campaign.twist === 'demolitionClock') rules.startTier = 2;

      let arena = withoutRemovedSolids(base.arena, stage.removedSolids);
      if (campaign.twist === 'oneWick') arena = withoutHeartLoot(arena);

      let boss = null;
      const bossId = stage.bossId ?? null;
      if (typeof bossId === 'string' && Object.hasOwn(bosses, bossId)) {
        const skill = stage.bossSkill ?? 0;
        boss = scaleBoss(bosses[bossId], crewCount, skill);
      }

      const objective = {
        kind: stage.objective,
        target: stage.objective === 'boss' && boss !== null ? boss.maxHp : stage.target,
        clockTicks: stage.clockTicks,
        arena,
      };
      if (campaign.twist === 'demolitionClock') objective.timeBonus = true;

      roundArena = arena;
      resetCounters(slots);
      return { arena, slots, rules, boss, objective };
    },

    /**
     * Observes each tick of the match for the current round's medals.
     * @param {object} state The current SimState.
     * @param {object[]} events This update's events.
     * @returns {void}
     */
    onTick(state, events) {
      if (!valid) return;
      if (state && typeof state === 'object') {
        if (typeof state.tick === 'number' && Number.isFinite(state.tick)) {
          roundTicks = Math.max(roundTicks, Math.floor(state.tick));
        }
        const players = Array.isArray(state.players) ? state.players : [];
        for (let index = 0; index < players.length; index++) {
          const player = players[index];
          if (!player) continue;
          const id = typeof player.id === 'number' ? player.id : index;
          if (!crewSeats.has(id)) continue;
          if (typeof player.bestChain === 'number' && player.bestChain >= 5) sawChain = true;
          if (typeof player.bonkKos === 'number' && player.bonkKos >= 1) sawBonk = true;
        }
        if (Array.isArray(state.crates)) {
          for (const crate of state.crates) {
            if (crate && crate.alive === false) brokenCrateIds.add(crate.id);
          }
        }
      }
      if (Array.isArray(events)) {
        for (const event of events) {
          if (!event || typeof event !== 'object') continue;
          if ((event.type === 'player_hurt' || event.type === 'player_ko')
            && crewSeats.has(event.playerId)) {
            touched = true;
          } else if (event.type === 'crate_broken') {
            brokenCrateIds.add(event.crateId);
          }
        }
      }
    },

    /**
     * Finishes the run at matchEnd and awards the stage's medals for the last round.
     * @param {object} result The MatchResult being assembled.
     * @returns {{medals: string[], events: [string, object][]}} Medals and extra events.
     */
    finish(result) {
      if (!valid || !result || result.cleared !== true) {
        return { medals: [], events: [] };
      }
      const fallbackTicks = typeof result.ticks === 'number' && Number.isFinite(result.ticks)
        ? result.ticks : 0;
      const ticks = roundTicks > 0 ? roundTicks : fallbackTicks;
      const earned = {
        swift: ticks <= stage.parTicks,
        untouched: !touched,
        chain: sawChain,
        bonk: sawBonk,
        wrecker: wreckerEarned(),
      };
      const medals = ENUMS.Medal.filter((medal) => earned[medal] === true);
      return {
        medals,
        events: [[
          'stage_cleared',
          {
            campaignId: campaign.id,
            stage: stageIndex,
            stars: starCount(result.cleared, medals),
          },
        ]],
      };
    },
  };
}
