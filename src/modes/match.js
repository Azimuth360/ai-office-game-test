// Headless match flow: phases, round setup, inputs, decideRound and the match view/result.
import { GRAYBOX_ARENA, MAX_PLAYERS, MAX_SLOTS } from '../contracts/constants.js';
import { assertValid } from '../contracts/types.js';
import { makeEvent } from '../contracts/events.js';
import { createCampaignRun } from './campaign-run.js';
import { createObjective } from './objectives.js';

const INTRO_TICKS = 120;
const COUNTDOWN_TICKS = 180;
const ROUND_END_TICKS = 180;
const SIM_SEED_TAG = 0x100;
const BOSS_SEED_TAG = 0x200;

/**
 * Copies a PlayerSlot into a fresh plain object.
 * @param {object} slot A valid PlayerSlot.
 * @returns {object} A fresh PlayerSlot.
 */
function cloneSlot(slot) {
  return {
    kind: slot.kind,
    charId: slot.charId,
    palette: slot.palette,
    team: slot.team,
    difficulty: slot.difficulty,
    assist: slot.assist,
    startHearts: slot.startHearts ?? null,
    loadout: slot.loadout ? { ...slot.loadout } : null,
  };
}

/**
 * Copies an array of slots.
 * @param {object[]} slots PlayerSlots.
 * @returns {object[]} Fresh PlayerSlots.
 */
const cloneSlots = (slots) => slots.map((slot) => cloneSlot(slot));

/**
 * Copies MatchRules, including the mutator list.
 * @param {object} rules MatchRules.
 * @returns {object} Fresh MatchRules.
 */
function cloneRules(rules) {
  return { ...rules, mutators: [...rules.mutators] };
}

/**
 * Copies the players array before a sim step so callers can compare before and after.
 * @param {object[]} players PlayerStates.
 * @returns {object[]} Fresh PlayerStates.
 */
function clonePlayers(players) {
  return players.map((player) => ({
    ...player,
    pos: player.pos ? { ...player.pos } : player.pos,
    vel: player.vel ? { ...player.vel } : player.vel,
    facing: player.facing ? { ...player.facing } : player.facing,
    stats: player.stats ? { ...player.stats } : player.stats,
    curse: player.curse ? { ...player.curse } : null,
  }));
}

/**
 * Derives a uint32 seed from the match seed, round and player/domain id using integers only.
 * @param {number} seed The match seed.
 * @param {number} round The round number, starting at 1.
 * @param {number} playerId The player id or a domain tag.
 * @returns {number} A uint32 seed.
 */
function deriveSeed(seed, round, playerId) {
  let h = seed >>> 0;
  h = (h ^ Math.imul(round >>> 0, 0x9e3779b1)) >>> 0;
  h = (h ^ Math.imul((playerId + 1) >>> 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Resolves an arena through the injected lookup, falling back to the graybox only.
 * @param {string} id The ArenaId.
 * @param {Function|undefined} lookup The injected getArena(id).
 * @returns {object} An ArenaDef.
 */
function resolveArena(id, lookup) {
  let arena = null;
  if (typeof lookup === 'function') arena = lookup(id);
  if (arena === null || arena === undefined) {
    if (id === 'graybox') return GRAYBOX_ARENA;
    throw new TypeError(`createMatch: no ArenaDef for "${id}" (pass getArena or use "graybox")`);
  }
  return arena;
}

/**
 * Creates a headless match.
 *
 * @param {object} config A valid MatchConfig.
 * @param {object} deps Injected dependencies.
 * @param {Function} deps.createSim Builds a Sim from a SimConfig.
 * @param {Function} [deps.createBot] Builds a Bot from {playerId, difficulty, seed, arena}.
 * @param {Function} [deps.createBossBrain] Builds a BossBrain from {seed, arena, boss}.
 * @param {Function} [deps.getArena] Returns an ArenaDef for an ArenaId.
 * @param {Function} [deps.createCampaignRun] Optional override for the campaign run hook.
 * @param {Function} [deps.createObjective] Optional override for the objective hook.
 * @returns {object} A Match plus requestSeat.
 */
export function createMatch(config, deps = {}) {
  assertValid('MatchConfig', config);
  if (typeof deps.createSim !== 'function') {
    throw new TypeError('createMatch: createSim must be a function');
  }
  return new HeadlessMatch(config, deps);
}

/**
 * The headless match state machine. Implements the Match interface methods, plus
 * requestSeat(seat, slot) for a seat change at the next round.
 */
class HeadlessMatch {
  /**
   * @param {object} config A validated MatchConfig.
   * @param {object} deps Injected dependencies.
   */
  constructor(config, deps) {
    this.config = config;
    this.deps = deps;
    this.mode = config.mode;
    this.teamMode = config.teamMode;
    this.roundsToWin = config.roundsToWin;
    this.seed = config.seed;
    this.worldArena = resolveArena(config.arenaId, deps.getArena);
    if (typeof deps.createCampaignRun === 'function') {
      this.makeCampaignRun = deps.createCampaignRun;
    } else if (typeof deps.campaignRun === 'function') {
      this.makeCampaignRun = deps.campaignRun;
    } else if (deps.campaignRun && typeof deps.campaignRun === 'object') {
      this.makeCampaignRun = () => deps.campaignRun;
    } else {
      this.makeCampaignRun = createCampaignRun;
    }
    if (typeof deps.createObjective === 'function') {
      this.makeObjective = deps.createObjective;
    } else if (typeof deps.makeObjective === 'function') {
      this.makeObjective = deps.makeObjective;
    } else {
      this.makeObjective = createObjective;
    }
    this.campaignRun = this.mode === 'campaign' ? this.makeCampaignRun(config) : null;

    this.round = 1;
    this.phase = 'intro';
    this.phaseTicksLeft = INTRO_TICKS;
    this.introAnnounced = false;
    this.wins = new Array(MAX_SLOTS).fill(0);
    this.roundWinnerId = null;
    this.roundWinnerTeam = null;
    this.matchWinnerId = null;
    this.matchWinnerTeam = null;
    this.medals = [];
    this.awards = [];
    this.totals = Array.from({ length: MAX_SLOTS }, () => ({
      points: 0, kos: 0, ringOuts: 0, bonkKos: 0, bestChain: 0,
    }));
    this.totalLiveTicks = 0;
    this.baseSlots = cloneSlots(config.slots);
    this.pendingSeats = new Array(MAX_PLAYERS).fill(null);
    this.matchOverPending = null;
    this.result = null;
    this.disposed = false;
    this.current = null;
    this.prepareRound(1);
  }

  /**
   * Builds the sim, bots, boss brain and objective for one round and applies pending seats.
   * @param {number} round The round number, starting at 1.
   * @returns {object[]} Seat changes applied at this round start, in seat order.
   */
  prepareRound(round) {
    const seatChanges = [];
    for (let seat = 0; seat < MAX_PLAYERS; seat++) {
      const pending = this.pendingSeats[seat];
      if (pending) {
        this.pendingSeats[seat] = null;
        this.baseSlots[seat] = cloneSlot(pending);
        seatChanges.push({ seat, kind: pending.kind });
      }
    }

    const base = {
      arena: this.worldArena,
      slots: cloneSlots(this.baseSlots),
      rules: cloneRules(this.config.rules),
      boss: null,
      objective: { kind: 'lastStanding', target: 1, clockTicks: 0 },
    };
    let spec = base;
    if (this.campaignRun && typeof this.campaignRun.setupRound === 'function') {
      const returned = this.campaignRun.setupRound(round, base);
      if (returned !== null && returned !== undefined) spec = returned;
    }

    const arena = spec.arena ?? base.arena;
    const slots = cloneSlots(spec.slots ?? base.slots);
    const rules = cloneRules(spec.rules ?? base.rules);
    const boss = spec.boss === undefined ? null : spec.boss;
    const objectiveSpec = spec.objective ?? base.objective;
    const simConfig = {
      seed: deriveSeed(this.seed, round, SIM_SEED_TAG),
      arena,
      slots: cloneSlots(slots),
      rules: cloneRules(rules),
      boss,
    };
    const sim = this.deps.createSim(simConfig);

    const bots = new Array(MAX_SLOTS).fill(null);
    for (let id = 0; id < MAX_SLOTS; id++) {
      const slot = slots[id];
      if (slot && slot.kind === 'bot') {
        if (typeof this.deps.createBot !== 'function') {
          throw new TypeError('createMatch: createBot is required when a round has bot seats');
        }
        bots[id] = this.deps.createBot({
          playerId: id,
          difficulty: slot.difficulty,
          seed: deriveSeed(this.seed, round, id),
          arena,
        });
      }
    }

    let bossBrain = null;
    if (boss !== null && boss !== undefined) {
      if (typeof this.deps.createBossBrain !== 'function') {
        throw new TypeError('createMatch: createBossBrain is required when a round has a boss');
      }
      bossBrain = this.deps.createBossBrain({
        seed: deriveSeed(this.seed, round, BOSS_SEED_TAG),
        arena,
        boss,
      });
    }

    const objective = this.makeObjective(
      this.mode === 'battle' ? null : objectiveSpec,
      { teamMode: this.teamMode },
    );
    const initialObjectiveView = objective.view();

    this.round = round;
    this.current = {
      sim,
      bots,
      bossBrain,
      arena,
      slots,
      rules,
      boss,
      objective,
      lastProgress: initialObjectiveView ? initialObjectiveView.progress : null,
      lastTarget: initialObjectiveView ? initialObjectiveView.target : null,
    };
    return seatChanges;
  }

  /**
   * Advances the match by one update and returns sim events followed by match events.
   * @param {(object|null)[]} humanInputs Four human InputFrames (null is neutral).
   * @returns {object[]} This update's events.
   */
  update(humanInputs) {
    const events = [];
    if (this.disposed || this.phase === 'matchEnd') return events;

    if (this.phase === 'intro') {
      if (this.phaseTicksLeft === 0) {
        this.phase = 'countdown';
        this.phaseTicksLeft = COUNTDOWN_TICKS - 1;
        const tick = this.current.sim.getState().tick;
        events.push(makeEvent('match_phase', tick, { phase: 'countdown', round: this.round }));
      } else {
        this.phaseTicksLeft -= 1;
        if (!this.introAnnounced) {
          this.introAnnounced = true;
          const tick = this.current.sim.getState().tick;
          events.push(makeEvent('match_phase', tick, { phase: 'intro', round: this.round }));
        }
      }
    } else if (this.phase === 'countdown') {
      if (this.phaseTicksLeft === 0) {
        this.phase = 'playing';
        this.liveStep(humanInputs, events, true);
      } else {
        this.phaseTicksLeft -= 1;
      }
    } else if (this.phase === 'playing' || this.phase === 'suddenDeath') {
      this.liveStep(humanInputs, events, false);
    } else if (this.phase === 'roundEnd') {
      if (this.phaseTicksLeft === 0) {
        if (this.matchOverPending) this.enterMatchEnd(events);
        else this.enterNextRound(events);
      } else {
        this.phaseTicksLeft -= 1;
      }
    }

    if (this.campaignRun && typeof this.campaignRun.onTick === 'function') {
      this.campaignRun.onTick(this.current.sim.getState(), events);
    }
    return events;
  }

  /**
   * Builds one live sim step, decides the round and emits the match's own events.
   * @param {(object|null)[]} humanInputs Four human InputFrames.
   * @param {object[]} events The update's event output.
   * @param {boolean} enteredFromCountdown True on the first live update.
   * @returns {void}
   */
  liveStep(humanInputs, events, enteredFromCountdown) {
    const { sim, bots, bossBrain, slots, rules, objective } = this.current;
    const beforeState = sim.getState();
    const before = clonePlayers(Array.isArray(beforeState.players) ? beforeState.players : []);

    const inputs = new Array(MAX_SLOTS).fill(null);
    for (let id = 0; id < MAX_SLOTS; id++) {
      const slot = slots[id];
      if (!slot || slot.kind === 'off') {
        inputs[id] = null;
      } else if (slot.kind === 'human') {
        inputs[id] = id < MAX_PLAYERS && humanInputs ? (humanInputs[id] ?? null) : null;
      } else if (slot.kind === 'bot') {
        const bot = bots[id];
        inputs[id] = bot ? bot.think(beforeState) : null;
      } else {
        inputs[id] = null;
      }
    }

    let simEvents;
    if (bossBrain) {
      const command = bossBrain.think(beforeState);
      simEvents = sim.step(inputs, command);
    } else {
      simEvents = sim.step(inputs);
    }
    this.totalLiveTicks += 1;
    if (Array.isArray(simEvents)) {
      for (const event of simEvents) events.push(event);
    }
    const stateAfter = sim.getState();
    const tick = stateAfter.tick;

    if (enteredFromCountdown) {
      events.push(makeEvent('match_phase', tick, { phase: 'playing', round: this.round }));
    }
    if (this.phase === 'playing' && stateAfter.ring && stateAfter.ring.phase !== 'idle') {
      this.phase = 'suddenDeath';
      events.push(makeEvent('match_phase', tick, { phase: 'suddenDeath', round: this.round }));
    }

    const timeUp = rules.suddenDeath === false && stateAfter.roundTicksLeft === 0;
    const decision = objective.update({
      before,
      state: stateAfter,
      events,
      timeUp,
    });

    const view = objective.view();
    if (view !== null && view !== undefined) {
      if (view.progress !== this.current.lastProgress
        || view.target !== this.current.lastTarget) {
        events.push(makeEvent('objective_progress', tick, {
          kind: view.kind,
          progress: view.progress,
          target: view.target,
        }));
        this.current.lastProgress = view.progress;
        this.current.lastTarget = view.target;
      }
    }

    if (decision !== null && decision !== undefined) {
      this.finishRound(decision, stateAfter, tick, events);
    }
  }

  /**
   * Normalizes a decision's winner fields for the match's team mode.
   * @param {object} decision The objective decision.
   * @param {object} state The state after the tick.
   * @returns {{winnerId: number|null, winnerTeam: number|null, reason: string}} The decision.
   */
  normalizeDecision(decision, state) {
    let winnerId = null;
    let winnerTeam = null;
    if (this.teamMode === 'ffa') {
      if (decision.winnerId !== null && decision.winnerId !== undefined) {
        winnerId = decision.winnerId;
      }
    } else if (decision.winnerTeam !== null && decision.winnerTeam !== undefined) {
      winnerTeam = decision.winnerTeam;
    } else if (decision.winnerId !== null && decision.winnerId !== undefined) {
      const player = Array.isArray(state.players) ? state.players[decision.winnerId] : null;
      if (player) winnerTeam = player.team;
    }
    return { winnerId, winnerTeam, reason: decision.reason ?? 'objective' };
  }

  /**
   * Adds one round's per-player stats to the match totals.
   * @param {object[]} players PlayerStates from the last round.
   * @returns {void}
   */
  accumulate(players) {
    for (const player of players) {
      if (!player || player.active === false) continue;
      const total = this.totals[player.id];
      if (!total) continue;
      total.points += player.points ?? 0;
      total.kos += player.kos ?? 0;
      total.ringOuts += player.ringOuts ?? 0;
      total.bonkKos += player.bonkKos ?? 0;
      const chain = player.bestChain ?? 0;
      if (chain > total.bestChain) total.bestChain = chain;
    }
  }

  /**
   * Ends the round: records the winner, wins, stats, and emits round_end and phase.
   * @param {object} decision The objective decision.
   * @param {object} stateAfter The SimState after the tick.
   * @param {number} tick The sim tick.
   * @param {object[]} events The update's event output.
   * @returns {void}
   */
  finishRound(decision, stateAfter, tick, events) {
    const result = this.normalizeDecision(decision, stateAfter);
    this.roundWinnerId = result.winnerId;
    this.roundWinnerTeam = result.winnerTeam;
    this.accumulate(Array.isArray(stateAfter.players) ? stateAfter.players : []);

    if (result.winnerId !== null) {
      const player = Array.isArray(stateAfter.players) ? stateAfter.players[result.winnerId] : null;
      if (player && player.active !== false) {
        this.wins[result.winnerId] = (this.wins[result.winnerId] ?? 0) + 1;
        if (this.wins[result.winnerId] >= this.roundsToWin) {
          this.matchOverPending = { id: result.winnerId, team: null };
        }
      }
    } else if (result.winnerTeam !== null) {
      let reached = false;
      let hasPlayers = false;
      for (const player of stateAfter.players) {
        if (!player || player.active === false) continue;
        if (player.team !== result.winnerTeam) continue;
        hasPlayers = true;
        this.wins[player.id] = (this.wins[player.id] ?? 0) + 1;
        if (this.wins[player.id] >= this.roundsToWin) reached = true;
      }
      // A boss stage has no rivals, so nobody can hold the win over a beaten crew. The stage is lost all the same.
      if (this.mode === 'campaign' && !hasPlayers) reached = true;
      if (reached) this.matchOverPending = { id: null, team: result.winnerTeam };
    }

    events.push(makeEvent('round_end', tick, {
      winnerId: result.winnerId,
      winnerTeam: result.winnerTeam,
      reason: result.reason,
    }));
    events.push(makeEvent('match_phase', tick, { phase: 'roundEnd', round: this.round }));
    this.phase = 'roundEnd';
    this.phaseTicksLeft = ROUND_END_TICKS - 1;
  }

  /**
   * Starts the next round after roundEnd: applies pending seats and emits intro first.
   * @param {object[]} events The update's event output.
   * @returns {void}
   */
  enterNextRound(events) {
    const seatChanges = this.prepareRound(this.round + 1);
    this.roundWinnerId = null;
    this.roundWinnerTeam = null;
    this.phase = 'intro';
    this.phaseTicksLeft = INTRO_TICKS - 1;
    this.introAnnounced = true;
    const tick = this.current.sim.getState().tick;
    events.push(makeEvent('match_phase', tick, { phase: 'intro', round: this.round }));
    for (const change of seatChanges) {
      events.push(makeEvent('seat_changed', tick, { seat: change.seat, kind: change.kind }));
    }
  }

  /**
   * Ends the match after the final roundEnd: computes awards and result, emits matchEnd,
   * match_end and then any finish events.
   * @param {object[]} events The update's event output.
   * @returns {void}
   */
  enterMatchEnd(events) {
    this.phase = 'matchEnd';
    this.phaseTicksLeft = 0;
    this.matchWinnerId = this.matchOverPending ? this.matchOverPending.id : null;
    this.matchWinnerTeam = this.matchOverPending ? this.matchOverPending.team : null;
    this.awards = this.computeAwards();
    const tick = this.current.sim.getState().tick;
    events.push(makeEvent('match_phase', tick, { phase: 'matchEnd', round: this.round }));
    events.push(makeEvent('match_end', tick, {
      winnerId: this.matchWinnerId,
      winnerTeam: this.matchWinnerTeam,
    }));
    this.result = this.buildResult();
    let finish = { medals: [], events: [] };
    if (this.campaignRun && typeof this.campaignRun.finish === 'function') {
      const returned = this.campaignRun.finish(this.result);
      if (returned) finish = returned;
    }
    this.medals = Array.isArray(finish.medals) ? [...finish.medals] : [];
    this.result = this.buildResult();
    const finishEvents = Array.isArray(finish.events) ? finish.events : [];
    for (const pair of finishEvents) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      events.push(makeEvent(pair[0], tick, pair[1] ?? {}));
    }
  }

  /**
   * Computes the end-of-match awards from the summed totals. Ties go to the lowest id.
   * @returns {{award: string, playerId: number}[]} Awards with a value above zero.
   */
  computeAwards() {
    const players = this.current.sim.getState().players ?? [];
    const activeIds = new Set();
    for (const player of players) {
      if (player && player.active !== false) activeIds.add(player.id);
    }
    const awards = [];
    const defs = [
      ['mvp', 'points'],
      ['chainBoss', 'bestChain'],
      ['bonkArtist', 'bonkKos'],
      ['edgeLord', 'ringOuts'],
    ];
    for (const [award, field] of defs) {
      let bestId = null;
      let bestValue = 0;
      for (let id = 0; id < MAX_SLOTS; id++) {
        if (!activeIds.has(id)) continue;
        const value = this.totals[id][field] ?? 0;
        if (value > bestValue) {
          bestValue = value;
          bestId = id;
        }
      }
      if (bestId !== null) awards.push({ award, playerId: bestId });
    }
    return awards;
  }

  /**
   * Builds a valid MatchResult from the final round's state and the match totals.
   * @returns {object} A MatchResult.
   */
  buildResult() {
    const state = this.current.sim.getState();
    const statePlayers = Array.isArray(state.players) ? state.players : [];
    const players = [];
    for (const player of statePlayers) {
      if (!player || player.active === false) continue;
      const total = this.totals[player.id] ?? {
        points: 0, kos: 0, ringOuts: 0, bonkKos: 0, bestChain: 0,
      };
      const rawStats = player.stats ?? {};
      const stats = {
        bombs: rawStats.bombs ?? 1,
        fire: rawStats.fire ?? 0,
        speed: rawStats.speed ?? 0,
        kick: rawStats.kick ?? false,
        remote: rawStats.remote ?? false,
        megaCore: rawStats.megaCore ?? false,
        mini: rawStats.mini ?? 0,
      };
      players.push({
        playerId: player.id,
        charId: player.charId,
        hearts: player.hearts ?? 0,
        stats,
        points: total.points,
        kos: total.kos,
        ringOuts: total.ringOuts,
        bonkKos: total.bonkKos,
        bestChain: total.bestChain,
      });
    }

    let winnerTeam = null;
    if (this.matchWinnerTeam !== null) {
      winnerTeam = this.matchWinnerTeam;
    } else if (this.matchWinnerId !== null) {
      const winner = statePlayers[this.matchWinnerId];
      if (winner) winnerTeam = winner.team;
      else if (this.current.slots[this.matchWinnerId]) {
        winnerTeam = this.current.slots[this.matchWinnerId].team;
      }
    }

    const humans = statePlayers.filter(
      (player) => player && player.active !== false && player.kind === 'human',
    );
    let partyWon = false;
    if (this.matchWinnerTeam !== null) {
      partyWon = humans.some((player) => player.team === this.matchWinnerTeam);
    } else if (this.matchWinnerId !== null) {
      partyWon = humans.some((player) => player.id === this.matchWinnerId);
    }
    let assisted = humans.some(
      (player) => player.assist === 'light' || player.assist === 'full',
    );
    if (!assisted) {
      assisted = (this.current.slots ?? []).some(
        (slot, id) => id < MAX_PLAYERS && slot.kind === 'human'
          && (slot.assist === 'light' || slot.assist === 'full'),
      );
    }

    return {
      mode: this.mode,
      campaignId: this.config.campaignId ?? null,
      stage: this.config.stage,
      cleared: this.mode === 'campaign' && partyWon,
      winnerTeam,
      ticks: this.totalLiveTicks,
      medals: [...this.medals],
      assisted,
      classicStats: Boolean(this.current.rules.classicStats),
      players,
    };
  }

  /**
   * Schedules a PlayerSlot for a seat to take effect at the next round start.
   * The last request for a seat before that start wins. The invalid call throws.
   * @param {number} seat A human seat, 0-3.
   * @param {object} slot A valid PlayerSlot.
   * @returns {void}
   */
  requestSeat(seat, slot) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= MAX_PLAYERS) {
      throw new TypeError(`requestSeat: seat must be an integer 0-${MAX_PLAYERS - 1}`);
    }
    assertValid('PlayerSlot', slot);
    this.pendingSeats[seat] = cloneSlot(slot);
  }

  /**
   * Returns the current SimState.
   * @returns {object} The live SimState.
   */
  getState() {
    return this.current.sim.getState();
  }

  /**
   * Returns an independent deep copy of the current SimState.
   * @returns {object} A SimState snapshot.
   */
  snapshot() {
    return this.current.sim.snapshot();
  }

  /**
   * Returns a valid MatchView for the current update.
   * @returns {object} A MatchView.
   */
  getView() {
    const state = this.current.sim.getState();
    const live = this.phase === 'playing' || this.phase === 'suddenDeath';
    const phaseTicksLeft = this.phase === 'matchEnd' ? 0
      : (live ? state.roundTicksLeft : this.phaseTicksLeft);
    const rawObjective = this.current.objective ? this.current.objective.view() : null;
    let objective = null;
    if (rawObjective !== null && rawObjective !== undefined) {
      objective = {
        kind: rawObjective.kind,
        progress: rawObjective.progress,
        target: rawObjective.target,
        ticksLeft: rawObjective.ticksLeft === undefined ? null : rawObjective.ticksLeft,
      };
    }
    return {
      mode: this.mode,
      teamMode: this.teamMode,
      phase: this.phase,
      phaseTicksLeft,
      round: this.round,
      roundsToWin: this.roundsToWin,
      wins: this.wins.slice(0, MAX_SLOTS),
      roundWinnerId: this.roundWinnerId,
      roundWinnerTeam: this.roundWinnerTeam,
      matchWinnerId: this.matchWinnerId,
      matchWinnerTeam: this.matchWinnerTeam,
      campaignId: this.config.campaignId ?? null,
      stage: this.config.stage,
      objective,
      medals: this.medals.slice(),
      awards: this.awards.map((entry) => ({ award: entry.award, playerId: entry.playerId })),
    };
  }

  /**
   * Returns the ArenaDef of the current round.
   * @returns {object} An ArenaDef.
   */
  getArena() {
    return this.current.arena;
  }

  /**
   * Returns the MatchResult once the match has reached matchEnd, otherwise null.
   * @returns {object|null} A MatchResult or null.
   */
  getResult() {
    return this.phase === 'matchEnd' ? this.result : null;
  }

  /**
   * Releases any optional resources on the current sim, bots and boss brain.
   * Safe to call twice.
   * @returns {void}
   */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const { sim, bots, bossBrain } = this.current;
    if (sim && typeof sim.dispose === 'function') sim.dispose();
    if (bots) {
      for (const bot of bots) {
        if (bot && typeof bot.dispose === 'function') bot.dispose();
      }
    }
    if (bossBrain && typeof bossBrain.dispose === 'function') bossBrain.dispose();
  }
}
