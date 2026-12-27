// J4 replay recorder/player and overlay worst-frame tests.
import test from 'node:test';
import assert from 'node:assert/strict';

import { MAX_PLAYERS, TICK_RATE } from '../../src/contracts/constants.js';
import { createInputFrame, createMatchRules, createSlots, hashState } from '../../src/contracts/types.js';
import { toMatchConfig } from '../../src/modes/index.js';
import { createSim } from '../../src/sim/index.js';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { createRecorder, playReplay } from '../../src/app/replay.js';
import { formatOverlay } from '../../src/app/overlay.js';
import { createBattleHarness } from './j2-helpers.js';
import { makeLobby } from '../ui/helpers/fixtures.js';

const TICK_MS = 1000 / TICK_RATE;
const FIVE_TICKS_MS = 5 * TICK_MS;
const SEED = 0x51a7c0de;
const PLAYBACK_DEPS = { createSim, createBot, createBossBrain, getArena };

/** Builds a ready two-human lobby, optionally filled with two bots. */
function readyLobby(overrides = {}, seatOverrides = {}) {
  return makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0, assist: 'off', ready: true,
    },
    1: {
      kind: 'human', deviceId: 'pad:1', charId: 'pipla', palette: 0, team: 1, assist: 'off', ready: true,
    },
    ...seatOverrides,
  }, {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    botFill: true,
    roundsToWin: 3,
    ...overrides,
  });
}

/** Starts a match straight through the battle command path. */
function startMatch(app, config) {
  app.ui.showScreen('hud');
  app.battle.handleCommand({ type: 'start', config });
}

/** Drives two humans with a deterministic four-phase movement pattern. */
function driveHumans(input, frameIndex) {
  const phase = frameIndex % 4;
  const x0 = phase === 0 ? 1 : phase === 2 ? -1 : 0;
  const z0 = phase === 1 ? 1 : phase === 3 ? -1 : 0;
  const x1 = phase === 0 ? 0 : phase === 1 ? -1 : phase === 2 ? 0 : 1;
  const z1 = phase === 0 ? 1 : phase === 1 ? 0 : phase === 2 ? -1 : 0;
  input.hold('pad:0', x0, z0);
  input.hold('pad:1', x1, z1);
  if (frameIndex % 31 === 0) input.tapBomb('pad:0');
  if (frameIndex % 37 === 2) input.tapBomb('pad:1');
}

/** A minimal valid battle MatchConfig for direct recorder tests. */
function directConfig(overrides = {}) {
  return {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    seed: SEED,
    slots: createSlots(['human', 'human', 'bot', 'bot']),
    roundsToWin: 3,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ chaos: 0, startHearts: 2 }),
    ...overrides,
  };
}

/** Runs 1,200 ticks (240 frames of five ticks) with scripted humans and bots. */
function runScriptedTicks(app, frames, onBeforeAdvance = null) {
  for (let frameIndex = 0; frameIndex < frames; frameIndex += 1) {
    driveHumans(app.input, frameIndex);
    if (onBeforeAdvance) onBeforeAdvance(frameIndex);
    app.battle.advance(FIVE_TICKS_MS);
  }
}

/** Tracks the events that reach the UI. */
function captureUiEvents(app) {
  const events = [];
  const original = app.ui.handleEvents.bind(app.ui);
  app.ui.handleEvents = (list) => {
    if (Array.isArray(list)) events.push(...list);
    original(list);
  };
  return events;
}

test('replays of 1,200 scripted ticks on every finished arena round-trip through JSON and playReplay', () => {
  const arenas = listArenas();
  for (const id of ['mossgear', 'tidelock', 'cinderkettle', 'nullspire']) assert.ok(arenas.includes(id), id);
  for (let index = 0; index < arenas.length; index += 1) {
    const arenaId = arenas[index];
    const seed = (SEED + index * 0x9e3779b1) >>> 0;
    const lobby = readyLobby({ arenaId }, {});
    const config = toMatchConfig(lobby, seed);
    assert.deepEqual(config.slots.map((slot) => slot.kind).slice(0, 4), ['human', 'human', 'bot', 'bot']);
    const app = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby, seedSource: () => seed });
    startMatch(app, config);
    runScriptedTicks(app, 240);

    const match = app.battle.getMatch();
    const replay = app.battle.getReplay();
    assert.equal(replay.version, 1);
    assert.equal(replay.ticks, 1200, `${arenaId}: recorded 1,200 ticks`);
    assert.equal(replay.hash, hashState(match.getState()), `${arenaId}: live hash`);
    assert.equal(replay.config.seed, seed);
    assert.equal(replay.config.arenaId, arenaId);

    const text = JSON.stringify(replay);
    const parsed = JSON.parse(text);
    assert.deepEqual(parsed, replay, `${arenaId}: plain JSON round trip`);
    const playback = playReplay(parsed, PLAYBACK_DEPS);
    assert.equal(playback.ticks, 1200);
    assert.equal(playback.hash, replay.hash, `${arenaId}: playback hash matches`);
    app.battle.dispose();
  }
});

test('bombs, throws and a pause in the middle still replay with the same hash and ticks', () => {
  const lobby = readyLobby({ arenaId: 'mossgear' }, {});
  const config = toMatchConfig(lobby, SEED);
  const app = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby, seedSource: () => SEED });
  const events = captureUiEvents(app);
  startMatch(app, config);

  let pausedFrames = 0;
  for (let frameIndex = 0; frameIndex < 240; frameIndex += 1) {
    driveHumans(app.input, frameIndex);
    // Place, grab and throw a bomb once the round is live.
    if (frameIndex === 68) app.input.tapBomb('pad:0');
    if (frameIndex === 69) app.input.queue('pad:0', 'confirm', { press: 2, menu: false });
    if (frameIndex === 70) app.input.tapBomb('pad:0');
    if (frameIndex === 100) {
      app.ui.showScreen('pause');
      for (let i = 0; i < 6; i += 1) {
        app.battle.advance(FIVE_TICKS_MS);
        pausedFrames += 1;
      }
      app.ui.showScreen('hud');
    }
    app.battle.advance(FIVE_TICKS_MS);
  }
  assert.equal(pausedFrames, 6);
  const types = new Set(events.map((event) => event.type));
  assert.ok(types.has('bomb_placed'), 'the script placed a bomb');
  assert.ok(types.has('bomb_thrown'), 'the script grabbed and threw a bomb');

  const replay = app.battle.getReplay();
  assert.equal(replay.ticks, 1200, 'paused frames are not ticks');
  assert.equal(replay.hash, hashState(app.battle.getMatch().getState()));
  const parsed = JSON.parse(JSON.stringify(replay));
  const playback = playReplay(parsed, PLAYBACK_DEPS);
  assert.equal(playback.hash, replay.hash);
  assert.equal(playback.ticks, replay.ticks);
  app.battle.dispose();
});

test('a whole roundsToWin 1 match replays with the same result', () => {
  const lobby = readyLobby({
    arenaId: 'mossgear',
    roundsToWin: 1,
    rules: createMatchRules({ chaos: 0, startHearts: 1, startTier: 3 }),
  }, {});
  const config = toMatchConfig(lobby, SEED);
  const app = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby, seedSource: () => SEED });
  startMatch(app, config);
  let frames = 0;
  for (; frames < 5000; frames += 1) {
    driveHumans(app.input, frames);
    app.battle.advance(FIVE_TICKS_MS);
    if (app.battle.getMatch().getResult()) break;
  }
  const result = app.battle.getMatch().getResult();
  assert.ok(result, 'the whole match reached a result');
  const replay = app.battle.getReplay();
  assert.equal(replay.hash, hashState(app.battle.getMatch().getState()));
  const parsed = JSON.parse(JSON.stringify(replay));
  const playback = playReplay(parsed, PLAYBACK_DEPS);
  assert.equal(playback.ticks, replay.ticks);
  assert.equal(playback.hash, replay.hash);
  assert.deepEqual(playback.result, result, 'the replay produces the same MatchResult');
  app.battle.dispose();
});

test('two replays of one log agree, and the config is copied', () => {
  const lobby = readyLobby({ arenaId: 'tidelock' }, {});
  const config = toMatchConfig(lobby, SEED);
  const app = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby, seedSource: () => SEED });
  startMatch(app, config);
  runScriptedTicks(app, 40);
  const replay = JSON.parse(JSON.stringify(app.battle.getReplay()));
  const first = playReplay(replay, PLAYBACK_DEPS);
  const second = playReplay(replay, PLAYBACK_DEPS);
  assert.deepEqual(second, first, 'playing the same log twice gives the same result');
  assert.equal(first.ticks, 200);
  app.battle.dispose();

  // Two recorders fed the same log agree, and config changes after creation stay out.
  const mutable = directConfig();
  const left = createRecorder(mutable);
  const right = createRecorder(mutable);
  const frame = createInputFrame({ moveX: 1, held: 1 });
  for (let i = 0; i < 300; i += 1) {
    left.record([frame, null, frame, null]);
    right.record([frame, null, frame, null]);
  }
  mutable.slots[0].kind = 'bot';
  mutable.rules.startHearts = 9;
  mutable.seed = 1;
  const fakeMatch = { getState: () => ({ tick: 300, rng: 7 }) };
  const leftReplay = left.finish(fakeMatch);
  const rightReplay = right.finish(fakeMatch);
  assert.deepEqual(leftReplay, rightReplay);
  assert.equal(leftReplay.config.slots[0].kind, 'human');
  assert.equal(leftReplay.config.rules.startHearts, 2);
  assert.equal(leftReplay.config.seed, SEED);
  assert.equal(leftReplay.hash, hashState(fakeMatch.getState()));
});

test('3,600 idle ticks stay under 2 kB of runs and wrong versions or broken shapes throw TypeError', () => {
  const recorder = createRecorder(directConfig());
  const idle = Array.from({ length: MAX_PLAYERS }, () => createInputFrame());
  for (let i = 0; i < 3600; i += 1) recorder.record(idle);
  const replay = recorder.finish({ getState: () => ({ tick: 3600 }) });
  assert.equal(replay.ticks, 3600);
  assert.equal(replay.runs.length, 1);
  assert.ok(JSON.stringify(replay.runs).length < 2048, 'runs stay small for held/neutral sticks');
  assert.ok(JSON.stringify(replay).length < 4096, 'the whole replay is compact');

  assert.throws(
    () => playReplay({ ...replay, version: 2 }, PLAYBACK_DEPS),
    (error) => error instanceof TypeError && /version/i.test(error.message),
  );
  assert.throws(
    () => playReplay({ ...replay, runs: null }, PLAYBACK_DEPS),
    (error) => error instanceof TypeError && /runs/i.test(error.message),
  );
  assert.throws(
    () => playReplay({ ...replay, ticks: 3601 }, PLAYBACK_DEPS),
    (error) => error instanceof TypeError && /ticks/i.test(error.message),
  );
  assert.throws(
    () => playReplay({ ...replay, runs: [[0, 0, 0, 0]] }, PLAYBACK_DEPS),
    (error) => error instanceof TypeError,
  );
  assert.throws(
    () => playReplay({ ...replay, runs: [[0, 0, 0, 0, 0]] }, PLAYBACK_DEPS),
    (error) => error instanceof TypeError,
  );
  assert.throws(() => playReplay(null, PLAYBACK_DEPS), TypeError);
});

test('getReplay is null before a match, survives quit and a new match replaces it', () => {
  const lobby = readyLobby({ arenaId: 'mossgear' }, {});
  const config = toMatchConfig(lobby, SEED);
  const app = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby, seedSource: () => SEED });
  assert.equal(app.battle.getReplay(), null);
  startMatch(app, config);
  runScriptedTicks(app, 10);
  const first = app.battle.getReplay();
  assert.equal(first.ticks, 50);
  assert.equal(first.hash, hashState(app.battle.getMatch().getState()));
  app.battle.handleCommand({ type: 'quit' });
  assert.equal(app.battle.getMatch(), null);
  const afterQuit = app.battle.getReplay();
  assert.ok(afterQuit, 'the replay survives quit');
  assert.equal(afterQuit.ticks, 50);
  assert.equal(afterQuit.hash, first.hash);
  assert.equal(afterQuit.config.seed, SEED);

  const nextSeed = (SEED + 1) >>> 0;
  const nextConfig = toMatchConfig(lobby, nextSeed);
  startMatch(app, nextConfig);
  runScriptedTicks(app, 5);
  const second = app.battle.getReplay();
  assert.equal(second.ticks, 25, 'a new match replaces the last replay');
  assert.equal(second.config.seed, nextSeed);
  app.battle.dispose();
});

test('overlay shows the worst of the last 300 match frames, resets on a new match and defaults to 0', () => {
  assert.equal(
    formatOverlay({ tick: 1, medianStepMs: 2, drawCalls: 3 }),
    'tick 1 | step 2.000 ms | worst 0 ms | draw 3',
  );
  assert.equal(
    formatOverlay({ tick: 1, medianStepMs: 2, drawCalls: 3, worstFrameMs: 42.4 }),
    'tick 1 | step 2.000 ms | worst 42 ms | draw 3',
  );

  const lobby = readyLobby({ arenaId: 'mossgear' }, {});
  const config = toMatchConfig(lobby, SEED);
  const app = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby, seedSource: () => SEED });
  const worstOf = () => {
    const match = /worst (\d+) ms \| draw \d+$/.exec(app.overlay.textContent);
    assert.ok(match, `overlay text was "${app.overlay.textContent}"`);
    return Number(match[1]);
  };
  startMatch(app, config);
  app.battle.advance(5);
  assert.equal(worstOf(), 5);
  app.battle.advance(120);
  assert.equal(worstOf(), 120, 'the slow frame raises the worst reading');
  for (let i = 0; i < 299; i += 1) app.battle.advance(5);
  assert.equal(worstOf(), 120, 'still inside the last 300 frames');
  app.battle.advance(5);
  assert.equal(worstOf(), 5, 'evicted after 300 newer frames');

  app.battle.advance(120);
  assert.equal(worstOf(), 120);
  app.battle.handleCommand({ type: 'restart' });
  app.ui.showScreen('hud');
  app.battle.advance(5);
  assert.equal(worstOf(), 5, 'a new match resets the worst reading');
  app.battle.dispose();
});
