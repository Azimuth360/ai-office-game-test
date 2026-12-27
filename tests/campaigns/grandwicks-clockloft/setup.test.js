import test from 'node:test';
import assert from 'node:assert/strict';

import { deepFreeze } from '../../../src/contracts/constants.js';
import { createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { bosses } from '../../../src/campaigns/bosses.js';
import { grandwicksClockloft } from '../../../src/campaigns/grandwicks-clockloft.js';
import { getArena } from '../../../src/arenas/index.js';
import { createCampaignRun } from '../../../src/modes/campaign-run.js';

const CHAOS_BY_STAGE = [0, 0, 3, 0];
const BOSS_HP = {
  overwick: [12, 15, 19, 23],
  kilnmaw: [16, 20, 25, 31],
  grandwick: [18, 23, 28, 35],
};

/**
 * Builds a valid MatchConfig for one clockloft stage.
 * @param {number} stageIndex The stage index.
 * @param {object[]} slots The party slots.
 * @param {number} crew The crew size, used only to vary the seed.
 * @returns {object} A MatchConfig.
 */
function configFor(stageIndex, slots, crew) {
  const stage = grandwicksClockloft.stages[stageIndex];
  return deepFreeze({
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: stage.arenaId,
    seed: 500 + crew * 10 + stageIndex,
    slots,
    roundsToWin: 1,
    campaignId: grandwicksClockloft.id,
    stage: stageIndex,
    rules: createMatchRules(),
  });
}

/**
 * Builds a frozen base round setup for a stage.
 * @param {object} stage The StageDef.
 * @param {object[]} slots The party slots.
 * @returns {object} The base round setup.
 */
function baseFor(stage, slots) {
  return deepFreeze({
    arena: getArena(stage.arenaId),
    slots,
    rules: createMatchRules(),
    boss: null,
    objective: { kind: 'lastStanding', target: 1, clockTicks: 0 },
  });
}

/**
 * Runs setupRound for one stage and crew size.
 * @param {number} stageIndex The stage index.
 * @param {number} crew The crew size.
 * @returns {{spec: object, stage: object, source: object}} Setup output.
 */
function setup(stageIndex, crew) {
  const stage = grandwicksClockloft.stages[stageIndex];
  const slots = createSlots(Array.from({ length: crew }, () => 'human'));
  const config = configFor(stageIndex, slots, crew);
  const run = createCampaignRun(config, { campaigns: [grandwicksClockloft] });
  const spec = run.setupRound(1, baseFor(stage, slots));
  return { spec, stage, source: getArena(stage.arenaId) };
}

test('setupRound builds crews 1 to 4 with hard rivals, scaled bosses and valid SimConfigs', () => {
  const sourceSnapshots = new Map();
  for (const id of ['nullspire', 'cinderkettle', 'clockloft']) {
    sourceSnapshots.set(id, JSON.stringify(getArena(id)));
  }

  for (let crew = 1; crew <= 4; crew++) {
    for (let stageIndex = 0; stageIndex < grandwicksClockloft.stages.length; stageIndex++) {
      const { spec, stage, source } = setup(stageIndex, crew);
      assert.notEqual(spec, null);
      assert.equal(spec.arena.id, stage.arenaId);
      assert.equal(spec.rules.startHearts, 3);
      assert.equal(spec.rules.suddenDeath, false);
      assert.equal(spec.rules.roundTicks, 36000);
      assert.equal(spec.rules.chaos, CHAOS_BY_STAGE[stageIndex]);

      for (let seat = 0; seat < 4; seat++) {
        if (seat < crew) {
          assert.equal(spec.slots[seat].kind, 'human');
          assert.equal(spec.slots[seat].team, 0);
        } else {
          assert.equal(spec.slots[seat].kind, 'off');
        }
      }
      const rivals = stage.rivals[crew - 1];
      for (let seat = 4; seat < 8; seat++) {
        const slot = spec.slots[seat];
        if (seat - 4 < rivals) {
          assert.equal(slot.kind, 'bot');
          assert.equal(slot.team, 1);
          assert.equal(slot.difficulty, 'hard');
          assert.equal(slot.startHearts, 2);
          assert.equal(slot.loadout, null);
        } else {
          assert.equal(slot.kind, 'off');
        }
      }

      assert.deepEqual(spec.objective.arena, spec.arena);
      if (stage.objective === 'boss') {
        assert.equal(spec.boss.id, stage.bossId);
        assert.equal(spec.boss.maxHp, BOSS_HP[stage.bossId][crew - 1]);
        assert.equal(spec.objective.kind, 'boss');
        assert.equal(spec.objective.target, spec.boss.maxHp);
        assert.equal(spec.objective.clockTicks, 0);
      } else {
        assert.equal(spec.boss, null);
        assert.equal(spec.objective.kind, 'survive');
        assert.equal(spec.objective.target, 90);
        assert.equal(spec.objective.clockTicks, 5400);
      }

      assert.deepEqual(validate('SimConfig', {
        seed: 1,
        arena: spec.arena,
        slots: spec.slots,
        rules: spec.rules,
        boss: spec.boss,
      }), [], `wick stage ${stageIndex} crew ${crew}`);

      assert.equal(spec.arena.crates.some((crate) => crate.loot === 'heart'), false);
      assert.equal(spec.arena.crates.length, source.crates.length);
      for (let index = 0; index < source.crates.length; index++) {
        const before = source.crates[index];
        const after = spec.arena.crates[index];
        assert.deepEqual(after, {
          ...before,
          loot: before.loot === 'heart' ? null : before.loot,
        });
      }
      assert.ok(source.crates.some((crate) => crate.loot === 'heart'));

      const expectedSolidIds = source.solids
        .filter((solid) => !(stageIndex === 1 && solid.id === 16))
        .map((solid) => solid.id);
      assert.deepEqual(spec.arena.solids.map((solid) => solid.id), expectedSolidIds);
      if (stageIndex === 1) {
        assert.equal(spec.arena.solids.some((solid) => solid.id === 16), false);
      } else if (stage.arenaId === 'nullspire' || stage.arenaId === 'cinderkettle') {
        assert.equal(spec.arena.solids.some((solid) => solid.id === 16), true);
      }
    }
  }

  for (const [id, snapshot] of sourceSnapshots) {
    assert.equal(JSON.stringify(getArena(id)), snapshot, `${id} source arena is unchanged`);
  }
});

test('wick-2 removes Cinderkettle solid 16, the upper bridge found by kind and height', () => {
  const cinderkettle = getArena('cinderkettle');
  const upperBridges = cinderkettle.solids.filter(
    (solid) => solid.kind === 'bridge' && solid.max.y === 3,
  );
  assert.equal(upperBridges.length, 1, 'Cinderkettle has one bridge at 3.0 m');
  assert.equal(upperBridges[0].id, 16);
  const lowerBridges = cinderkettle.solids.filter(
    (solid) => solid.kind === 'bridge' && solid.max.y === 0,
  );
  assert.equal(lowerBridges.length, 1);

  const wick2 = setup(1, 2).spec;
  assert.equal(wick2.arena.solids.some((solid) => solid.id === 16), false);
  assert.ok(wick2.arena.solids.some((solid) => solid.id === lowerBridges[0].id));
  const wick1 = setup(0, 2).spec;
  assert.equal(wick1.arena.solids.some((solid) => solid.id === 16), true);
});

test('wick-1 bossSkill 1 unlocks slam and waxSpit at stage 1, spin at stage 2, and bosses.js is unchanged', () => {
  const before = JSON.stringify(bosses.overwick);
  assert.deepEqual(
    bosses.overwick.attacks.map((entry) => [entry.kind, entry.minStage]),
    [['slam', 1], ['waxSpit', 2], ['spin', 3]],
  );
  const { spec } = setup(0, 2);
  assert.equal(grandwicksClockloft.stages[0].bossSkill, 1);
  assert.deepEqual(
    spec.boss.attacks.map((entry) => [entry.kind, entry.minStage]),
    [['slam', 1], ['waxSpit', 1], ['spin', 2]],
  );
  assert.deepEqual(
    bosses.overwick.attacks.map((entry) => [entry.kind, entry.minStage]),
    [['slam', 1], ['waxSpit', 2], ['spin', 3]],
  );
  assert.equal(JSON.stringify(bosses.overwick), before);
});
