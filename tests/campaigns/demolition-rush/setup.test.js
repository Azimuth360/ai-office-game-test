import test from 'node:test';
import assert from 'node:assert/strict';

import { demolitionRush } from '../../../src/campaigns/demolition-rush.js';
import { createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { carrySlots, createCampaignRun } from '../../../src/modes/campaign-run.js';
import { getArena } from '../../../src/arenas/index.js';

/**
 * Builds party slots for a crew of the requested size.
 * @param {number} crew Number of active crew members.
 * @returns {object[]} Eight PlayerSlots with crew seats on team 0.
 */
function crewSlots(crew) {
  const slots = createSlots(['human', 'human', 'human', 'human']);
  for (let seat = 0; seat < 4; seat++) {
    slots[seat].kind = seat < crew ? 'human' : 'off';
    slots[seat].team = seat < crew ? 0 : seat;
  }
  return slots;
}

/**
 * Builds a valid campaign MatchConfig for one stage.
 * @param {number} stageIndex The 0-based stage index.
 * @param {object[]} slots The party slots.
 * @returns {object} A MatchConfig.
 */
function configFor(stageIndex, slots) {
  return {
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: demolitionRush.stages[stageIndex].arenaId,
    seed: 900 + stageIndex,
    slots,
    roundsToWin: 1,
    campaignId: demolitionRush.id,
    stage: stageIndex,
    rules: createMatchRules(),
  };
}

test('setupRound seats the right rivals and builds valid demolition objectives for crews of 1 to 4', () => {
  const bossHp = [16, 20, 25, 31];
  for (let stageIndex = 0; stageIndex < demolitionRush.stages.length; stageIndex++) {
    const stage = demolitionRush.stages[stageIndex];
    for (let crew = 1; crew <= 4; crew++) {
      const slots = crewSlots(crew);
      const config = configFor(stageIndex, slots);
      assert.deepEqual(validate('MatchConfig', config), []);
      const arena = getArena(stage.arenaId);
      const base = {
        arena,
        slots,
        rules: createMatchRules(),
        boss: null,
        objective: { kind: 'lastStanding', target: 1, clockTicks: 0 },
      };
      const spec = createCampaignRun(config).setupRound(1, base);
      assert.equal(spec.arena, arena);
      assert.equal(spec.rules.startTier, 2);
      assert.equal(spec.rules.startHearts, 3);
      assert.equal(spec.rules.suddenDeath, false);
      assert.equal(spec.rules.roundTicks, 36000);
      assert.equal(spec.rules.chaos, stage.rules.chaos);
      for (let seat = 0; seat < crew; seat++) {
        assert.equal(spec.slots[seat].kind, 'human');
        assert.equal(spec.slots[seat].team, 0);
      }
      const rivalCount = stage.rivals[crew - 1];
      for (let seat = 4; seat < 8; seat++) {
        if (seat - 4 < rivalCount) {
          assert.equal(spec.slots[seat].kind, 'bot', `${stage.id} crew ${crew} seat ${seat}`);
          assert.equal(spec.slots[seat].team, 1);
          assert.equal(spec.slots[seat].difficulty, stage.difficulty);
          assert.equal(spec.slots[seat].startHearts, stage.difficulty === 'hard' ? 2 : 1);
          assert.equal(spec.slots[seat].loadout, null);
        } else {
          assert.equal(spec.slots[seat].kind, 'off', `${stage.id} crew ${crew} seat ${seat}`);
        }
      }
      const expectedTarget = stage.objective === 'boss' ? bossHp[crew - 1] : stage.target;
      assert.deepEqual(spec.objective, {
        kind: stage.objective,
        target: expectedTarget,
        clockTicks: stage.clockTicks,
        arena,
        timeBonus: true,
      });
      if (stage.objective === 'boss') {
        assert.ok(spec.boss);
        assert.equal(spec.boss.id, 'kilnmaw');
        assert.equal(spec.boss.maxHp, bossHp[crew - 1]);
        assert.equal(spec.objective.target, spec.boss.maxHp);
      } else {
        assert.equal(spec.boss, null);
      }
      assert.deepEqual(validate('SimConfig', {
        seed: config.seed,
        arena: spec.arena,
        slots: spec.slots,
        rules: spec.rules,
        boss: spec.boss,
      }), []);
    }
  }
});

test('carrySlots carries nothing between demolition-rush stages', () => {
  const slots = crewSlots(2);
  for (let stageIndex = 1; stageIndex < demolitionRush.stages.length; stageIndex++) {
    const previousResult = {
      cleared: true,
      campaignId: demolitionRush.id,
      stage: stageIndex - 1,
      players: [
        {
          playerId: 0,
          hearts: 2,
          stats: {
            bombs: 2, fire: 1, speed: 1, kick: true, remote: false, megaCore: true, mini: 0,
          },
        },
        {
          playerId: 1,
          hearts: 1,
          stats: {
            bombs: 3, fire: 2, speed: 1, kick: false, remote: true, megaCore: true, mini: 1,
          },
        },
      ],
    };
    const carried = carrySlots(demolitionRush, stageIndex, slots, previousResult);
    assert.deepEqual(carried, slots);
    for (let seat = 0; seat < 2; seat++) {
      assert.notEqual(carried[seat], slots[seat]);
      assert.equal(carried[seat].loadout, null);
      assert.equal(carried[seat].startHearts, null);
    }
  }
});
