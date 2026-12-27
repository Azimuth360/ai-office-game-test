// J4 sound, options and audio wiring tests for the couch battle app.
import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON, TICK_RATE } from '../../src/contracts/constants.js';
import { validateEvent } from '../../src/contracts/events.js';
import { createInputFrame, createSlots, hashState } from '../../src/contracts/types.js';
import { createLocalTransport, createPressBuffer } from '../../src/net/index.js';
import { createSim } from '../../src/sim/index.js';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { toMatchConfig } from '../../src/modes/index.js';
import { createUI } from '../../src/ui/index.js';
import { createBattle } from '../../src/app/battle.js';
import { createSound } from '../../src/app/sound.js';
import { createAudio } from '../../src/audio/index.js';
import { createFakeDom } from '../ui/helpers/fake-dom.js';
import { makeLobby } from '../ui/helpers/fixtures.js';
import {
  TICK_MS, createBattleHarness, createFakeInput, createFakeRenderer, realFactories,
} from './j2-helpers.js';
import { FakeContext } from '../audio/helpers/fake-context.js';

const SEED = 0x51a7c0de;
const MAX_VOICES = 24;

/** Builds a ready two-human FFA lobby with optional seat and lobby overrides. */
function readyLobby(seatOverrides = {}, overrides = {}) {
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
    botFill: false,
    roundsToWin: 3,
    ...overrides,
  });
}

/** A recording AudioSystem fake whose every call is logged in order. */
function createRecordingAudio() {
  const calls = [];
  const push = (method, ...args) => calls.push({ method, args });
  return {
    calls,
    unlock() { push('unlock'); return Promise.resolve(); },
    handleEvents(events, state) { push('handleEvents', events, state); },
    setMusic(state) { push('setMusic', state); },
    update() { push('update'); },
    setVolume(bus, value) { push('setVolume', bus, value); },
    setMuted(muted) { push('setMuted', muted); },
    setArena(arenaId) { push('setArena', arenaId); },
    playCue(name, data) { push('playCue', name, data); },
    setNightMode(on) { push('setNightMode', on); },
    getStats() { return { voices: 0, fuseVoices: 0, music: 'silent' }; },
    dispose() { push('dispose'); },
  };
}

/** An AudioSystem whose every method throws. */
function createThrowingAudio() {
  const audio = {};
  for (const method of [
    'unlock', 'handleEvents', 'setMusic', 'update', 'setVolume', 'setMuted',
    'setArena', 'playCue', 'setNightMode', 'getStats', 'dispose',
  ]) {
    audio[method] = () => { throw new Error(`${method} exploded`); };
  }
  return audio;
}

/** A fake renderer that records setReducedMotion calls. */
function createSpyRenderer() {
  const renderer = createFakeRenderer();
  const reducedCalls = [];
  renderer.reducedCalls = reducedCalls;
  renderer.setReducedMotion = (on) => { reducedCalls.push(on); };
  return renderer;
}

/**
 * Builds a battle app with the J2 fakes, the real UI and an optional audio system.
 *
 * @param {object} [options] fixture overrides
 * @returns {object} harness with spies
 */
function createSoundHarness(options = {}) {
  const devices = options.devices ?? ['pad:0', 'pad:1'];
  const input = createFakeInput();
  for (const deviceId of devices) input.addDevice(deviceId);
  const renderer = options.renderer ?? createSpyRenderer();
  const overlay = options.overlay ?? null;
  const audio = options.audio === undefined ? createRecordingAudio() : options.audio;
  const { root } = createFakeDom();
  const uiEvents = [];
  const screenCalls = [];
  let battle = null;

  const ui = createUI({ root, onCommand: (command) => battle?.handleCommand(command) });
  const originalHandleEvents = ui.handleEvents.bind(ui);
  ui.handleEvents = (events) => {
    if (Array.isArray(events)) uiEvents.push(events.slice());
    originalHandleEvents(events);
  };
  const originalShowScreen = ui.showScreen.bind(ui);
  ui.showScreen = (screen, data) => {
    screenCalls.push(screen);
    originalShowScreen(screen, data);
  };

  battle = createBattle({
    input,
    renderer,
    ui,
    seedSource: options.seedSource ?? (() => SEED),
    factories: realFactories(options.factories),
    now: options.now ?? (() => 0),
    overlay,
    lobby: options.lobby,
    audio,
  });

  /**
   * Runs one or more frames.
   *
   * @param {number} [count] number of frames
   * @param {number} [dtMs] frame time
   * @returns {object[]} returned frames
   */
  function advance(count = 1, dtMs = TICK_MS) {
    const frames = [];
    for (let i = 0; i < count; i += 1) frames.push(battle.advance(dtMs));
    return frames;
  }

  return { input, renderer, overlay, audio, root, ui, battle, uiEvents, screenCalls, advance };
}

/** Starts a match with an explicit config through the command path. */
function startMatch(app, config) {
  app.ui.showScreen('hud');
  app.battle.handleCommand({ type: 'start', config });
}

/** Starts a ready lobby match built with toMatchConfig. */
function startLobbyMatch(app, lobby) {
  const config = toMatchConfig(lobby, SEED);
  startMatch(app, config);
  return config;
}

/** Returns the nth config for a two-human, two-bot arena match. */
function twoHumanTwoBotConfig(arenaId = 'mossgear') {
  const lobby = readyLobby({}, { arenaId, botFill: true, roundsToWin: 3 });
  return { lobby, config: toMatchConfig(lobby, SEED) };
}

/** Builds a fake Match driven by a tiny script, for exact phase and result music tests. */
function createScriptedMatchFactory(script) {
  return function scriptedCreateMatch(config) {
    const arenaIdAt = typeof script.arenaIdForTick === 'function'
      ? script.arenaIdForTick
      : () => config.arenaId;
    let tick = 0;
    let phase = script.startPhase ?? 'intro';
    let result = null;
    let outcome = { winnerId: null, winnerTeam: null };
    let state = {
      tick: 0,
      players: config.slots.map((slot, id) => ({
        id,
        kind: slot.kind,
        team: slot.team,
        active: slot.kind !== 'off',
      })),
    };
    return {
      update() {
        tick += 1;
        if (script.phases && script.phases[tick]) phase = script.phases[tick];
        state = { ...state, tick };
        const events = [];
        if (script.resultTick === tick) {
          phase = 'matchEnd';
          outcome = {
            winnerId: script.winnerId ?? null,
            winnerTeam: script.winnerTeam ?? null,
          };
          result = {
            mode: config.mode,
            campaignId: config.campaignId ?? null,
            stage: config.stage,
            cleared: false,
            winnerTeam: outcome.winnerTeam,
            ticks: tick,
            medals: [],
            assisted: false,
            classicStats: false,
            players: [],
          };
        }
        return events;
      },
      getState() { return state; },
      snapshot() { return { ...state }; },
      getView() {
        return {
          mode: config.mode,
          teamMode: config.teamMode,
          phase,
          phaseTicksLeft: 0,
          round: 1,
          roundsToWin: config.roundsToWin,
          wins: [0, 0, 0, 0, 0, 0, 0, 0],
          roundWinnerId: null,
          roundWinnerTeam: null,
          matchWinnerId: outcome.winnerId,
          matchWinnerTeam: outcome.winnerTeam,
          campaignId: config.campaignId ?? null,
          stage: config.stage,
          objective: script.objective
            ? { kind: script.objective, progress: 0, target: 1, ticksLeft: null }
            : null,
          medals: [],
          awards: [],
        };
      },
      getResult() { return result; },
      getArena() { return getArena(arenaIdAt(tick)); },
      dispose() {},
    };
  };
}

/** Builds a minimal valid MatchConfig directly for scripted matches. */
function directConfig(overrides = {}) {
  return {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    seed: SEED,
    slots: createSlots(['human', 'human', 'off', 'off']),
    roundsToWin: 3,
    campaignId: null,
    stage: 0,
    rules: {
      roundTicks: 7200, startHearts: 1, chaos: 0, mutators: [],
      suddenDeath: true, friendlyFire: true, classicStats: false, preset: 'none',
      startTier: 1, bridgeRestoreTicks: 0,
    },
    ...overrides,
  };
}

/** Music states recorded by the fake audio. */
function musicStates(audio) {
  return audio.calls.filter((call) => call.method === 'setMusic').map((call) => call.args[0]);
}

/** Cue names recorded by the fake audio. */
function cues(audio) {
  return audio.calls.filter((call) => call.method === 'playCue').map((call) => call.args[0]);
}

/** Drives both human seats with a deterministic script for one frame. */
function driveHumans(input, frameIndex) {
  input.hold('pad:0', frameIndex % 40 < 20 ? 1 : -1, 0);
  input.hold('pad:1', 0, frameIndex % 35 < 17 ? -1 : 1);
  if (frameIndex % 20 === 0) input.tapBomb('pad:0');
  if (frameIndex % 23 === 0) input.tapBomb('pad:1');
}

test('createSound no-ops for null audio and swallows every audio method error', () => {
  const noAudio = createSound(null);
  assert.doesNotThrow(() => {
    noAudio.update();
    noAudio.handleEvents([], { tick: 0 });
    noAudio.setMusic('battle');
    noAudio.setArena('mossgear');
    noAudio.playCue('confirm');
    noAudio.setVolume('music', 0.5);
    noAudio.setMuted(true);
    noAudio.setNightMode(true);
    noAudio.dispose();
    noAudio.update();
  });

  const sound = createSound(createThrowingAudio());
  assert.doesNotThrow(() => {
    sound.update();
    sound.handleEvents([], { tick: 0 });
    sound.setMusic('menu');
    sound.setArena('mossgear');
    sound.playCue('join');
    sound.setVolume('sfx', 0.4);
    sound.setMuted(true);
    sound.setNightMode(true);
    sound.dispose();
  });

  const recording = createRecordingAudio();
  const dedup = createSound(recording);
  dedup.setMusic('menu');
  dedup.setMusic('menu');
  dedup.setMusic('battle');
  dedup.setMusic('battle');
  assert.deepEqual(musicStates(recording), ['menu', 'battle']);
  dedup.dispose();
  dedup.dispose();
  assert.equal(recording.calls.filter((call) => call.method === 'dispose').length, 1);
});

test('every advance updates once, menu cues match pollDevices and a lobby join plays join', () => {
  const app = createSoundHarness();
  app.advance(3);
  assert.equal(app.audio.calls.filter((call) => call.method === 'update').length, 3);
  assert.deepEqual(musicStates(app.audio), ['menu']);

  // Title: up and confirm intents produce move then confirm cues.
  app.input.intent('pad:0', 'up');
  app.advance(1);
  app.input.intent('pad:0', 'confirm');
  app.advance(1);
  assert.equal(app.ui.getScreen(), 'modeSelect');
  app.input.intent('pad:0', 'confirm');
  app.advance(1);
  assert.equal(app.ui.getScreen(), 'lobby');

  // Joining from a lobby device turns a seat human and plays join instead of confirm.
  app.input.intent('pad:0', 'confirm');
  app.advance(1);
  assert.equal(app.battle.getLobby().seats[0].kind, 'human');
  assert.deepEqual(cues(app.audio), ['move', 'confirm', 'confirm', 'join']);

  // Back and directional cues while not on the HUD.
  app.input.intent('pad:0', 'left');
  app.advance(1);
  app.input.intent('pad:0', 'back');
  app.advance(1);
  assert.deepEqual(cues(app.audio), ['move', 'confirm', 'confirm', 'join', 'move', 'back']);

  // Two intents in one frame still play at most one cue.
  const before = cues(app.audio).length;
  app.input.intent('pad:0', 'down');
  app.input.intent('pad:0', 'up');
  app.advance(1);
  assert.equal(cues(app.audio).length, before + 1);

  // On the HUD, device intents play no menu cue.
  app.ui.showScreen('hud');
  const hudBefore = cues(app.audio).length;
  app.input.intent('pad:0', 'confirm');
  app.advance(1);
  assert.equal(cues(app.audio).length, hudBefore);

  const advances = 11;
  assert.equal(app.audio.calls.filter((call) => call.method === 'update').length, advances);
  app.battle.dispose();
  assert.equal(app.audio.calls.filter((call) => call.method === 'dispose').length, 1);
});

test('music follows menu, battle, sudden death, human victory or defeat and back to menu', () => {
  const victoryCreate = createScriptedMatchFactory({
    phases: { 1: 'intro', 5: 'playing', 10: 'suddenDeath', 16: 'matchEnd' },
    resultTick: 16,
    winnerId: 0,
  });
  const victory = createSoundHarness({ factories: { createMatch: victoryCreate } });
  victory.advance(1);
  startMatch(victory, directConfig());
  victory.advance(20);
  assert.deepEqual(musicStates(victory.audio), ['menu', 'battle', 'suddenDeath', 'victory']);
  assert.equal(victory.ui.getScreen(), 'results');
  // Results are frozen: no events, music stays, update still runs once per advance.
  const eventsAtEnd = victory.audio.calls.filter((call) => call.method === 'handleEvents').length;
  const musicAtEnd = musicStates(victory.audio).length;
  victory.advance(3);
  assert.equal(victory.audio.calls.filter((call) => call.method === 'handleEvents').length, eventsAtEnd);
  assert.equal(musicStates(victory.audio).length, musicAtEnd);
  victory.battle.handleCommand({ type: 'quit' });
  victory.advance(1);
  assert.deepEqual(musicStates(victory.audio), ['menu', 'battle', 'suddenDeath', 'victory', 'menu']);
  victory.battle.dispose();

  const defeatCreate = createScriptedMatchFactory({
    phases: { 1: 'intro', 4: 'playing' },
    resultTick: 8,
    winnerId: 2,
  });
  const defeat = createSoundHarness({ factories: { createMatch: defeatCreate } });
  defeat.advance(1);
  startMatch(defeat, directConfig({ slots: createSlots(['human', 'human', 'bot', 'off']) }));
  defeat.advance(12);
  assert.deepEqual(musicStates(defeat.audio), ['menu', 'battle', 'defeat']);
  defeat.battle.dispose();

  // All-bot and drawn matches return to menu after the match.
  const botCreate = createScriptedMatchFactory({ resultTick: 5, winnerId: 0 });
  const bots = createSoundHarness({
    factories: { createMatch: botCreate }, devices: [],
  });
  bots.advance(1);
  startMatch(bots, directConfig({ slots: createSlots(['bot', 'bot', 'off', 'off']) }));
  bots.advance(8);
  assert.deepEqual(musicStates(bots.audio), ['menu', 'battle', 'menu']);
  bots.battle.dispose();

  const drawCreate = createScriptedMatchFactory({ resultTick: 5 });
  const draw = createSoundHarness({ factories: { createMatch: drawCreate } });
  draw.advance(1);
  startMatch(draw, directConfig());
  draw.advance(8);
  assert.deepEqual(musicStates(draw.audio), ['menu', 'battle', 'menu']);
  draw.battle.dispose();
});

test('boss music overrides battle and sudden death in campaign boss rounds; pausing keeps state', () => {
  const create = createScriptedMatchFactory({
    phases: { 1: 'intro', 4: 'playing', 7: 'suddenDeath' },
    resultTick: 12,
    winnerId: 0,
    objective: 'boss',
  });
  const app = createSoundHarness({ factories: { createMatch: create } });
  app.advance(1);
  startMatch(app, directConfig({ mode: 'campaign', campaignId: 'fuse-gauntlet', slots: createSlots(['human', 'bot']) }));
  app.advance(10);
  assert.deepEqual(musicStates(app.audio), ['menu', 'boss']);
  // Pausing keeps boss and sends no match events.
  const eventsBefore = app.audio.calls.filter((call) => call.method === 'handleEvents').length;
  app.ui.showScreen('pause');
  app.advance(5);
  assert.deepEqual(musicStates(app.audio), ['menu', 'boss']);
  assert.equal(app.audio.calls.filter((call) => call.method === 'handleEvents').length, eventsBefore);
  app.ui.showScreen('hud');
  app.advance(8);
  assert.deepEqual(musicStates(app.audio), ['menu', 'boss', 'victory']);
  app.battle.dispose();
});

test('every UI event reaches audio exactly once over 600 ticks and none while paused', () => {
  const { lobby, config } = twoHumanTwoBotConfig('mossgear');
  const app = createSoundHarness({ lobby });
  startMatch(app, config);

  for (let frameIndex = 0; frameIndex < 600; frameIndex += 1) {
    driveHumans(app.input, frameIndex);
    if (frameIndex === 200) {
      app.ui.showScreen('pause');
      const eventCalls = app.audio.calls.filter((call) => call.method === 'handleEvents').length;
      const uiBatches = app.uiEvents.length;
      const updateCalls = app.audio.calls.filter((call) => call.method === 'update').length;
      app.advance(30);
      assert.equal(
        app.audio.calls.filter((call) => call.method === 'handleEvents').length, eventCalls,
        'paused frames send no events to audio',
      );
      assert.equal(app.uiEvents.length, uiBatches, 'paused frames send no events to the UI');
      assert.equal(
        app.audio.calls.filter((call) => call.method === 'update').length, updateCalls + 30,
        'update still runs once per paused frame',
      );
      app.ui.showScreen('hud');
    }
    app.advance(1);
  }

  const eventCalls = app.audio.calls.filter((call) => call.method === 'handleEvents');
  assert.equal(eventCalls.length, 600, 'one handleEvents call per active match frame');
  for (const call of eventCalls) {
    assert.ok(call.args[1] && Number.isInteger(call.args[1].tick), 'each call gets the frame state');
  }
  const audioEvents = eventCalls.flatMap((call) => call.args[0]);
  const uiEvents = app.uiEvents.flat();
  assert.deepEqual(audioEvents, uiEvents, 'audio receives exactly the same event stream as the UI');
  assert.ok(uiEvents.length > 0, 'the scripted match produced events');
  for (const event of uiEvents) assert.deepEqual(validateEvent(event), []);
  const seenOnce = new Map();
  for (let i = 0; i < uiEvents.length; i += 1) seenOnce.set(i, uiEvents[i]);
  assert.equal(seenOnce.size, uiEvents.length);
  app.battle.dispose();
});

test('throwing audio never stops a frame and no audio at all still runs a match', () => {
  const { lobby, config } = twoHumanTwoBotConfig('mossgear');
  const throwing = createSoundHarness({ lobby, audio: createThrowingAudio() });
  throwing.advance(2);
  throwing.ui.showScreen('lobby');
  throwing.input.intent('pad:0', 'up');
  throwing.advance(1);
  for (const command of [
    { type: 'option', key: 'musicVolume', value: 0.4 },
    { type: 'option', key: 'sfxVolume', value: 0.6 },
    { type: 'option', key: 'muted', value: 1 },
    { type: 'option', key: 'nightMode', value: 1 },
    { type: 'option', key: 'reducedMotion', value: 1 },
  ]) throwing.battle.handleCommand(command);
  startMatch(throwing, config);
  for (let i = 0; i < 320; i += 1) {
    driveHumans(throwing.input, i);
    const frame = throwing.battle.advance(TICK_MS);
    assert.ok(frame, 'a frame is still returned with broken audio');
  }
  assert.ok(throwing.battle.getMatch().getState().tick > 0);
  throwing.ui.showScreen('pause');
  assert.doesNotThrow(() => throwing.advance(10));
  throwing.ui.showScreen('hud');
  assert.doesNotThrow(() => throwing.battle.handleCommand({ type: 'quit' }));
  assert.doesNotThrow(() => throwing.advance(1));
  assert.doesNotThrow(() => throwing.battle.dispose());

  // Old callers using the J2 harness (no audio option) work unchanged.
  const old = createBattleHarness({ lobby: readyLobby() });
  old.ui.showScreen('lobby');
  old.battle.handleCommand({ type: 'start', config: toMatchConfig(readyLobby(), SEED) });
  old.ui.showScreen('hud');
  for (let i = 0; i < 320; i += 1) old.advance(1, TICK_MS);
  assert.ok(old.battle.getMatch().getState().tick > 0);
  old.battle.dispose();
});

test('option commands map to audio and renderer even before the UI exists and do not touch the match', () => {
  const input = createFakeInput();
  input.addDevice('pad:0');
  const renderer = createSpyRenderer();
  const audio = createRecordingAudio();
  const stubUi = {
    showScreen() {},
    getScreen: () => 'title',
    update() {},
    handleEvents() {},
    handleIntents() {},
    setModel() {},
    dispose() {},
  };
  const battle = createBattle({
    input,
    renderer,
    ui: stubUi,
    factories: realFactories(),
    audio,
  });
  battle.handleCommand({ type: 'option', key: 'musicVolume', value: 0.3 });
  battle.handleCommand({ type: 'option', key: 'sfxVolume', value: 0.4 });
  battle.handleCommand({ type: 'option', key: 'muted', value: 1 });
  battle.handleCommand({ type: 'option', key: 'nightMode', value: 1 });
  battle.handleCommand({ type: 'option', key: 'reducedMotion', value: 1 });
  battle.handleCommand({ type: 'option', key: 'muted', value: 0 });
  battle.handleCommand({ type: 'option', key: 'nightMode', value: 0 });
  battle.handleCommand({ type: 'option', key: 'reducedMotion', value: 0 });

  const audioCalls = audio.calls.filter((call) => call.method !== 'update');
  assert.deepEqual(audioCalls, [
    { method: 'setVolume', args: ['music', 0.3] },
    { method: 'setVolume', args: ['sfx', 0.4] },
    { method: 'setMuted', args: [true] },
    { method: 'setNightMode', args: [true] },
    { method: 'setMuted', args: [false] },
    { method: 'setNightMode', args: [false] },
  ]);
  assert.deepEqual(renderer.reducedCalls, [true, false]);
  battle.dispose();

  const { lobby, config } = twoHumanTwoBotConfig('mossgear');
  const baseline = createSoundHarness({ lobby });
  const toggled = createSoundHarness({ lobby, renderer: createSpyRenderer() });
  startMatch(baseline, config);
  startMatch(toggled, config);
  for (let i = 0; i < 240; i += 1) {
    driveHumans(baseline.input, i);
    driveHumans(toggled.input, i);
    if (i === 40) {
      toggled.battle.handleCommand({ type: 'option', key: 'musicVolume', value: 0.2 });
      toggled.battle.handleCommand({ type: 'option', key: 'sfxVolume', value: 0.9 });
      toggled.battle.handleCommand({ type: 'option', key: 'muted', value: 1 });
      toggled.battle.handleCommand({ type: 'option', key: 'nightMode', value: 1 });
      toggled.battle.handleCommand({ type: 'option', key: 'reducedMotion', value: 1 });
    }
    if (i === 120) {
      toggled.battle.handleCommand({ type: 'option', key: 'musicVolume', value: 0.7 });
      toggled.battle.handleCommand({ type: 'option', key: 'sfxVolume', value: 0.8 });
      toggled.battle.handleCommand({ type: 'option', key: 'muted', value: 0 });
      toggled.battle.handleCommand({ type: 'option', key: 'nightMode', value: 0 });
      toggled.battle.handleCommand({ type: 'option', key: 'reducedMotion', value: 0 });
    }
    baseline.advance(1);
    toggled.advance(1);
  }
  const baselineHash = hashState(baseline.battle.getMatch().snapshot());
  const toggledHash = hashState(toggled.battle.getMatch().snapshot());
  assert.equal(toggledHash, baselineHash, 'options never change the match hash');
  assert.deepEqual(toggled.renderer.reducedCalls, [true, false]);
  const toggledCalls = toggled.audio.calls.filter((call) => call.method !== 'update'
    && call.method !== 'handleEvents' && call.method !== 'setMusic' && call.method !== 'setArena');
  assert.deepEqual(toggledCalls, [
    { method: 'setVolume', args: ['music', 0.2] },
    { method: 'setVolume', args: ['sfx', 0.9] },
    { method: 'setMuted', args: [true] },
    { method: 'setNightMode', args: [true] },
    { method: 'setVolume', args: ['music', 0.7] },
    { method: 'setVolume', args: ['sfx', 0.8] },
    { method: 'setMuted', args: [false] },
    { method: 'setNightMode', args: [false] },
  ]);
  baseline.battle.dispose();
  toggled.battle.dispose();
});

test('an arena change sends setArena and a short real-audio match stays within the voice cap', async () => {
  const ctx = new FakeContext();
  const audio = createAudio({ contextFactory: () => ctx, storage: null });
  await audio.unlock();

  const lobby = readyLobby({}, { botFill: true, roundsToWin: 1, arenaId: 'mossgear' });
  const app = createSoundHarness({ lobby, audio });
  const config = startLobbyMatch(app, lobby);
  assert.equal(audio.getStats().voices <= MAX_VOICES, true);

  let maxVoices = 0;
  for (let frameIndex = 0; frameIndex < 420; frameIndex += 1) {
    driveHumans(app.input, frameIndex);
    if (frameIndex === 380) app.input.tapBomb('pad:0');
    ctx.advance(TICK_MS / 1000);
    app.advance(1);
    const stats = audio.getStats();
    maxVoices = Math.max(maxVoices, stats.voices);
    assert.ok(stats.voices <= MAX_VOICES, `voices ${stats.voices} exceeded cap at frame ${frameIndex}`);
  }
  assert.ok(maxVoices > 0, 'the short match made some voices');
  assert.ok(audio.getStats().music === 'battle' || audio.getStats().music === 'victory'
    || audio.getStats().music === 'defeat' || audio.getStats().music === 'menu');
  app.battle.dispose();
});

test('setArena is called at match start and again only when the round arena changes', () => {
  const create = createScriptedMatchFactory({
    arenaIdForTick: (tick) => (tick >= 6 ? 'tidelock' : 'mossgear'),
    phases: { 1: 'intro', 2: 'playing' },
  });
  const app = createSoundHarness({ factories: { createMatch: create } });
  app.advance(1);
  startMatch(app, directConfig());
  app.advance(3);
  assert.deepEqual(
    app.audio.calls.filter((call) => call.method === 'setArena').map((call) => call.args[0]),
    ['mossgear'],
  );
  app.advance(3);
  assert.deepEqual(
    app.audio.calls.filter((call) => call.method === 'setArena').map((call) => call.args[0]),
    ['mossgear', 'tidelock'],
  );
  app.advance(4);
  assert.deepEqual(
    app.audio.calls.filter((call) => call.method === 'setArena').map((call) => call.args[0]),
    ['mossgear', 'tidelock'],
  );
  app.battle.dispose();
});
