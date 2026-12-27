import test from 'node:test';
import assert from 'node:assert/strict';

import { deepFreeze } from '../../../src/contracts/constants.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { grandwicksClockloft } from '../../../src/campaigns/grandwicks-clockloft.js';
import { getArena } from '../../../src/arenas/index.js';
import { createCampaignRun } from '../../../src/modes/campaign-run.js';
import { createMatch } from '../../../src/modes/match.js';
import {
  makeFakeBotFactory, makeFakeBossBrainFactory, makeFakeSimFactory,
} from '../../modes/helpers/fake.js';

/**
 * Builds a frozen MatchConfig for one clockloft stage.
 * @param {number} stageIndex The stage index.
 * @param {object[]} slots The party slots.
 * @param {number} seed The match seed.
 * @returns {object} A MatchConfig.
 */
function configFor(stageIndex, slots, seed) {
  return deepFreeze({
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: grandwicksClockloft.stages[stageIndex].arenaId,
    seed,
    slots,
    roundsToWin: 1,
    campaignId: grandwicksClockloft.id,
    stage: stageIndex,
    rules: createMatchRules(),
  });
}

/**
 * Plays one fake-sim match to matchEnd.
 * @param {number} stageIndex The stage index.
 * @param {number} crew The crew size.
 * @param {Function} onStep Fake sim onStep hook.
 * @param {number} seed The match seed.
 * @returns {{result: object, events: object[], match: object}} The match output.
 */
function play(stageIndex, crew, onStep, seed) {
  const slots = createSlots(Array.from({ length: crew }, () => 'human'));
  for (let seat = 0; seat < crew; seat++) slots[seat].team = 0;
  const config = configFor(stageIndex, slots, seed);
  const simFactory = makeFakeSimFactory({ onStep });
  const botFactory = makeFakeBotFactory();
  const bossFactory = makeFakeBossBrainFactory();
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
    createBossBrain: bossFactory.createBossBrain,
    getArena,
    createCampaignRun: (configArg) => createCampaignRun(configArg, {
      campaigns: [grandwicksClockloft],
    }),
  });
  const events = [];
  let updates = 0;
  assert.deepEqual(validate('MatchView', match.getView()), []);
  while (match.getView().phase !== 'matchEnd') {
    updates += 1;
    assert.ok(updates < 12000, 'match did not end');
    for (const event of match.update([null, null, null, null])) {
      assert.deepEqual(validateEvent(event), [], JSON.stringify(event));
      events.push(event);
    }
    assert.deepEqual(validate('MatchView', match.getView()), []);
  }
  const result = match.getResult();
  assert.ok(result);
  assert.deepEqual(validate('MatchResult', result), []);
  return { result, events, match };
}

/**
 * Runs one fake-sim match until its first round_end or matchEnd.
 * @param {number} stageIndex The stage index.
 * @param {number} crew The crew size.
 * @param {Function} onStep Fake sim onStep hook.
 * @param {number} seed The match seed.
 * @returns {{events: object[], match: object}} The round output.
 */
function playToRoundEnd(stageIndex, crew, onStep, seed) {
  const slots = createSlots(Array.from({ length: crew }, () => 'human'));
  for (let seat = 0; seat < crew; seat++) slots[seat].team = 0;
  const config = configFor(stageIndex, slots, seed);
  const simFactory = makeFakeSimFactory({ onStep });
  const botFactory = makeFakeBotFactory();
  const bossFactory = makeFakeBossBrainFactory();
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
    createBossBrain: bossFactory.createBossBrain,
    getArena,
    createCampaignRun: (configArg) => createCampaignRun(configArg, {
      campaigns: [grandwicksClockloft],
    }),
  });
  const events = [];
  let updates = 0;
  assert.deepEqual(validate('MatchView', match.getView()), []);
  while (match.getView().phase !== 'matchEnd'
    && !events.some((event) => event.type === 'round_end')) {
    updates += 1;
    assert.ok(updates < 12000, 'round did not end');
    for (const event of match.update([null, null, null, null])) {
      assert.deepEqual(validateEvent(event), [], JSON.stringify(event));
      events.push(event);
    }
    assert.deepEqual(validate('MatchView', match.getView()), []);
  }
  return { events, match };
}

test('each boss stage is won when the boss is down and lost when the crew is wiped', () => {
  for (const stageIndex of [0, 1, 3]) {
    const won = play(stageIndex, 2, (state, ctx) => {
      if (ctx.tick === 1) state.boss.hp = 0;
    }, 100 + stageIndex);
    assert.equal(won.result.cleared, true);
    assert.equal(won.result.campaignId, grandwicksClockloft.id);
    assert.equal(won.result.stage, stageIndex);
    const wonEnd = won.events.find((event) => event.type === 'round_end');
    assert.ok(wonEnd);
    assert.equal(wonEnd.reason, 'bossDown');
    assert.equal(wonEnd.winnerTeam, 0);
    const cleared = won.events.find((event) => event.type === 'stage_cleared');
    assert.ok(cleared, `stage ${stageIndex}: stage_cleared on clear`);
    assert.equal(cleared.campaignId, grandwicksClockloft.id);
    assert.equal(cleared.stage, stageIndex);

    const lost = playToRoundEnd(stageIndex, 2, (state, ctx) => {
      if (ctx.tick !== 1) return;
      for (let seat = 0; seat < 2; seat++) {
        state.players[seat].alive = false;
        state.players[seat].hearts = 0;
      }
    }, 200 + stageIndex);
    const lostEnd = lost.events.find((event) => event.type === 'round_end');
    assert.ok(lostEnd);
    assert.equal(lostEnd.reason, 'teamWiped');
    assert.equal(lostEnd.winnerTeam, 1);
    assert.equal(lost.match.getView().roundWinnerTeam, 1);
    assert.equal(
      lost.events.some((event) => event.type === 'stage_cleared'),
      false,
      `stage ${stageIndex}: no stage_cleared on a loss`,
    );
  }
});

test('wick-3 clears after 90 s with one crew member alive and loses on a wipe in that same tick', () => {
  const won = play(2, 2, (state, ctx) => {
    if (ctx.tick !== 1) return;
    state.players[1].alive = false;
    state.players[1].hearts = 0;
    state.players[0].hearts = 2;
  }, 301);
  assert.equal(won.result.cleared, true);
  assert.equal(won.result.stage, 2);
  assert.ok(won.result.medals.includes('swift'));
  const wonEnd = won.events.find((event) => event.type === 'round_end');
  assert.ok(wonEnd);
  assert.equal(wonEnd.tick, 5400);
  assert.equal(wonEnd.reason, 'objective');
  assert.equal(wonEnd.winnerTeam, 0);
  const cleared = won.events.find((event) => event.type === 'stage_cleared');
  assert.ok(cleared);
  assert.equal(cleared.campaignId, grandwicksClockloft.id);
  assert.equal(cleared.stage, 2);
  assert.deepEqual(won.match.getView().objective, {
    kind: 'survive',
    progress: 90,
    target: 90,
    ticksLeft: 0,
  });

  const lost = play(2, 2, (state, ctx) => {
    if (ctx.tick !== 5400) return;
    for (let seat = 0; seat < 2; seat++) {
      state.players[seat].alive = false;
      state.players[seat].hearts = 0;
    }
  }, 302);
  assert.equal(lost.result.cleared, false);
  const lostEnd = lost.events.find((event) => event.type === 'round_end');
  assert.ok(lostEnd);
  assert.equal(lostEnd.tick, 5400);
  assert.equal(lostEnd.reason, 'teamWiped');
  assert.equal(lostEnd.winnerTeam, 1);
  assert.equal(lost.events.some((event) => event.type === 'stage_cleared'), false);
});
