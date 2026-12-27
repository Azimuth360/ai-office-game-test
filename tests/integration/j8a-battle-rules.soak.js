// Long real-match soak for J8A: one-round Battles through createBattle with four Normal
// bots driving the human seats, every BattlePreset at chaos 0 and 3 and `none` at chaos
// 0 to 3, with playable arenas in turn. There is no pass band: it prints preset, chaos,
// arena, ticks, round-end reason, mutators started, and the slowest and median update
// step time per match. A match without a result after 72,000 updates is reported by name.
// Verify runs only *.test.js, so run this by hand. Keep each command under two minutes by
// choosing presets and seeds from the environment:
//   J8_PRESETS=none,megaOnly J8_SEEDS=0x51a7c0de node --import ./tools/three-loader.mjs --test tests/integration/j8a-battle-rules.soak.js
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBattle } from '../../src/app/battle.js';
import { median } from '../../src/app/stats.js';
import { ENUMS } from '../../src/contracts/constants.js';
import { createInputFrame, createLobbyState, createMatchRules } from '../../src/contracts/types.js';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { createMatch, toMatchConfig } from '../../src/modes/index.js';
import { createLocalTransport, createPressBuffer } from '../../src/net/index.js';
import { createSim } from '../../src/sim/index.js';

const TICK_MS = 1000 / 60;
const FRAME_TICKS = 5;
const MAX_UPDATES = 72000;
const MAX_MS = 120000;
const CHARS = ['tuggs', 'pipla', 'mox', 'dob'];

/** Reads a comma-separated preset list from J8_PRESETS or J8_PRESET. */
function presetsFromEnv() {
  const raw = process.env.J8_PRESETS ?? process.env.J8_PRESET ?? ENUMS.BattlePreset.join(',');
  const values = raw.split(',').map((part) => part.trim())
    .filter((value) => ENUMS.BattlePreset.includes(value));
  return [...new Set(values)].length > 0 ? [...new Set(values)] : [...ENUMS.BattlePreset];
}

/** Reads a comma-separated seed list from J8_SEEDS or J8_SEED. */
function seedsFromEnv() {
  const raw = process.env.J8_SEEDS ?? process.env.J8_SEED ?? '0x51a7c0de';
  const values = raw.split(',').map((part) => {
    const value = Number(part.trim());
    return Number.isFinite(value) ? value >>> 0 : null;
  }).filter((value) => value !== null);
  return values.length > 0 ? [...new Set(values)] : [0x51a7c0de];
}

/** Builds the matrix rows: each preset at 0 and 3, and `none` at 0 to 3. */
function matrixRows(presets) {
  const rows = [];
  for (const preset of presets) {
    const chaosList = preset === 'none' ? [0, 1, 2, 3] : [0, 3];
    for (const chaos of chaosList) rows.push({ preset, chaos });
  }
  return rows;
}

/** Builds a ready all-human Battle lobby for one soak match. */
function battleLobby(arenaId, chaos, preset) {
  const seats = Array.from({ length: 4 }, (_, index) => ({
    kind: 'human',
    deviceId: `bot:${index}`,
    charId: CHARS[index],
    palette: 0,
    team: index,
    difficulty: 'normal',
    assist: 'off',
    ready: true,
  }));
  return createLobbyState({
    seats,
    mode: 'battle',
    teamMode: 'ffa',
    arenaId,
    campaignId: null,
    stage: 0,
    botFill: false,
    roundsToWin: 1,
    rules: createMatchRules({
      chaos,
      preset,
      mutators: [...ENUMS.MutatorId],
      suddenDeath: true,
    }),
  });
}

/** A UI stub that records the current screen and every event delivered to the UI. */
function createStubUi() {
  let screen = 'title';
  let lastData = null;
  const events = [];
  return {
    events,
    ui: {
      showScreen(next, data) {
        screen = next;
        lastData = data ?? null;
      },
      getScreen() { return screen; },
      update() {},
      handleEvents(list) {
        if (Array.isArray(list)) events.push(...list);
      },
      handleIntents() {},
      setModel() {},
      dispose() {},
    },
    getLastData: () => lastData,
  };
}

/** A renderer stub with the frozen interface methods. */
function createStubRenderer() {
  return {
    loadArena() {},
    render() {},
    resize() {},
    getTimeScale: () => 1,
    getStats: () => ({ geometries: 0, textures: 0, drawCalls: 0, pooledActive: 0 }),
    setReducedMotion() {},
    dispose() {},
  };
}

/**
 * An InputSource that fills every human seat with the output of a Normal bot.
 *
 * @param {number} crew number of human seats to drive
 * @param {object} battleRef holder whose `battle` property is read after createBattle returns
 * @param {number} seed base seed for the driver bots
 * @returns {object} InputSource
 */
function createBotDriverInput(crew, battleRef, seed) {
  const devices = Array.from({ length: crew }, (_, index) => `bot:${index}`);
  let matchForBots = null;
  let bots = null;
  return {
    sample() {
      const match = battleRef.battle ? battleRef.battle.getMatch() : null;
      const frames = Array.from({ length: 4 }, () => createInputFrame());
      if (!match) return frames;
      if (match !== matchForBots) {
        matchForBots = match;
        const arena = match.getArena();
        bots = Array.from({ length: crew }, (_, seat) => createBot({
          playerId: seat,
          difficulty: 'normal',
          seed: (seed + Math.imul(seat + 1, 0x9e3779b1)) >>> 0,
          arena,
        }));
      }
      const state = match.getState();
      for (let seat = 0; seat < crew; seat += 1) frames[seat] = bots[seat].think(state);
      return frames;
    },
    pollMenu() { return []; },
    pollDevices() { return []; },
    listDevices() { return [...devices]; },
    assign() {},
    dispose() {},
  };
}

/** In-memory profile storage so the soak never touches files or browser storage. */
function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
  };
}

/** Wraps update() to count updates and record the step time in milliseconds. */
function createTimedFactories(stepTimes, counter) {
  return {
    createMatch(config, deps) {
      const match = createMatch(config, deps);
      const originalUpdate = match.update.bind(match);
      match.update = (frames) => {
        const started = performance.now();
        try {
          return originalUpdate(frames);
        } finally {
          stepTimes.push(performance.now() - started);
          counter.updates += 1;
        }
      };
      return match;
    },
    createSim,
    createBot,
    createBossBrain,
    getArena,
    listArenas,
    createLocalTransport,
    createPressBuffer,
  };
}

test('J8A soak: one-round Battles through createBattle with Normal bots', () => {
  const presets = presetsFromEnv();
  const seeds = seedsFromEnv();
  const arenas = listArenas();
  const rows = matrixRows(presets);
  console.log(
    `[j8a soak] presets=${presets.join(',')} `
    + `seeds=${seeds.map((seed) => `0x${seed.toString(16).padStart(8, '0')}`).join(',')} `
    + `arenas=${arenas.join(',')}`,
  );
  const report = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const { preset, chaos } = rows[rowIndex];
    const arenaId = arenas[rowIndex % arenas.length];
    for (let seedIndex = 0; seedIndex < seeds.length; seedIndex += 1) {
      const runSeed = (seeds[seedIndex] + Math.imul(rowIndex + 1, 0x9e3779b1)) >>> 0;
      const stepTimes = [];
      const counter = { updates: 0 };
      const storage = createMemoryStorage();
      const uiStub = createStubUi();
      const battleRef = { battle: null };
      const battle = createBattle({
        input: createBotDriverInput(4, battleRef, runSeed),
        renderer: createStubRenderer(),
        ui: uiStub.ui,
        seedSource: () => runSeed,
        profileStorage: storage,
        factories: createTimedFactories(stepTimes, counter),
      });
      battleRef.battle = battle;
      const config = toMatchConfig(battleLobby(arenaId, chaos, preset), runSeed);
      uiStub.ui.showScreen('hud');
      battle.handleCommand({ type: 'start', config });
      const startedAt = performance.now();
      let result = null;
      while (!result && counter.updates < MAX_UPDATES) {
        const ticks = Math.min(FRAME_TICKS, MAX_UPDATES - counter.updates);
        battle.advance(ticks * TICK_MS);
        const match = battle.getMatch();
        result = match ? match.getResult() : null;
      }
      const elapsedMs = performance.now() - startedAt;
      const roundEnd = [...uiStub.events].reverse().find((event) => event.type === 'round_end');
      const reason = result ? (roundEnd ? roundEnd.reason : 'unknown') : 'NO_RESULT_AFTER_72000_UPDATES';
      if (!result) battle.handleCommand({ type: 'quit' });
      battle.dispose();
      const mutators = uiStub.events
        .filter((event) => event.type === 'mutator_started')
        .map((event) => event.mutatorId);
      const slowestMs = stepTimes.length > 0
        ? stepTimes.reduce((slowest, value) => (value > slowest ? value : slowest), 0)
        : 0;
      const medianMs = median(stepTimes);
      const ticks = result ? result.ticks : counter.updates;
      const row = {
        preset,
        chaos,
        arena: arenaId,
        seed: runSeed,
        ticks,
        updates: counter.updates,
        reason,
        mutators,
        slowestMs,
        medianMs,
        elapsedMs,
      };
      report.push(row);
      if (!result) {
        console.log(
          `[j8a soak] UNFINISHED preset=${preset} chaos=${chaos} arena=${arenaId} `
          + `seed=0x${runSeed.toString(16).padStart(8, '0')} after=${counter.updates} updates`,
        );
      }
      console.log(
        `[j8a soak] preset=${preset} chaos=${chaos} arena=${arenaId} `
        + `seed=0x${runSeed.toString(16).padStart(8, '0')} ticks=${ticks} `
        + `updates=${counter.updates} reason=${reason} `
        + `mutators=${mutators.length}${mutators.length > 0 ? `(${mutators.join(',')})` : ''} `
        + `slowestMs=${slowestMs.toFixed(3)} medianMs=${medianMs.toFixed(3)} `
        + `elapsedMs=${elapsedMs.toFixed(0)}`,
      );
      if (elapsedMs > MAX_MS) {
        console.log(
          `[j8a soak] SLOW preset=${preset} chaos=${chaos} arena=${arenaId} `
          + `elapsedMs=${elapsedMs.toFixed(0)} over ${MAX_MS} ms; split with J8_PRESETS/J8_SEEDS`,
        );
      }
    }
  }
  console.log(`[j8a soak] summary matches=${report.length} presets=${presets.length} seeds=${seeds.length}`);
  assert.equal(report.length, rows.length * seeds.length);
});
