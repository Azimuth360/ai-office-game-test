import test from 'node:test';
import assert from 'node:assert/strict';

import { deepFreeze } from '../../../src/contracts/constants.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { createCampaignRun } from '../../../src/modes/campaign-run.js';
import { createMatch } from '../../../src/modes/match.js';
import {
  makeFakeBotFactory, makeFakeBossBrainFactory, makeFakeSimFactory, koPlayer,
} from '../helpers/fake.js';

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

const REPLAY_CAMPAIGN = deepFreeze({
  id: 'replay-test',
  name: 'Replay Test',
  tagline: '',
  twist: 'emberCarry',
  requires: [],
  bossId: 'overwick',
  stages: [
    stage('replay-1'),
    stage('replay-2'),
    stage('replay-3', {
      objective: 'boss',
      target: 12,
      rivals: [0, 0, 0, 0],
      difficulty: 'normal',
      rules: createMatchRules({ roundTicks: 36000, suddenDeath: false }),
      bossId: 'overwick',
      parTicks: 1,
    }),
  ],
});

test('match.js replays a lost rival-free boss stage and medal counts start again', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx, emit) {
      for (const opponent of state.players) {
        if (opponent && opponent.active && opponent.team === 1) {
          opponent.alive = false;
          opponent.hearts = 0;
        }
      }
      if (ctx.roundIndex === 1 && ctx.tick === 1) {
        koPlayer(state, 0, { bestChain: 9, bonkKos: 3 });
        emit('player_hurt', {
          playerId: 0, byId: null, cause: 'blast', hearts: 0, pos: { x: 0, y: 0, z: 0 },
        });
        for (const crate of state.crates) {
          crate.alive = false;
          emit('crate_broken', { crateId: crate.id, pos: crate.pos, byId: 0 });
        }
      }
      if (ctx.roundIndex === 2 && ctx.tick === 1) {
        state.boss.hp = 0;
      }
    },
  });
  const botFactory = makeFakeBotFactory();
  const bossFactory = makeFakeBossBrainFactory();
  const slots = createSlots(['human']);
  slots[0].team = 0;
  const config = deepFreeze({
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: 'graybox',
    seed: 4242,
    slots,
    roundsToWin: 1,
    campaignId: REPLAY_CAMPAIGN.id,
    stage: 2,
    rules: createMatchRules(),
  });
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
    createBossBrain: bossFactory.createBossBrain,
    createCampaignRun: (configArg) => createCampaignRun(configArg, { campaigns: [REPLAY_CAMPAIGN] }),
  });

  const all = [];
  let updates = 0;
  while (match.getView().phase !== 'matchEnd') {
    updates += 1;
    assert.ok(updates < 5000, 'match did not end');
    for (const event of match.update([null, null, null, null])) {
      assert.deepEqual(validateEvent(event), [], JSON.stringify(event));
      all.push(event);
    }
    assert.deepEqual(validate('MatchView', match.getView()), []);
  }

  assert.equal(simFactory.sims.length, 2, 'the lost round starts a replay');
  for (const sim of simFactory.sims) {
    for (let seat = 4; seat < 8; seat++) {
      assert.equal(sim.config.slots[seat].kind, 'off', 'boss stage has no rivals');
    }
    assert.equal(sim.config.boss.id, 'overwick');
    assert.equal(sim.config.boss.maxHp, 12);
  }
  const roundEnds = all.filter((event) => event.type === 'round_end');
  assert.deepEqual(roundEnds.map((event) => [event.reason, event.winnerTeam]), [
    ['teamWiped', 1],
    ['bossDown', 0],
  ]);

  const result = match.getResult();
  assert.ok(result);
  assert.deepEqual(validate('MatchResult', result), []);
  assert.equal(result.cleared, true);
  assert.equal(result.ticks, 2, 'the MatchResult adds up both rounds');
  assert.deepEqual(result.medals, ['swift', 'untouched'],
    'round 1 hurt, chain, bonk and crate breaks do not leak into the replay');
  const cleared = all.find((event) => event.type === 'stage_cleared');
  assert.deepEqual(cleared, {
    type: 'stage_cleared',
    tick: 1,
    campaignId: 'replay-test',
    stage: 2,
    stars: 2,
  });
});
