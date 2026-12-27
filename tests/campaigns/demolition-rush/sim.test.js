import test from 'node:test';
import assert from 'node:assert/strict';

import { createBot, createBossBrain } from '../../../src/ai/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { demolitionRush } from '../../../src/campaigns/demolition-rush.js';
import { deepFreeze } from '../../../src/contracts/constants.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { createMatch } from '../../../src/modes/match.js';
import { createSim } from '../../../src/sim/index.js';
import {
  makeFakeBotFactory, makeFakeBossBrainFactory, makeFakeSimFactory,
} from '../../modes/helpers/fake.js';

/**
 * Builds two Normal crew bots in seats 0 and 1 with the rest of the party off.
 * @returns {object[]} Eight PlayerSlots with the crew on team 0.
 */
function crewBotSlots() {
  const slots = createSlots(['bot', 'bot', 'off', 'off'], 'normal');
  for (let seat = 0; seat < 2; seat++) {
    slots[seat].kind = 'bot';
    slots[seat].team = 0;
    slots[seat].difficulty = 'normal';
  }
  return slots;
}

/**
 * Builds two human crew seats in seats 0 and 1 with the rest of the party off.
 * @returns {object[]} Eight PlayerSlots with the crew on team 0.
 */
function crewHumanSlots() {
  const slots = createSlots(['human', 'human', 'off', 'off'], 'normal');
  for (let seat = 0; seat < 2; seat++) {
    slots[seat].kind = 'human';
    slots[seat].team = 0;
    slots[seat].difficulty = 'normal';
  }
  return slots;
}

/**
 * Builds a frozen campaign MatchConfig for repeated runs.
 * @param {number} stageIndex The 0-based stage index.
 * @param {object[]} slots The party slots.
 * @param {number} seed The match seed.
 * @returns {object} A valid MatchConfig.
 */
function matchConfig(stageIndex, slots, seed) {
  return deepFreeze({
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: demolitionRush.stages[stageIndex].arenaId,
    seed,
    slots,
    roundsToWin: 1,
    campaignId: demolitionRush.id,
    stage: stageIndex,
    rules: createMatchRules(),
  });
}

/**
 * Plays up to 600 live ticks of a demolition stage with two Normal crew bots.
 * @param {number} stageIndex The 0-based stage index.
 * @param {number} seed The match seed.
 * @returns {{stopPhase: string, ticks: number, finalProgress: number}} Run summary.
 */
function playDemolishStage(stageIndex, seed) {
  const stage = demolitionRush.stages[stageIndex];
  const config = matchConfig(stageIndex, crewBotSlots(), seed);
  assert.deepEqual(validate('MatchConfig', config), []);
  const match = createMatch(config, {
    createSim,
    createBot,
    createBossBrain,
    getArena,
  });
  try {
    assert.deepEqual(validate('SimState', match.getState()), []);
    let previousProgress = 0;
    let finalProgress = 0;
    let ticks = 0;
    let updates = 0;
    let eventCount = 0;
    while (ticks < 600) {
      updates += 1;
      assert.ok(updates < 5000, `${stage.id}: match did not reach 600 ticks`);
      const tickBefore = match.getState().tick;
      const events = match.update([null, null, null, null]);
      for (const event of events) {
        assert.deepEqual(validateEvent(event), [], `${stage.id}: invalid event ${JSON.stringify(event)}`);
        eventCount += 1;
      }
      const state = match.getState();
      const view = match.getView();
      if (state.tick > tickBefore) {
        ticks = state.tick;
        if (ticks % 30 === 0 || ticks === 600) {
          assert.deepEqual(validate('SimState', state), [], `${stage.id}: invalid state at tick ${ticks}`);
        }
        const objective = view.objective;
        assert.ok(objective, `${stage.id}: missing objective view at tick ${ticks}`);
        assert.equal(objective.kind, 'demolish');
        assert.equal(objective.target, stage.target);
        assert.ok(objective.progress >= previousProgress,
          `${stage.id}: progress fell from ${previousProgress} to ${objective.progress} at tick ${ticks}`);
        assert.ok(objective.progress <= stage.target,
          `${stage.id}: progress ${objective.progress} passed target ${stage.target} at tick ${ticks}`);
        previousProgress = objective.progress;
        finalProgress = objective.progress;
      }
      if (view.phase === 'roundEnd' || view.phase === 'matchEnd') break;
    }
    assert.ok(ticks > 0);
    assert.ok(eventCount > 0);
    return { stopPhase: match.getView().phase, ticks, finalProgress };
  } finally {
    match.dispose();
  }
}

test('demo-1 runs 600 ticks on the real sim with two Normal crew bots', () => {
  const run = playDemolishStage(0, 5000);
  if (run.stopPhase !== 'roundEnd' && run.stopPhase !== 'matchEnd') assert.equal(run.ticks, 600);
});

test('demo-2 runs 600 ticks on the real sim with two Normal crew bots', () => {
  const run = playDemolishStage(1, 5001);
  if (run.stopPhase !== 'roundEnd' && run.stopPhase !== 'matchEnd') assert.equal(run.ticks, 600);
});

test('demo-3 runs 600 ticks on the real sim with two Normal crew bots', () => {
  const run = playDemolishStage(2, 5002);
  if (run.stopPhase !== 'roundEnd' && run.stopPhase !== 'matchEnd') assert.equal(run.ticks, 600);
});

test('demo-4 wins on the fake sim when Kilnmaw is down', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx) {
      if (ctx.tick === 1) state.boss.hp = 0;
    },
  });
  const botFactory = makeFakeBotFactory();
  const bossFactory = makeFakeBossBrainFactory();
  const config = matchConfig(3, crewHumanSlots(), 5003);
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
    createBossBrain: bossFactory.createBossBrain,
    getArena,
  });
  const simConfig = simFactory.sims[0].config;
  assert.ok(simConfig.boss);
  assert.equal(simConfig.boss.id, 'kilnmaw');
  assert.equal(simConfig.boss.maxHp, 20);
  assert.equal(bossFactory.brains.length, 1);
  const events = [];
  let updates = 0;
  assert.deepEqual(validate('MatchView', match.getView()), []);
  while (match.getView().phase !== 'matchEnd') {
    updates += 1;
    assert.ok(updates < 5000, 'boss match did not reach matchEnd');
    for (const event of match.update([null, null, null, null])) {
      assert.deepEqual(validateEvent(event), [], JSON.stringify(event));
      events.push(event);
    }
    assert.deepEqual(validate('MatchView', match.getView()), []);
  }
  const result = match.getResult();
  assert.ok(result);
  assert.deepEqual(validate('MatchResult', result), []);
  assert.equal(result.cleared, true);
  assert.equal(result.campaignId, 'demolition-rush');
  assert.equal(result.stage, 3);
  const roundEnd = events.find((event) => event.type === 'round_end');
  assert.equal(roundEnd.reason, 'bossDown');
  assert.equal(roundEnd.winnerTeam, 0);
  assert.ok(events.some((event) => event.type === 'stage_cleared'));
});

test('demo-4 loses on the fake sim when the boss clock reaches zero', () => {
  const simFactory = makeFakeSimFactory();
  const botFactory = makeFakeBotFactory();
  const bossFactory = makeFakeBossBrainFactory();
  const config = matchConfig(3, crewHumanSlots(), 5004);
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
    createBossBrain: bossFactory.createBossBrain,
    getArena,
  });
  let roundEnd = null;
  assert.deepEqual(validate('MatchView', match.getView()), []);
  for (let updates = 0; updates < 20000 && roundEnd === null; updates++) {
    for (const event of match.update([null, null, null, null])) {
      assert.deepEqual(validateEvent(event), [], JSON.stringify(event));
      if (event.type === 'round_end') roundEnd = event;
    }
  }
  assert.ok(roundEnd, 'boss clock did not end the round');
  assert.equal(roundEnd.reason, 'timeUp');
  assert.equal(roundEnd.winnerTeam, 1);
  assert.equal(roundEnd.winnerId, null);
  assert.equal(match.getState().tick, 12600);
  assert.equal(match.getView().objective.kind, 'boss');
  assert.equal(match.getView().objective.target, 20);
  assert.equal(match.getView().objective.ticksLeft, 0);
  assert.equal(match.getView().phase, 'roundEnd');
});
