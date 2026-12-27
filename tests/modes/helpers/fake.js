// Fake sim, bots and boss brain for headless match-flow tests.
import { createInitialState, createInputFrame, createMatchRules, createSlots, hashState } from '../../../src/contracts/types.js';

/**
 * Builds a valid MatchConfig for tests.
 * @param {object} over Fields to override.
 * @returns {object} A valid MatchConfig.
 */
export function makeMatchConfig(over = {}) {
  return {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'graybox',
    seed: 123456789,
    slots: createSlots(['human', 'human', 'off', 'off']),
    roundsToWin: 3,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ roundTicks: 5 }),
    ...over,
  };
}

/**
 * Builds eight valid PlayerSlots with the given kinds and optional team assignments.
 * @param {string[]} kinds Slot kinds for seats 0-7.
 * @param {object} over Per-seat overrides keyed by seat index.
 * @returns {object[]} Valid PlayerSlots.
 */
export function makeSlots(kinds, over = {}) {
  return createSlots(kinds).map((slot, id) => ({ ...slot, ...(over[id] ?? {}) }));
}

/**
 * Creates a fake sim factory. Each created sim wraps createInitialState(config), records
 * every step's inputs and boss command, decrements the clock, and runs onStep so a test
 * can script KOs, points and ring changes.
 *
 * @param {object} options Fake sim options.
 * @param {Function} [options.onStep] Called as (state, context, emit) after the clock update.
 * @param {string} [options.ringPhaseAfter] Optional tick at which ring.phase becomes 'warn'.
 * @returns {{createSim: Function, sims: object[]}} The factory and created sims.
 */
export function makeFakeSimFactory(options = {}) {
  const sims = [];
  /**
   * Builds one fake Sim.
   * @param {object} config A valid SimConfig.
   * @returns {object} A fake Sim.
   */
  function createSim(config) {
    const state = createInitialState(config);
    const sim = {
      config,
      state,
      roundIndex: sims.length + 1,
      steps: [],
      disposeCalls: 0,
      /**
       * Runs one fake tick.
       * @param {(object|null)[]} inputs Eight InputFrames.
       * @param {object} [bossCommand] Optional BossCommand.
       * @returns {object[]} Valid events for the tick.
       */
      step(inputs, bossCommand) {
        const hadSecondArg = arguments.length > 1;
        sim.steps.push({ inputs: [...inputs], bossCommand, hadSecondArg });
        state.tick += 1;
        state.roundTicksLeft = state.roundTicksLeft > 0 ? state.roundTicksLeft - 1 : 0;
        if (options.ringPhaseAfter !== undefined && state.tick === options.ringPhaseAfter) {
          state.ring.phase = 'warn';
        }
        const events = [];
        const emit = (type, payload) => {
          events.push({ ...payload, type, tick: state.tick });
        };
        if (options.onStep) {
          options.onStep(state, {
            sim, inputs, bossCommand, config, tick: state.tick, roundIndex: sim.roundIndex,
          }, emit);
        }
        return events;
      },
      /** @returns {object} The live state. */
      getState() {
        return state;
      },
      /** @returns {object} An independent copy. */
      snapshot() {
        return JSON.parse(JSON.stringify(state));
      },
      /** @returns {string} The state hash. */
      hash() {
        return hashState(state);
      },
      /** Records disposal. */
      dispose() {
        sim.disposeCalls += 1;
      },
    };
    sims.push(sim);
    return sim;
  }
  return { createSim, sims };
}

/**
 * Creates a fake bot factory that records its arguments and think calls.
 * @param {object} [options] Bot options.
 * @param {number} [options.moveX] The moveX every bot returns.
 * @returns {{createBot: Function, bots: object[]}} The factory and created bots.
 */
export function makeFakeBotFactory(options = {}) {
  const bots = [];
  /**
   * Builds one fake Bot.
   * @param {object} args {playerId, difficulty, seed, arena}.
   * @returns {object} A fake Bot.
   */
  function createBot(args) {
    const bot = {
      args,
      thinkTicks: [],
      disposeCalls: 0,
      /**
       * Returns a valid InputFrame without mutating state.
       * @param {object} state The current SimState.
       * @returns {object} An InputFrame.
       */
      think(state) {
        bot.thinkTicks.push(state.tick);
        if (options.moveX !== undefined) return createInputFrame({ moveX: options.moveX });
        return createInputFrame({ moveX: ((args.playerId % 3) + 1) / 8, moveZ: 0 });
      },
      /** Records disposal. */
      dispose() {
        bot.disposeCalls += 1;
      },
    };
    bots.push(bot);
    return bot;
  }
  return { createBot, bots };
}

/**
 * Creates a fake boss brain factory that records its arguments and think calls.
 * @param {object} [command] The BossCommand to return.
 * @returns {{createBossBrain: Function, brains: object[]}} The factory and created brains.
 */
export function makeFakeBossBrainFactory(command) {
  const brains = [];
  const defaultCommand = command ?? { moveX: 0, moveZ: 0, attack: null, targetPos: null };
  /**
   * Builds one fake BossBrain.
   * @param {object} args {seed, arena, boss}.
   * @returns {object} A fake BossBrain.
   */
  function createBossBrain(args) {
    const brain = {
      args,
      thinkTicks: [],
      disposeCalls: 0,
      /**
       * Returns the scripted BossCommand.
       * @param {object} state The current SimState.
       * @returns {object} A BossCommand.
       */
      think(state) {
        brain.thinkTicks.push(state.tick);
        return defaultCommand;
      },
      /** Records disposal. */
      dispose() {
        brain.disposeCalls += 1;
      },
    };
    brains.push(brain);
    return brain;
  }
  return { createBossBrain, brains };
}

/**
 * A minimal valid BossDef for tests.
 * @returns {object} A BossDef.
 */
export function makeBossDef() {
  return {
    id: 'overwick',
    name: 'Overwick',
    maxHp: 12,
    stageHp: [12, 8, 4],
    coopHpScale: 1.25,
    radius: 1.6,
    height: 3.6,
    speed: 1.8,
    exposeRule: 'blastTier',
    exposeTier: [2, 2, 3],
    exposedTicks: [240, 240, 240],
    attackGapTicks: 60,
    attacks: [
      { kind: 'slam', minStage: 1, telegraphTicks: 60, activeTicks: 30, radius: 3.5, knockback: 9 },
    ],
    triggers: [],
  };
}

/**
 * Marks a player as KO'd in a fake sim state, optionally updating stats.
 * @param {object} state A SimState.
 * @param {number} id The player id.
 * @param {object} [stats] Stat updates such as points, kos, ringOuts, bonkKos, bestChain.
 * @returns {void}
 */
export function koPlayer(state, id, stats = {}) {
  const player = state.players[id];
  player.alive = false;
  player.hearts = 0;
  Object.assign(player, stats);
}

/**
 * Restores a player to alive in a fake sim state.
 * @param {object} state A SimState.
 * @param {number} id The player id.
 * @param {number} [hearts] Hearts to set.
 * @returns {void}
 */
export function revivePlayer(state, id, hearts = 1) {
  const player = state.players[id];
  player.alive = true;
  player.hearts = hearts;
}

/**
 * Advances a match until its phase changes or a maximum number of updates passes.
 * @param {object} match A Match.
 * @param {object} [humanInputs] Human inputs to pass.
 * @param {number} [maxUpdates] Safety limit.
 * @returns {{updates: number, events: object[], stoppedAt: string}} The result.
 */
export function runUntilPhaseChanges(match, humanInputs = [null, null, null, null], maxUpdates = 100000) {
  const before = match.getView().phase;
  let updates = 0;
  let events = [];
  while (updates < maxUpdates) {
    events = match.update(humanInputs);
    updates += 1;
    if (match.getView().phase !== before) break;
  }
  return { updates, events, stoppedAt: match.getView().phase };
}

/**
 * Advances a match for a fixed number of updates.
 * @param {object} match A Match.
 * @param {number} count Number of updates.
 * @param {object} [humanInputs] Human inputs to pass.
 * @returns {object[]} All events emitted.
 */
export function runUpdates(match, count, humanInputs = [null, null, null, null]) {
  const all = [];
  for (let i = 0; i < count; i++) {
    for (const event of match.update(humanInputs)) all.push(event);
  }
  return all;
}
