import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS, GRAYBOX_ARENA, deepFreeze } from '../../../src/contracts/constants.js';
import { validateEvent } from '../../../src/contracts/events.js';
import {
  createMatchRules, createProfile, createSlots, validate,
} from '../../../src/contracts/types.js';
import { createCampaignRun, carrySlots } from '../../../src/modes/campaign-run.js';
import { createMatch } from '../../../src/modes/match.js';
import { applyResult } from '../../../src/modes/profile.js';
import {
  makeFakeBotFactory, makeFakeBossBrainFactory, makeFakeSimFactory,
} from '../../modes/helpers/fake.js';

const stage = (id, over = {}) => ({
  id,
  title: id,
  arenaId: 'graybox',
  objective: 'lastStanding',
  target: 1,
  clockTicks: 0,
  rivals: [1, 2, 3, 4],
  difficulty: 'normal',
  rules: createMatchRules({ roundTicks: 7200 }),
  bossId: null,
  bossSkill: 0,
  removedSolids: [],
  parTicks: 500,
  rewards: [],
  ...over,
});

const MADE_UP = deepFreeze({
  id: 'made-up',
  name: 'Made Up',
  tagline: 'Engine test campaign',
  twist: 'emberCarry',
  requires: [],
  bossId: 'overwick',
  stages: [
    stage('made-1', { rivals: [1, 2, 3, 4], rewards: ['char:fenn'] }),
    stage('made-2', {
      objective: 'demolish',
      target: 3,
      clockTicks: 600,
      rivals: [1, 2, 3, 4],
      rules: createMatchRules({ roundTicks: 7200, suddenDeath: false }),
      rewards: ['preset:megaOnly'],
    }),
    stage('made-3', {
      objective: 'boss',
      target: 12,
      rivals: [0, 0, 0, 0],
      rules: createMatchRules({ roundTicks: 36000, suddenDeath: false }),
      bossId: 'overwick',
      rewards: ['char:gildy'],
    }),
  ],
});

const CARRY_STATS = {
  bombs: 2, fire: 1, speed: 1, kick: true, remote: false, megaCore: true, mini: 0,
};

/** Builds campaign party slots with the requested crew size. */
function crewSlots(crew) {
  const slots = createSlots(Array.from({ length: crew }, () => 'human'));
  for (let seat = 0; seat < crew; seat++) slots[seat].team = 0;
  return slots;
}

/** Builds a campaign MatchConfig. */
function configFor(stageIndex, slots, crew) {
  return {
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: 'graybox',
    seed: 900 + crew * 10 + stageIndex,
    slots,
    roundsToWin: 1,
    campaignId: MADE_UP.id,
    stage: stageIndex,
    rules: createMatchRules(),
  };
}

/**
 * Runs one match to matchEnd, validating every event and view.
 * @param {object} match A Match.
 * @returns {object[]} All events.
 */
function runToEnd(match) {
  const all = [];
  let updates = 0;
  assert.deepEqual(validate('MatchView', match.getView()), []);
  while (match.getView().phase !== 'matchEnd') {
    updates += 1;
    assert.ok(updates < 5000, 'match did not end');
    for (const event of match.update([null, null, null, null])) {
      assert.deepEqual(validateEvent(event), [], JSON.stringify(event));
      all.push(event);
    }
    assert.deepEqual(validate('MatchView', match.getView()), []);
  }
  return all;
}

/**
 * Plays one made-up stage and returns its result, events and sims.
 * @param {number} stageIndex The stage index.
 * @param {object[]} slots The match slots.
 * @param {number} crew The crew size.
 * @param {Function} onStep Fake sim onStep callback.
 * @returns {{result: object, events: object[], simFactory: object, bossFactory: object}} Stage output.
 */
function play(stageIndex, slots, crew, onStep) {
  const config = deepFreeze(configFor(stageIndex, slots, crew));
  const simFactory = makeFakeSimFactory({ onStep });
  const botFactory = makeFakeBotFactory();
  const bossFactory = makeFakeBossBrainFactory();
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
    createBossBrain: bossFactory.createBossBrain,
    createCampaignRun: (configArg) => createCampaignRun(configArg, { campaigns: [MADE_UP] }),
  });
  const events = runToEnd(match);
  const result = match.getResult();
  assert.ok(result);
  assert.deepEqual(validate('MatchResult', result), []);
  return { result, events, simFactory, bossFactory, match };
}

test('the made-up campaign passes validation and runs for crews of 1 to 4', () => {
  assert.deepEqual(validate('CampaignDef', MADE_UP), []);
  const expectedBossHp = [12, 15, 19, 23];
  for (let crew = 1; crew <= 4; crew++) {
    const initialSlots = crewSlots(crew);
    let slots = initialSlots;
    let profile = createProfile();

    // Stage 0: lastStanding with all five medals, all rivals KO'd.
    const first = play(0, slots, crew, (state, ctx) => {
      if (ctx.tick !== 1) return;
      for (const player of state.players) {
        if (!player || !player.active) continue;
        if (player.team === 0) {
          Object.assign(player.stats, CARRY_STATS);
          player.bestChain = 5;
          player.bonkKos = 1;
          player.points = 100;
        } else {
          player.alive = false;
          player.hearts = 0;
        }
      }
      for (const crate of state.crates) crate.alive = false;
    });
    const firstSpec = first.simFactory.sims[0].config;
    const rivals = MADE_UP.stages[0].rivals[crew - 1];
    for (let seat = 4; seat < 8; seat++) {
      if (seat - 4 < rivals) {
        assert.equal(firstSpec.slots[seat].kind, 'bot');
        assert.equal(firstSpec.slots[seat].team, 1);
        assert.equal(firstSpec.slots[seat].difficulty, 'normal');
        assert.equal(firstSpec.slots[seat].startHearts, 1);
        assert.equal(firstSpec.slots[seat].loadout, null);
      } else {
        assert.equal(firstSpec.slots[seat].kind, 'off');
      }
    }
    for (let seat = 0; seat < crew; seat++) assert.equal(firstSpec.slots[seat].team, 0);
    assert.equal(first.result.cleared, true);
    assert.deepEqual(first.result.medals, ENUMS.Medal);
    const cleared0 = first.events.find((event) => event.type === 'stage_cleared');
    assert.deepEqual(cleared0, {
      type: 'stage_cleared',
      tick: 1,
      campaignId: MADE_UP.id,
      stage: 0,
      stars: 3,
    });
    profile = applyResult(profile, first.result, { slots, campaigns: [MADE_UP] });
    assert.deepEqual(validate('ProfileState', profile), []);
    assert.equal(profile.stars['made-1'], 3);
    assert.deepEqual(profile.unlocked, ['char:fenn']);
    assert.equal(profile.totals.wins, 1);

    // Stage 1: demolish with carried ember loadouts.
    slots = carrySlots(MADE_UP, 1, slots, first.result);
    for (let seat = 0; seat < crew; seat++) {
      assert.deepEqual(slots[seat].loadout, { ...CARRY_STATS, megaCore: false });
    }
    const second = play(1, slots, crew, (state, ctx, emit) => {
      if (ctx.tick !== 1) return;
      for (const player of state.players) {
        if (player && player.active && player.team === 0) {
          player.stats.fire = 3;
        }
      }
      for (const id of [1, 2, 3]) {
        emit('crate_broken', { crateId: id, pos: { x: 0, y: 0, z: 0 }, byId: 0 });
        const crate = state.crates.find((entry) => entry.id === id);
        crate.alive = false;
      }
    });
    const secondSpec = second.simFactory.sims[0].config;
    for (let seat = 0; seat < crew; seat++) {
      assert.deepEqual(secondSpec.slots[seat].loadout, { ...CARRY_STATS, megaCore: false });
    }
    assert.equal(secondSpec.objective === undefined, true, 'sim config has no objective field');
    assert.equal(second.match.getState().players[0].stats.fire, 3);
    assert.equal(second.result.cleared, true);
    assert.deepEqual(second.result.medals, ['swift', 'untouched']);
    const cleared1 = second.events.find((event) => event.type === 'stage_cleared');
    assert.equal(cleared1.stage, 1);
    assert.equal(cleared1.campaignId, MADE_UP.id);
    assert.equal(cleared1.stars, 2);
    profile = applyResult(profile, second.result, { slots, campaigns: [MADE_UP] });
    assert.equal(profile.stars['made-2'], 2);
    assert.deepEqual(profile.unlocked, ['char:fenn', 'preset:megaOnly']);
    assert.equal(profile.tokens, 5);

    // Stage 2: boss stage on the fake sim with scaled HP and ember carry.
    slots = carrySlots(MADE_UP, 2, slots, second.result);
    for (let seat = 0; seat < crew; seat++) {
      assert.equal(slots[seat].loadout.fire, 3);
      assert.equal(slots[seat].loadout.megaCore, false);
    }
    const third = play(2, slots, crew, (state, ctx) => {
      if (ctx.tick !== 1) return;
      state.boss.hp = 0;
    });
    const thirdSpec = third.simFactory.sims[0].config;
    assert.ok(thirdSpec.boss);
    assert.equal(thirdSpec.boss.maxHp, expectedBossHp[crew - 1]);
    assert.equal(thirdSpec.boss.id, 'overwick');
    assert.equal(third.match.getState().boss.maxHp, expectedBossHp[crew - 1]);
    assert.equal(third.bossFactory.brains.length, 1);
    for (let seat = 4; seat < 8; seat++) assert.equal(thirdSpec.slots[seat].kind, 'off');
    const endView = third.match.getView().objective;
    assert.deepEqual(endView, {
      kind: 'boss',
      progress: expectedBossHp[crew - 1],
      target: expectedBossHp[crew - 1],
      ticksLeft: null,
    });
    assert.equal(third.result.cleared, true);
    const roundEnd = third.events.find((event) => event.type === 'round_end');
    assert.equal(roundEnd.reason, 'bossDown');
    assert.equal(roundEnd.winnerTeam, 0);
    const cleared2 = third.events.find((event) => event.type === 'stage_cleared');
    assert.equal(cleared2.stage, 2);
    assert.equal(cleared2.stars, 2);
    profile = applyResult(profile, third.result, { slots, campaigns: [MADE_UP] });
    assert.deepEqual(validate('ProfileState', profile), []);
    assert.equal(profile.stars['made-3'], 2);
    assert.deepEqual(profile.unlocked, ['char:fenn', 'preset:megaOnly', 'char:gildy']);
    assert.equal(profile.totals.matches, 3);
    assert.equal(profile.totals.wins, 3);
    assert.equal(profile.totals.bosses, 1);
    assert.equal(profile.tokens, 7);
  }
});

test('the Fuse Gauntlet boss stage runs on the fake sim with scaled HP and no rivals', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx) {
      if (ctx.tick === 1) state.boss.hp = 0;
    },
  });
  const botFactory = makeFakeBotFactory();
  const bossFactory = makeFakeBossBrainFactory();
  const slots = crewSlots(2);
  const config = deepFreeze({
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: 'nullspire',
    seed: 55,
    slots,
    roundsToWin: 1,
    campaignId: 'fuse-gauntlet',
    stage: 3,
    rules: createMatchRules(),
  });
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
    createBossBrain: bossFactory.createBossBrain,
    getArena: () => ({ ...GRAYBOX_ARENA, id: 'nullspire' }),
  });
  // The arena override above needs crates/solids only; the sim config is still valid.
  assert.equal(simFactory.sims[0].config.boss.maxHp, 15);
  assert.equal(simFactory.sims[0].config.rules.roundTicks, 36000);
  assert.equal(simFactory.sims[0].config.rules.suddenDeath, false);
  assert.deepEqual(simFactory.sims[0].config.rules.mutators, ['popcornRain']);
  for (let seat = 4; seat < 8; seat++) assert.equal(simFactory.sims[0].config.slots[seat].kind, 'off');
  const events = runToEnd(match);
  assert.ok(events.some((event) => event.type === 'stage_cleared'));
  assert.equal(match.getResult().cleared, true);
});
