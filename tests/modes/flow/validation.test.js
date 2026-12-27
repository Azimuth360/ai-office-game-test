import test from 'node:test';
import assert from 'node:assert/strict';

import { createMatch, createCampaignRun, createObjective, loadProfile, saveProfile, applyResult } from '../../../src/modes/index.js';
import {
  createInitialState, createInputFrame, createMatchRules, createSlots, hashState, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { GRAYBOX_ARENA, deepFreeze } from '../../../src/contracts/constants.js';
import {
  koPlayer, makeBossDef, makeFakeBotFactory, makeFakeBossBrainFactory, makeFakeSimFactory, makeMatchConfig,
  makeSlots,
} from '../helpers/fake.js';

const NO_INPUTS = [null, null, null, null];

/**
 * Runs a match to matchEnd, validating the view and events on every update.
 * @param {object} match A Match.
 * @param {object[]} humanInputs Four human InputFrames.
 * @param {Function} [onUpdate] Called after each update with (events, updateNumber).
 * @returns {object[]} All events emitted.
 */
function runValidated(match, humanInputs = NO_INPUTS, onUpdate) {
  const all = [];
  assert.deepEqual(validate('MatchView', match.getView()), [], 'initial view is valid');
  let updates = 0;
  while (match.getView().phase !== 'matchEnd') {
    updates += 1;
    assert.ok(updates < 200000, 'match did not end');
    const events = match.update(humanInputs);
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
      all.push(event);
    }
    assert.deepEqual(validate('MatchView', match.getView()), [], `invalid view at update ${updates}`);
    if (onUpdate) onUpdate(events, updates);
  }
  return all;
}

test('full FFA match validates every tick, sums stats, resolves awards and ties', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx, emit) {
      emit('taunt', { playerId: 0 });
      if (ctx.roundIndex === 1 && ctx.tick === 2) {
        koPlayer(state, 1, { points: 30, kos: 2, ringOuts: 0, bonkKos: 2, bestChain: 2 });
        koPlayer(state, 2, { points: 60, kos: 0, ringOuts: 2, bonkKos: 0, bestChain: 1 });
        koPlayer(state, 3, { points: 10, kos: 0, ringOuts: 0, bonkKos: 0, bestChain: 5 });
        Object.assign(state.players[0], {
          points: 50, kos: 1, ringOuts: 1, bonkKos: 0, bestChain: 3,
        });
      }
      if (ctx.roundIndex === 2 && ctx.tick === 1) {
        koPlayer(state, 1, { points: 20, kos: 0, ringOuts: 3, bonkKos: 1, bestChain: 2 });
        koPlayer(state, 2, { points: 10, kos: 1, ringOuts: 0, bonkKos: 0, bestChain: 1 });
        koPlayer(state, 3, { points: 15, kos: 0, ringOuts: 0, bonkKos: 0, bestChain: 0 });
        Object.assign(state.players[0], {
          points: 100, kos: 2, ringOuts: 0, bonkKos: 3, bestChain: 4,
        });
        Object.assign(state.players[0].stats, { fire: 4, speed: 2, kick: true });
      }
    },
  });
  const botFactory = makeFakeBotFactory();
  const config = makeMatchConfig({
    slots: makeSlots(['human', 'human', 'bot', 'bot'], {
      0: { team: 0, assist: 'light' },
      1: { team: 1, assist: 'off' },
      2: { team: 2, assist: 'off' },
      3: { team: 3, assist: 'off' },
    }),
    roundsToWin: 2,
    rules: createMatchRules({ roundTicks: 5, classicStats: true }),
  });
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
  });
  const input = Object.freeze(createInputFrame({ moveX: 0, moveZ: 0 }));
  const humanInputs = Object.freeze([input, input, null, null]);
  const events = runValidated(match, humanInputs, (updateEvents) => {
    assert.equal(match.getView().objective, null, 'battle mode has no objective view');
    for (const event of updateEvents) {
      if (event.type === 'round_end') {
        assert.equal(event.winnerTeam, null, 'FFA round_end leaves winnerTeam null');
      }
    }
  });

  const view = match.getView();
  assert.equal(view.phase, 'matchEnd');
  assert.equal(view.phaseTicksLeft, 0);
  assert.equal(view.round, 2);
  assert.equal(view.objective, null);
  assert.deepEqual(view.wins, [2, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(view.roundWinnerId, 0);
  assert.equal(view.roundWinnerTeam, null);
  assert.equal(view.matchWinnerId, 0);
  assert.equal(view.matchWinnerTeam, null);
  assert.deepEqual(view.medals, []);
  assert.deepEqual(view.awards, [
    { award: 'mvp', playerId: 0 },
    { award: 'chainBoss', playerId: 3 },
    { award: 'bonkArtist', playerId: 0 },
    { award: 'edgeLord', playerId: 1 },
  ]);
  const roundEnds = events.filter((event) => event.type === 'round_end');
  assert.equal(roundEnds.length, 2);
  assert.deepEqual(roundEnds.map((event) => event.reason), ['lastStanding', 'lastStanding']);
  assert.equal(events.filter((event) => event.type === 'match_end').length, 1);
  assert.equal(events.filter((event) => event.type === 'match_phase' && event.phase === 'matchEnd').length, 1);

  const result = match.getResult();
  assert.ok(result);
  assert.deepEqual(validate('MatchResult', result), []);
  assert.equal(result.mode, 'battle');
  assert.equal(result.campaignId, null);
  assert.equal(result.stage, 0);
  assert.equal(result.cleared, false);
  assert.equal(result.winnerTeam, 0, 'FFA winner team comes from the winning slot');
  assert.equal(result.ticks, 3);
  assert.equal(result.assisted, true);
  assert.equal(result.classicStats, true);
  assert.equal(result.medals.length, 0);
  assert.equal(result.players.length, 4, 'only active players appear');
  assert.deepEqual(result.players[0], {
    playerId: 0,
    charId: 'tuggs',
    hearts: 1,
    stats: { bombs: 1, fire: 4, speed: 2, kick: true, remote: false, megaCore: false, mini: 0 },
    points: 150,
    kos: 3,
    ringOuts: 1,
    bonkKos: 3,
    bestChain: 4,
  });
  assert.deepEqual(result.players[1], {
    playerId: 1,
    charId: 'pipla',
    hearts: 0,
    stats: { bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0 },
    points: 50,
    kos: 2,
    ringOuts: 3,
    bonkKos: 3,
    bestChain: 2,
  });
  assert.deepEqual(result.players[2], {
    playerId: 2,
    charId: 'mox',
    hearts: 0,
    stats: { bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0 },
    points: 70,
    kos: 1,
    ringOuts: 2,
    bonkKos: 0,
    bestChain: 1,
  });
  assert.deepEqual(result.players[3], {
    playerId: 3,
    charId: 'dob',
    hearts: 0,
    stats: { bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0 },
    points: 25,
    kos: 0,
    ringOuts: 0,
    bonkKos: 0,
    bestChain: 5,
  });
  assert.equal(validate('MatchResult', result).length, 0);
  assert.deepEqual(match.update(humanInputs), []);
});

test('full 2v2 teams match validates every tick and fills winnerTeam only', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx) {
      if (ctx.tick === 1) {
        koPlayer(state, 2, { points: 40, kos: 1 });
        koPlayer(state, 3, { points: 20, kos: 0 });
      }
    },
  });
  const config = makeMatchConfig({
    teamMode: 'teams',
    slots: makeSlots(['human', 'human', 'human', 'human'], {
      0: { team: 0 }, 1: { team: 0 }, 2: { team: 1 }, 3: { team: 1 },
    }),
    roundsToWin: 1,
    rules: createMatchRules({ roundTicks: 5 }),
  });
  const match = createMatch(config, { createSim: simFactory.createSim });
  const events = runValidated(match);
  const roundEnd = events.find((event) => event.type === 'round_end');
  assert.deepEqual(roundEnd, {
    type: 'round_end', tick: 1, winnerId: null, winnerTeam: 0, reason: 'lastStanding',
  });
  const matchEnd = events.find((event) => event.type === 'match_end');
  assert.deepEqual(matchEnd, { type: 'match_end', tick: 1, winnerId: null, winnerTeam: 0 });
  const view = match.getView();
  assert.equal(view.teamMode, 'teams');
  assert.deepEqual(view.wins, [1, 1, 0, 0, 0, 0, 0, 0]);
  assert.equal(view.roundWinnerId, null);
  assert.equal(view.roundWinnerTeam, 0);
  assert.equal(view.matchWinnerId, null);
  assert.equal(view.matchWinnerTeam, 0);
  const result = match.getResult();
  assert.deepEqual(validate('MatchResult', result), []);
  assert.equal(result.winnerTeam, 0);
  assert.equal(result.cleared, false);
  assert.equal(result.ticks, 1);
  assert.equal(result.players.length, 4);
});

test('full co-op match validates every tick and only the team is the winner', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx) {
      if (ctx.tick === 1) {
        koPlayer(state, 2, { points: 10 });
        koPlayer(state, 3, { points: 15 });
      }
    },
  });
  const botFactory = makeFakeBotFactory();
  const config = makeMatchConfig({
    teamMode: 'coop',
    slots: makeSlots(['human', 'human', 'bot', 'bot'], {
      0: { team: 0 }, 1: { team: 0 }, 2: { team: 1 }, 3: { team: 1 },
    }),
    roundsToWin: 1,
    rules: createMatchRules({ roundTicks: 5 }),
  });
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
  });
  const events = runValidated(match);
  assert.equal(botFactory.bots.length, 2);
  const roundEnd = events.find((event) => event.type === 'round_end');
  assert.equal(roundEnd.winnerId, null);
  assert.equal(roundEnd.winnerTeam, 0);
  const view = match.getView();
  assert.equal(view.teamMode, 'coop');
  assert.deepEqual(view.wins, [1, 1, 0, 0, 0, 0, 0, 0]);
  assert.equal(view.matchWinnerId, null);
  assert.equal(view.matchWinnerTeam, 0);
  const result = match.getResult();
  assert.deepEqual(validate('MatchResult', result), []);
  assert.equal(result.winnerTeam, 0);
  assert.equal(result.players.length, 4);
});

test('same seed and frozen inputs give identical events and hashes; rounds get different seeds', () => {
  /**
   * Runs one deterministic match.
   * @param {number} seed The match seed.
   * @returns {object} Events, hashes, result and factories.
   */
  function play(seed) {
    const simFactory = makeFakeSimFactory({
      onStep(state, ctx, emit) {
        emit('taunt', { playerId: ctx.tick % 4 });
        if (ctx.roundIndex === 1 && ctx.tick === 2) {
          koPlayer(state, 1, { points: 30, bestChain: 2 });
          koPlayer(state, 2, { points: 20, bestChain: 1 });
          state.players[0].points = 40;
        }
        if (ctx.roundIndex === 2 && ctx.tick === 1) {
          koPlayer(state, 1, { points: 10, bestChain: 3 });
          koPlayer(state, 2, { points: 15, bestChain: 1 });
          state.players[0].points = 50;
        }
      },
    });
    const botFactory = makeFakeBotFactory();
    const config = deepFreeze(makeMatchConfig({
      seed,
      slots: makeSlots(['human', 'bot', 'bot', 'off'], {
        0: { team: 0 }, 1: { team: 1 }, 2: { team: 2 },
      }),
      roundsToWin: 2,
      rules: createMatchRules({ roundTicks: 5 }),
    }));
    const match = createMatch(config, {
      createSim: simFactory.createSim,
      createBot: botFactory.createBot,
    });
    const humanInputs = Object.freeze([
      Object.freeze(createInputFrame({ moveX: 0.25, moveZ: 0 })),
      null, null, null,
    ]);
    const events = [];
    const hashes = [];
    let updates = 0;
    while (match.getView().phase !== 'matchEnd') {
      updates += 1;
      assert.ok(updates < 5000);
      for (const event of match.update(humanInputs)) {
        assert.deepEqual(validateEvent(event), []);
        events.push(event);
      }
      hashes.push(hashState(match.snapshot()));
      assert.deepEqual(validate('MatchView', match.getView()), []);
    }
    return {
      events,
      hashes,
      result: match.getResult(),
      sims: simFactory.sims,
      bots: botFactory.bots,
    };
  }

  const first = play(424242);
  const second = play(424242);
  assert.deepEqual(first.events, second.events);
  assert.deepEqual(first.hashes, second.hashes);
  assert.deepEqual(first.result, second.result);
  assert.ok(first.hashes.length > 0);
  assert.equal(first.sims.length, 2);
  assert.equal(second.sims.length, 2);
  assert.equal(first.sims[0].config.seed, second.sims[0].config.seed);
  assert.equal(first.sims[1].config.seed, second.sims[1].config.seed);
  assert.notEqual(first.sims[0].config.seed, first.sims[1].config.seed,
    'different rounds get different sim seeds');
  for (let i = 0; i < first.sims.length; i++) {
    assert.equal(first.sims[i].config.seed, second.sims[i].config.seed);
  }
  assert.equal(first.bots.length, 4, 'two bots each in two rounds');
  assert.equal(new Set(first.bots.map((bot) => bot.args.seed)).size, 4);
  assert.notEqual(first.bots[0].args.seed, first.bots[1].args.seed,
    'different players get different bot seeds');
  assert.notEqual(first.bots[0].args.seed, first.bots[2].args.seed,
    'the same player in different rounds gets a different bot seed');
  assert.equal(first.bots[0].args.playerId, 1);
  assert.equal(first.bots[1].args.playerId, 2);
  assert.equal(first.bots[0].args.difficulty, 'normal');
  assert.equal(first.bots[0].args.arena, GRAYBOX_ARENA);
  assert.equal(first.bots[0].thinkTicks.length, first.sims[0].steps.length);

  const otherSim = makeFakeSimFactory();
  const otherBot = makeFakeBotFactory();
  createMatch(makeMatchConfig({
    seed: 424243,
    slots: makeSlots(['human', 'bot', 'bot', 'off'], {
      0: { team: 0 }, 1: { team: 1 }, 2: { team: 2 },
    }),
    roundsToWin: 2,
  }), { createSim: otherSim.createSim, createBot: otherBot.createBot });
  assert.notEqual(otherSim.sims[0].config.seed, first.sims[0].config.seed);
});

test('campaign hooks: setupRound values reach sim and view, objective_progress fires, boss command reaches step', () => {
  const customArena = { ...GRAYBOX_ARENA, id: 'graybox', name: 'Changed Graybox' };
  const bossDef = makeBossDef();
  const bossCommand = { moveX: 0, moveZ: 0, attack: null, targetPos: null };
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx, emit) {
      emit('taunt', { playerId: 0 });
      if (ctx.roundIndex === 1 && ctx.tick === 2) koPlayer(state, 2, { points: 10 });
      if (ctx.roundIndex === 2 && ctx.tick === 1) koPlayer(state, 2, { points: 20 });
    },
  });
  const botFactory = makeFakeBotFactory();
  const bossFactory = makeFakeBossBrainFactory(bossCommand);
  const setupCalls = [];
  const finishCalls = [];
  const tickCalls = [];
  const finishEvents = [['stage_cleared', { campaignId: 'fuse-gauntlet', stage: 0, stars: 2 }]];
  const config = deepFreeze(makeMatchConfig({
    mode: 'campaign',
    teamMode: 'coop',
    campaignId: 'fuse-gauntlet',
    stage: 0,
    seed: 777,
    slots: makeSlots(['human', 'human', 'off', 'off'], {
      0: { team: 0, assist: 'light' },
      1: { team: 0, assist: 'off' },
    }),
    roundsToWin: 2,
    rules: createMatchRules({ roundTicks: 5 }),
  }));
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
    createBossBrain: bossFactory.createBossBrain,
    createCampaignRun(configArg) {
      assert.equal(configArg, config);
      return {
        setupRound(round, base) {
          setupCalls.push({ round, base });
          const slots = makeSlots(['human', 'human', 'bot', 'off'], {
            0: { team: 0, assist: 'light' },
            1: { team: 0, assist: 'off' },
            2: { kind: 'bot', charId: 'mox', palette: 0, team: 1, difficulty: 'hard', assist: 'off' },
          });
          return {
            arena: customArena,
            slots,
            rules: {
              ...base.rules,
              roundTicks: round === 1 ? 9 : 7,
              classicStats: true,
              chaos: 1,
            },
            boss: bossDef,
            objective: {
              kind: 'lastStanding',
              target: round === 1 ? 7 : 9,
              clockTicks: round === 1 ? 50 : 60,
            },
          };
        },
        onTick(state, events) {
          tickCalls.push({ tick: state.tick, count: events.length });
        },
        finish(result) {
          finishCalls.push(JSON.parse(JSON.stringify(result)));
          return { medals: ['swift', 'chain'], events: finishEvents };
        },
      };
    },
  });

  assert.equal(setupCalls.length, 1);
  assert.equal(setupCalls[0].round, 1);
  const base = setupCalls[0].base;
  assert.deepEqual(Object.keys(base).sort(), ['arena', 'boss', 'objective', 'rules', 'slots']);
  assert.equal(base.arena, GRAYBOX_ARENA);
  assert.equal(base.boss, null);
  assert.deepEqual(base.objective, { kind: 'lastStanding', target: 1, clockTicks: 0 });
  assert.equal(base.slots.length, 8);
  assert.equal(base.slots[2].kind, 'off');
  assert.equal(customArena.name, 'Changed Graybox');
  assert.equal(match.getArena(), customArena, 'setupRound arena reaches getArena');

  const initialView = match.getView();
  assert.deepEqual(validate('MatchView', initialView), []);
  assert.deepEqual(initialView.objective, {
    kind: 'lastStanding', progress: 0, target: 7, ticksLeft: 50,
  });
  assert.equal(initialView.mode, 'campaign');
  assert.equal(initialView.teamMode, 'coop');
  assert.equal(initialView.campaignId, 'fuse-gauntlet');
  assert.equal(initialView.stage, 0);

  const progressEvents = [];
  const events = runValidated(match, NO_INPUTS, (updateEvents) => {
    for (const event of updateEvents) {
      if (event.type === 'objective_progress') progressEvents.push(event);
    }
  });
  assert.equal(setupCalls.length, 2);
  assert.equal(setupCalls[1].round, 2);
  assert.equal(setupCalls[1].base.slots[2].kind, 'off',
    'campaign base slots keep the lobby party, not the previous rivals');

  assert.equal(simFactory.sims.length, 2);
  const firstSim = simFactory.sims[0];
  const secondSim = simFactory.sims[1];
  assert.equal(firstSim.config.arena, customArena);
  assert.equal(firstSim.config.rules.roundTicks, 9);
  assert.equal(firstSim.config.rules.classicStats, true);
  assert.equal(firstSim.config.rules.chaos, 1);
  assert.equal(firstSim.config.boss, bossDef);
  assert.equal(firstSim.config.slots[2].kind, 'bot');
  assert.equal(firstSim.config.slots[2].charId, 'mox');
  assert.equal(firstSim.config.slots[2].difficulty, 'hard');
  assert.equal(firstSim.config.slots[2].team, 1);
  assert.equal(secondSim.config.arena, customArena);
  assert.equal(secondSim.config.rules.roundTicks, 7);
  assert.equal(secondSim.config.slots[2].difficulty, 'hard');
  assert.notEqual(firstSim.config.seed, secondSim.config.seed);

  assert.equal(botFactory.bots.length, 2);
  assert.equal(botFactory.bots[0].args.difficulty, 'hard');
  assert.equal(botFactory.bots[0].args.arena, customArena);
  assert.notEqual(botFactory.bots[0].args.seed, botFactory.bots[1].args.seed);

  assert.equal(bossFactory.brains.length, 2);
  assert.equal(bossFactory.brains[0].args.boss, bossDef);
  assert.equal(bossFactory.brains[0].args.arena, customArena);
  assert.notEqual(bossFactory.brains[0].args.seed, bossFactory.brains[1].args.seed);
  assert.deepEqual(bossFactory.brains[0].thinkTicks, [0, 1]);
  assert.deepEqual(bossFactory.brains[1].thinkTicks, [0]);
  for (const sim of [firstSim, secondSim]) {
    assert.ok(sim.steps.length > 0);
    for (const step of sim.steps) {
      assert.equal(step.hadSecondArg, true, 'boss command is passed as the second argument');
      assert.equal(step.bossCommand, bossCommand);
    }
  }

  assert.deepEqual(progressEvents, [
    { type: 'objective_progress', tick: 1, kind: 'lastStanding', progress: 2, target: 7 },
    { type: 'objective_progress', tick: 2, kind: 'lastStanding', progress: 1, target: 7 },
    { type: 'objective_progress', tick: 1, kind: 'lastStanding', progress: 1, target: 9 },
  ]);
  assert.ok(tickCalls.length > 0);
  assert.equal(tickCalls.length, 962, 'onTick observes every update including matchEnd');
  assert.ok(events.some((event) => event.type === 'objective_progress'));

  assert.equal(finishCalls.length, 1, 'finish is called once');
  assert.equal(finishCalls[0].cleared, true);
  assert.equal(finishCalls[0].winnerTeam, 0);
  assert.equal(finishCalls[0].classicStats, true);
  assert.equal(finishCalls[0].assisted, true);
  assert.equal(finishCalls[0].ticks, 3);

  const tail = events.slice(-3);
  assert.deepEqual(tail.map((event) => event.type), ['match_phase', 'match_end', 'stage_cleared']);
  assert.equal(tail[0].phase, 'matchEnd');
  assert.deepEqual(tail[1], { type: 'match_end', tick: 1, winnerId: null, winnerTeam: 0 });
  assert.deepEqual(tail[2], {
    type: 'stage_cleared', tick: 1, campaignId: 'fuse-gauntlet', stage: 0, stars: 2,
  });

  const endView = match.getView();
  assert.deepEqual(endView.medals, ['swift', 'chain']);
  assert.deepEqual(endView.wins, [2, 2, 0, 0, 0, 0, 0, 0]);
  assert.equal(endView.matchWinnerTeam, 0);
  assert.equal(endView.matchWinnerId, null);
  assert.deepEqual(endView.objective, {
    kind: 'lastStanding', progress: 1, target: 9, ticksLeft: 6,
  });
  const result = match.getResult();
  assert.ok(result);
  assert.deepEqual(validate('MatchResult', result), []);
  assert.equal(result.cleared, true);
  assert.equal(result.winnerTeam, 0);
  assert.deepEqual(result.medals, ['swift', 'chain']);
  assert.equal(result.ticks, 3);
  assert.equal(result.assisted, true);
  assert.equal(result.classicStats, true);
  const rival = result.players.find((player) => player.playerId === 2);
  assert.equal(rival.points, 30);
  assert.equal(rival.hearts, 0);
});

test('objectives: lastStanding with decideRound, null view in battle and view in campaign', () => {
  const living = [
    { id: 0, team: 0, alive: true, active: true, points: 0 },
    { id: 1, team: 1, alive: true, active: true, points: 0 },
  ];
  const deadOne = [
    { id: 0, team: 0, alive: true, active: true, points: 0 },
    { id: 1, team: 1, alive: false, active: true, points: 0 },
  ];
  const battle = createObjective(null, { teamMode: 'ffa' });
  assert.equal(battle.view(), null);
  assert.equal(battle.update({
    before: living, state: { players: living, roundTicksLeft: 10 }, events: [], timeUp: false,
  }), null);
  assert.deepEqual(battle.update({
    before: living, state: { players: deadOne, roundTicksLeft: 9 }, events: [], timeUp: false,
  }), { winnerId: 0, winnerTeam: null, reason: 'lastStanding' });

  const campaign = createObjective(
    { kind: 'lastStanding', target: 3, clockTicks: 60 },
    { teamMode: 'teams' },
  );
  const initial = campaign.view();
  assert.deepEqual(validate('ObjectiveView', initial), []);
  assert.deepEqual(initial, { kind: 'lastStanding', progress: 0, target: 3, ticksLeft: 60 });
  const decision = campaign.update({
    before: living,
    state: { players: deadOne, roundTicksLeft: 40 },
    events: [],
    timeUp: false,
  });
  assert.deepEqual(decision, { winnerId: null, winnerTeam: 0, reason: 'lastStanding' });
  assert.deepEqual(campaign.view(), {
    kind: 'lastStanding', progress: 1, target: 3, ticksLeft: 40,
  });
  assert.deepEqual(validate('ObjectiveView', campaign.view()), []);
});

test('campaign-run and profile stubs pass through and stay pure', () => {
  const config = makeMatchConfig({ mode: 'campaign', campaignId: 'fuse-gauntlet' });
  const run = createCampaignRun(config);
  const base = {
    arena: GRAYBOX_ARENA,
    slots: createSlots(['human', 'off', 'off', 'off']),
    rules: createMatchRules(),
    boss: null,
    objective: { kind: 'lastStanding', target: 1, clockTicks: 0 },
  };
  assert.equal(run.setupRound(1, base), base);
  assert.equal(run.onTick(createInitialState({
    seed: 1, slots: base.slots, arena: base.arena, rules: base.rules, boss: null,
  }), []), undefined);
  assert.deepEqual(run.finish({}), { medals: [], events: [] });

  const profile = loadProfile(null);
  assert.deepEqual(validate('ProfileState', profile), []);
  const frozen = deepFreeze(loadProfile(null));
  assert.equal(saveProfile(null, frozen), frozen);
  assert.equal(applyResult(frozen, {}), frozen);
  assert.deepEqual(validate('ProfileState', applyResult(frozen, {})), []);
});
