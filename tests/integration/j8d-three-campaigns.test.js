// J8D three-campaign integration tests: the whole way through all twelve stages for
// crews of one to four, every reward reaching the real lobby, setup, renderer and
// campaign screens, an online match played with won characters and colours, and one
// real match from the first stage of each campaign.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBattle } from '../../src/app/battle.js';
import { lockedKeys } from '../../src/app/campaign.js';
import { createBot } from '../../src/ai/index.js';
import { THEMES } from '../../src/art/themes.js';
import { CHARACTERS } from '../../src/art/characters/index.js';
import { buildModel } from '../../src/art/characters/rig.js';
import { campaignRegistry } from '../../src/campaigns/index.js';
import { CHARACTER_REGISTRY } from '../../src/contracts/characters.js';
import { ENUMS } from '../../src/contracts/constants.js';
import { validateEvent } from '../../src/contracts/events.js';
import {
  createInitialState, createMatchRules, createProfile, hashState, validate,
} from '../../src/contracts/types.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { createCampaignRun } from '../../src/modes/campaign-run.js';
import { PROFILE_STORAGE_KEY } from '../../src/modes/profile.js';
import { createActorsView } from '../../src/render/views/actors.js';
import { createUI } from '../../src/ui/index.js';
import { unlockLine } from '../../src/ui/campaign/format.js';
import {
  availableCharacters, availablePalettes, PALETTE_OPTIONS,
} from '../../src/ui/lobby/seat-card.js';
import { createFakeDom } from '../ui/helpers/fake-dom.js';
import {
  itemByLabel, makeLobby, memoryStorage, visibleText,
} from '../ui/helpers/fixtures.js';
import { makeViewContext } from '../render/helpers/fixtures.js';
import { TICK_MS, createFakeInput, createFakeRenderer, realFactories } from './j2-helpers.js';
import {
  addPlayApp, closePlayTable, createRoomViaMenu, createTable, enterLobbyScreen, frames,
  joinRoomViaMenu, playMovingSticks, press, pressMany, readySeatInLobby, roomHasHumans,
  startFromReadyInLobby, waitFor,
} from './j8b-helpers.js';

const CHARS = ['tuggs', 'pipla', 'mox', 'dob'];
const CLOCKLOFT_ID = 'grandwicks-clockloft';
const CAMPAIGN_ORDER = ['fuse-gauntlet', 'demolition-rush', 'grandwicks-clockloft'];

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
 * Builds a directly startable campaign lobby for one stage.
 *
 * @param {number} crew number of human seats, 1-4
 * @param {number} stageIndex 0-based stage index
 * @param {string} [campaignId] campaign id
 * @returns {{devices: string[], lobby: object}} devices and lobby fixture
 */
function campaignStageLobby(crew, stageIndex, campaignId = CAMPAIGN_ORDER[0]) {
  const campaign = campaignRegistry.find((entry) => entry.id === campaignId);
  const stage = campaign.stages[stageIndex];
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
      mode: 'campaign',
      teamMode: 'coop',
      arenaId: stage.arenaId,
      campaignId,
      stage: stageIndex,
      botFill: false,
      roundsToWin: 3,
    }),
  };
}

/**
 * Builds a valid MatchResult for a fake match config.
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
 * Builds a fake Match factory whose matches end when armed by a test. Boss stages compute
 * their BossDef through the real campaign run hook so the fake state validates.
 *
 * @returns {{factory: {createMatch: Function}, control: object}} factory and controller
 */
function createFakeMatchFactory() {
  const control = { matches: [], configs: [] };
  function create(config) {
    let tick = 0;
    let phase = 'playing';
    let result = null;
    let armed = null;
    const campaign = campaignRegistry.find((entry) => entry.id === config.campaignId);
    const stageDef = campaign && Array.isArray(campaign.stages)
      ? campaign.stages[config.stage] ?? null
      : null;
    let bossDef = null;
    if (stageDef && stageDef.objective === 'boss') {
      const spec = createCampaignRun(config, { campaigns: campaignRegistry }).setupRound(1, {
        arena: getArena(config.arenaId),
        slots: config.slots,
        rules: config.rules,
        boss: null,
        objective: {
          kind: stageDef.objective,
          target: stageDef.target ?? 1,
          clockTicks: stageDef.clockTicks ?? 0,
        },
      });
      bossDef = spec.boss ?? null;
    }
    const record = {
      config,
      bossDef,
      disposed: 0,
      arm(spec) { armed = spec; },
    };
    const makeState = (currentTick, finalSpec = null) => {
      const stageRoundTicks = stageDef && stageDef.rules
        && Number.isFinite(stageDef.rules.roundTicks)
        ? stageDef.rules.roundTicks
        : config.rules && Number.isFinite(config.rules.roundTicks)
          ? config.rules.roundTicks
          : 7200;
      const ended = Boolean(finalSpec);
      const cleared = ended && finalSpec.cleared !== false;
      const roundTicksLeft = ended && finalSpec.lastTick
        ? 0
        : Math.max(0, stageRoundTicks - currentTick);
      const boss = bossDef ? {
        bossId: bossDef.id,
        pos: { x: 0, y: 0, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        facing: { x: 0, z: 1 },
        hp: cleared ? 0 : bossDef.maxHp,
        maxHp: bossDef.maxHp,
        stage: Math.min(3, Math.max(1, currentTick)),
        phase: cleared ? 'down' : 'sleep',
        phaseTicks: 0,
        attack: null,
        targetPos: null,
      } : null;
      return {
        tick: currentTick,
        roundTicksLeft,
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
        ring: { phase: 'idle', step: 0, radius: 12, nextRadius: 12, ticksLeft: 0 },
        boss,
      };
    };
    let state = makeState(0);
    const match = {
      update() {
        tick += 1;
        if (armed && !result && (!Number.isInteger(armed.atTick) || tick >= armed.atTick)) {
          result = resultFor(config, armed);
          phase = 'matchEnd';
        }
        state = makeState(tick, result ? armed : null);
        return [];
      },
      getState() { return state; },
      snapshot() {
        return {
          ...state,
          players: state.players.map((player) => ({ ...player })),
          boss: state.boss ? {
            ...state.boss,
            pos: { ...state.boss.pos },
            vel: { ...state.boss.vel },
            facing: { ...state.boss.facing },
            targetPos: state.boss.targetPos ? { ...state.boss.targetPos } : null,
          } : null,
        };
      },
      getView() {
        const objectiveKind = stageDef ? stageDef.objective : 'lastStanding';
        const target = objectiveKind === 'boss' && bossDef
          ? bossDef.maxHp
          : stageDef ? (stageDef.target ?? 1) : 1;
        return {
          mode: config.mode,
          teamMode: config.teamMode,
          phase: result ? 'matchEnd' : phase,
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
          objective: { kind: objectiveKind, progress: 0, target, ticksLeft: null },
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
 * Builds a battle app wired to the real UI with fake devices and optional profile storage.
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

/** In-memory profile storage that records every write to the profile key. */
function countingStorage(initial = {}) {
  const base = memoryStorage(initial);
  const writes = [];
  return {
    map: base.map,
    writes,
    getItem(key) { return base.getItem(key); },
    setItem(key, value) {
      writes.push({ key, value });
      base.setItem(key, value);
    },
    removeItem(key) { base.removeItem(key); },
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

/** Clicks seat 0's Start row in the lobby and asserts the HUD opened. */
function clickStart(app) {
  const card = app.root.querySelectorAll('.ui-lobby .ui-seat-card')[0];
  assert.ok(card, 'the lobby mounts seat cards');
  app.clickRow(card, 'Start');
  assert.equal(app.ui.getScreen(), 'hud');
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

/** Returns the stage row label prefix for a 0-based stage index. */
function stagePrefix(index, stage) {
  return `${index + 1}. ${stage.title}`;
}

/** Finds one stage row in the campaign path view. */
function stageRow(rootNode, stages, index) {
  const prefix = `${index + 1}.`;
  const row = rootNode.querySelectorAll('.ui-item').find(
    (item) => (item.querySelector('.ui-item__label')?.textContent ?? '').startsWith(prefix),
  );
  assert.ok(row, `missing stage row ${index + 1}`);
  return row;
}

/** Returns the readable unlock lines shown on the campaign clear view. */
function clearUnlockLines(app) {
  const rootNode = app.root.querySelector('.ui-campaign');
  return Array.from(rootNode.querySelectorAll('.ui-campaign__unlock'))
    .map((node) => node.textContent);
}

/** Collects every distinct reward key from the campaign registry, in stage order. */
function allRewardKeys() {
  const keys = [];
  for (const campaign of campaignRegistry) {
    for (const stage of campaign.stages) {
      for (const key of stage.rewards) {
        if (!keys.includes(key)) keys.push(key);
      }
    }
  }
  return keys;
}

/**
 * Clears the current campaign stage from the lobby and checks the save, stars, rewards
 * and exact clear-screen reward names.
 *
 * @param {object} app harness
 * @param {object} control fake match factory controller
 * @param {object} storage counting memory storage
 * @param {object} campaign CampaignDef
 * @param {number} stageIndex 0-based stage index
 * @returns {{config: object, data: object, profileBefore: object, profileAfter: object}} details
 */
function clearStageAtLobby(app, control, storage, campaign, stageIndex) {
  const stage = campaign.stages[stageIndex];
  assert.equal(app.ui.getScreen(), 'lobby');
  const profileBefore = app.getModel().profile;
  const beforeUnlocked = new Set(profileBefore.unlocked);
  const beforeMatches = profileBefore.totals.matches;
  const beforeWrites = storage.writes.length;
  clickStart(app);
  assert.equal(app.ui.getScreen(), 'hud');
  const config = control.configs.at(-1);
  const record = control.matches.at(-1);
  assert.equal(config.mode, 'campaign');
  assert.equal(config.campaignId, campaign.id);
  assert.equal(config.stage, stageIndex);
  assert.equal(config.roundsToWin, 1);
  assert.deepEqual(validate('MatchConfig', config), []);
  const data = finishMatch(app, record, {
    cleared: true,
    ticks: 1000 + stageIndex * 100,
    medals: ['swift', 'bonk'],
  });
  assert.equal(app.ui.getScreen(), 'campaign');
  assert.deepEqual(validate('MatchResult', data.result), []);
  assert.equal(data.result.cleared, true);
  assert.equal(data.stars, 2);

  // The stage result is applied and saved once, and more frames add nothing.
  assert.equal(storage.writes.length, beforeWrites + 1, 'one profile save for the stage');
  assert.equal(storage.writes.at(-1).key, PROFILE_STORAGE_KEY);
  const profileAfter = app.getModel().profile;
  assert.equal(profileAfter.totals.matches, beforeMatches + 1);
  assert.equal(typeof profileAfter.stars[stage.id], 'number');
  const saved = savedProfile(storage);
  assert.equal(saved.totals.matches, beforeMatches + 1);
  assert.equal(saved.stars[stage.id], data.stars);
  assert.equal(saved.bestTicks[stage.id], data.result.ticks);
  assert.equal(new Set(saved.unlocked).size, saved.unlocked.length, 'no duplicate unlocks');
  app.advance(4);
  assert.equal(storage.writes.length, beforeWrites + 1, 'extra frames do not save again');
  assert.equal(app.getModel().profile.totals.matches, beforeMatches + 1);

  // The clear screen names exactly the StageDef rewards that are new for this profile.
  const expectedNew = stage.rewards.filter((key) => !beforeUnlocked.has(key));
  assert.deepEqual(data.unlocked, expectedNew, `${stage.id} new reward keys`);
  assert.deepEqual(
    clearUnlockLines(app),
    expectedNew.map((key) => unlockLine(key)),
    `${stage.id} clear-screen reward lines`,
  );
  for (const key of stage.rewards) {
    assert.ok(profileAfter.unlocked.includes(key), `${stage.id} unlocked ${key}`);
  }
  return { config, data, profileBefore, profileAfter };
}

test('the whole way: crews 1 to 4 clear all twelve stages in campaign order through the real screens', () => {
  assert.deepEqual(campaignRegistry.map((campaign) => campaign.id), CAMPAIGN_ORDER);
  for (const crew of [1, 2, 3, 4]) {
    const storage = countingStorage();
    const control = createFakeMatchFactory();
    const { devices, lobby } = campaignLobby(crew);
    const app = createHarness({
      devices, lobby, factories: control.factory, profileStorage: storage,
    });
    openCampaignList(app);
    const initialList = app.root.querySelector('.ui-campaign');
    const lockedClock = itemByLabel(initialList, "Grandwick's Clockloft");
    assert.ok(lockedClock, `crew ${crew}: Clockloft row exists`);
    assert.equal(lockedClock.classList.contains('ui-item--disabled'), true);
    assert.ok(visibleText(lockedClock).includes('Locked'));

    for (const campaign of campaignRegistry) {
      assert.equal(app.ui.getScreen(), 'campaign', `crew ${crew}: campaign list for ${campaign.id}`);
      const listRoot = app.root.querySelector('.ui-campaign');
      const campaignRow = itemByLabel(listRoot, campaign.name);
      assert.ok(campaignRow, `crew ${crew}: campaign row ${campaign.name}`);
      const locked = campaign.requires.some(
        (key) => !app.getModel().profile.unlocked.includes(key),
      );
      assert.equal(
        campaignRow.classList.contains('ui-item--disabled'),
        locked,
        `crew ${crew}: ${campaign.id} lock state`,
      );
      app.clickRow(listRoot, campaign.name);
      if (locked) {
        assert.equal(app.ui.getScreen(), 'campaign');
        continue;
      }
      const pathRoot = app.root.querySelector('.ui-campaign');
      app.clickRowStartingWith(pathRoot, stagePrefix(0, campaign.stages[0]));
      assert.equal(app.ui.getScreen(), 'lobby');

      for (let stageIndex = 0; stageIndex < campaign.stages.length; stageIndex += 1) {
        const stage = campaign.stages[stageIndex];
        assert.equal(app.ui.getScreen(), 'lobby');
        assert.equal(app.battle.getLobby().campaignId, campaign.id);
        assert.equal(app.battle.getLobby().stage, stageIndex);
        assert.equal(app.battle.getLobby().arenaId, stage.arenaId);
        clearStageAtLobby(app, control, storage, campaign, stageIndex);
        const clearRoot = app.root.querySelector('.ui-campaign');
        if (stageIndex < campaign.stages.length - 1) {
          assert.ok(itemByLabel(clearRoot, 'Next stage'));
          assert.equal(itemByLabel(clearRoot, 'Campaign complete'), null);
          app.clickRow(clearRoot, 'Stage path');
          const pathAfter = app.root.querySelector('.ui-campaign');
          for (let index = 0; index < campaign.stages.length; index += 1) {
            const row = stageRow(pathAfter, campaign.stages, index);
            const expectedDisabled = index > stageIndex + 1;
            assert.equal(
              row.classList.contains('ui-item--disabled'),
              expectedDisabled,
              `crew ${crew} ${campaign.id} ${stage.id}: stage ${index + 1} lock state`,
            );
          }
          if (stageIndex + 2 < campaign.stages.length) {
            stageRow(pathAfter, campaign.stages, stageIndex + 2).click();
            assert.equal(
              app.ui.getScreen(),
              'campaign',
              `crew ${crew} ${stage.id}: a later stage stays locked`,
            );
          }
          if (campaign.id === CAMPAIGN_ORDER[0] && stageIndex === 2) {
            app.clickRow(pathAfter, 'Back');
            const beforeFuse4 = app.root.querySelector('.ui-campaign');
            const clock = itemByLabel(beforeFuse4, "Grandwick's Clockloft");
            assert.ok(clock);
            assert.equal(clock.classList.contains('ui-item--disabled'), true);
            assert.ok(visibleText(clock).includes('Locked'));
            clock.click();
            assert.equal(app.ui.getScreen(), 'campaign');
            app.clickRow(beforeFuse4, 'The Fuse Gauntlet');
            const fusePath = app.root.querySelector('.ui-campaign');
            app.clickRowStartingWith(fusePath, stagePrefix(3, campaign.stages[3]));
            assert.equal(app.ui.getScreen(), 'lobby');
            assert.equal(app.battle.getLobby().stage, 3);
          } else {
            const nextRow = stageRow(
              app.root.querySelector('.ui-campaign'), campaign.stages, stageIndex + 1,
            );
            nextRow.click();
            assert.equal(app.ui.getScreen(), 'lobby');
          }
        } else {
          assert.equal(itemByLabel(clearRoot, 'Next stage'), null);
          assert.ok(itemByLabel(clearRoot, 'Campaign complete'));
          app.clickRow(clearRoot, 'Campaign complete');
          assert.equal(app.ui.getScreen(), 'campaign');
        }
      }
      if (campaign.id === CAMPAIGN_ORDER[0]) {
        const listAfterFuse = app.root.querySelector('.ui-campaign');
        const openClock = itemByLabel(listAfterFuse, "Grandwick's Clockloft");
        assert.ok(openClock);
        assert.equal(openClock.classList.contains('ui-item--disabled'), false);
        assert.equal(visibleText(openClock).includes('Locked'), false);
        assert.ok(visibleText(openClock).includes('New'));
      }
    }

    const profile = app.getModel().profile;
    assert.equal(profile.totals.matches, 12, `crew ${crew}: one count per stage`);
    assert.equal(profile.totals.wins, 12);
    assert.equal(Object.keys(profile.stars).length, 12);
    for (const key of allRewardKeys()) {
      assert.ok(profile.unlocked.includes(key), `crew ${crew}: profile holds ${key}`);
    }
    assert.equal(new Set(profile.unlocked).size, profile.unlocked.length);
    assert.deepEqual(lockedKeys(campaignRegistry, profile), []);
    assert.deepEqual(savedProfile(storage), profile);
    app.battle.dispose();
  }
});

test('Grandwick\'s Clockloft opens by clearing demo-4 too, and fuse-4 later gives no duplicate reward', () => {
  const storage = countingStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);
  const app = createHarness({
    devices, lobby, factories: control.factory, profileStorage: storage,
  });
  openCampaignList(app);
  let listRoot = app.root.querySelector('.ui-campaign');
  app.clickRow(listRoot, 'Demolition Rush');
  let pathRoot = app.root.querySelector('.ui-campaign');
  const demo = campaignRegistry.find((entry) => entry.id === 'demolition-rush');
  app.clickRowStartingWith(pathRoot, stagePrefix(0, demo.stages[0]));
  assert.equal(app.ui.getScreen(), 'lobby');

  for (let stageIndex = 0; stageIndex < demo.stages.length; stageIndex += 1) {
    const stage = demo.stages[stageIndex];
    const result = clearStageAtLobby(app, control, storage, demo, stageIndex);
    const clearRoot = app.root.querySelector('.ui-campaign');
    if (stageIndex < 3) {
      if (stageIndex === 2) {
        app.clickRow(clearRoot, 'Stage path');
        const pathAfter = app.root.querySelector('.ui-campaign');
        assert.equal(
          stageRow(pathAfter, demo.stages, 3).classList.contains('ui-item--disabled'),
          false,
        );
        app.clickRow(pathAfter, 'Back');
        listRoot = app.root.querySelector('.ui-campaign');
        const clock = itemByLabel(listRoot, "Grandwick's Clockloft");
        assert.equal(clock.classList.contains('ui-item--disabled'), true);
        assert.ok(visibleText(clock).includes('Locked'));
        clock.click();
        assert.equal(app.ui.getScreen(), 'campaign');
        app.clickRow(listRoot, 'Demolition Rush');
        pathRoot = app.root.querySelector('.ui-campaign');
        app.clickRowStartingWith(pathRoot, stagePrefix(3, demo.stages[3]));
        assert.equal(app.ui.getScreen(), 'lobby');
      } else {
        app.clickRow(clearRoot, 'Next stage');
        assert.equal(app.ui.getScreen(), 'lobby');
      }
      continue;
    }
    // demo-4 is the first of the two campaign rewards and opens Clockloft.
    assert.deepEqual(result.data.unlocked, ['palette:wickwell', 'campaign:grandwicks-clockloft']);
    assert.deepEqual(
      clearUnlockLines(app),
      [unlockLine('palette:wickwell'), unlockLine('campaign:grandwicks-clockloft')],
    );
    assert.ok(visibleText(clearRoot).includes('New campaign: Grandwicks Clockloft'));
    app.clickRow(clearRoot, 'Campaign complete');
    assert.equal(app.ui.getScreen(), 'campaign');
    listRoot = app.root.querySelector('.ui-campaign');
    const openClock = itemByLabel(listRoot, "Grandwick's Clockloft");
    assert.equal(openClock.classList.contains('ui-item--disabled'), false);
    assert.equal(visibleText(openClock).includes('Locked'), false);
  }

  // Now clear the Fuse Gauntlet: fuse-4 is the second giver of the campaign reward.
  app.clickRow(app.root.querySelector('.ui-campaign'), 'The Fuse Gauntlet');
  const fuse = campaignRegistry.find((entry) => entry.id === 'fuse-gauntlet');
  app.clickRowStartingWith(
    app.root.querySelector('.ui-campaign'), stagePrefix(0, fuse.stages[0]),
  );
  assert.equal(app.ui.getScreen(), 'lobby');
  for (let stageIndex = 0; stageIndex < fuse.stages.length; stageIndex += 1) {
    const result = clearStageAtLobby(app, control, storage, fuse, stageIndex);
    const clearRoot = app.root.querySelector('.ui-campaign');
    if (stageIndex < 3) {
      app.clickRow(clearRoot, 'Next stage');
      assert.equal(app.ui.getScreen(), 'lobby');
      continue;
    }
    assert.deepEqual(result.data.unlocked, ['char:gildy']);
    assert.deepEqual(clearUnlockLines(app), [unlockLine('char:gildy')]);
    assert.equal(visibleText(clearRoot).includes('Grandwicks Clockloft'), false);
  }
  const profile = app.getModel().profile;
  assert.equal(profile.unlocked.filter((key) => key === 'campaign:grandwicks-clockloft').length, 1);
  assert.equal(
    savedProfile(storage).unlocked.filter((key) => key === 'campaign:grandwicks-clockloft').length,
    1,
  );
  app.battle.dispose();
});

/** Builds a ready one-human Battle lobby fixture for lobby and setup checks. */
function battleFixtureLobby(lobbyOver = {}, rulesOver = {}) {
  return makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0,
      assist: 'off', ready: true,
    },
  }, {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    botFill: true,
    roundsToWin: 3,
    ...lobbyOver,
    rules: createMatchRules({ startHearts: 3, ...rulesOver }),
  });
}

/** Builds storage holding a valid profile with exactly the given reward keys unlocked. */
function storageUnlocked(keys) {
  return memoryStorage({
    [PROFILE_STORAGE_KEY]: JSON.stringify(createProfile({ unlocked: [...keys] })),
  });
}

/** Navigates title -> mode select -> Battle lobby with menu intents. */
function openBattleLobby(app, deviceId = 'pad:0') {
  assert.equal(app.ui.getScreen(), 'title');
  app.press(deviceId, 'confirm');
  assert.equal(app.ui.getScreen(), 'modeSelect');
  app.press(deviceId, 'confirm');
  assert.equal(app.ui.getScreen(), 'lobby');
}

/** Presses down a number of rows and then confirm on the focused row. */
function pressDownAndConfirm(app, downs, deviceId = 'pad:0') {
  for (let step = 0; step < downs; step += 1) app.press(deviceId, 'down');
  return app.press(deviceId, 'confirm');
}

/** Cycles a seat's characters with right menu intents and returns the seen CharIds. */
function characterCycle(app, deviceId = 'pad:0', seat = 0) {
  const start = app.battle.getLobby().seats[seat].charId;
  const seen = [start];
  for (let step = 0; step < 24; step += 1) {
    app.press(deviceId, 'right');
    const next = app.battle.getLobby().seats[seat].charId;
    if (next === start) break;
    seen.push(next);
  }
  return seen;
}

/** Returns the current Colour row value label on one seat card. */
function colourRowValue(app, seat = 0) {
  const card = app.root.querySelectorAll('.ui-lobby .ui-seat-card')[seat];
  assert.ok(card, `seat card ${seat}`);
  const row = card.querySelectorAll('.ui-item').find(
    (item) => (item.querySelector('.ui-item__label')?.textContent ?? '') === 'Colour',
  );
  assert.ok(row, `seat ${seat} colour row`);
  return row.querySelector('.ui-item__value')?.textContent ?? '';
}

/** Cycles one seat's colours with right menu intents and returns palettes and labels. */
function colourCycle(app, deviceId = 'pad:0', seat = 0) {
  const start = app.battle.getLobby().seats[seat].palette;
  const seen = [{ palette: start, label: colourRowValue(app, seat) }];
  for (let step = 0; step < 12; step += 1) {
    app.press(deviceId, 'right');
    const next = app.battle.getLobby().seats[seat].palette;
    if (next === start) break;
    seen.push({ palette: next, label: colourRowValue(app, seat) });
  }
  return seen;
}

/** Opens the Setup screen from the lobby with menu intents and focuses one setup row. */
function openSetupRow(app, rowIndex, deviceId = 'pad:0') {
  pressDownAndConfirm(app, 4, deviceId);
  assert.equal(app.ui.getScreen(), 'setup');
  for (let step = 0; step < rowIndex; step += 1) app.press(deviceId, 'down');
}

/** Reads one setup choice row's current value from the real lobby state. */
function setupValue(app, kind) {
  const lobby = app.battle.getLobby();
  return kind === 'arena' ? lobby.arenaId : lobby.rules.preset;
}

/**
 * Cycles a setup arena/preset row with right menu intents and returns the offered values.
 *
 * @param {object} app harness
 * @param {'arena'|'preset'} kind row kind
 * @returns {string[]} offered value cycle
 */
function setupChoiceCycle(app, kind) {
  const rowIndex = kind === 'arena' ? 1 : 5;
  openSetupRow(app, rowIndex);
  const start = setupValue(app, kind);
  const seen = [start];
  const limit = kind === 'arena' ? listArenas().length + 2 : ENUMS.BattlePreset.length + 2;
  for (let step = 0; step < limit; step += 1) {
    app.press('pad:0', 'right');
    const next = setupValue(app, kind);
    if (next === start) break;
    seen.push(next);
  }
  return seen;
}

/** Selects one value on the focused setup row and returns to the lobby. */
function selectSetupValue(app, kind, target) {
  for (let step = 0; step < 12 && setupValue(app, kind) !== target; step += 1) {
    app.press('pad:0', 'right');
  }
  assert.equal(setupValue(app, kind), target, `setup selected ${target}`);
  app.press('pad:0', 'back');
  assert.equal(app.ui.getScreen(), 'lobby');
}

/** Starts the lobby match through seat 0's menu rows. */
function startViaSeatMenu(app, downs, deviceId = 'pad:0') {
  const frame = pressDownAndConfirm(app, downs, deviceId);
  assert.equal(app.ui.getScreen(), 'hud');
  return frame;
}

/** Asserts every event in one frame passes the frozen event validator. */
function assertFrameEventsValid(frame, label) {
  if (!frame || !Array.isArray(frame.events)) return;
  for (const event of frame.events) {
    assert.deepEqual(validateEvent(event), [], `${label}: invalid event ${JSON.stringify(event)}`);
  }
}

/** Returns geometry vertex positions or colours as plain arrays. */
function geometryValues(geometry, attribute) {
  return Array.from(geometry.getAttribute(attribute).array);
}

/**
 * Checks one reward key before and after it is earned through the real screens.
 *
 * @param {string} key reward key from a StageDef
 */
function checkRewardKey(key) {
  const colon = key.indexOf(':');
  const kind = colon < 0 ? '' : key.slice(0, colon);
  if (kind === 'char') {
    const charId = Object.keys(CHARACTER_REGISTRY).find(
      (id) => CHARACTER_REGISTRY[id].unlock === key,
    );
    assert.ok(charId, `${key}: names a character with this unlock`);
    const before = createHarness({
      devices: ['pad:0'],
      lobby: battleFixtureLobby(),
      factories: createFakeMatchFactory().factory,
      profileStorage: memoryStorage(),
    });
    openBattleLobby(before);
    assert.equal(availableCharacters(before.getModel()).includes(charId), false);
    assert.equal(characterCycle(before).includes(charId), false, `${key}: skipped before earning`);
    before.battle.dispose();

    const control = createFakeMatchFactory();
    const after = createHarness({
      devices: ['pad:0'],
      lobby: battleFixtureLobby(),
      factories: control.factory,
      profileStorage: storageUnlocked([key]),
    });
    openBattleLobby(after);
    assert.equal(availableCharacters(after.getModel()).includes(charId), true);
    assert.equal(characterCycle(after).includes(charId), true, `${key}: offered after earning`);
    for (let step = 0; step < 12 && after.battle.getLobby().seats[0].charId !== charId; step += 1) {
      after.press('pad:0', 'right');
    }
    assert.equal(after.battle.getLobby().seats[0].charId, charId);
    startViaSeatMenu(after, 5);
    assert.equal(control.configs.at(-1).slots[0].charId, charId);
    after.battle.dispose();
    return;
  }
  if (kind === 'arena' || kind === 'preset') {
    const before = createHarness({
      devices: ['pad:0'],
      lobby: battleFixtureLobby(),
      profileStorage: memoryStorage(),
    });
    openBattleLobby(before);
    assert.equal(before.getModel().locked.includes(key), true);
    assert.equal(setupChoiceCycle(before, kind).includes(key.slice(colon + 1)), false);
    before.battle.dispose();

    const after = createHarness({
      devices: ['pad:0'],
      lobby: battleFixtureLobby(),
      profileStorage: storageUnlocked([key]),
    });
    openBattleLobby(after);
    assert.equal(after.getModel().locked.includes(key), false);
    const target = key.slice(colon + 1);
    assert.equal(setupChoiceCycle(after, kind).includes(target), true);
    selectSetupValue(after, kind, target);
    const startFrame = startViaSeatMenu(after, 5);
    const config = after.battle.getConfig();
    if (kind === 'arena') assert.equal(config.arenaId, target);
    else assert.equal(config.rules.preset, target);
    const match = after.battle.getMatch();
    assert.ok(match, `${key}: real match started`);
    assertFrameEventsValid(startFrame, key);
    for (let step = 0; step < 300 && after.battle.getReplay().ticks < 300; step += 1) {
      const frame = after.advance(1, TICK_MS)[0];
      assertFrameEventsValid(frame, key);
    }
    assert.equal(after.battle.getReplay().ticks, 300, `${key}: real match ran 300 ticks`);
    after.battle.dispose();
    return;
  }
  if (kind === 'palette') {
    const optionIndex = PALETTE_OPTIONS.findIndex((option) => option.unlock === key);
    assert.ok(optionIndex >= 0, `${key}: in the lobby colour list`);
    const targetLabel = PALETTE_OPTIONS[optionIndex].label;
    const before = createHarness({
      devices: ['pad:0'],
      lobby: battleFixtureLobby(),
      factories: createFakeMatchFactory().factory,
      profileStorage: memoryStorage(),
    });
    openBattleLobby(before);
    assert.deepEqual(availablePalettes(before.getModel()), [0, 1]);
    before.press('pad:0', 'down');
    const beforeSeen = colourCycle(before);
    assert.equal(beforeSeen.some((entry) => entry.palette === optionIndex), false);
    assert.equal(beforeSeen.some((entry) => entry.label === targetLabel), false);
    before.battle.dispose();

    const control = createFakeMatchFactory();
    const after = createHarness({
      devices: ['pad:0'],
      lobby: battleFixtureLobby(),
      factories: control.factory,
      profileStorage: storageUnlocked([key]),
    });
    openBattleLobby(after);
    assert.equal(availablePalettes(after.getModel()).includes(optionIndex), true);
    after.press('pad:0', 'down');
    const afterSeen = colourCycle(after);
    assert.equal(afterSeen.some((entry) => entry.palette === optionIndex), true);
    assert.equal(afterSeen.some((entry) => entry.label === targetLabel), true);
    for (let step = 0; step < 12
      && after.battle.getLobby().seats[0].palette !== optionIndex; step += 1) {
      after.press('pad:0', 'right');
    }
    assert.equal(after.battle.getLobby().seats[0].palette, optionIndex);
    assert.equal(colourRowValue(after), targetLabel);
    startViaSeatMenu(after, 4);
    const config = control.configs.at(-1);
    assert.equal(config.slots[0].palette, optionIndex);
    const arena = getArena(config.arenaId);
    const state = createInitialState({
      seed: config.seed,
      arena,
      slots: config.slots,
      rules: config.rules,
      boss: null,
    });
    const context = makeViewContext();
    context.shadows.loadArena(arena);
    const view = createActorsView(context.ctx);
    view.load(arena, THEMES[arena.id]);
    view.update({ prev: null, curr: state, alpha: 1, zoom: 0.5 });
    const group = view.root.children.find((node) => node.name === 'actor:0');
    assert.ok(group, `${key}: actor 0 is in the renderer view`);
    const torsos = [];
    group.traverse((node) => {
      if (node.isMesh && node.name === 'mesh_torso') torsos.push(node);
    });
    const torso = torsos[0];
    assert.ok(torso, `${key}: actor 0 has a torso mesh`);
    const charId = config.slots[0].charId;
    const targetModel = buildModel(CHARACTERS[charId].spec(optionIndex));
    const zeroModel = buildModel(CHARACTERS[charId].spec(0));
    const targetTorso = targetModel.meshes.find((mesh) => mesh.name === 'mesh_torso');
    const zeroTorso = zeroModel.meshes.find((mesh) => mesh.name === 'mesh_torso');
    assert.deepEqual(
      geometryValues(torso.geometry, 'color'),
      geometryValues(targetTorso.geometry, 'color'),
      `${key}: renderer shows the palette model`,
    );
    assert.notDeepEqual(
      geometryValues(torso.geometry, 'color'),
      geometryValues(zeroTorso.geometry, 'color'),
      `${key}: palette model differs from palette 0`,
    );
    targetModel.dispose();
    zeroModel.dispose();
    view.dispose();
    context.dispose();
    after.battle.dispose();
    return;
  }
  if (kind === 'campaign') {
    const campaign = campaignRegistry.find((entry) => `campaign:${entry.id}` === key);
    assert.ok(campaign, `${key}: names a campaign`);
    const before = createHarness({
      devices: ['pad:0'],
      lobby: campaignLobby(1).lobby,
      factories: createFakeMatchFactory().factory,
      profileStorage: memoryStorage(),
    });
    openCampaignList(before);
    const beforeRoot = before.root.querySelector('.ui-campaign');
    const beforeRow = itemByLabel(beforeRoot, campaign.name);
    assert.ok(beforeRow, `${key}: campaign row exists`);
    assert.equal(beforeRow.classList.contains('ui-item--disabled'), true);
    assert.ok(visibleText(beforeRow).includes('Locked'));
    before.clickRow(beforeRoot, campaign.name);
    assert.equal(before.ui.getScreen(), 'campaign');
    assert.equal(itemByLabel(before.root.querySelector('.ui-campaign'), campaign.name)
      .classList.contains('ui-item--disabled'), true);
    before.battle.dispose();

    const control = createFakeMatchFactory();
    const after = createHarness({
      devices: ['pad:0'],
      lobby: campaignLobby(1).lobby,
      factories: control.factory,
      profileStorage: storageUnlocked([key]),
    });
    openCampaignList(after);
    const afterRoot = after.root.querySelector('.ui-campaign');
    const afterRow = itemByLabel(afterRoot, campaign.name);
    assert.ok(afterRow);
    assert.equal(afterRow.classList.contains('ui-item--disabled'), false);
    after.clickRow(afterRoot, campaign.name);
    assert.equal(after.ui.getScreen(), 'campaign');
    after.clickRowStartingWith(
      after.root.querySelector('.ui-campaign'), stagePrefix(0, campaign.stages[0]),
    );
    assert.equal(after.ui.getScreen(), 'lobby');
    assert.equal(after.battle.getLobby().campaignId, campaign.id);
    assert.equal(after.battle.getLobby().stage, 0);
    assert.equal(after.battle.getLobby().arenaId, campaign.stages[0].arenaId);
    startViaSeatMenu(after, 5);
    const config = control.configs.at(-1);
    assert.equal(config.mode, 'campaign');
    assert.equal(config.campaignId, campaign.id);
    assert.equal(config.stage, 0);
    after.battle.dispose();
    return;
  }
  assert.fail(`unknown reward kind for key ${key}`);
}

/** Returns every reward key that can be reached from a new profile. */
function reachableRewardKeys() {
  const earned = new Set();
  const rewards = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const campaign of campaignRegistry) {
      const requires = Array.isArray(campaign.requires) ? campaign.requires : [];
      if (!requires.every((key) => earned.has(key))) continue;
      for (const stage of campaign.stages) {
        for (const key of stage.rewards) {
          rewards.add(key);
          if (!earned.has(key)) {
            earned.add(key);
            changed = true;
          }
        }
      }
    }
  }
  return rewards;
}

test('every reward leads to a real screen, setup, renderer or campaign, and every condition is earnable', () => {
  const keys = allRewardKeys();
  assert.ok(keys.length > 0);
  for (const key of keys) checkRewardKey(key);

  // The reverse direction: every unlocked content condition is a reachable stage reward.
  const reachable = reachableRewardKeys();
  const conditions = [
    ...Object.values(CHARACTER_REGISTRY)
      .map((def) => def.unlock)
      .filter((key) => typeof key === 'string' && key !== ''),
    ...campaignRegistry.flatMap((campaign) => campaign.requires),
    ...lockedKeys(campaignRegistry, createProfile(), []),
    ...PALETTE_OPTIONS.map((option) => option.unlock)
      .filter((key) => typeof key === 'string' && key !== ''),
  ];
  for (const key of conditions) {
    assert.ok(reachable.has(key), `unlock condition ${key} is a reward of a reachable stage`);
  }

  const allStorage = storageUnlocked(keys);
  const first = createHarness({
    devices: ['pad:0'],
    lobby: battleFixtureLobby(),
    factories: createFakeMatchFactory().factory,
    profileStorage: allStorage,
  });
  assert.deepEqual(lockedKeys(campaignRegistry, first.getModel().profile), []);
  assert.deepEqual(first.getModel().locked, []);
  first.battle.dispose();

  const second = createHarness({
    devices: ['pad:0'],
    lobby: battleFixtureLobby(),
    factories: createFakeMatchFactory().factory,
    profileStorage: allStorage,
  });
  assert.deepEqual(lockedKeys(campaignRegistry, second.getModel().profile), []);
  assert.deepEqual(second.getModel().locked, []);
  assert.deepEqual(availableCharacters(second.getModel()), ENUMS.CharId);
  assert.deepEqual(availablePalettes(second.getModel()), [0, 1, 2, 3, 4]);
  openBattleLobby(second);
  assert.deepEqual(setupChoiceCycle(second, 'arena'), listArenas());
  second.press('pad:0', 'back');
  assert.equal(second.ui.getScreen(), 'lobby');
  assert.deepEqual(setupChoiceCycle(second, 'preset'), ENUMS.BattlePreset);
  second.press('pad:0', 'back');
  assert.equal(second.ui.getScreen(), 'lobby');
  second.battle.dispose();
});

/**
 * Presses an intent on the host until a host model predicate holds, then waits for both
 * apps to satisfy it. The short frame run after each press lets the relay catch up.
 *
 * @param {object} table relay table
 * @param {object} app host app
 * @param {object[]} apps both apps
 * @param {string} intent menu intent
 * @param {() => boolean} predicate host-side condition
 * @param {string} deviceId host device
 * @param {number} [limit] maximum presses
 * @returns {Promise<void>}
 */
async function pressUntil(table, app, apps, intent, predicate, deviceId = 'pad:0', limit = 12) {
  for (let index = 0; index < limit && !predicate(); index += 1) {
    await press(table, app, apps, intent, deviceId);
    await frames(table, apps, 4);
  }
  assert.ok(predicate(), `could not reach condition with ${intent}`);
  await waitFor(table, apps, predicate, { label: `synced after ${intent}` });
}

test('online with what you won: host picks Clockloft, chaos 3, Gildy and the Clockloft colours', async () => {
  const table = createTable({ seed: 301 });
  const hostStorage = storageUnlocked(allRewardKeys());
  const guestProfile = createProfile();
  const guestText = JSON.stringify(guestProfile);
  const guestStorage = memoryStorage({ [PROFILE_STORAGE_KEY]: guestText });
  const host = addPlayApp(table, { devices: ['pad:0'], profileStorage: hostStorage });
  const guest = addPlayApp(table, { devices: ['pad:1'], profileStorage: guestStorage });
  const apps = [host, guest];

  const roomCode = await createRoomViaMenu(table, host, apps, 'pad:0');
  await joinRoomViaMenu(table, guest, apps, 'pad:1', roomCode);
  await waitFor(table, apps, () => roomHasHumans(apps, 2), { label: 'both seats joined' });
  await enterLobbyScreen(table, host, apps, 'pad:0');
  await enterLobbyScreen(table, guest, apps, 'pad:1');
  const hostSeat = host.model.lobby.seats.findIndex(
    (seat) => seat.kind === 'human' && seat.deviceId === 'pad:0',
  );
  assert.ok(hostSeat >= 0, 'the host owns a seat');

  // Host Setup: arena Clockloft, chaos 3, bot fill off.
  await pressMany(table, host, apps, 'down', 4, 'pad:0');
  await press(table, host, apps, 'confirm', 'pad:0');
  assert.equal(host.ui.getScreen(), 'setup');
  await press(table, host, apps, 'down', 'pad:0'); // Arena row.
  await pressUntil(
    table, host, apps, 'right', () => host.model.lobby.arenaId === 'clockloft', 'pad:0',
  );
  await pressMany(table, host, apps, 'down', 5, 'pad:0'); // Chaos row.
  await pressUntil(
    table, host, apps, 'right', () => host.model.lobby.rules.chaos === 3, 'pad:0',
  );
  await pressMany(table, host, apps, 'up', 3, 'pad:0'); // Bot fill row.
  await pressUntil(
    table, host, apps, 'left', () => host.model.lobby.botFill === false, 'pad:0',
  );
  await press(table, host, apps, 'back', 'pad:0');
  assert.equal(host.ui.getScreen(), 'lobby');
  await waitFor(table, apps, () => apps.every((app) => {
    const lobby = app.model.lobby;
    return Boolean(
      lobby && lobby.arenaId === 'clockloft' && lobby.rules && lobby.rules.chaos === 3
      && lobby.botFill === false,
    );
  }), { label: 'shared setup synced' });

  // Host card: Gildy first, then Colour 5 (Clockloft colours).
  await pressUntil(
    table,
    host,
    apps,
    'right',
    () => host.model.lobby.seats[hostSeat].charId === 'gildy',
    'pad:0',
    12,
  );
  await press(table, host, apps, 'down', 'pad:0'); // Colour row.
  await pressUntil(
    table,
    host,
    apps,
    'right',
    () => host.model.lobby.seats[hostSeat].palette === 4,
    'pad:0',
    8,
  );
  await waitFor(table, apps, () => apps.every((app) => {
    const lobby = app.model.lobby;
    const seat = lobby && Array.isArray(lobby.seats) ? lobby.seats[hostSeat] : null;
    return Boolean(seat && seat.kind === 'human' && seat.charId === 'gildy' && seat.palette === 4);
  }), { label: 'host character and colour synced' });

  // Ready both seats, then start from the host.
  await press(table, host, apps, 'up', 'pad:0'); // Back to Character focus.
  await readySeatInLobby(table, host, apps, 'pad:0');
  await readySeatInLobby(table, guest, apps, 'pad:1');
  await waitFor(table, apps, () => (
    host.model.startConfig !== null && host.model.startConfig !== undefined
    && apps.every((app) => {
      const lobby = app.model.lobby;
      return Boolean(lobby && lobby.seats.every(
        (seat) => seat.kind !== 'human' || seat.ready === true,
      ));
    })
  ), { label: 'both online seats ready' });
  const hostLobby = host.model.lobby;
  const guestLobby = guest.model.lobby;
  for (let seat = 0; seat < 4; seat += 1) {
    assert.equal(hostLobby.seats[seat].charId, guestLobby.seats[seat].charId);
    assert.equal(hostLobby.seats[seat].palette, guestLobby.seats[seat].palette);
  }
  await startFromReadyInLobby(table, host, apps, 'pad:0');
  await waitFor(table, apps, () => apps.every((app) => (
    app.play.isOnline() && app.play.getMatch() !== null && app.ui.getScreen() === 'hud'
  )), { label: 'online match start' });

  const hostMatch = host.play.getMatch();
  const guestMatch = guest.play.getMatch();
  const hostConfig = hostMatch.getConfig();
  const guestConfig = guestMatch.getConfig();
  assert.equal(hostConfig.arenaId, 'clockloft');
  assert.equal(hostConfig.rules.chaos, 3);
  assert.equal(hostConfig.slots[hostSeat].charId, 'gildy');
  assert.equal(hostConfig.slots[hostSeat].palette, 4);
  for (let seat = 0; seat < hostConfig.slots.length; seat += 1) {
    assert.equal(hostConfig.slots[seat].charId, guestConfig.slots[seat].charId);
    assert.equal(hostConfig.slots[seat].palette, guestConfig.slots[seat].palette);
  }

  await playMovingSticks(table, host, guest, 'pad:0', 'pad:1', 900);
  const hostLog = host.matchLogs.at(-1);
  const guestLog = guest.matchLogs.at(-1);
  assert.ok(hostLog.length >= 900, 'host played 900 updates');
  assert.ok(guestLog.length >= 900, 'guest played 900 updates');
  for (let tick = 0; tick < 900; tick += 1) {
    assert.equal(hostLog[tick], guestLog[tick], `hash differs at update ${tick}`);
  }
  const hostState = hostMatch.getState();
  const guestState = guestMatch.getState();
  for (let seat = 0; seat < hostState.players.length; seat += 1) {
    assert.equal(hostState.players[seat].charId, guestState.players[seat].charId);
    assert.equal(hostState.players[seat].palette, guestState.players[seat].palette);
  }
  assert.equal(guestStorage.getItem(PROFILE_STORAGE_KEY), guestText, 'guest profile text unchanged');
  assert.deepEqual(guestStorage.getItem(PROFILE_STORAGE_KEY) === null
    ? [] : JSON.parse(guestStorage.getItem(PROFILE_STORAGE_KEY)).unlocked, []);
  assert.deepEqual(guest.model.profile ? guest.model.profile.unlocked : [], []);
  await closePlayTable(table, apps);
});

/** Replaces the harness input sample with two Normal bots on the human seats. */
function installNormalBots(app, crew, seed) {
  let matchForBots = null;
  let bots = null;
  const originalSample = app.input.sample.bind(app.input);
  app.input.sample = () => {
    const frames = originalSample();
    const current = app.battle.getMatch();
    if (!current) return frames;
    if (matchForBots !== current) {
      matchForBots = current;
      const arena = current.getArena();
      bots = Array.from({ length: crew }, (_, seat) => createBot({
        playerId: seat,
        difficulty: 'normal',
        seed: (seed + Math.imul(seat + 1, 0x9e3779b1)) >>> 0,
        arena,
      }));
    }
    const state = current.getState();
    for (let seat = 0; seat < crew; seat += 1) frames[seat] = bots[seat].think(state);
    return frames;
  };
}

test('real stages: first stage of each campaign with two Normal bots, valid events and equal seeded hashes', () => {
  const FIXED_SEED = 0x51a7c0de;
  const BOT_SEED = 0x5eed1234;
  const MAX_TICKS = 1800;

  function runStage(campaignId) {
    const { devices, lobby } = campaignStageLobby(2, 0, campaignId);
    const app = createHarness({
      devices,
      lobby,
      profileStorage: memoryStorage(),
      seedSource: () => FIXED_SEED,
    });
    installNormalBots(app, 2, BOT_SEED);
    app.ui.showScreen('lobby');
    clickStart(app);
    const config = app.battle.getConfig();
    assert.ok(config);
    assert.equal(config.mode, 'campaign');
    assert.equal(config.campaignId, campaignId);
    assert.equal(config.stage, 0);
    assert.deepEqual(validate('MatchConfig', config), []);
    let ran = 0;
    for (let step = 0; step < MAX_TICKS; step += 1) {
      const frame = app.advance(1, TICK_MS)[0];
      ran = step + 1;
      assertFrameEventsValid(frame, `${campaignId} tick ${ran}`);
      const match = app.battle.getMatch();
      if (!match || match.getResult()) break;
    }
    const match = app.battle.getMatch();
    assert.ok(match, `${campaignId}: real match exists`);
    assert.deepEqual(validate('SimState', match.snapshot()), []);
    const replay = app.battle.getReplay();
    const ticks = replay ? replay.ticks : ran;
    const hash = hashState(match.getState());
    app.battle.dispose();
    return { hash, ticks };
  }

  for (const campaign of campaignRegistry) {
    const first = runStage(campaign.id);
    const second = runStage(campaign.id);
    assert.ok(first.ticks > 0 && first.ticks <= 1800, `${campaign.id}: up to 1,800 ticks`);
    assert.equal(first.ticks, second.ticks, `${campaign.id}: same seed runs the same ticks`);
    assert.equal(first.hash, second.hash, `${campaign.id}: same seed gives equal hashes`);
  }
});
