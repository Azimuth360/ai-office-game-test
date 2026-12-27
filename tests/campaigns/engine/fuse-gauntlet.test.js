import test from 'node:test';
import assert from 'node:assert/strict';

import { createBot, createBossBrain } from '../../../src/ai/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { deepFreeze } from '../../../src/contracts/constants.js';
import { validateEvent } from '../../../src/contracts/events.js';
import {
  createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { createCampaignRun } from '../../../src/modes/campaign-run.js';
import { createMatch } from '../../../src/modes/match.js';
import { createSim } from '../../../src/sim/index.js';

test('fuse-1 builds a valid spec and runs 600 real-sim ticks with a bot steering seat 0', () => {
  const arena = getArena('mossgear');
  const slots = createSlots(['human', 'off', 'off', 'off']);
  slots[0].team = 0;
  const config = deepFreeze({
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: 'mossgear',
    seed: 123456789,
    slots,
    roundsToWin: 5,
    campaignId: 'fuse-gauntlet',
    stage: 0,
    rules: createMatchRules(),
  });
  assert.deepEqual(validate('MatchConfig', config), []);

  const base = {
    arena,
    slots,
    rules: createMatchRules(),
    boss: null,
    objective: { kind: 'lastStanding', target: 1, clockTicks: 0 },
  };
  const spec = createCampaignRun(config).setupRound(1, base);
  assert.notEqual(spec, base);
  assert.equal(spec.arena, arena);
  assert.equal(spec.boss, null);
  assert.deepEqual(spec.objective, {
    kind: 'lastStanding', target: 1, clockTicks: 0, arena,
  });
  assert.equal(spec.rules.startHearts, 3);
  assert.equal(spec.rules.chaos, 0);
  assert.equal(spec.slots[0].kind, 'human');
  assert.equal(spec.slots[0].team, 0);
  assert.equal(spec.slots[4].kind, 'bot');
  assert.equal(spec.slots[5].kind, 'bot');
  assert.equal(spec.slots[6].kind, 'off');
  assert.equal(spec.slots[7].kind, 'off');
  assert.deepEqual(validate('SimConfig', {
    seed: config.seed,
    arena: spec.arena,
    slots: spec.slots,
    rules: spec.rules,
    boss: spec.boss,
  }), []);

  const match = createMatch(config, {
    createSim,
    createBot,
    createBossBrain,
    getArena,
  });
  const driver = createBot({
    playerId: 0,
    difficulty: 'normal',
    seed: 424242,
    arena,
  });
  let liveTicks = 0;
  let updates = 0;
  let eventCount = 0;
  const seenTypes = new Set();
  while (liveTicks < 600 && match.getView().phase !== 'matchEnd') {
    updates += 1;
    assert.ok(updates < 5000, 'simulation did not reach 600 live ticks');
    const input = driver.think(match.getState());
    const events = match.update([input, null, null, null]);
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], JSON.stringify(event));
      seenTypes.add(event.type);
      eventCount += 1;
    }
    const state = match.getState();
    assert.deepEqual(validate('SimState', state), [], `invalid state at update ${updates}`);
    assert.deepEqual(validate('MatchView', match.getView()), [], `invalid view at update ${updates}`);
    const phase = match.getView().phase;
    if (phase === 'playing' || phase === 'suddenDeath') liveTicks += 1;
  }
  assert.equal(liveTicks, 600);
  assert.equal(match.getState().tick, 600);
  assert.equal(match.getState().players[0].kind, 'human');
  assert.equal(match.getState().players[4].kind, 'bot');
  assert.equal(match.getView().objective.kind, 'lastStanding');
  assert.ok(eventCount > 0);
  assert.ok(seenTypes.has('match_phase'));
});
