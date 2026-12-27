import test from 'node:test';
import assert from 'node:assert/strict';

import { deepFreeze } from '../../../src/contracts/constants.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { grandwicksClockloft } from '../../../src/campaigns/grandwicks-clockloft.js';
import { getArena } from '../../../src/arenas/index.js';
import { carrySlots, createCampaignRun } from '../../../src/modes/campaign-run.js';
import { createMatch } from '../../../src/modes/match.js';
import {
  makeFakeBotFactory, makeFakeBossBrainFactory, makeFakeSimFactory,
} from '../../modes/helpers/fake.js';

const CARRY_STATS = {
  bombs: 4, fire: 3, speed: 2, kick: true, remote: true, megaCore: true, mini: 2,
};

/**
 * Builds one result player payload.
 * @param {number} playerId The player id.
 * @param {number} hearts The hearts left at the result.
 * @param {object} [over] Fields to override.
 * @returns {object} A MatchResult player entry.
 */
function resultPlayer(playerId, hearts, over = {}) {
  return {
    playerId,
    charId: 'tuggs',
    hearts,
    stats: { ...CARRY_STATS },
    points: 12,
    kos: 3,
    ringOuts: 1,
    bonkKos: 1,
    bestChain: 5,
    ...over,
  };
}

/**
 * Builds one MatchResult-shaped previous result.
 * @param {number} stageIndex The previous stage index.
 * @param {object[]} players The result players.
 * @param {object} [over] Fields to override.
 * @returns {object} A MatchResult.
 */
function resultFor(stageIndex, players, over = {}) {
  return deepFreeze({
    mode: 'campaign',
    campaignId: grandwicksClockloft.id,
    stage: stageIndex,
    cleared: true,
    winnerTeam: 0,
    ticks: 600,
    medals: [],
    assisted: false,
    classicStats: false,
    players,
    ...over,
  });
}

/**
 * Runs one fake-sim campaign match to matchEnd.
 * @param {object} match The match.
 * @returns {object[]} Every emitted event.
 */
function runToEnd(match) {
  const all = [];
  let updates = 0;
  assert.deepEqual(validate('MatchView', match.getView()), []);
  while (match.getView().phase !== 'matchEnd') {
    updates += 1;
    assert.ok(updates < 10000, 'match did not end');
    for (const event of match.update([null, null, null, null])) {
      assert.deepEqual(validateEvent(event), [], JSON.stringify(event));
      all.push(event);
    }
    assert.deepEqual(validate('MatchView', match.getView()), []);
  }
  return all;
}

/**
 * Plays one real clockloft stage on the fake sim and returns its result.
 * @param {number} stageIndex The clockloft stage index.
 * @param {object[]} slots The party slots for this stage.
 * @param {number} crew The crew size, used to vary the seed.
 * @param {Function} onStep Fake sim step hook.
 * @returns {{result: object, events: object[], spec: object}} The stage output.
 */
function playStage(stageIndex, slots, crew, onStep) {
  const stage = grandwicksClockloft.stages[stageIndex];
  const config = deepFreeze({
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: stage.arenaId,
    seed: 800 + crew * 10 + stageIndex,
    slots,
    roundsToWin: 1,
    campaignId: grandwicksClockloft.id,
    stage: stageIndex,
    rules: createMatchRules(),
  });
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
  const events = runToEnd(match);
  const result = match.getResult();
  assert.ok(result);
  assert.deepEqual(validate('MatchResult', result), []);
  return { result, events, spec: simFactory.sims[0].config };
}

test('oneWick carrySlots keeps 3, 2 and 1 hearts, revives a KO partner with 1 and leaves off seats off', () => {
  const slotsRaw = createSlots(['human', 'human', 'human', 'off']);
  slotsRaw[0].startHearts = 3;
  slotsRaw[1].startHearts = 2;
  slotsRaw[2].startHearts = 1;
  const slots = deepFreeze(slotsRaw);
  const heartResult = resultFor(0, [
    resultPlayer(0, 3),
    resultPlayer(1, 2),
    resultPlayer(2, 1),
  ]);
  const slotsBefore = JSON.stringify(slots);
  const resultBefore = JSON.stringify(heartResult);

  for (let stageIndex = 1; stageIndex < grandwicksClockloft.stages.length; stageIndex++) {
    const previous = resultFor(stageIndex - 1, [
      resultPlayer(0, 3),
      resultPlayer(1, 2),
      resultPlayer(2, 1),
    ]);
    const next = carrySlots(grandwicksClockloft, stageIndex, slots, previous);
    assert.notEqual(next, slots);
    assert.equal(next[0].startHearts, 3);
    assert.equal(next[1].startHearts, 2);
    assert.equal(next[2].startHearts, 1);
    assert.equal(next[3].kind, 'off');
    assert.equal(next[3].startHearts, slots[3].startHearts);
    for (let seat = 0; seat < slots.length; seat++) {
      assert.equal(next[seat].loadout, slots[seat].loadout, 'stats are never carried');
      assert.ok((next[seat].startHearts ?? 0) <= (slots[seat].startHearts ?? 3),
        'nobody gets more hearts than they had');
    }
    assert.equal(JSON.stringify(slots), slotsBefore);
  }

  const koSlotsRaw = createSlots(['human', 'human', 'human', 'human']);
  for (let seat = 0; seat < 4; seat++) koSlotsRaw[seat].startHearts = 3;
  const koSlots = deepFreeze(koSlotsRaw);
  const koBefore = JSON.stringify(koSlots);
  const koResult = resultFor(1, [
    resultPlayer(0, 3),
    resultPlayer(1, 2),
    resultPlayer(2, 1),
    resultPlayer(3, 0),
  ]);
  const koResultBefore = JSON.stringify(koResult);
  const revived = carrySlots(grandwicksClockloft, 2, koSlots, koResult);
  assert.deepEqual(revived.slice(0, 4).map((slot) => slot.startHearts), [3, 2, 1, 1]);
  for (let seat = 0; seat < 4; seat++) {
    assert.equal(revived[seat].loadout, null, 'result stats do not become a loadout');
    assert.ok(revived[seat].startHearts <= koSlots[seat].startHearts);
  }
  assert.equal(JSON.stringify(koSlots), koBefore, 'slots input is not mutated');
  assert.equal(JSON.stringify(koResult), koResultBefore, 'result input is not mutated');

  const stageZero = carrySlots(grandwicksClockloft, 0, slots, heartResult);
  assert.deepEqual(stageZero, slots);
  assert.notEqual(stageZero, slots);
  assert.equal(JSON.stringify(slots), slotsBefore);
  assert.equal(JSON.stringify(heartResult), resultBefore);
});

test('carrySlots changes nothing for an uncleared, other-campaign or wrong-stage result', () => {
  const slotsRaw = createSlots(['human', 'human', 'human', 'off']);
  for (let seat = 0; seat < 3; seat++) slotsRaw[seat].startHearts = 3;
  const slots = deepFreeze(slotsRaw);
  const clean = resultFor(0, [resultPlayer(0, 1), resultPlayer(1, 1), resultPlayer(2, 1)]);
  const badResults = [
    null,
    { ...clean, cleared: false },
    { ...clean, campaignId: 'fuse-gauntlet' },
  ];
  for (let stageIndex = 1; stageIndex < grandwicksClockloft.stages.length; stageIndex++) {
    const valid = resultFor(stageIndex - 1, [
      resultPlayer(0, 1), resultPlayer(1, 1), resultPlayer(2, 1),
    ]);
    const rejects = [
      ...badResults,
      { ...valid, stage: stageIndex },
      { ...valid, stage: stageIndex - 2 },
      { ...valid, stage: -1 },
    ];
    for (const previous of rejects) {
      const before = JSON.stringify(slots);
      const next = carrySlots(grandwicksClockloft, stageIndex, slots, previous);
      assert.deepEqual(next, slots);
      assert.notEqual(next, slots);
      assert.equal(JSON.stringify(slots), before);
    }
    const validNext = carrySlots(grandwicksClockloft, stageIndex, slots, valid);
    assert.deepEqual(validNext.slice(0, 3).map((slot) => slot.startHearts), [1, 1, 1]);
    assert.equal(validNext[3].kind, 'off');
  }
});

test('a full four-stage chain carries slots from each result into the next createMatch for crews 1, 2 and 4', () => {
  const stageHearts = [
    [3, 2, 1, 0],
    [2, 1, 0, 0],
    [1, 0, 0, 0],
  ];
  for (const crew of [1, 2, 4]) {
    let slots = createSlots(Array.from({ length: crew }, () => 'human'));
    for (let seat = 0; seat < crew; seat++) slots[seat].team = 0;

    const expectedFirst = [3, 2, 1, 0].slice(0, crew);
    const first = playStage(0, slots, crew, (state, ctx) => {
      if (ctx.tick !== 1) return;
      for (let seat = 0; seat < crew; seat++) {
        const hearts = stageHearts[0][seat];
        state.players[seat].hearts = hearts;
        state.players[seat].alive = hearts > 0;
      }
      state.boss.hp = 0;
    });
    assert.equal(first.result.cleared, true);
    assert.equal(first.result.stage, 0);
    for (let seat = 0; seat < crew; seat++) {
      assert.equal(first.result.players.find((p) => p.playerId === seat).hearts, expectedFirst[seat]);
    }
    const firstCarried = carrySlots(grandwicksClockloft, 1, slots, first.result);
    assert.deepEqual(
      firstCarried.slice(0, crew).map((slot) => slot.startHearts),
      [3, 2, 1, 1].slice(0, crew),
    );
    slots = firstCarried;

    const expectedSecondResult = stageHearts[1].slice(0, crew);
    const second = playStage(1, slots, crew, (state, ctx) => {
      if (ctx.tick !== 1) return;
      for (let seat = 0; seat < crew; seat++) {
        const hearts = stageHearts[1][seat];
        state.players[seat].hearts = hearts;
        state.players[seat].alive = hearts > 0;
      }
      state.boss.hp = 0;
    });
    for (let seat = 0; seat < crew; seat++) {
      assert.equal(
        second.spec.slots[seat].startHearts,
        slots[seat].startHearts,
        `crew ${crew} wick-2 seat ${seat} starts from the carried slots`,
      );
    }
    assert.equal(second.result.cleared, true);
    assert.equal(second.result.stage, 1);
    for (let seat = 0; seat < crew; seat++) {
      assert.equal(second.result.players.find((p) => p.playerId === seat).hearts, expectedSecondResult[seat]);
    }
    const secondCarried = carrySlots(grandwicksClockloft, 2, slots, second.result);
    assert.deepEqual(
      secondCarried.slice(0, crew).map((slot) => slot.startHearts),
      [2, 1, 1, 1].slice(0, crew),
    );
    for (let seat = 0; seat < crew; seat++) {
      assert.ok(secondCarried[seat].startHearts <= slots[seat].startHearts);
      assert.equal(secondCarried[seat].loadout, null);
    }
    slots = secondCarried;

    const third = playStage(2, slots, crew, (state, ctx) => {
      if (ctx.tick !== 1) return;
      for (let seat = 0; seat < crew; seat++) {
        const hearts = stageHearts[2][seat];
        state.players[seat].hearts = hearts;
        state.players[seat].alive = hearts > 0;
      }
    });
    for (let seat = 0; seat < crew; seat++) {
      assert.equal(
        third.spec.slots[seat].startHearts,
        slots[seat].startHearts,
        `crew ${crew} wick-3 seat ${seat} starts from the carried slots`,
      );
    }
    assert.equal(third.result.cleared, true);
    assert.equal(third.result.stage, 2);
    const thirdCarried = carrySlots(grandwicksClockloft, 3, slots, third.result);
    assert.deepEqual(
      thirdCarried.slice(0, crew).map((slot) => slot.startHearts),
      [1, 1, 1, 1].slice(0, crew),
    );
    slots = thirdCarried;

    const fourth = playStage(3, slots, crew, (state, ctx) => {
      if (ctx.tick !== 1) return;
      state.boss.hp = 0;
    });
    for (let seat = 0; seat < crew; seat++) {
      assert.equal(
        fourth.spec.slots[seat].startHearts,
        slots[seat].startHearts,
        `crew ${crew} wick-4 seat ${seat} starts from the carried slots`,
      );
      assert.equal(fourth.spec.slots[seat].loadout, null);
    }
    assert.equal(fourth.result.cleared, true);
    assert.equal(fourth.result.stage, 3);
    const cleared = fourth.events.find((event) => event.type === 'stage_cleared');
    assert.ok(cleared);
    assert.equal(cleared.campaignId, grandwicksClockloft.id);
    assert.equal(cleared.stage, 3);
  }
});
