import test from 'node:test';
import assert from 'node:assert/strict';

import { createBot, createBossBrain } from '../../../src/ai/index.js';
import { deepFreeze } from '../../../src/contracts/constants.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { grandwicksClockloft } from '../../../src/campaigns/grandwicks-clockloft.js';
import { getArena } from '../../../src/arenas/index.js';
import { createCampaignRun } from '../../../src/modes/campaign-run.js';
import { createMatch } from '../../../src/modes/match.js';
import { createSim } from '../../../src/sim/index.js';

test('wick-3 runs 600 real-sim ticks with two Hard crew bots and steady survive progress', () => {
  const slots = createSlots(['bot', 'bot', 'off', 'off'], 'hard');
  for (const seat of [0, 1]) {
    slots[seat].team = 0;
    assert.equal(slots[seat].kind, 'bot');
    assert.equal(slots[seat].difficulty, 'hard');
  }
  const config = deepFreeze({
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: 'clockloft',
    seed: 987654321,
    slots,
    roundsToWin: 1,
    campaignId: grandwicksClockloft.id,
    stage: 2,
    rules: createMatchRules(),
  });
  assert.deepEqual(validate('MatchConfig', config), []);
  const match = createMatch(config, {
    createSim,
    createBot,
    createBossBrain,
    getArena,
    createCampaignRun: (configArg) => createCampaignRun(configArg, {
      campaigns: [grandwicksClockloft],
    }),
  });

  let liveTicks = 0;
  let updates = 0;
  let eventCount = 0;
  const seenTypes = new Set();
  const progressBySecond = [];
  assert.deepEqual(validate('SimState', match.getState()), []);
  assert.deepEqual(validate('MatchView', match.getView()), []);

  while (liveTicks < 600 && match.getView().phase !== 'matchEnd') {
    updates += 1;
    assert.ok(updates < 6000, 'simulation did not reach 600 live ticks');
    const events = match.update([null, null, null, null]);
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], JSON.stringify(event));
      seenTypes.add(event.type);
      eventCount += 1;
    }
    const state = match.getState();
    const view = match.getView();
    assert.deepEqual(validate('MatchView', view), [], `invalid view at update ${updates}`);
    assert.deepEqual(validate('SimState', state), [], `invalid state at update ${updates}`);
    if (view.phase === 'playing' || view.phase === 'suddenDeath') {
      liveTicks += 1;
      assert.equal(state.tick, liveTicks);
      if (state.tick % 30 === 0) {
        assert.deepEqual(validate('SimState', state), [], `invalid state at tick ${state.tick}`);
      }
      assert.equal(view.objective.kind, 'survive');
      assert.equal(view.objective.target, 90);
      assert.equal(view.objective.progress, Math.min(90, Math.floor(liveTicks / 60)));
      if (liveTicks % 60 === 0) progressBySecond.push(view.objective.progress);
    }
  }

  assert.equal(liveTicks, 600);
  assert.equal(match.getState().tick, 600);
  assert.deepEqual(progressBySecond, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(match.getState().players[0].kind, 'bot');
  assert.equal(match.getState().players[0].team, 0);
  assert.equal(match.getState().players[1].kind, 'bot');
  assert.equal(match.getState().players[1].team, 0);
  assert.equal(match.getState().boss, null);
  assert.ok(eventCount > 0);
  assert.ok(seenTypes.has('match_phase'));
  assert.ok(seenTypes.has('objective_progress'));
});
