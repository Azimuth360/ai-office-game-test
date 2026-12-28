// J7 Fuse Gauntlet integration tests: the open boss stages, the full Fuse Gauntlet path
// through the real UI and clear screens, the fuse-4 rewards, Grandwick's Clockloft,
// last-tick wins, lost boss stages, boss music, and one real fuse-4 with a replay.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBattle } from '../../src/app/battle.js';
import { playReplay } from '../../src/app/replay.js';
import { bosses } from '../../src/campaigns/bosses.js';
import { campaignRegistry } from '../../src/campaigns/index.js';
import { validateEvent } from '../../src/contracts/events.js';
import { hashState, validate } from '../../src/contracts/types.js';
import { createSim } from '../../src/sim/index.js';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena } from '../../src/arenas/index.js';
import { createMatch } from '../../src/modes/index.js';
import { createCampaignRun } from '../../src/modes/campaign-run.js';
import { PROFILE_STORAGE_KEY } from '../../src/modes/profile.js';
import { createUI } from '../../src/ui/index.js';
import { createFakeDom } from '../ui/helpers/fake-dom.js';
import {
  itemByLabel, makeLobby, memoryStorage, visibleText,
} from '../ui/helpers/fixtures.js';
import { TICK_MS, createFakeInput, createFakeRenderer, realFactories } from './j2-helpers.js';

const FIVE_TICKS_MS = 5 * TICK_MS;
const CHARS = ['tuggs', 'pipla', 'mox', 'dob'];
const CAMPAIGN_ID = 'fuse-gauntlet';
const CLOCKLOFT_ID = 'grandwicks-clockloft';
const STAGE_IDS = ['fuse-1', 'fuse-2', 'fuse-3', 'fuse-4'];
const BOSS_HP = {
  1: { maxHp: 12, stageHp: [12, 8, 4] },
  2: { maxHp: 15, stageHp: [15, 10, 5] },
  4: { maxHp: 23, stageHp: [23, 16, 8] },
};
const REPLAY_DEPS = { createSim, createBot, createBossBrain, getArena, createMatch };

/** @returns {object} a complete PlayerStats object */
function defaultStats() {
  return {
    bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
  };
}

/**
 * Builds the carried fuse-4 loadout expected from the fuse-3 clear.
 *
 * @param {number} seat crew seat index
 * @returns {object} expected PlayerStats loadout
 */
function emberStats(seat) {
  return {
    bombs: seat + 2, fire: seat + 1, speed: 1, kick: true,
    remote: false, megaCore: false, mini: seat + 3,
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
function campaignStageLobby(crew, stageIndex, campaignId = CAMPAIGN_ID) {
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
 * Builds a ready Battle lobby with two human seats on team 0 and team 1.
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
 * Builds a fake Match factory whose matches end when armed by a test. Campaign boss
 * stages also compute their BossDef through the real campaign run hook.
 *
 * @returns {{create: Function, control: object}} factory and controller
 */
function createFakeMatchFactory() {
  const control = { matches: [], configs: [], phaseForTick: null };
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
        const phaseNow = result
          ? 'matchEnd'
          : typeof control.phaseForTick === 'function'
            ? control.phaseForTick(tick)
            : phase;
        return {
          mode: config.mode,
          teamMode: config.teamMode,
          phase: phaseNow,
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

/** Asserts no visible screen, row or model carries a coming-soon label. */
function assertNoComingSoon(app, label) {
  assert.deepEqual(app.getModel().comingSoon, [], `${label}: model comingSoon is empty`);
  const text = visibleText(app.root);
  assert.equal(/Coming soon/i.test(text), false, `${label}: visible text says Coming soon: ${text}`);
  for (const item of app.root.querySelectorAll('.ui-item')) {
    const itemText = visibleText(item);
    assert.equal(
      /Coming soon/i.test(itemText),
      false,
      `${label}: row says Coming soon: ${itemText}`,
    );
  }
}

/** Asserts the fake fuse-4 BossDef is Overwick scaled for the crew. */
function assertOverwickScaled(bossDef, crew) {
  assert.ok(bossDef, 'the fuse-4 match gets a BossDef');
  assert.equal(bossDef.id, 'overwick');
  assert.equal(bossDef.name, bosses.overwick.name);
  assert.equal(bossDef.maxHp, BOSS_HP[crew].maxHp);
  assert.deepEqual(bossDef.stageHp, BOSS_HP[crew].stageHp);
  assert.equal(bossDef.coopHpScale, bosses.overwick.coopHpScale);
  assert.deepEqual(bossDef.attacks, bosses.overwick.attacks);
  assert.deepEqual(bossDef.triggers, bosses.overwick.triggers);
  assert.equal(bossDef.exposeRule, bosses.overwick.exposeRule);
  assert.deepEqual(bossDef.exposeTier, bosses.overwick.exposeTier);
  assert.deepEqual(bossDef.exposedTicks, bosses.overwick.exposedTicks);
  assert.equal(bossDef.attackGapTicks, bosses.overwick.attackGapTicks);
  assert.equal(bosses.overwick.maxHp, 12, 'the base BossDef is never changed');
}

/**
 * Starts the current lobby stage and clears or loses it with a fake match.
 *
 * @param {object} app harness
 * @param {object} control fake match factory controller
 * @param {number} stageIndex expected fuse-gauntlet stage
 * @param {object} [spec] fake result overrides
 * @returns {{config: object, record: object, data: object}} start and clear details
 */
function clearFuseStageAt(app, control, stageIndex, spec = {}) {
  assert.equal(app.ui.getScreen(), 'lobby');
  clickStart(app);
  assert.equal(app.ui.getScreen(), 'hud');
  const config = control.configs.at(-1);
  const record = control.matches.at(-1);
  assert.equal(config.mode, 'campaign');
  assert.equal(config.campaignId, CAMPAIGN_ID);
  assert.equal(config.stage, stageIndex);
  assert.equal(config.roundsToWin, 1);
  assert.deepEqual(validate('MatchConfig', config), []);
  const data = finishMatch(app, record, {
    cleared: true,
    ticks: 1000 + stageIndex * 100,
    medals: ['swift'],
    ...spec,
  });
  return { config, record, data };
}

/**
 * Cycles one seat's characters with right menu intents until the cycle returns to the
 * starting character. The seat ends back on the character it started with.
 *
 * @param {object} app harness
 * @param {string} deviceId seat device id
 * @param {number} seat seat index
 * @returns {string[]} characters the seat could pick, in cycle order
 */
function characterCycle(app, deviceId, seat) {
  const start = app.battle.getLobby().seats[seat].charId;
  const seen = [start];
  for (let step = 0; step < 20; step += 1) {
    app.press(deviceId, 'right');
    const next = app.battle.getLobby().seats[seat].charId;
    if (next === start) break;
    seen.push(next);
  }
  return seen;
}

/**
 * Steps one seat's character with right menu intents until it reaches `charId`.
 *
 * @param {object} app harness
 * @param {string} deviceId seat device id
 * @param {number} seat seat index
 * @param {string} charId target character
 * @returns {boolean} whether the seat reached the character
 */
function chooseCharacter(app, deviceId, seat, charId) {
  for (let step = 0; step < 12; step += 1) {
    if (app.battle.getLobby().seats[seat].charId === charId) return true;
    app.press(deviceId, 'right');
  }
  return app.battle.getLobby().seats[seat].charId === charId;
}

/**
 * Builds a fake audio system that records every call and every boss stage it receives.
 *
 * @returns {object} recording fake AudioSystem
 */
function recordingAudio() {
  const calls = [];
  const musicStates = [];
  const handleCalls = [];
  const bossStages = new Set();
  const record = (method, args) => calls.push({ method, args });
  return {
    calls,
    musicStates,
    handleCalls,
    bossStages,
    unlock() { record('unlock', []); return Promise.resolve(); },
    handleEvents(events, state) {
      record('handleEvents', [events, state]);
      handleCalls.push({ events, state });
      if (state && state.boss && typeof state.boss.stage === 'number') {
        bossStages.add(state.boss.stage);
      }
    },
    setMusic(state) { record('setMusic', [state]); musicStates.push(state); },
    update() { record('update', []); },
    setVolume(...args) { record('setVolume', args); },
    setMuted(...args) { record('setMuted', args); },
    setArena(...args) { record('setArena', args); },
    playCue(...args) { record('playCue', args); },
    setNightMode(...args) { record('setNightMode', args); },
    getStats() { record('getStats', []); return { voices: 0, fuseVoices: 0, music: 'silent' }; },
    dispose() { record('dispose', []); },
  };
}

test('the way through: crews 1, 2 and 4 clear fuse-1 to fuse-4 via Next stage with no Coming soon', () => {
  // A focused lock check: fuse-4 is not choosable until fuse-3 is cleared.
  {
    const control = createFakeMatchFactory();
    const { devices, lobby } = campaignLobby(1);
    const app = createHarness({
      devices, lobby, factories: control.factory, profileStorage: memoryStorage(),
    });
    openCampaignList(app);
    const campaignRoot = app.root.querySelector('.ui-campaign');
    app.clickRow(campaignRoot, 'The Fuse Gauntlet');
    app.clickRowStartingWith(campaignRoot, '4. Snuffed Out');
    assert.equal(app.ui.getScreen(), 'campaign', 'fuse-4 is locked on a new profile');
    app.clickRowStartingWith(campaignRoot, '1. Garden Party');
    assert.equal(app.ui.getScreen(), 'lobby');
    clearFuseStageAt(app, control, 0);
    app.clickRow(app.root.querySelector('.ui-campaign'), 'Stage path');
    app.clickRowStartingWith(campaignRoot, '4. Snuffed Out');
    assert.equal(app.ui.getScreen(), 'campaign', 'fuse-4 stays locked after fuse-1');
    app.clickRowStartingWith(campaignRoot, '2. High Tide');
    assert.equal(app.ui.getScreen(), 'lobby');
    clearFuseStageAt(app, control, 1);
    app.clickRow(app.root.querySelector('.ui-campaign'), 'Stage path');
    app.clickRowStartingWith(campaignRoot, '4. Snuffed Out');
    assert.equal(app.ui.getScreen(), 'campaign', 'fuse-4 stays locked after fuse-2');
    app.clickRowStartingWith(campaignRoot, '3. Boiling Point');
    assert.equal(app.ui.getScreen(), 'lobby');
    clearFuseStageAt(app, control, 2);
    app.clickRow(app.root.querySelector('.ui-campaign'), 'Stage path');
    app.clickRowStartingWith(campaignRoot, '4. Snuffed Out');
    assert.equal(app.ui.getScreen(), 'lobby', 'fuse-4 opens after fuse-3 is cleared');
    assert.equal(app.battle.getLobby().stage, 3);
    app.battle.dispose();
  }

  for (const crew of [1, 2, 4]) {
    const storage = memoryStorage();
    const control = createFakeMatchFactory();
    const { devices, lobby } = campaignLobby(crew);
    const app = createHarness({
      devices, lobby, factories: control.factory, profileStorage: storage,
    });
    assertNoComingSoon(app, `crew ${crew} title`);
    openCampaignList(app);
    assertNoComingSoon(app, `crew ${crew} campaign list`);
    const campaignRoot = app.root.querySelector('.ui-campaign');
    app.clickRow(campaignRoot, 'The Fuse Gauntlet');
    assert.equal(app.ui.getScreen(), 'campaign');
    assertNoComingSoon(app, `crew ${crew} fuse path`);
    const bossRow = campaignRoot.querySelectorAll('.ui-item').find((item) =>
      (item.querySelector('.ui-item__label')?.textContent ?? '').startsWith('4. Snuffed Out'));
    assert.ok(bossRow, `crew ${crew}: fuse-4 row exists`);
    assert.equal(bossRow.classList.contains('ui-item--disabled'), true);
    app.clickRowStartingWith(campaignRoot, '4. Snuffed Out');
    assert.equal(app.ui.getScreen(), 'campaign');
    app.clickRowStartingWith(campaignRoot, '1. Garden Party');
    assert.equal(app.ui.getScreen(), 'lobby');

    for (let stageIndex = 0; stageIndex < STAGE_IDS.length; stageIndex += 1) {
      if (stageIndex > 0) {
        const clearRoot = app.root.querySelector('.ui-campaign');
        assert.ok(itemByLabel(clearRoot, 'Next stage'));
        app.clickRow(clearRoot, 'Next stage');
        assert.equal(app.ui.getScreen(), 'lobby');
      }
      assert.equal(app.ui.getScreen(), 'lobby');
      assertNoComingSoon(app, `crew ${crew} ${STAGE_IDS[stageIndex]} lobby`);
      assert.equal(app.battle.getLobby().campaignId, CAMPAIGN_ID);
      assert.equal(app.battle.getLobby().stage, stageIndex);
      const campaign = campaignRegistry.find((entry) => entry.id === CAMPAIGN_ID);
      assert.equal(app.battle.getLobby().arenaId, campaign.stages[stageIndex].arenaId);
      clickStart(app);
      assert.equal(app.ui.getScreen(), 'hud');
      assertNoComingSoon(app, `crew ${crew} ${STAGE_IDS[stageIndex]} hud`);
      const config = control.configs.at(-1);
      const record = control.matches.at(-1);
      assert.equal(config.mode, 'campaign');
      assert.equal(config.campaignId, CAMPAIGN_ID);
      assert.equal(config.stage, stageIndex);
      assert.equal(config.roundsToWin, 1);
      assert.deepEqual(validate('MatchConfig', config), []);
      if (stageIndex === 0) {
        for (let seat = 0; seat < crew; seat += 1) {
          assert.equal(config.slots[seat].loadout, null, `crew ${crew}: fuse-1 has no carry`);
        }
      }
      if (stageIndex === 3) {
        assertOverwickScaled(record.bossDef, crew);
        for (let seat = 0; seat < crew; seat += 1) {
          assert.deepEqual(
            config.slots[seat].loadout,
            emberStats(seat),
            `crew ${crew} seat ${seat}: fuse-4 carries fuse-3 power-ups`,
          );
        }
        for (let seat = crew; seat < config.slots.length; seat += 1) {
          assert.equal(config.slots[seat].kind, 'off');
          assert.equal(config.slots[seat].loadout, null);
        }
      }
      let spec;
      if (stageIndex === 2) {
        const players = {};
        for (let seat = 0; seat < crew; seat += 1) {
          players[seat] = {
            hearts: 2,
            stats: {
              bombs: seat + 2, fire: seat + 1, speed: 1, kick: true,
              remote: false, megaCore: true, mini: seat + 3,
            },
          };
        }
        spec = { cleared: true, ticks: 1500, medals: ['swift', 'bonk'], players };
      } else {
        spec = { cleared: true, ticks: 1000 + stageIndex * 100, medals: ['swift'] };
      }
      const data = finishMatch(app, record, spec);
      assert.equal(app.ui.getScreen(), 'campaign');
      assertNoComingSoon(app, `crew ${crew} ${STAGE_IDS[stageIndex]} clear`);
      assert.deepEqual(validate('MatchResult', data.result), []);
      assert.equal(data.result.cleared, true);
      const clearRoot = app.root.querySelector('.ui-campaign');
      assert.ok(visibleText(clearRoot).includes('Stage clear'));
      if (stageIndex < 3) {
        const next = itemByLabel(clearRoot, 'Next stage');
        assert.ok(next);
        assert.equal(next.classList.contains('ui-item--disabled'), false);
        assert.equal(next.querySelector('.ui-item__hint')?.textContent ?? '', '');
      } else {
        assert.ok(itemByLabel(clearRoot, 'Campaign complete'));
        assert.equal(itemByLabel(clearRoot, 'Next stage'), null);
      }
    }
    const saved = savedProfile(storage);
    for (const stageId of STAGE_IDS) {
      assert.equal(typeof saved.stars[stageId], 'number', `crew ${crew}: ${stageId} saved`);
    }
    app.battle.dispose();
  }
});

test('fuse-4 rewards Gildy and Grandwick\'s Clockloft, survive a new createBattle, and the next Battle can pick Gildy', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(2);
  const app = createHarness({
    devices, lobby, factories: control.factory, profileStorage: storage,
  });
  openCampaignList(app);
  const campaignRoot = app.root.querySelector('.ui-campaign');
  app.clickRow(campaignRoot, 'The Fuse Gauntlet');
  app.clickRowStartingWith(campaignRoot, '1. Garden Party');
  assert.equal(app.ui.getScreen(), 'lobby');
  for (let stageIndex = 0; stageIndex < 3; stageIndex += 1) {
    if (stageIndex > 0) {
      const clearRoot = app.root.querySelector('.ui-campaign');
      app.clickRow(clearRoot, 'Next stage');
      assert.equal(app.ui.getScreen(), 'lobby');
    }
    clearFuseStageAt(app, control, stageIndex);
    assert.equal(app.ui.getScreen(), 'campaign');
  }
  const clear3 = app.root.querySelector('.ui-campaign');
  app.clickRow(clear3, 'Next stage');
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.equal(app.battle.getLobby().stage, 3);
  assert.equal(app.battle.getLobby().arenaId, 'nullspire');
  assertNoComingSoon(app, 'rewards before fuse-4');

  for (let seat = 0; seat < 2; seat += 1) {
    const seen = characterCycle(app, `pad:${seat}`, seat);
    assert.equal(seen.length, 5, `seat ${seat} sees the starters and Fenn`);
    assert.equal(seen.includes('gildy'), false, `seat ${seat} cannot pick Gildy before the win`);
  }

  const out = clearFuseStageAt(app, control, 3, {
    cleared: true,
    ticks: 2100,
    medals: ['swift', 'untouched'],
  });
  const clearRoot = app.root.querySelector('.ui-campaign');
  const clearText = visibleText(clearRoot);
  assert.ok(clearText.includes('Stage clear'));
  assert.ok(clearText.includes('New character: Gildy'));
  assert.ok(clearText.includes('New campaign: Grandwicks Clockloft'));
  assert.equal(out.data.stars, 2);
  const profile = app.getModel().profile;
  assert.ok(profile.unlocked.includes('char:gildy'));
  assert.ok(profile.unlocked.includes('campaign:grandwicks-clockloft'));
  assert.equal(profile.totals.bosses, 1);
  const saved = savedProfile(storage);
  assert.ok(saved.unlocked.includes('char:gildy'));
  assert.ok(saved.unlocked.includes('campaign:grandwicks-clockloft'));
  assert.equal(saved.totals.bosses, 1);
  app.battle.dispose();

  const nextControl = createFakeMatchFactory();
  const next = createHarness({
    devices: ['pad:0', 'pad:1'],
    lobby: battleLobby().lobby,
    factories: nextControl.factory,
    profileStorage: storage,
  });
  const nextProfile = next.getModel().profile;
  assert.ok(nextProfile.unlocked.includes('char:gildy'));
  assert.ok(nextProfile.unlocked.includes('campaign:grandwicks-clockloft'));
  assert.equal(nextProfile.totals.bosses, 1);
  assert.equal(next.ui.getScreen(), 'title');
  next.press('pad:0', 'confirm');
  assert.equal(next.ui.getScreen(), 'modeSelect');
  next.press('pad:0', 'confirm');
  assert.equal(next.ui.getScreen(), 'lobby');
  const seen = characterCycle(next, 'pad:0', 0);
  assert.equal(seen.length, 6, 'the next Battle sees all six characters');
  assert.ok(seen.includes('gildy'), 'Gildy is selectable in the next Battle');
  assert.equal(chooseCharacter(next, 'pad:0', 0, 'gildy'), true);
  assert.equal(next.battle.getLobby().seats[0].charId, 'gildy');
  clickStart(next);
  const nextConfig = nextControl.configs.at(-1);
  assert.equal(nextConfig.mode, 'battle');
  assert.equal(nextConfig.slots[0].charId, 'gildy');
  next.battle.dispose();
});

test('Grandwick\'s Clockloft is shut before fuse-4 and open after it, and its first stage starts', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignLobby(1);
  const app = createHarness({
    devices, lobby, factories: control.factory, profileStorage: storage,
  });
  openCampaignList(app);
  const listRoot = app.root.querySelector('.ui-campaign');
  const lockedClock = app.clickRow(listRoot, "Grandwick's Clockloft");
  assert.equal(app.ui.getScreen(), 'campaign');
  assert.equal(lockedClock.classList.contains('ui-item--disabled'), true);
  assert.ok(visibleText(lockedClock).includes('Locked'));

  app.clickRow(listRoot, 'The Fuse Gauntlet');
  app.clickRowStartingWith(listRoot, '1. Garden Party');
  assert.equal(app.ui.getScreen(), 'lobby');
  for (let stageIndex = 0; stageIndex < 3; stageIndex += 1) {
    if (stageIndex > 0) {
      const clearRoot = app.root.querySelector('.ui-campaign');
      app.clickRow(clearRoot, 'Next stage');
      assert.equal(app.ui.getScreen(), 'lobby');
    }
    clearFuseStageAt(app, control, stageIndex);
    assert.equal(app.ui.getScreen(), 'campaign');
  }
  app.clickRow(app.root.querySelector('.ui-campaign'), 'Stage path');
  app.press('pad:0', 'back');
  assert.equal(app.ui.getScreen(), 'campaign');
  const listAfter3 = app.root.querySelector('.ui-campaign');
  const stillLocked = listAfter3.querySelectorAll('.ui-item').find((item) =>
    (item.querySelector('.ui-item__label')?.textContent ?? '') === "Grandwick's Clockloft");
  assert.ok(stillLocked);
  assert.equal(stillLocked.classList.contains('ui-item--disabled'), true);
  assert.ok(visibleText(stillLocked).includes('Locked'));

  app.clickRow(listAfter3, 'The Fuse Gauntlet');
  const pathRoot = app.root.querySelector('.ui-campaign');
  app.clickRowStartingWith(pathRoot, '4. Snuffed Out');
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.equal(app.battle.getLobby().stage, 3);
  clearFuseStageAt(app, control, 3);
  const clearRoot = app.root.querySelector('.ui-campaign');
  assert.ok(visibleText(clearRoot).includes('Campaign complete'));
  app.clickRow(clearRoot, 'Campaign complete');
  assert.equal(app.ui.getScreen(), 'campaign');
  const listAfter4 = app.root.querySelector('.ui-campaign');
  const openClock = itemByLabel(listAfter4, "Grandwick's Clockloft");
  assert.ok(openClock);
  assert.equal(openClock.classList.contains('ui-item--disabled'), false);
  assert.equal(visibleText(openClock).includes('Locked'), false);
  assert.ok(visibleText(openClock).includes('New'));
  app.clickRow(listAfter4, "Grandwick's Clockloft");
  const clockPath = app.root.querySelector('.ui-campaign');
  app.clickRowStartingWith(clockPath, '1. The Candle Again');
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.equal(app.battle.getLobby().campaignId, CLOCKLOFT_ID);
  assert.equal(app.battle.getLobby().stage, 0);
  assert.equal(app.battle.getLobby().arenaId, 'nullspire');
  clickStart(app);
  const config = control.configs.at(-1);
  assert.equal(config.mode, 'campaign');
  assert.equal(config.campaignId, CLOCKLOFT_ID);
  assert.equal(config.stage, 0);
  assert.equal(config.arenaId, 'nullspire');
  assert.equal(config.roundsToWin, 1);
  assert.deepEqual(validate('MatchConfig', config), []);
  assert.ok(control.matches.at(-1).bossDef);
  assert.equal(control.matches.at(-1).bossDef.id, 'overwick');
  app.battle.dispose();
});

test('a win on the last tick saves fuse-4 once even after 600 more frames', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignStageLobby(1, 3);
  const app = createHarness({
    devices, lobby, factories: control.factory, profileStorage: storage,
  });
  app.ui.showScreen('lobby');
  clickStart(app);
  const record = control.matches.at(-1);
  assert.ok(record.bossDef);
  record.arm({ cleared: true, atTick: 4, lastTick: true, ticks: 36000, medals: ['swift', 'bonk'] });
  app.advance(3);
  assert.equal(app.ui.getScreen(), 'hud');
  assert.equal(app.getModel().profile.totals.matches, 0);
  const before = record.match.getState();
  assert.equal(before.boss.hp > 0, true, 'the boss is still up before the last tick');
  assert.equal(before.roundTicksLeft > 0, true, 'the clock still has time before the last tick');
  app.advance(1);
  assert.equal(app.ui.getScreen(), 'campaign');
  const after = record.match.getState();
  assert.equal(after.boss.hp, 0);
  assert.equal(after.boss.phase, 'down');
  assert.equal(after.roundTicksLeft, 0, 'the clock ran out on the same tick the boss fell');
  const call = app.screenCalls.at(-1);
  assert.equal(call.screen, 'campaign');
  assert.equal(call.data.result.cleared, true);
  assert.equal(call.data.result.ticks, 36000);
  assert.deepEqual(validate('MatchResult', call.data.result), []);
  const afterWin = app.getModel().profile;
  assert.equal(afterWin.totals.matches, 1);
  assert.equal(afterWin.totals.wins, 1);
  assert.equal(afterWin.totals.bosses, 1);
  assert.equal(afterWin.stars['fuse-4'], 2);
  assert.ok(afterWin.unlocked.includes('char:gildy'));
  assert.ok(afterWin.unlocked.includes('campaign:grandwicks-clockloft'));
  app.advance(600);
  const later = app.getModel().profile;
  assert.equal(later.totals.matches, 1, '600 more frames add nothing');
  assert.equal(later.totals.bosses, 1);
  assert.equal(later.stars['fuse-4'], 2);
  assert.equal(savedProfile(storage).totals.matches, 1);
  assert.equal(savedProfile(storage).totals.bosses, 1);
  assert.equal(savedProfile(storage).stars['fuse-4'], 2);
  assert.equal(app.screenCalls.filter((entry) => entry.screen === 'campaign').length, 1);
  app.battle.dispose();
});

test('a lost fuse-4 shows So close with no rewards, and Try again starts a full boss', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignStageLobby(1, 3);
  const app = createHarness({
    devices, lobby, factories: control.factory, profileStorage: storage,
  });
  app.ui.showScreen('lobby');
  clickStart(app);
  const firstRecord = control.matches.at(-1);
  const lost = finishMatch(app, firstRecord, {
    cleared: false,
    ticks: 5000,
    medals: ['swift', 'untouched', 'chain', 'bonk'],
    players: { 0: { hearts: 0 } },
  });
  assert.equal(lost.stars, 0);
  assert.deepEqual(lost.unlocked, []);
  const profile = app.getModel().profile;
  assert.deepEqual(profile.stars, {});
  assert.deepEqual(profile.bestTicks, {});
  assert.deepEqual(profile.unlocked, []);
  assert.equal(profile.totals.matches, 1);
  assert.equal(profile.totals.wins, 0);
  assert.equal(profile.totals.bosses, 0);
  assert.equal(savedProfile(storage).totals.matches, 1);
  assert.deepEqual(savedProfile(storage).unlocked, []);
  const root = app.root.querySelector('.ui-campaign');
  const text = visibleText(root);
  assert.ok(text.includes('So close'));
  assert.ok(text.includes('0 of 3 stars'));
  assert.ok(text.includes('\u2606\u2606\u2606'));
  assert.ok(itemByLabel(root, 'Try again'));
  assert.equal(itemByLabel(root, 'Next stage'), null);
  assert.equal(itemByLabel(root, 'Play again'), null);

  app.clickRow(root, 'Try again');
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.equal(app.battle.getMatch(), null);
  clickStart(app);
  const retryConfig = control.configs.at(-1);
  assert.equal(retryConfig.campaignId, CAMPAIGN_ID);
  assert.equal(retryConfig.stage, 3);
  assert.equal(retryConfig.roundsToWin, 1);
  const retryRecord = control.matches.at(-1);
  assert.ok(retryRecord.bossDef);
  assert.equal(retryRecord.bossDef.maxHp, BOSS_HP[1].maxHp);
  const retryState = retryRecord.match.getState();
  assert.equal(retryState.boss.hp, retryRecord.bossDef.maxHp, 'the boss is back at full health');
  assert.equal(retryState.boss.maxHp, retryRecord.bossDef.maxHp);
  assert.equal(retryState.boss.stage, 1);
  assert.equal(retryState.boss.phase, 'sleep');
  app.battle.dispose();
});

test('boss music plays from the first fuse-4 frame, carries stages 1 to 3, ends victory or defeat and returns to menu', () => {
  const audio = recordingAudio();
  const control = createFakeMatchFactory();
  const { devices, lobby } = campaignStageLobby(1, 3);
  const app = createHarness({
    devices,
    lobby,
    factories: control.factory,
    audio,
    profileStorage: memoryStorage(),
  });
  app.ui.showScreen('lobby');
  control.phaseForTick = (tick) => ['playing', 'intro', 'countdown', 'suddenDeath'][(tick - 1) % 4];
  clickStart(app);
  const firstRecord = control.matches.at(-1);
  app.advance(1);
  assert.deepEqual(audio.musicStates.slice(0, 1), ['boss'], 'boss music from the first frame');
  app.advance(3);
  assert.deepEqual(
    audio.musicStates,
    ['boss'],
    'no battle or suddenDeath music while the boss objective runs',
  );
  for (const stage of [1, 2, 3]) {
    assert.ok(audio.bossStages.has(stage), `boss stage ${stage} reached audio.handleEvents`);
  }
  assert.ok(audio.handleCalls.length >= 4);
  firstRecord.arm({ cleared: true, atTick: 5, ticks: 600, medals: ['swift'] });
  app.advance(1);
  assert.equal(app.ui.getScreen(), 'campaign');
  assert.equal(audio.musicStates.at(-1), 'victory');
  assert.equal(audio.musicStates.includes('battle'), false);
  assert.equal(audio.musicStates.includes('suddenDeath'), false);

  app.clickRow(app.root.querySelector('.ui-campaign'), 'Play again');
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.equal(app.battle.getMatch(), null);
  app.advance(1);
  assert.equal(audio.musicStates.at(-1), 'menu');

  clickStart(app);
  const secondRecord = control.matches.at(-1);
  const beforeSecond = audio.musicStates.length;
  app.advance(1);
  secondRecord.arm({ cleared: false, atTick: 2, ticks: 100, players: { 0: { hearts: 0 } } });
  app.advance(1);
  assert.equal(app.ui.getScreen(), 'campaign');
  assert.equal(audio.musicStates.at(-1), 'defeat');
  assert.deepEqual(audio.musicStates.slice(beforeSecond), ['boss', 'defeat']);
  app.clickRow(app.root.querySelector('.ui-campaign'), 'Try again');
  assert.equal(app.battle.getMatch(), null);
  app.advance(1);
  assert.equal(audio.musicStates.at(-1), 'menu');
  app.battle.dispose();
});

test('one real fuse-4 with two Normal bots runs 3,600 valid ticks, attacks, and hashes the same in two runs and its replay', () => {
  const FIXED_SEED = 0x51a7c0de;
  const BOT_SEED = 0x5eed1234;

  function runRealFuse4() {
    const storage = memoryStorage();
    const { devices, lobby } = campaignStageLobby(2, 3);
    const app = createHarness({
      devices,
      lobby,
      factories: realFactories(),
      profileStorage: storage,
      seedSource: () => FIXED_SEED,
    });
    const bots = [null, null];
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
    app.ui.showScreen('lobby');
    clickStart(app);
    const config = app.battle.getConfig();
    assert.equal(config.mode, 'campaign');
    assert.equal(config.campaignId, CAMPAIGN_ID);
    assert.equal(config.stage, 3);
    assert.equal(config.roundsToWin, 1);
    assert.equal(config.slots[0].kind, 'human');
    assert.equal(config.slots[1].kind, 'human');
    let bossLeftSleep = false;
    let bossAttacked = false;
    for (let frameIndex = 0; frameIndex < 720; frameIndex += 1) {
      const frame = app.battle.advance(FIVE_TICKS_MS);
      assert.ok(frame);
      for (const event of frame.events) {
        assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
        if (event.type !== 'boss_changed') continue;
        if (typeof event.phase === 'string' && event.phase !== 'sleep') bossLeftSleep = true;
        if (event.phase === 'attack' && typeof event.attack === 'string') bossAttacked = true;
      }
      if (frameIndex % 24 === 23) {
        assert.deepEqual(validate('SimState', frame.curr), [], `invalid state at frame ${frameIndex}`);
      }
    }
    const match = app.battle.getMatch();
    assert.ok(match);
    assert.equal(match.getResult(), null, 'fuse-4 is still running after 3,600 ticks');
    assert.ok(match.getState().tick > 0);
    assert.deepEqual(validate('SimState', match.snapshot()), []);
    assert.equal(bossLeftSleep, true, 'the boss left sleep');
    assert.equal(bossAttacked, true, 'the boss attacked at least once');
    const replay = app.battle.getReplay();
    assert.equal(replay.version, 1);
    assert.equal(replay.ticks, 3600);
    const hash = hashState(match.getState());
    assert.equal(replay.hash, hash);
    app.battle.dispose();
    return { hash, replay };
  }

  const first = runRealFuse4();
  const second = runRealFuse4();
  assert.equal(first.hash, second.hash, 'the same seed gives the same hashState');
  assert.equal(first.replay.hash, second.replay.hash);
  const playback = playReplay(JSON.parse(JSON.stringify(first.replay)), REPLAY_DEPS);
  assert.equal(playback.ticks, first.replay.ticks);
  assert.equal(playback.hash, first.replay.hash, 'the replay gives the same hash');
});
