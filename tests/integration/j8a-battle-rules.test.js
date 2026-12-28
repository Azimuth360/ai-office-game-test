// J8A Battle rules integration: lockedKeys, live lobby chaos/presets, locked choices,
// reward unlocks, campaign stage chaos, and a real chaos-3 Battle with replay.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBattle } from '../../src/app/battle.js';
import { readStorage } from '../../src/app/browser.js';
import { comingSoonStages, lockedKeys } from '../../src/app/campaign.js';
import { playReplay } from '../../src/app/replay.js';
import { campaignRegistry } from '../../src/campaigns/index.js';
import { ENUMS } from '../../src/contracts/constants.js';
import { validateEvent } from '../../src/contracts/events.js';
import {
  createMatchRules, createProfile, createSlots, hashState, validate,
} from '../../src/contracts/types.js';
import { createSim } from '../../src/sim/index.js';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { createMatch } from '../../src/modes/index.js';
import { PROFILE_STORAGE_KEY } from '../../src/modes/profile.js';
import { createUI } from '../../src/ui/index.js';
import { createFakeDom } from '../ui/helpers/fake-dom.js';
import { makeLobby, memoryStorage } from '../ui/helpers/fixtures.js';
import {
  TICK_MS, createFakeInput, createFakeRenderer, realFactories,
} from './j2-helpers.js';

const CHARS = ['tuggs', 'pipla', 'mox', 'dob'];
const FIVE_TICKS_MS = 5 * TICK_MS;
const ALL_KEYS = ['arena:wickwell', 'preset:megaOnly', 'preset:barrelParty', 'arena:clockloft'];
const REPLAY_DEPS = { createSim, createBot, createBossBrain, getArena, createMatch };

/** @returns {object} a complete PlayerStats object */
function defaultStats() {
  return {
    bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
  };
}

/**
 * Builds a profile storage holding a valid profile with the given reward keys unlocked.
 *
 * @param {string[]} keys unlocked reward keys
 * @returns {object} memory storage
 */
function storageUnlocked(keys) {
  const profile = createProfile({ unlocked: [...keys] });
  return memoryStorage({ [PROFILE_STORAGE_KEY]: JSON.stringify(profile) });
}

/** Builds a ready one-human Battle lobby with the given rules. */
function battleLobby(over = {}, rulesOver = {}) {
  return makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0,
      assist: 'off', ready: true,
    },
  }, {
    mode: 'battle', teamMode: 'ffa', arenaId: 'mossgear', botFill: true, roundsToWin: 3,
    ...over,
    rules: createMatchRules({ preset: 'none', ...rulesOver }),
  });
}

/** Builds a ready one-human lobby for one real campaign stage. */
function campaignLobby(campaignId, stageIndex, rulesOver = {}) {
  const campaign = campaignRegistry.find((entry) => entry.id === campaignId);
  const stage = campaign.stages[stageIndex];
  return makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0,
      assist: 'off', ready: true,
    },
  }, {
    mode: 'campaign', teamMode: 'coop', campaignId, stage: stageIndex,
    arenaId: stage.arenaId, botFill: false, roundsToWin: 3,
    rules: createMatchRules({ chaos: 0, preset: 'none', ...rulesOver }),
  });
}

/** Builds a valid MatchResult for a fake match config. */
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

/** Builds a fake Match factory whose matches end when armed by a test. */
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

/** Builds a battle app wired to the real UI, fake devices and optional profile storage. */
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
    profileStorage: options.profileStorage ?? null,
  });

  const advance = (count = 1, dtMs = TICK_MS) => {
    const frames = [];
    for (let index = 0; index < count; index += 1) frames.push(battle.advance(dtMs));
    return frames;
  };
  const clickRow = (container, label) => {
    const row = container.querySelectorAll('.ui-item').find(
      (item) => (item.querySelector('.ui-item__label')?.textContent ?? '') === label,
    );
    if (!row) throw new Error(`missing menu row "${label}"`);
    row.click();
    return row;
  };
  const startFromLobby = () => {
    ui.showScreen('lobby');
    const card = root.querySelectorAll('.ui-lobby .ui-seat-card')[0];
    assert.ok(card, 'the lobby mounts a seat card');
    clickRow(card, 'Start');
  };
  return {
    input, renderer, root, document, ui, battle, commands, screenCalls, setModelCalls,
    getModel: () => model, advance, clickRow, startFromLobby,
  };
}

test('lockedKeys lists every reward key that is locked for a new profile in campaign order', () => {
  const profile = createProfile();
  const today = ['arena:wickwell', 'preset:megaOnly', 'preset:barrelParty', 'arena:clockloft'];
  assert.deepEqual(lockedKeys(campaignRegistry, profile), today);
  assert.deepEqual(lockedKeys(campaignRegistry, profile, comingSoonStages(campaignRegistry)), today);
  assert.deepEqual(
    lockedKeys(campaignRegistry, profile, comingSoonStages(campaignRegistry, false)),
    today.slice(0, 3),
  );
  assert.deepEqual(lockedKeys(campaignRegistry, profile, []), today);
});

test('lockedKeys opens each key the profile holds and keeps every other reward locked', () => {
  const all = ['arena:wickwell', 'preset:megaOnly', 'preset:barrelParty', 'arena:clockloft'];
  for (const key of all) {
    const profile = createProfile({ unlocked: [key] });
    assert.deepEqual(
      lockedKeys(campaignRegistry, profile, []),
      all.filter((entry) => entry !== key),
      `unlocking ${key}`,
    );
  }
  assert.deepEqual(lockedKeys(campaignRegistry, createProfile({ unlocked: all }), []), []);
  // Rewards that are not arenas or presets are never part of the answer.
  assert.deepEqual(lockedKeys(campaignRegistry, createProfile(), []).filter(
    (key) => !key.startsWith('arena:') && !key.startsWith('preset:'),
  ), []);
});

test('lockedKeys treats damaged and missing profiles as having nothing unlocked', () => {
  const today = ['arena:wickwell', 'preset:megaOnly', 'preset:barrelParty', 'arena:clockloft'];
  for (const bad of [
    null, undefined, {}, { unlocked: null }, { unlocked: 'arena:wickwell' },
    { unlocked: [42, null, '', 'arena:wickwell'] },
  ]) {
    assert.deepEqual(lockedKeys(campaignRegistry, bad), today, `damaged profile ${String(bad)}`);
  }
});

test('lockedKeys tolerates missing or malformed campaign lists', () => {
  const profile = createProfile();
  for (const campaigns of [null, undefined, [], {}, [null, 7, {}], [{ id: 'x' }]]) {
    assert.deepEqual(lockedKeys(campaigns, profile), []);
  }
  assert.deepEqual(lockedKeys([], profile, []), []);
});

test('lockedKeys never hangs on requirement circles and unreachable rewards stay open', () => {
  const campaignA = {
    id: 'a',
    requires: ['key:b'],
    stages: [{ id: 'a1', rewards: ['key:a', 'arena:a'] }],
  };
  const campaignB = {
    id: 'b',
    requires: ['key:a'],
    stages: [{ id: 'b1', rewards: ['key:b', 'preset:b'] }],
  };
  assert.deepEqual(lockedKeys([campaignA, campaignB], createProfile(), []), []);
  // Unlocking one requirement breaks the circle and both rewards become earnable.
  assert.deepEqual(
    lockedKeys([campaignA, campaignB], createProfile({ unlocked: ['key:a'] }), []),
    ['arena:a', 'preset:b'],
  );
  const self = {
    id: 'self',
    requires: ['campaign:self'],
    stages: [{ id: 's1', rewards: ['campaign:self', 'arena:self'] }],
  };
  assert.deepEqual(lockedKeys([self], createProfile(), []), []);
});

test('lockedKeys handles a coming-soon stage before and after a reward', () => {
  const campaign = {
    id: 'made-up',
    requires: [],
    stages: [
      { id: 'm1', rewards: ['arena:early'] },
      { id: 'm2', rewards: ['preset:mid'] },
      { id: 'm3', rewards: ['arena:late'] },
    ],
  };
  const profile = createProfile();
  assert.deepEqual(
    lockedKeys([campaign], profile, []),
    ['arena:early', 'preset:mid', 'arena:late'],
  );
  assert.deepEqual(lockedKeys([campaign], profile, ['m1']), []);
  assert.deepEqual(lockedKeys([campaign], profile, ['m2']), ['arena:early']);
  assert.deepEqual(lockedKeys([campaign], profile, ['m3']), ['arena:early', 'preset:mid']);
});

test('lockedKeys follows reachable campaign requirements without changing its arguments', () => {
  const giver = {
    id: 'giver',
    requires: [],
    stages: [{ id: 'g1', rewards: ['campaign:taker'] }],
  };
  const taker = {
    id: 'taker',
    requires: ['campaign:taker'],
    stages: [{ id: 't1', rewards: ['arena:gated'] }],
  };
  const campaigns = [giver, taker];
  const profile = createProfile();
  const campaignsBefore = JSON.stringify(campaigns);
  const profileBefore = JSON.stringify(profile);
  assert.deepEqual(lockedKeys(campaigns, profile, []), ['arena:gated']);
  // Blocking the giver hides the requirement, so the reward stays open.
  assert.deepEqual(lockedKeys(campaigns, profile, ['g1']), []);
  // A requirement already in the profile satisfies the campaign by itself.
  assert.deepEqual(
    lockedKeys(campaigns, createProfile({ unlocked: ['campaign:taker'] }), ['g1']),
    ['arena:gated'],
  );
  // Rewards that are not arenas or presets are never returned.
  const other = {
    id: 'other',
    requires: [],
    stages: [{ id: 'o1', rewards: ['char:fenn', 'palette:wickwell', 'campaign:x'] }],
  };
  assert.deepEqual(lockedKeys([other], createProfile(), []), []);
  assert.equal(JSON.stringify(campaigns), campaignsBefore);
  assert.equal(JSON.stringify(profile), profileBefore);
});

test('chaos 0 to 3 and every preset arrive in the Battle match config as the lobby holds them', () => {
  for (const chaos of [0, 1, 2, 3]) {
    const lobby = battleLobby({}, { chaos });
    const control = createFakeMatchFactory();
    const app = createHarness({ lobby, factories: control.factory });
    app.startFromLobby();
    const config = app.battle.getConfig();
    assert.ok(config, `chaos ${chaos}: match started`);
    assert.equal(config.rules.chaos, chaos);
    assert.deepEqual(config.rules.mutators, lobby.rules.mutators);
    assert.equal(config.rules.suddenDeath, true);
    app.battle.dispose();
  }
  for (const preset of ENUMS.BattlePreset) {
    const lobby = battleLobby({}, { chaos: 1, preset });
    const control = createFakeMatchFactory();
    const app = createHarness({
      lobby,
      factories: control.factory,
      profileStorage: storageUnlocked(ALL_KEYS),
    });
    app.startFromLobby();
    const config = app.battle.getConfig();
    assert.ok(config, `${preset}: match started`);
    assert.equal(config.rules.preset, preset);
    assert.equal(config.rules.chaos, 1);
    app.battle.dispose();
  }
});

test('restart and rematch keep the lobby chaos and preset', () => {
  const control = createFakeMatchFactory();
  const lobby = battleLobby({}, { chaos: 3, preset: 'glassBridges' });
  const app = createHarness({
    lobby, factories: control.factory, profileStorage: storageUnlocked(ALL_KEYS),
  });
  app.startFromLobby();
  assert.equal(app.battle.getConfig().rules.chaos, 3);
  assert.equal(app.battle.getConfig().rules.preset, 'glassBridges');

  app.battle.handleCommand({ type: 'restart' });
  const restarted = app.battle.getConfig();
  assert.equal(restarted.rules.chaos, 3);
  assert.equal(restarted.rules.preset, 'glassBridges');

  control.matches.at(-1).arm({ cleared: true, winnerTeam: 0, ticks: 120 });
  app.advance(1);
  assert.equal(app.ui.getScreen(), 'results');
  const results = app.root.querySelector('.ui-results');
  assert.ok(results, 'results screen mounted');
  app.clickRow(results, 'Rematch');
  const rematched = app.battle.getConfig();
  assert.equal(rematched.rules.chaos, 3);
  assert.equal(rematched.rules.preset, 'glassBridges');
  app.battle.dispose();
});

test('a lost demo-1 resets locked Battle choices when the lobby switches to Battle', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const lobby = campaignLobby('demolition-rush', 0, { chaos: 1, preset: 'megaOnly' });
  const app = createHarness({
    lobby, factories: control.factory, profileStorage: storage, devices: ['pad:0'],
  });
  assert.ok(app.getModel().locked.includes('arena:wickwell'));
  app.startFromLobby();
  assert.equal(app.battle.getConfig().arenaId, 'wickwell', 'campaign may play a locked arena');
  assert.equal(app.battle.getConfig().mode, 'campaign');

  const beforeFinish = app.setModelCalls.length;
  control.matches.at(-1).arm({ cleared: false, winnerTeam: 1, ticks: 100 });
  app.advance(1);
  const finishCalls = app.setModelCalls.slice(beforeFinish);
  assert.equal(finishCalls.length, 1, 'profile change sends the model once');
  assert.ok(Object.hasOwn(finishCalls[0], 'profile'));
  assert.ok(Object.hasOwn(finishCalls[0], 'locked'));
  assert.equal(app.battle.getLobby().mode, 'campaign');
  assert.equal(app.battle.getLobby().arenaId, 'wickwell', 'campaign keeps its stage arena');
  assert.ok(app.getModel().locked.includes('arena:wickwell'));

  const beforeSwitch = app.setModelCalls.length;
  app.battle.handleCommand({
    type: 'lobby', lobby: { type: 'setMode', seat: null, value: 'battle' },
  });
  assert.equal(app.setModelCalls.length, beforeSwitch + 1, 'both reductions send one model');
  assert.equal(app.battle.getLobby().mode, 'battle');
  assert.equal(app.battle.getLobby().arenaId, listArenas()[0], 'locked arena becomes first open');
  assert.equal(app.battle.getLobby().rules.preset, 'none', 'locked preset becomes none');
  app.battle.dispose();
});

test('clearing demo-1 unlocks Wickwell at once and in a new createBattle on the same storage', () => {
  const storage = memoryStorage();
  const control = createFakeMatchFactory();
  const lobby = campaignLobby('demolition-rush', 0, { chaos: 1, preset: 'megaOnly' });
  const app = createHarness({
    lobby, factories: control.factory, profileStorage: storage, devices: ['pad:0'],
  });
  app.startFromLobby();
  control.matches.at(-1).arm({ cleared: true, winnerTeam: 0, ticks: 100, medals: ['swift'] });
  app.advance(1);
  assert.equal(app.ui.getScreen(), 'campaign');
  assert.ok(app.getModel().profile.unlocked.includes('arena:wickwell'));
  assert.equal(app.getModel().locked.includes('arena:wickwell'), false);

  app.battle.handleCommand({
    type: 'lobby', lobby: { type: 'setMode', seat: null, value: 'battle' },
  });
  assert.equal(app.battle.getLobby().arenaId, 'wickwell', 'earned arena stays in Battle');
  assert.equal(app.battle.getLobby().rules.preset, 'none', 'megaOnly is still locked');
  app.battle.dispose();

  const nextControl = createFakeMatchFactory();
  const nextLobby = battleLobby({ arenaId: 'wickwell' }, { chaos: 2, preset: 'none' });
  const next = createHarness({
    lobby: nextLobby, factories: nextControl.factory, profileStorage: storage,
  });
  assert.equal(next.getModel().locked.includes('arena:wickwell'), false);
  assert.equal(next.battle.getLobby().arenaId, 'wickwell');
  next.startFromLobby();
  assert.equal(next.battle.getConfig().arenaId, 'wickwell');
  next.battle.dispose();
});

test('a browser that blocks storage keeps rewards locked until they are earned on this page', () => {
  const blockedWindow = { get localStorage() { throw new Error('blocked'); } };
  const profileStorage = readStorage(blockedWindow);
  assert.equal(profileStorage, null);
  const locked = ['arena:wickwell', 'preset:megaOnly', 'preset:barrelParty', 'arena:clockloft'];
  const battleApp = createHarness({
    lobby: battleLobby({ arenaId: 'wickwell' }, { preset: 'megaOnly' }), profileStorage,
  });
  assert.deepEqual(battleApp.getModel().locked, locked);
  assert.equal(battleApp.battle.getLobby().arenaId, listArenas()[0]);
  assert.equal(battleApp.battle.getLobby().rules.preset, 'none');
  battleApp.battle.dispose();

  const control = createFakeMatchFactory();
  const app = createHarness({
    lobby: campaignLobby('demolition-rush', 0), factories: control.factory, profileStorage,
  });
  app.startFromLobby();
  control.matches.at(-1).arm({ cleared: true, winnerTeam: 0, ticks: 100 });
  app.advance(1);
  assert.deepEqual(app.getModel().locked, locked.slice(1), 'clearing demo-1 opens Wickwell');
  app.battle.dispose();
});

test('a real campaign stage keeps the chaos of the stage instead of the lobby', () => {
  const demo = createHarness({
    lobby: campaignLobby('demolition-rush', 0, { chaos: 3 }),
    devices: ['pad:0'],
  });
  demo.startFromLobby();
  let demoMutator = false;
  for (let frameIndex = 0; frameIndex < 200; frameIndex += 1) {
    const frame = demo.battle.advance(FIVE_TICKS_MS);
    if (frame && frame.events.some((event) => event.type.startsWith('mutator_'))) {
      demoMutator = true;
    }
  }
  assert.equal(demoMutator, false, 'demo-1 sets chaos 0 over lobby chaos 3');
  demo.battle.dispose();

  const fuse = createHarness({
    lobby: campaignLobby('fuse-gauntlet', 2, { chaos: 0 }),
    devices: ['pad:0'],
  });
  fuse.startFromLobby();
  let warned = false;
  let started = false;
  for (let frameIndex = 0; frameIndex < 240 && !started; frameIndex += 1) {
    const frame = fuse.battle.advance(FIVE_TICKS_MS);
    for (const event of (frame ? frame.events : [])) {
      if (event.type === 'mutator_warned') warned = true;
      if (event.type === 'mutator_started') started = true;
    }
  }
  assert.equal(warned, true, 'fuse-3 runs its stage chaos 3');
  fuse.battle.dispose();
});

test('a real chaos-3 Battle with four Normal bots emits mutators, valid frames and matching replay', () => {
  const config = {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    seed: 0x51a7c0de,
    slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'normal'),
    roundsToWin: 3,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ chaos: 3, preset: 'none', startHearts: 3 }),
  };
  const app = createHarness({ devices: ['pad:0'] });
  app.ui.showScreen('hud');
  app.battle.handleCommand({ type: 'start', config });
  const events = [];
  let validStates = 0;
  for (let frameIndex = 0; frameIndex < 480; frameIndex += 1) {
    const frame = app.battle.advance(FIVE_TICKS_MS);
    if (!frame) break;
    for (const event of frame.events) {
      assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
      events.push(event);
    }
    if (frameIndex % 30 === 29) {
      assert.deepEqual(validate('SimState', frame.curr), []);
      validStates += 1;
    }
  }
  assert.ok(validStates > 0, 'states were checked');
  assert.ok(events.some((event) => event.type === 'mutator_warned'), 'mutator_warned arrived');
  assert.ok(events.some((event) => event.type === 'mutator_started'), 'mutator_started arrived');

  const match = app.battle.getMatch();
  assert.ok(match);
  assert.deepEqual(validate('SimState', match.getState()), []);
  const replay = app.battle.getReplay();
  assert.equal(replay.ticks, 2400);
  assert.equal(replay.hash, hashState(match.getState()));
  const playback = playReplay(JSON.parse(JSON.stringify(replay)), REPLAY_DEPS);
  assert.equal(playback.ticks, replay.ticks);
  assert.equal(playback.hash, replay.hash);
  app.battle.dispose();
});

test('a real chaos-0 Battle with four Normal bots has no mutator events', () => {
  const config = {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    seed: 0x51a7c0de,
    slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'normal'),
    roundsToWin: 3,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ chaos: 0, preset: 'none', startHearts: 3 }),
  };
  const app = createHarness({ devices: ['pad:0'] });
  app.ui.showScreen('hud');
  app.battle.handleCommand({ type: 'start', config });
  const events = [];
  for (let frameIndex = 0; frameIndex < 480; frameIndex += 1) {
    const frame = app.battle.advance(FIVE_TICKS_MS);
    if (!frame) break;
    for (const event of frame.events) {
      assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
      events.push(event);
    }
  }
  assert.equal(
    events.some((event) => event.type.startsWith('mutator_')),
    false,
    'chaos 0 emits no mutator event',
  );
  app.battle.dispose();
});
