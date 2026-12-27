// J6 campaign wiring tests: profile store, stage starts, carry-over, coming-soon and the
// full campaign path through the real UI commands, using fake matches except one real stage.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBattle } from '../../src/app/battle.js';
import {
  BOSSES_READY, comingSoonStages, createProfileStore, prepareCampaignStart,
} from '../../src/app/campaign.js';
import { playReplay } from '../../src/app/replay.js';
import { campaignRegistry } from '../../src/campaigns/index.js';
import { validateEvent } from '../../src/contracts/events.js';
import {
  createInputFrame, createMatchRules, createSlots, hashState, validate,
} from '../../src/contracts/types.js';
import { createSim } from '../../src/sim/index.js';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena } from '../../src/arenas/index.js';
import { createMatch, toMatchConfig } from '../../src/modes/index.js';
import { PROFILE_BACKUP_KEY, PROFILE_STORAGE_KEY } from '../../src/modes/profile.js';
import { createUI } from '../../src/ui/index.js';
import { createFakeDom } from '../ui/helpers/fake-dom.js';
import { makeLobby, memoryStorage, throwingStorage } from '../ui/helpers/fixtures.js';
import { TICK_MS, createFakeInput, createFakeRenderer, realFactories } from './j2-helpers.js';
import { itemByLabel, visibleText } from '../ui/helpers/fixtures.js';

const FIVE_TICKS_MS = 5 * TICK_MS;
const CHARS = ['tuggs', 'pipla', 'mox', 'dob'];

/** @returns {object} a complete PlayerStats object */
function defaultStats() {
  return {
    bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
  };
}

/**
 * Builds a ready campaign lobby with `crew` human seats on pad:0..pad:n.
 *
 * @param {number} crew number of human seats, 1-4
 * @param {object} [over] lobby overrides
 * @returns {{devices: string[], lobby: object}} devices and lobby fixture
 */
function campaignLobby(crew, over = {}) {
  const seats = {};
  const devices = [];
  for (let index = 0; index < crew; index += 1) {
    const deviceId = `pad:${index}`;
    devices.push(deviceId);
    seats[index] = {
      kind: 'human',
      deviceId,
      charId: CHARS[index],
      palette: 0,
      team: 0,
      assist: 'off',
      ready: true,
    };
  }
  return {
    devices,
    lobby: makeLobby(seats, {
      mode: 'battle',
      teamMode: 'ffa',
      arenaId: 'mossgear',
      botFill: false,
      roundsToWin: 3,
      ...over,
    }),
  };
}

/**
 * Builds a Battle-ready lobby with two human seats on team 0 and team 1.
 *
 * @returns {{devices: string[], lobby: object}} devices and lobby fixture
 */
function battleLobby() {
  return {
    devices: ['pad:0', 'pad:1'],
    lobby: makeLobby({
      0: {
        kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0, assist: 'off', ready: true,
      },
      1: {
        kind: 'human', deviceId: 'pad:1', charId: 'pipla', palette: 0, team: 1, assist: 'off', ready: true,
      },
    }, {
      mode: 'battle', teamMode: 'ffa', arenaId: 'mossgear', botFill: false, roundsToWin: 3,
    }),
  };
}

/**
 * Builds a campaign-compatible MatchConfig directly for pure carry tests.
 *
 * @param {number} crew active human seats
 * @param {object} [over] config overrides
 * @returns {object} valid MatchConfig
 */
function campaignConfig(crew, over = {}) {
  const kinds = Array.from({ length: 8 }, (_, index) => (index < crew ? 'human' : 'off'));
  const config = {
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: 'mossgear',
    seed: 0x51a7c0de,
    slots: createSlots(kinds),
    roundsToWin: 3,
    campaignId: 'carry-a',
    stage: 1,
    rules: createMatchRules({ chaos: 0, roundTicks: 7200 }),
    ...over,
  };
  assert.deepEqual(validate('MatchConfig', config), []);
  return config;
}

/**
 * Builds a valid MatchResult for pure carry tests.
 *
 * @param {object} config valid MatchConfig
 * @param {object} spec cleared, medals, ticks, players and winnerTeam overrides
 * @returns {object} valid MatchResult
 */
function resultFor(config, spec = {}) {
  const players = [];
  for (let seat = 0; seat < config.slots.length; seat += 1) {
    const slot = config.slots[seat];
    if (!slot || slot.kind === 'off') continue;
    const over = spec.players && spec.players[seat] ? spec.players[seat] : {};
    players.push({
      playerId: seat,
      charId: slot.charId,
      hearts: over.hearts ?? 3,
      stats: { ...defaultStats(), ...(over.stats ?? {}) },
      points: over.points ?? 0,
      kos: over.kos ?? 0,
      ringOuts: over.ringOuts ?? 0,
      bonkKos: over.bonkKos ?? 0,
      bestChain: over.bestChain ?? 0,
    });
  }
  const cleared = spec.cleared !== false;
  return {
    mode: config.mode,
    campaignId: config.campaignId ?? null,
    stage: config.stage,
    cleared: config.mode === 'campaign' && cleared,
    winnerTeam: spec.winnerTeam ?? (cleared ? 0 : 1),
    ticks: spec.ticks ?? 100,
    medals: Array.isArray(spec.medals) ? spec.medals : [],
    assisted: false,
    classicStats: false,
    players,
  };
}

/**
 * Builds a fake Match factory whose matches end when armed by a test. The result and view
 * still validate against the contracts, so the real UI and profile store handle them.
 *
 * @returns {{create: Function, control: object}} factory and controller
 */
function createFakeMatchFactory() {
  const control = { matches: [], configs: [] };
  function create(config) {
    let tick = 0;
    let phase = 'playing';
    let result = null;
    let armed = null;
    const record = {
      config,
      disposed: 0,
      arm(spec) { armed = spec; },
    };
    const makeState = (currentTick) => ({
      tick: currentTick,
      roundTicksLeft: 7200,
      rng: config.seed,
      nextId: 1000,
      players: config.slots.map((slot, id) => ({
        id,
        active: slot.kind !== 'off',
        kind: slot.kind,
        charId: slot.charId,
        palette: slot.palette,
        team: slot.team,
        assist: slot.assist,
        alive: true,
        hearts: slot.startHearts ?? 3,
        stats: slot.loadout ? { ...slot.loadout } : defaultStats(),
        carryingId: null,
        overchargeTicks: 0,
        curse: null,
        points: 0,
        kos: 0,
        ringOuts: 0,
        bonkKos: 0,
        bestChain: 0,
      })),
      bombs: [],
      blasts: [],
      crates: [],
      pickups: [],
      solids: [],
      props: [],
      debris: [],
      chains: [],
      mutators: [],
      nextMutator: null,
      ring: { phase: 'idle', step: 0, radius: 12, nextRadius: 12, ticks: 0 },
      boss: null,
    });
    let state = makeState(0);
    const stageDef = (() => {
      const campaign = campaignRegistry.find((entry) => entry.id === config.campaignId);
      return campaign && Array.isArray(campaign.stages) ? campaign.stages[config.stage] ?? null : null;
    })();
    const match = {
      update() {
        tick += 1;
        state = makeState(tick);
        if (armed && !result && (!Number.isInteger(armed.atTick) || tick >= armed.atTick)) {
          result = resultFor(config, armed);
          phase = 'matchEnd';
        }
        return [];
      },
      getState() { return state; },
      snapshot() { return { ...state, players: state.players.map((p) => ({ ...p })) }; },
      getView() {
        const objectiveKind = stageDef ? stageDef.objective : 'lastStanding';
        return {
          mode: config.mode,
          teamMode: config.teamMode,
          phase,
          phaseTicksLeft: 0,
          round: 1,
          roundsToWin: config.roundsToWin,
          wins: [0, 0, 0, 0, 0, 0, 0, 0],
          roundWinnerId: null,
          roundWinnerTeam: result ? result.winnerTeam : null,
          matchWinnerId: null,
          matchWinnerTeam: result ? result.winnerTeam : null,
          campaignId: config.campaignId ?? null,
          stage: config.stage,
          objective: { kind: objectiveKind, progress: 0, target: 1, ticksLeft: null },
          medals: result ? [...result.medals] : [],
          awards: [],
        };
      },
      getResult() { return result; },
      getArena() { return getArena(config.arenaId); },
      dispose() { record.disposed += 1; },
    };
    record.match = match;
    control.matches.push(record);
    control.configs.push(config);
    return match;
  }
  control.factory = { createMatch: create };
  return control;
}

/**
 * Builds a battle app wired to the real UI with fake devices and an optional profile storage.
 *
 * @param {object} [options] fixture and factory overrides
 * @returns {object} harness
 */
function createHarness(options = {}) {
  const devices = options.devices ?? ['pad:0'];
  const input = createFakeInput();
  for (const deviceId of devices) input.addDevice(deviceId);
  const renderer = options.renderer ?? createFakeRenderer();
  const overlay = options.overlay ?? { textContent: '' };
  const { root, document } = createFakeDom();
  const commands = [];
  const screenCalls = [];
  const setModelCalls = [];
  let model = {};
  let battle = null;
  const ui = createUI({
    root,
    onCommand: (command) => {
      commands.push(command);
      if (battle) battle.handleCommand(command);
    },
  });
  const originalSetModel = ui.setModel.bind(ui);
  ui.setModel = (partial) => {
    setModelCalls.push(partial);
    model = { ...model, ...partial };
    originalSetModel(partial);
  };
  const originalShowScreen = ui.showScreen.bind(ui);
  ui.showScreen = (screen, data) => {
    screenCalls.push({ screen, data, model: { ...model } });
    originalShowScreen(screen, data);
  };
  let seedIndex = 0;
  const seedSource = options.seedSource ?? (() => {
    const value = (0x51a7c0de + seedIndex) >>> 0;
    seedIndex += 1;
    return value;
  });
  battle = createBattle({
    input,
    renderer,
    ui,
    seedSource,
    factories: realFactories(options.factories),
    now: options.now ?? (() => 0),
    overlay,
    lobby: options.lobby,
    bomb: options.bomb,
    audio: options.audio,
    profileStorage: options.profileStorage ?? null,
  });

  const advance = (count = 1, dtMs = TICK_MS) => {
    const frames = [];
    for (let index = 0; index < count; index += 1) frames.push(battle.advance(dtMs));
    return frames;
  };
  const press = (deviceId, intent, opts) => {
    if (intent === 'confirm') input.confirm(deviceId, opts);
    else input.intent(deviceId, intent, opts);
    return battle.advance(TICK_MS);
  };
  const clickRow = (container, label) => {
    const row = container.querySelectorAll('.ui-item').find(
      (item) => (item.querySelector('.ui-item__label')?.textContent ?? '') === label,
    );
    if (!row) throw new Error(`missing menu row "${label}"`);
    row.click();
    return row;
  };
  const clickRowStartingWith = (container, prefix) => {
    const row = container.querySelectorAll('.ui-item').find(
      (item) => (item.querySelector('.ui-item__label')?.textContent ?? '').startsWith(prefix),
    );
    if (!row) throw new Error(`missing menu row starting with "${prefix}"`);
    row.click();
    return row;
  };
  return {
    input, renderer, root, document, ui, battle, commands, screenCalls, setModelCalls,
    getModel: () => model, advance, press, clickRow, clickRowStartingWith,
  };
}

/** Navigates title -> mode select -> campaign list with a device. */
function openCampaignList(app, deviceId = 'pad:0') {
  assert.equal(app.ui.getScreen(), 'title');
  app.press(deviceId, 'confirm');
  assert.equal(app.ui.getScreen(), 'modeSelect');
  app.press(deviceId, 'down');
  app.press(deviceId, 'confirm');
  assert.equal(app.ui.getScreen(), 'campaign');
}

/** Clicks a campaign and one stage row, arriving at the lobby. */
function chooseCampaignStage(app, campaignName, stagePrefix, deviceId = 'pad:0') {
  if (app.ui.getScreen() === 'title') openCampaignList(app, deviceId);
  const campaignRoot = app.root.querySelector('.ui-campaign');
  app.clickRow(campaignRoot, campaignName);
  app.clickRowStartingWith(campaignRoot, stagePrefix);
  assert.equal(app.ui.getScreen(), 'lobby');
}

/** Clicks seat 0's Start row in the lobby and asserts the HUD opened. */
function clickStart(app) {
  const card = app.root.querySelectorAll('.ui-lobby .ui-seat-card')[0];
  assert.ok(card, 'the lobby mounts seat cards');
  app.clickRow(card, 'Start');
  assert.equal(app.ui.getScreen(), 'hud');
}

/** Runs the campaign click path from title to the HUD for one placeable stage. */
function startCampaignStage(app, campaignName, stagePrefix, deviceId = 'pad:0') {
  chooseCampaignStage(app, campaignName, stagePrefix, deviceId);
  clickStart(app);
}

/** Advances until the campaign clear screen is open. */
function finishMatch(app, record, spec) {
  record.arm(spec);
  app.advance(1);
  assert.equal(app.ui.getScreen(), 'campaign');
  const call = app.screenCalls.at(-1);
  assert.equal(call.screen, 'campaign');
  return call.data;
}

/** Parses the saved profile text from storage. */
function savedProfile(storage) {
  const text = storage.getItem(PROFILE_STORAGE_KEY);
  return text ? JSON.parse(text) : null;
}

/** Builds a small recording AudioSystem fake. */
function recordingAudio() {
  const states = [];
  return {
    states,
    unlock() { return Promise.resolve(); },
    handleEvents() {},
    setMusic(state) { states.push(state); },
    update() {},
    setVolume() {},
    setMuted() {},
    setArena() {},
    playCue() {},
    setNightMode() {},
    getStats() { return { voices: 0, fuseVoices: 0, music: 'silent' }; },
    dispose() {},
  };
}

/** Builds a custom valid-shaped campaign for pure store tests. */
function carryCampaign(id, twist) {
  return {
    id,
    name: id,
    twist,
    requires: [],
    stages: [0, 1, 2].map((index) => ({
      id: `${id}-${index + 1}`,
      title: `Stage ${index + 1}`,
      arenaId: 'mossgear',
      objective: 'lastStanding',
      rewards: index === 1 ? [`reward:${id}`] : [],
    })),
  };
}

test('campaign helpers list boss stages as coming soon only while BOSSES_READY is false', () => {
  const bossIds = comingSoonStages(campaignRegistry, false);
  assert.deepEqual(comingSoonStages(campaignRegistry), BOSSES_READY ? [] : bossIds);
  for (const id of ['fuse-4', 'demo-4', 'wick-1', 'wick-2', 'wick-4']) {
    assert.ok(bossIds.includes(id), `missing boss stage ${id}`);
  }
  assert.equal(bossIds.includes('wick-3'), false);
  assert.equal(bossIds.includes('fuse-1'), false);
  for (const campaign of campaignRegistry) {
    for (const stage of campaign.stages) {
      assert.equal(bossIds.includes(stage.id), stage.objective === 'boss');
    }
  }
  assert.deepEqual(comingSoonStages(campaignRegistry, true), []);
  assert.deepEqual(comingSoonStages(null), []);
});

test('full campaign path through UI commands saves stars, unlocks, best times and loads them again', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);
  const app = createHarness({
    devices,
    lobby,
    factories: control.factory,
    profileStorage: storage,
  });
  assert.deepEqual(app.getModel().campaigns, campaignRegistry);
  assert.deepEqual(app.getModel().comingSoon, comingSoonStages(campaignRegistry));
  assert.equal(app.getModel().profile.totals.matches, 0);

  openCampaignList(app);
  const campaignRoot = app.root.querySelector('.ui-campaign');
  app.clickRow(campaignRoot, 'The Fuse Gauntlet');
  app.clickRowStartingWith(campaignRoot, '1. Garden Party');
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.equal(app.battle.getLobby().mode, 'campaign');
  assert.equal(app.battle.getLobby().campaignId, 'fuse-gauntlet');
  assert.equal(app.battle.getLobby().stage, 0);
  assert.equal(app.battle.getLobby().arenaId, 'mossgear');
  clickStart(app);

  assert.equal(control.configs.length, 1);
  const firstConfig = control.configs[0];
  assert.deepEqual(validate('MatchConfig', firstConfig), []);
  assert.equal(firstConfig.mode, 'campaign');
  assert.equal(firstConfig.roundsToWin, 1, 'campaign stages clear in one round');
  assert.equal(firstConfig.campaignId, 'fuse-gauntlet');
  assert.equal(firstConfig.stage, 0);
  assert.equal(firstConfig.slots[0].loadout, null);

  const stage1Spec = {
    cleared: true,
    ticks: 4000,
    medals: ['swift', 'bonk'],
    players: {
      0: {
        hearts: 2,
        stats: { bombs: 2, fire: 1, speed: 2, kick: true, remote: true, megaCore: true, mini: 5 },
      },
    },
  };
  const clear1 = finishMatch(app, control.matches.at(-1), stage1Spec);
  assert.deepEqual(validate('MatchResult', clear1.result), []);
  assert.equal(clear1.stars, 2, 'this run earned two stars');
  assert.deepEqual(clear1.unlocked, []);
  assert.equal(app.screenCalls.at(-1).model.profile.stars['fuse-1'], 2);
  const saved1 = savedProfile(storage);
  assert.equal(saved1.stars['fuse-1'], 2);
  assert.equal(saved1.bestTicks['fuse-1'], 4000);
  assert.equal(saved1.tokens, 2);
  assert.equal(saved1.totals.matches, 1);
  assert.equal(saved1.totals.wins, 1);
  const clearRoot = app.root.querySelector('.ui-campaign');
  assert.ok(visibleText(clearRoot).includes('Stage clear'));
  assert.ok(visibleText(clearRoot).includes('\u2605\u2605\u2606'));
  assert.ok(itemByLabel(clearRoot, 'Next stage'));

  app.clickRow(clearRoot, 'Next stage');
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.equal(app.battle.getMatch(), null, 'leaving the clear view puts the match away');
  const lastLobbyCommands = app.commands.slice(-3);
  assert.deepEqual(lastLobbyCommands.map((command) => command.lobby.type), [
    'setCampaign', 'setStage', 'setArena',
  ]);
  assert.equal(lastLobbyCommands[1].lobby.value, 1);
  assert.equal(lastLobbyCommands[2].lobby.value, 'tidelock');
  clickStart(app);

  const secondConfig = control.configs.at(-1);
  assert.equal(secondConfig.stage, 1);
  assert.equal(secondConfig.roundsToWin, 1);
  assert.equal(secondConfig.arenaId, 'tidelock');
  assert.deepEqual(secondConfig.slots[0].loadout, {
    bombs: 2, fire: 1, speed: 2, kick: true, remote: true, megaCore: false, mini: 5,
  });
  const clear2 = finishMatch(app, control.matches.at(-1), {
    cleared: true,
    ticks: 3000,
    medals: ['swift', 'untouched', 'chain', 'bonk'],
    players: { 0: { hearts: 1 } },
  });
  assert.deepEqual(clear2.unlocked, ['char:fenn']);
  assert.equal(clear2.stars, 3);
  assert.deepEqual(app.screenCalls.at(-1).model.profile.unlocked, ['char:fenn']);
  assert.equal(app.screenCalls.at(-1).model.profile.stars['fuse-2'], 3);
  assert.ok(visibleText(app.root.querySelector('.ui-campaign')).includes('New character: Fenn'));
  const saved2 = savedProfile(storage);
  assert.deepEqual(saved2.unlocked, ['char:fenn']);
  assert.equal(saved2.stars['fuse-2'], 3);
  assert.equal(saved2.bestTicks['fuse-2'], 3000);
  assert.equal(saved2.tokens, 5);
  assert.equal(saved2.totals.matches, 2);
  assert.equal(saved2.totals.wins, 2);
  app.battle.dispose();

  const second = createHarness({
    devices: ['pad:0'],
    lobby,
    factories: control.factory,
    profileStorage: storage,
  });
  assert.deepEqual(second.getModel().profile, saved2);
  assert.equal(second.getModel().profile.stars['fuse-1'], 2);
  assert.equal(second.getModel().profile.stars['fuse-2'], 3);
  assert.deepEqual(second.getModel().profile.unlocked, ['char:fenn']);
  assert.equal(second.getModel().profile.bestTicks['fuse-2'], 3000);
  openCampaignList(second);
  const listRoot = second.root.querySelector('.ui-campaign');
  second.clickRow(listRoot, 'The Fuse Gauntlet');
  const stage1Row = listRoot.querySelectorAll('.ui-item').find(
    (item) => (item.querySelector('.ui-item__label')?.textContent ?? '').startsWith('1. Garden Party'),
  );
  assert.ok(visibleText(stage1Row).includes('\u2605\u2605\u2606'));
  second.battle.dispose();
});

test('battle matches add profile totals and keep the results screen', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = battleLobby();
  const app = createHarness({
    devices,
    lobby,
    factories: control.factory,
    profileStorage: storage,
  });
  app.ui.showScreen('lobby');
  clickStart(app);
  assert.equal(control.configs[0].mode, 'battle');
  assert.equal(control.configs[0].roundsToWin, 3, 'battle keeps the lobby round count');
  control.matches.at(-1).arm({
    cleared: false,
    winnerTeam: 0,
    players: { 0: { points: 100, kos: 1 }, 1: { points: 20 } },
  });
  app.advance(1);
  assert.equal(app.ui.getScreen(), 'results');
  assert.equal(app.screenCalls.at(-1).screen, 'results');
  assert.deepEqual(validate('MatchResult', app.screenCalls.at(-1).data.result), []);
  const saved = savedProfile(storage);
  assert.equal(saved.totals.matches, 1);
  assert.equal(saved.totals.wins, 1);
  assert.equal(saved.totals.kos, 1);
  assert.deepEqual(saved.stars, {});
  app.battle.dispose();
});

test('quit and restart count nothing, and a debug bomb match saves nothing', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);
  const app = createHarness({
    devices,
    lobby,
    factories: control.factory,
    profileStorage: storage,
  });
  startCampaignStage(app, 'The Fuse Gauntlet', '1. Garden Party');
  app.advance(2);
  app.battle.handleCommand({ type: 'quit' });
  assert.equal(app.battle.getMatch(), null);
  assert.equal(savedProfile(storage), null);
  assert.equal(app.getModel().profile.totals.matches, 0);

  app.ui.showScreen('lobby');
  clickStart(app);
  app.advance(2);
  const beforeRestart = control.matches.length;
  app.battle.handleCommand({ type: 'restart' });
  assert.equal(control.matches.length, beforeRestart + 1);
  assert.equal(savedProfile(storage), null);
  assert.equal(app.getModel().profile.totals.matches, 0);
  app.battle.handleCommand({ type: 'quit' });
  app.battle.dispose();

  const bombStorage = memoryStorage();
  const bombControl = createFakeMatchFactory();
  const bombApp = createHarness({
    devices,
    lobby,
    factories: bombControl.factory,
    profileStorage: bombStorage,
    bomb: '1',
  });
  startCampaignStage(bombApp, 'The Fuse Gauntlet', '1. Garden Party');
  assert.equal(bombApp.battle.getConfig().rules.startTier, 1);
  finishMatch(bombApp, bombControl.matches.at(-1), {
    cleared: true, ticks: 1000, medals: ['swift', 'bonk'],
  });
  assert.equal(savedProfile(bombStorage), null);
  assert.equal(bombApp.getModel().profile.totals.matches, 0);
  assert.deepEqual(bombApp.getModel().profile.stars, {});
  bombApp.advance(5);
  assert.equal(savedProfile(bombStorage), null);
  bombApp.battle.dispose();
});

test('damaged storage and throwing storage both start with a new profile and never stop a frame', () => {
  const damaged = memoryStorage({ [PROFILE_STORAGE_KEY]: '{this is not json' });
  const damagedApp = createHarness({ devices: ['pad:0'], profileStorage: damaged });
  assert.equal(damagedApp.getModel().profile.version, 1);
  assert.deepEqual(damagedApp.getModel().profile.stars, {});
  assert.deepEqual(damagedApp.getModel().profile.unlocked, []);
  assert.equal(damagedApp.getModel().profile.totals.matches, 0);
  assert.equal(damaged.getItem(PROFILE_BACKUP_KEY), '{this is not json');
  assert.doesNotThrow(() => damagedApp.advance(10));
  damagedApp.battle.dispose();

  const throwing = throwingStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);
  const app = createHarness({
    devices,
    lobby,
    factories: control.factory,
    profileStorage: throwing,
  });
  assert.equal(app.getModel().profile.version, 1);
  assert.equal(app.getModel().profile.totals.matches, 0);
  startCampaignStage(app, 'The Fuse Gauntlet', '1. Garden Party');
  assert.doesNotThrow(() => app.advance(5));
  assert.doesNotThrow(() => {
    finishMatch(app, control.matches.at(-1), {
      cleared: true, ticks: 500, medals: ['swift', 'bonk'],
    });
  });
  assert.equal(app.getModel().profile.stars['fuse-1'], 2);
  assert.doesNotThrow(() => app.advance(10));
  assert.equal(getArena('mossgear').id, 'mossgear');
  app.battle.dispose();
});

test('a result is added once over 600 frames and a win on the very last tick counts', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);
  const app = createHarness({
    devices,
    lobby,
    factories: control.factory,
    profileStorage: storage,
  });
  startCampaignStage(app, 'The Fuse Gauntlet', '1. Garden Party');
  const record = control.matches.at(-1);
  record.arm({ cleared: true, atTick: 4, ticks: 250, medals: ['swift', 'bonk', 'chain'] });
  app.advance(3);
  assert.equal(app.ui.getScreen(), 'hud');
  assert.equal(app.getModel().profile.totals.matches, 0);
  app.advance(1);
  assert.equal(app.ui.getScreen(), 'campaign');
  const afterWin = app.getModel().profile;
  assert.equal(afterWin.totals.matches, 1);
  assert.equal(afterWin.stars['fuse-1'], 2);
  app.advance(600);
  assert.equal(app.getModel().profile.totals.matches, 1, '600 more frames add nothing');
  assert.equal(savedProfile(storage).totals.matches, 1);
  assert.equal(savedProfile(storage).stars['fuse-1'], 2);
  assert.equal(app.screenCalls.filter((call) => call.screen === 'campaign').length, 1);
  app.battle.dispose();
});

test('a lost stage shows So close with Try again and no stars, and Try again restarts the stage', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);
  const app = createHarness({
    devices,
    lobby,
    factories: control.factory,
    profileStorage: storage,
  });
  startCampaignStage(app, 'The Fuse Gauntlet', '1. Garden Party');
  const clear = finishMatch(app, control.matches.at(-1), {
    cleared: false,
    ticks: 900,
    medals: ['swift', 'untouched', 'chain', 'bonk'],
    players: { 0: { hearts: 0 } },
  });
  assert.equal(clear.stars, 0);
  assert.deepEqual(clear.unlocked, []);
  const profile = app.getModel().profile;
  assert.deepEqual(profile.stars, {});
  assert.deepEqual(profile.bestTicks, {});
  assert.equal(profile.totals.matches, 1);
  assert.equal(profile.totals.wins, 0);
  assert.equal(savedProfile(storage).totals.matches, 1);
  const root = app.root.querySelector('.ui-campaign');
  assert.ok(visibleText(root).includes('So close'));
  assert.ok(visibleText(root).includes('0 of 3 stars'));
  assert.ok(visibleText(root).includes('\u2606\u2606\u2606'));
  assert.ok(itemByLabel(root, 'Try again'));
  assert.equal(itemByLabel(root, 'Next stage'), null);
  assert.equal(itemByLabel(root, 'Play again'), null);

  app.clickRow(root, 'Try again');
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.equal(app.battle.getMatch(), null);
  clickStart(app);
  assert.equal(control.configs.at(-1).stage, 0);
  assert.equal(control.configs.at(-1).roundsToWin, 1);
  assert.equal(control.configs.at(-1).slots[0].loadout, null);
  app.battle.dispose();
});

test('carry-over through battle for emberCarry, crews 1, 2 and 4: next stage, retry and pause restart', () => {
  for (const crew of [1, 2, 4]) {
    const storage = memoryStorage();
    const control = createFakeMatchFactory();
    const { devices, lobby } = campaignLobby(crew);
    const app = createHarness({
      devices,
      lobby,
      factories: control.factory,
      profileStorage: storage,
    });
    startCampaignStage(app, 'The Fuse Gauntlet', '1. Garden Party');
    const stage1Players = {};
    for (let seat = 0; seat < crew; seat += 1) {
      stage1Players[seat] = {
        hearts: 2,
        stats: {
          bombs: seat + 2, fire: seat + 1, speed: 1, kick: true,
          remote: false, megaCore: true, mini: seat + 3,
        },
      };
    }
    finishMatch(app, control.matches.at(-1), {
      cleared: true, ticks: 1000, medals: ['swift'], players: stage1Players,
    });
    const clearRoot = app.root.querySelector('.ui-campaign');
    app.clickRow(clearRoot, 'Next stage');
    assert.equal(app.ui.getScreen(), 'lobby');
    clickStart(app);
    let config = control.configs.at(-1);
    assert.equal(config.stage, 1);
    assert.equal(config.roundsToWin, 1);
    for (let seat = 0; seat < crew; seat += 1) {
      assert.deepEqual(config.slots[seat].loadout, {
        bombs: seat + 2, fire: seat + 1, speed: 1, kick: true,
        remote: false, megaCore: false, mini: seat + 3,
      });
    }
    assert.equal(config.slots[4].loadout, null);

    const lossPlayers = {};
    for (let seat = 0; seat < crew; seat += 1) {
      lossPlayers[seat] = { hearts: 1, stats: { bombs: 9, fire: 9, speed: 9, mini: 9 } };
    }
    finishMatch(app, control.matches.at(-1), {
      cleared: false, ticks: 800, medals: [], players: lossPlayers,
    });
    const lostRoot = app.root.querySelector('.ui-campaign');
    assert.ok(itemByLabel(lostRoot, 'Try again'));
    app.clickRow(lostRoot, 'Try again');
    assert.equal(app.ui.getScreen(), 'lobby');
    clickStart(app);
    config = control.configs.at(-1);
    assert.equal(config.stage, 1);
    for (let seat = 0; seat < crew; seat += 1) {
      assert.deepEqual(config.slots[seat].loadout, {
        bombs: seat + 2, fire: seat + 1, speed: 1, kick: true,
        remote: false, megaCore: false, mini: seat + 3,
      }, `crew ${crew} seat ${seat}: a lost result never replaces the carried clear`);
    }

    const carriedSlots = structuredClone(config.slots);
    const seedBefore = app.battle.getSeed();
    app.input.intent('pad:0', 'pause');
    app.advance(1);
    assert.equal(app.ui.getScreen(), 'pause');
    app.clickRow(app.root.querySelector('.ui-pause'), 'Restart');
    assert.equal(app.ui.getScreen(), 'hud');
    const restarted = control.configs.at(-1);
    assert.notEqual(app.battle.getSeed(), seedBefore);
    assert.equal(restarted.roundsToWin, 1);
    assert.deepEqual(restarted.slots, carriedSlots, 'pause restart keeps the carried slots');

    const switched = createHarness({
      devices,
      lobby,
      factories: control.factory,
      profileStorage: storage,
    });
    assert.equal(switched.getModel().profile.stars['fuse-1'], 1);
    switched.battle.dispose();
    app.battle.dispose();
  }
});

test('replaying an older stage updates the carried clear; a lost replay never replaces it', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);
  const app = createHarness({
    devices,
    lobby,
    factories: control.factory,
    profileStorage: storage,
  });
  startCampaignStage(app, 'The Fuse Gauntlet', '1. Garden Party');
  finishMatch(app, control.matches.at(-1), {
    cleared: true, ticks: 1000, medals: ['swift'],
    players: { 0: { stats: { bombs: 2, fire: 1 } } },
  });
  app.clickRow(app.root.querySelector('.ui-campaign'), 'Next stage');
  clickStart(app);
  assert.deepEqual(control.configs.at(-1).slots[0].loadout, {
    bombs: 2, fire: 1, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
  });
  finishMatch(app, control.matches.at(-1), { cleared: true, ticks: 900, medals: ['swift'] });

  // Stage path returns to the path view, putting the finished match away.
  app.clickRow(app.root.querySelector('.ui-campaign'), 'Stage path');
  assert.equal(app.ui.getScreen(), 'campaign');
  assert.equal(app.battle.getMatch(), null);
  const campaignRoot = app.root.querySelector('.ui-campaign');
  app.clickRowStartingWith(campaignRoot, '1. Garden Party');
  assert.equal(app.ui.getScreen(), 'lobby');
  clickStart(app);
  assert.equal(control.configs.at(-1).stage, 0);
  assert.equal(control.configs.at(-1).slots[0].loadout, null, 'stage 1 has no carry');
  finishMatch(app, control.matches.at(-1), {
    cleared: true, ticks: 700, medals: ['swift'],
    players: { 0: { stats: { bombs: 4, fire: 3 } } },
  });
  app.clickRow(app.root.querySelector('.ui-campaign'), 'Play again');
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.equal(app.battle.getMatch(), null);
  clickStart(app);
  assert.equal(control.configs.at(-1).stage, 0);
  finishMatch(app, control.matches.at(-1), {
    cleared: false, ticks: 600, medals: [],
    players: { 0: { stats: { bombs: 9, fire: 9 } } },
  });
  app.clickRow(app.root.querySelector('.ui-campaign'), 'Stage path');
  const pathRoot = app.root.querySelector('.ui-campaign');
  app.clickRowStartingWith(pathRoot, '2. High Tide');
  assert.equal(app.ui.getScreen(), 'lobby');
  clickStart(app);
  assert.equal(control.configs.at(-1).stage, 1);
  assert.deepEqual(control.configs.at(-1).slots[0].loadout, {
    bombs: 4, fire: 3, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
  }, 'the newest cleared stage 1 result wins and the lost replay does not replace it');
  app.battle.dispose();
});

test('pure carry and profile store cover emberCarry and oneWick for crews 1, 2 and 4', () => {
  for (const twist of ['emberCarry', 'oneWick']) {
    for (const crew of [1, 2, 4]) {
      const campaigns = [
        carryCampaign('carry-a', twist),
        carryCampaign('carry-b', twist),
      ];
      const storage = memoryStorage();
      const store = createProfileStore(storage, { campaigns });
      const stage1Config = campaignConfig(crew, { campaignId: 'carry-a', stage: 1 });
      const stage0Config = campaignConfig(crew, { campaignId: 'carry-a', stage: 0 });
      const seatSpecs = (base, hearts) => {
        const players = {};
        for (let seat = 0; seat < crew; seat += 1) {
          players[seat] = twist === 'emberCarry'
            ? {
              hearts,
              stats: {
                bombs: base + seat, fire: base, speed: 1, kick: true,
                remote: false, megaCore: true, mini: seat + 1,
              },
            }
            : { hearts: hearts + seat };
        }
        return players;
      };
      const carriedFor = (config, previous) => prepareCampaignStart(config, { campaigns, previous });
      const expectCarry = (config, base, hearts) => {
        assert.equal(config.roundsToWin, 1);
        for (let seat = 0; seat < crew; seat += 1) {
          if (twist === 'emberCarry') {
            assert.deepEqual(config.slots[seat].loadout, {
              bombs: base + seat, fire: base, speed: 1, kick: true,
              remote: false, megaCore: false, mini: seat + 1,
            });
          } else {
            assert.equal(config.slots[seat].startHearts, Math.max(1, hearts + seat));
          }
        }
        for (let seat = crew; seat < config.slots.length; seat += 1) {
          assert.equal(config.slots[seat].kind, 'off');
          assert.equal(config.slots[seat].loadout, null);
          assert.equal(config.slots[seat].startHearts, null);
        }
      };

      // Next stage carries the cleared previous stage.
      const firstClear = resultFor(stage0Config, {
        cleared: true, players: seatSpecs(2, 2),
      });
      const firstOutcome = store.finishMatch(firstClear, stage0Config.slots);
      assert.equal(firstOutcome.stars, 1);
      assert.equal(store.previousCleared('carry-a', 1), firstClear);
      expectCarry(carriedFor(stage1Config, store.previousCleared('carry-a', 1)), 2, 2);

      // A lost result never replaces the cleared one.
      const loss = resultFor(stage1Config, { cleared: false, players: seatSpecs(8, 1) });
      store.finishMatch(loss, stage1Config.slots);
      assert.equal(store.previousCleared('carry-a', 1), firstClear);
      expectCarry(carriedFor(stage1Config, store.previousCleared('carry-a', 1)), 2, 2);

      // Replaying the older stage and clearing it again makes the newer clear the carry.
      const newerClear = resultFor(stage0Config, {
        cleared: true, ticks: 50, medals: ['swift', 'bonk'], players: seatSpecs(6, 4),
      });
      store.finishMatch(newerClear, stage0Config.slots);
      assert.equal(store.previousCleared('carry-a', 1), newerClear);
      expectCarry(carriedFor(stage1Config, store.previousCleared('carry-a', 1)), 6, 4);

      // A lost replay of the older stage leaves the newer cleared result in place.
      const lostReplay = resultFor(stage0Config, {
        cleared: false, players: seatSpecs(9, 1),
      });
      store.finishMatch(lostReplay, stage0Config.slots);
      assert.equal(store.previousCleared('carry-a', 1), newerClear);
      expectCarry(carriedFor(stage1Config, store.previousCleared('carry-a', 1)), 6, 4);

      // Another campaign has its own carried results and never borrows from carry-a.
      assert.equal(store.previousCleared('carry-b', 1), null);
      const stageB1 = campaignConfig(crew, { campaignId: 'carry-b', stage: 1 });
      const stageB0 = campaignConfig(crew, { campaignId: 'carry-b', stage: 0 });
      const noCarry = carriedFor(stageB1, store.previousCleared('carry-b', 1));
      assert.equal(noCarry.roundsToWin, 1);
      for (let seat = 0; seat < crew; seat += 1) {
        assert.equal(noCarry.slots[seat].loadout, null);
        assert.equal(noCarry.slots[seat].startHearts, null);
      }
      const clearedB = resultFor(stageB0, {
        cleared: true, players: seatSpecs(7, 3),
      });
      store.finishMatch(clearedB, stageB0.slots);
      assert.equal(store.previousCleared('carry-b', 1), clearedB);
      expectCarry(carriedFor(stageB1, store.previousCleared('carry-b', 1)), 7, 3);
      expectCarry(carriedFor(stage1Config, store.previousCleared('carry-a', 1)), 6, 4);
    }
  }
});

test('battle refuses a start for a coming-soon boss stage and changes nothing', { skip: BOSSES_READY }, () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);

  const bossLobby = makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0,
      assist: 'off', ready: true,
    },
  }, {
    mode: 'campaign', teamMode: 'coop', arenaId: 'nullspire',
    campaignId: 'fuse-gauntlet', stage: 3, botFill: false, roundsToWin: 3,
  });
  const bossConfig = toMatchConfig(bossLobby, 0x12345678);

  const idle = createHarness({
    devices,
    lobby,
    factories: control.factory,
    profileStorage: storage,
  });
  const idleSeed = idle.battle.getSeed();
  const idleModel = idle.getModel();
  idle.battle.handleCommand({ type: 'start', config: bossConfig });
  assert.equal(idle.battle.getMatch(), null);
  assert.equal(idle.battle.getConfig(), null);
  assert.equal(idle.battle.getSeed(), idleSeed);
  assert.equal(idle.ui.getScreen(), 'title');
  assert.equal(control.matches.length, 0);
  assert.equal(idle.getModel().lobby.seats[0].kind, 'human');
  assert.equal(idle.getModel().startConfig, idleModel.startConfig);
  idle.battle.dispose();

  const app = createHarness({
    devices,
    lobby,
    factories: control.factory,
    profileStorage: storage,
  });
  startCampaignStage(app, 'The Fuse Gauntlet', '1. Garden Party');
  app.advance(2);
  const matchBefore = app.battle.getMatch();
  const configBefore = app.battle.getConfig();
  const seedBefore = app.battle.getSeed();
  const createsBefore = control.matches.length;
  app.battle.handleCommand({ type: 'start', config: bossConfig });
  assert.equal(app.battle.getMatch(), matchBefore);
  assert.equal(app.battle.getConfig(), configBefore);
  assert.equal(app.battle.getSeed(), seedBefore);
  assert.equal(app.ui.getScreen(), 'hud');
  assert.equal(control.matches.length, createsBefore);
  assert.equal(savedProfile(storage), null);
  app.battle.dispose();
});

test('after a stage, Back leads from the path to the list and then to Mode Select, not to the old lobby', () => {
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);
  const app = createHarness({
    devices, lobby, factories: control.factory, profileStorage: memoryStorage(),
  });
  startCampaignStage(app, 'The Fuse Gauntlet', '1. Garden Party');
  finishMatch(app, control.matches.at(-1), { cleared: true, ticks: 100, medals: [] });
  app.press('pad:0', 'back'); // clear screen -> path
  app.press('pad:0', 'back'); // path -> list
  assert.equal(app.ui.getScreen(), 'campaign');
  app.press('pad:0', 'back');
  assert.equal(app.ui.getScreen(), 'modeSelect');
  app.press('pad:0', 'back');
  assert.equal(app.ui.getScreen(), 'title');
  app.battle.dispose();
});

test('campaign music plays battle then victory or defeat, and leaving the clear view returns to menu', () => {
  const audio = recordingAudio();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);
  const app = createHarness({
    devices, lobby, factories: control.factory, audio, profileStorage: memoryStorage(),
  });
  startCampaignStage(app, 'The Fuse Gauntlet', '1. Garden Party');
  app.advance(1);
  assert.deepEqual(audio.states.slice(-1), ['battle']);
  finishMatch(app, control.matches.at(-1), { cleared: true, ticks: 100, medals: ['swift'] });
  assert.equal(audio.states.at(-1), 'victory');
  app.clickRow(app.root.querySelector('.ui-campaign'), 'Play again');
  assert.equal(app.battle.getMatch(), null);
  app.advance(1);
  assert.equal(audio.states.at(-1), 'menu');
  clickStart(app);
  app.advance(1);
  finishMatch(app, control.matches.at(-1), { cleared: false, ticks: 100, medals: [] });
  assert.equal(audio.states.at(-1), 'defeat');
  app.ui.showScreen('title');
  app.advance(1);
  assert.equal(app.battle.getMatch(), null);
  assert.equal(audio.states.at(-1), 'menu');
  app.battle.dispose();
});

test('one real fuse-1 stage with a crew of two runs 1,200 valid ticks and its replay hashes the same', () => {
  const control = { matches: [] };
  const storage = memoryStorage();
  const { devices, lobby } = campaignLobby(2);
  const app = createHarness({
    devices,
    lobby,
    factories: realFactories(),
    profileStorage: storage,
  });
  let battleRef = null;
  const bots = [null, null];
  const BOT_SEED = 0x5eed1234;
  const originalSample = app.input.sample.bind(app.input);
  app.input.sample = () => {
    const frames = originalSample();
    const current = app.battle.getMatch();
    if (!current) return frames;
    if (bots[0] === null) {
      const arena = current.getArena();
      for (let seat = 0; seat < 2; seat += 1) {
        bots[seat] = createBot({
          playerId: seat,
          difficulty: 'normal',
          seed: (BOT_SEED + seat * 0x9e3779b1) >>> 0,
          arena,
        });
      }
    }
    const state = current.getState();
    for (let seat = 0; seat < 2; seat += 1) frames[seat] = bots[seat].think(state);
    return frames;
  };
  startCampaignStage(app, 'The Fuse Gauntlet', '1. Garden Party');
  battleRef = app.battle;
  const config = battleRef.getConfig();
  assert.equal(config.mode, 'campaign');
  assert.equal(config.roundsToWin, 1);
  assert.equal(config.campaignId, 'fuse-gauntlet');
  assert.equal(config.stage, 0);
  assert.equal(config.slots[0].kind, 'human');
  assert.equal(config.slots[1].kind, 'human');

  for (let frameIndex = 0; frameIndex < 240; frameIndex += 1) {
    const frame = app.battle.advance(FIVE_TICKS_MS);
    assert.ok(frame);
    for (const event of frame.events) {
      assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
    }
    if (frameIndex % 12 === 11 || frameIndex === 239) {
      assert.deepEqual(validate('SimState', frame.curr), []);
    }
  }
  const match = battleRef.getMatch();
  assert.ok(match);
  assert.equal(match.getResult(), null, 'fuse-1 is still running after 1,200 ticks');
  assert.equal(match.getState().tick > 0, true);
  assert.deepEqual(validate('SimState', match.snapshot()), []);

  const replay = battleRef.getReplay();
  assert.equal(replay.version, 1);
  assert.equal(replay.ticks, 1200);
  assert.equal(replay.hash, hashState(match.getState()));
  const playback = playReplay(JSON.parse(JSON.stringify(replay)), {
    createSim, createBot, createBossBrain, getArena, createMatch,
  });
  assert.equal(playback.ticks, 1200);
  assert.equal(playback.hash, replay.hash);
  app.battle.dispose();
});
