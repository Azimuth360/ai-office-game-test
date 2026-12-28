// J7F: a lost boss stage ends the match. No rivals stand on a boss stage, so no player can
// hold the win over a beaten crew; the match once started a new round instead, for ever.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBot, createBossBrain } from '../../src/ai/index.js';
import { createBattle } from '../../src/app/battle.js';
import { getArena } from '../../src/arenas/index.js';
import { campaignRegistry } from '../../src/campaigns/index.js';
import {
  createInputFrame, createLobbyState, createMatchRules, createSlots, validate,
} from '../../src/contracts/types.js';
import { createMatch, toMatchConfig } from '../../src/modes/index.js';
import { createSim } from '../../src/sim/index.js';
import { TICK_MS } from './j2-helpers.js';

const BOSS_STAGES = campaignRegistry.flatMap((campaign) => campaign.stages
  .map((stage, index) => ({ campaign, stage, index }))
  .filter(({ stage }) => stage.objective === 'boss'));
const idleFrames = () => Array.from({ length: 4 }, () => createInputFrame());

/** Plays one boss stage with human seats until it has a result. */
function playStage({ campaign, stage, index }, crew, deps, maxUpdates) {
  const slots = createSlots(Array.from({ length: crew }, () => 'human'));
  for (let seat = 0; seat < crew; seat += 1) slots[seat].team = 0;
  const match = createMatch({
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: stage.arenaId,
    seed: 7,
    slots,
    roundsToWin: 1,
    campaignId: campaign.id,
    stage: index,
    rules: createMatchRules(),
  }, { createSim, createBot, createBossBrain, getArena, ...deps });
  const events = [];
  for (let update = 0; update < maxUpdates && !match.getResult(); update += 1) {
    events.push(...match.update(idleFrames()));
  }
  const out = {
    result: match.getResult(),
    view: match.getView(),
    rounds: events.filter((event) => event.type === 'round_end'),
    ends: events.filter((event) => event.type === 'match_end'),
    clears: events.filter((event) => event.type === 'stage_cleared'),
  };
  match.dispose();
  return out;
}

/** Asserts a match that ended as lost, in its first and only round. */
function assertLostOnce(out, reason, label) {
  assert.ok(out.result, `${label}: the match has a result`);
  assert.deepEqual(validate('MatchResult', out.result), []);
  assert.equal(out.result.cleared, false, label);
  assert.equal(out.result.winnerTeam, 1, label);
  assert.deepEqual(out.result.medals, [], label);
  assert.deepEqual(out.rounds.map((event) => event.reason), [reason], label);
  assert.equal(out.view.round, 1, `${label}: no second round`);
  assert.equal(out.ends.length, 1, label);
  assert.equal(out.clears.length, 0, label);
}

test('a wiped crew loses every boss stage in one round, alone and with four', () => {
  assert.ok(BOSS_STAGES.length > 0);
  const wipedOnTickFive = (config) => {
    const sim = createSim(config);
    const step = sim.step.bind(sim);
    sim.step = (...args) => {
      const events = step(...args);
      if (sim.getState().tick === 5) {
        for (const player of sim.getState().players) {
          player.alive = false;
          player.hearts = 0;
        }
      }
      return events;
    };
    return sim;
  };
  for (const entry of BOSS_STAGES) {
    for (const crew of [1, 4]) {
      const out = playStage(entry, crew, { createSim: wipedOnTickFive }, 1500);
      assertLostOnce(out, 'teamWiped', `${entry.stage.id} crew ${crew}`);
    }
  }
});

test('a boss stage lost on its clock ends in one round too', () => {
  const timed = BOSS_STAGES.filter(({ stage }) => stage.clockTicks > 0);
  assert.ok(timed.length > 0);
  const quietBoss = () => ({
    think: () => ({ moveX: 0, moveZ: 0, attack: null, targetPos: null }), dispose() {},
  });
  for (const entry of timed) {
    const out = playStage(
      entry, 1, { createBossBrain: quietBoss }, entry.stage.clockTicks + 1500,
    );
    assertLostOnce(out, 'timeUp', entry.stage.id);
  }
});

test('in the real app Kilnmaw beats a player who stands still: clear screen, no stars, and a full boss on the next try', () => {
  const { campaign, stage, index } = BOSS_STAGES.find((entry) => entry.stage.id === 'demo-4');
  let screen = 'title';
  let data = null;
  let model = {};
  const ui = {
    showScreen(next, value) { screen = next; data = value ?? null; },
    getScreen: () => screen,
    update() {},
    handleEvents() {},
    handleIntents() {},
    setModel(partial) { model = { ...model, ...partial }; },
    dispose() {},
  };
  const store = new Map();
  const battle = createBattle({
    ui,
    input: {
      sample: idleFrames, pollMenu: () => [], pollDevices: () => [],
      listDevices: () => ['pad:0'], assign() {}, dispose() {},
    },
    renderer: {
      loadArena() {}, render() {}, resize() {}, getTimeScale: () => 1,
      getStats: () => ({ geometries: 0, textures: 0, drawCalls: 0, pooledActive: 0 }),
      setReducedMotion() {}, dispose() {},
    },
    seedSource: () => 7,
    profileStorage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => { store.set(key, String(value)); },
    },
  });
  const seats = ['tuggs', 'pipla', 'mox', 'dob'].map((charId, seat) => ({
    kind: seat === 0 ? 'human' : 'off',
    deviceId: seat === 0 ? 'pad:0' : null,
    charId,
    palette: 0,
    team: 0,
    difficulty: 'normal',
    assist: 'off',
    ready: seat === 0,
  }));
  const config = toMatchConfig(createLobbyState({
    seats, mode: 'campaign', teamMode: 'coop', arenaId: stage.arenaId, campaignId: campaign.id,
    stage: index, botFill: false, roundsToWin: 3,
  }), 7);

  screen = 'hud';
  battle.handleCommand({ type: 'start', config });
  const bossHp = battle.getMatch().getState().boss.maxHp;
  let roundEnds = 0;
  for (let frame = 0; frame < 600 && screen === 'hud'; frame += 1) {
    const events = battle.advance(5 * TICK_MS)?.events ?? [];
    roundEnds += events.filter((event) => event.type === 'round_end').length;
  }
  assert.equal(screen, 'campaign', 'the clear screen opens');
  assert.equal(roundEnds, 1);
  assert.equal(data.result.cleared, false);
  assert.equal(data.stars, 0);
  assert.equal(model.profile.totals.matches, 1);
  assert.equal(model.profile.totals.bosses, 0);
  assert.deepEqual(model.profile.unlocked, []);

  screen = 'hud';
  battle.handleCommand({ type: 'start', config });
  const { boss } = battle.getMatch().getState();
  assert.equal(boss.hp, bossHp);
  assert.equal(boss.stage, 1);
  battle.dispose();
});
