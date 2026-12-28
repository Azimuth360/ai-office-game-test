// Long real-match soak for J8D: Normal bots drive the human seats through createBattle
// across all twelve campaign stages in campaign order, carrying power-ups and hearts
// through the campaign twists. Up to eight tries per stage and 72,000 updates per try.
// It prints per stage: clears, tries, median seconds, stars; and per campaign: finished
// or the stage where it stopped. Verify runs only *.test.js, so run this by hand. Keep
// each command under two minutes by choosing crew, campaign and seeds from the environment:
//   J8D_CREW=1 J8D_CAMPAIGN=fuse-gauntlet J8D_SEEDS=0x51a7c0de \
//     node --import ./tools/three-loader.mjs --test tests/integration/j8d-three-campaigns.soak.js
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBattle } from '../../src/app/battle.js';
import { campaignRegistry } from '../../src/campaigns/index.js';
import { validateEvent } from '../../src/contracts/events.js';
import { createInputFrame, createLobbyState } from '../../src/contracts/types.js';
import { createBot } from '../../src/ai/index.js';
import { carrySlots } from '../../src/modes/campaign-run.js';
import { applyResult, PROFILE_STORAGE_KEY, saveProfile } from '../../src/modes/profile.js';
import { toMatchConfig } from '../../src/modes/index.js';

const TICK_MS = 1000 / 60;
const FRAME_TICKS = 5;
const MAX_FRAMES = 14400; // 72,000 updates per try
const MAX_TRIES = 8;
const CHARS = ['tuggs', 'pipla', 'mox', 'dob'];

/** Reads a comma-separated crew list from J8D_CREW or J8D_CREWS. */
function crewsFromEnv() {
  const raw = process.env.J8D_CREW ?? process.env.J8D_CREWS ?? '1';
  const values = raw.split(',').map((part) => Number(part.trim()))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= 4);
  return values.length > 0 ? [...new Set(values)] : [1];
}

/** Reads the selected campaigns in campaign order from J8D_CAMPAIGN or J8D_CAMPAIGNS. */
function campaignsFromEnv() {
  const raw = process.env.J8D_CAMPAIGN ?? process.env.J8D_CAMPAIGNS ?? 'all';
  const parts = raw.split(',').map((part) => part.trim()).filter((part) => part !== '');
  if (parts.length === 0 || parts.includes('all')) return [...campaignRegistry];
  const selected = campaignRegistry.filter((campaign) => parts.includes(campaign.id));
  return selected.length > 0 ? selected : [...campaignRegistry];
}

/** Reads a comma-separated seed list from J8D_SEEDS or J8D_SEED. */
function seedsFromEnv() {
  const raw = process.env.J8D_SEEDS ?? process.env.J8D_SEED ?? '0x51a7c0de';
  const values = raw.split(',').map((part) => {
    const value = Number(part.trim());
    return Number.isFinite(value) ? value >>> 0 : null;
  }).filter((value) => value !== null);
  return values.length > 0 ? [...new Set(values)] : [0x51a7c0de];
}

/** Returns the median of a numeric list, or 0 when empty. */
function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** Builds a ready campaign lobby for one stage with the given crew size. */
function stageLobby(campaignId, stageIndex, crew) {
  const campaign = campaignRegistry.find((entry) => entry.id === campaignId);
  const stage = campaign.stages[stageIndex];
  const seats = Array.from({ length: 4 }, (_, index) => (index < crew
    ? {
      kind: 'human',
      deviceId: `bot:${index}`,
      charId: CHARS[index],
      palette: 0,
      team: 0,
      difficulty: 'normal',
      assist: 'off',
      ready: true,
    }
    : {
      kind: 'off',
      deviceId: null,
      charId: CHARS[index],
      palette: 0,
      team: 0,
      difficulty: 'normal',
      assist: 'off',
      ready: false,
    }));
  return createLobbyState({
    seats,
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: stage.arenaId,
    campaignId,
    stage: stageIndex,
    botFill: false,
    roundsToWin: 3,
  });
}

/** A UI stub that records the last screen, clear data and model. */
function createStubUi() {
  let screen = 'title';
  let lastData = null;
  let model = {};
  return {
    ui: {
      showScreen(next, data) {
        screen = next;
        lastData = data ?? null;
      },
      getScreen() { return screen; },
      update() {},
      handleEvents() {},
      handleIntents() {},
      setModel(partial) {
        if (partial && typeof partial === 'object') model = { ...model, ...partial };
      },
      dispose() {},
    },
    getLastData: () => lastData,
    getModel: () => model,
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

/** Parses the saved profile text from storage. */
function savedProfile(storage) {
  const text = storage.getItem(PROFILE_STORAGE_KEY);
  return text ? JSON.parse(text) : null;
}

/**
 * Asserts the profile holds each processed stage reward exactly when a granting stage
 * was cleared.
 *
 * @param {object} profile saved ProfileState
 * @param {object[]} processed processed campaign/stage pairs
 * @param {Set<string>} credited stage ids that were cleared or force-cleared
 * @param {string} label failure context
 */
function assertRewardsMatchClears(profile, processed, credited, label) {
  const unlocked = profile && Array.isArray(profile.unlocked) ? profile.unlocked : [];
  for (const entry of processed) {
    for (const key of entry.stage.rewards) {
      const shouldHold = processed.some((other) => credited.has(other.stage.id)
        && other.stage.rewards.includes(key));
      assert.equal(
        unlocked.includes(key),
        shouldHold,
        `${label}: profile holds ${key} exactly when its stage was cleared`,
      );
    }
  }
}

test('J8D soak: all selected campaigns in campaign order through createBattle with Normal bots', () => {
  const crews = crewsFromEnv();
  const campaigns = campaignsFromEnv();
  const seeds = seedsFromEnv();
  console.log(
    `[j8d soak] crews=${crews.join(',')} `
    + `campaigns=${campaigns.map((campaign) => campaign.id).join(',')} `
    + `seeds=${seeds.map((seed) => `0x${seed.toString(16)}`).join(',')}`,
  );
  for (const crew of crews) {
    for (const runSeed of seeds) {
      const report = [];
      const storage = createMemoryStorage();
      const processed = [];
      const credited = new Set();
      const runStarted = Date.now();
      for (const campaign of campaigns) {
        const forcedStages = [];
        let totalTries = 0;
        let actualClears = 0;
        let totalStars = 0;
        let previousResult = null;
        const campaignStarted = Date.now();
        for (let stageIndex = 0; stageIndex < campaign.stages.length; stageIndex += 1) {
          const stage = campaign.stages[stageIndex];
          const attemptSeconds = [];
          let tries = 0;
          let cleared = false;
          let stars = 0;
          let lastTicks = 0;
          let lastResult = null;
          let lastConfig = null;
          let stageMs = 0;
          const uiStub = createStubUi();
          const battleRef = { battle: null };
          const input = createBotDriverInput(crew, battleRef, runSeed);
          const battle = createBattle({
            input,
            renderer: createStubRenderer(),
            ui: uiStub.ui,
            seedSource: () => runSeed,
            profileStorage: storage,
          });
          battleRef.battle = battle;
          for (let attempt = 0; attempt < MAX_TRIES && !cleared; attempt += 1) {
            tries += 1;
            const matchSeed = (
              runSeed
              + Math.imul(campaign.stages.length + stageIndex + 1, 0x9e3779b1)
              + Math.imul(attempt + 1, 0x85ebca6b)
              + Math.imul(campaignRegistry.indexOf(campaign) + 1, 0xc2b2ae35)
            ) >>> 0;
            const rawConfig = toMatchConfig(
              stageLobby(campaign.id, stageIndex, crew),
              matchSeed,
            );
            const carriedSlots = carrySlots(
              campaign,
              stageIndex,
              rawConfig.slots,
              previousResult,
            );
            const config = { ...rawConfig, slots: carriedSlots };
            lastConfig = config;
            uiStub.ui.showScreen('hud');
            battle.handleCommand({ type: 'start', config });
            const attemptStarted = Date.now();
            let frames = 0;
            let result = null;
            while (frames < MAX_FRAMES) {
              const frame = battle.advance(FRAME_TICKS * TICK_MS);
              frames += 1;
              if (frame && Array.isArray(frame.events)) {
                for (const event of frame.events) {
                  assert.deepEqual(
                    validateEvent(event),
                    [],
                    `crew=${crew} seed=0x${runSeed.toString(16)} campaign=${campaign.id} `
                    + `stage=${stage.id} invalid event ${JSON.stringify(event)}`,
                  );
                }
              }
              const match = battle.getMatch();
              result = match ? match.getResult() : null;
              if (result) break;
            }
            stageMs += Date.now() - attemptStarted;
            assert.ok(
              result,
              `crew=${crew} seed=0x${runSeed.toString(16)} campaign=${campaign.id} `
              + `stage=${stage.id} attempt=${attempt + 1}: every started match ends`,
            );
            attemptSeconds.push(Math.max(0, result.ticks) / 60);
            lastTicks = result.ticks;
            lastResult = result;
            if (result.cleared === true) {
              cleared = true;
              const data = uiStub.getLastData();
              stars = data && typeof data.stars === 'number' ? data.stars : 0;
            }
          }
          battle.dispose();
          totalTries += tries;
          processed.push({ stage, campaignId: campaign.id });
          if (cleared) credited.add(stage.id);
          let profile = savedProfile(storage);
          assertRewardsMatchClears(
            profile,
            processed,
            credited,
            `crew=${crew} seed=0x${runSeed.toString(16)} campaign=${campaign.id}`,
          );
          let resultForNext = lastResult;
          if (cleared) {
            actualClears += 1;
            totalStars += stars;
          } else {
            console.log(
              `[j8d soak] crew=${crew} seed=0x${runSeed.toString(16).padStart(8, '0')} `
              + `campaign=${campaign.id} stage=${stage.id} LOST after ${tries} tries; `
              + `continuing from a profile with ${stage.id} cleared`,
            );
            const forcedResult = {
              ...lastResult,
              cleared: true,
              winnerTeam: 0,
              medals: Array.isArray(lastResult.medals) ? lastResult.medals : [],
            };
            const base = savedProfile(storage);
            const forced = applyResult(base, forcedResult, {
              slots: lastConfig.slots,
              campaigns: campaignRegistry,
            });
            saveProfile(storage, forced);
            profile = savedProfile(storage);
            credited.add(stage.id);
            assertRewardsMatchClears(
              profile,
              processed,
              credited,
              `crew=${crew} seed=0x${runSeed.toString(16)} campaign=${campaign.id} `
              + `(forced ${stage.id})`,
            );
            forcedStages.push(stage.id);
            resultForNext = forcedResult;
          }
          const row = {
            crew,
            seed: runSeed,
            campaignId: campaign.id,
            stage,
            stageId: stage.id,
            clears: cleared ? 1 : 0,
            tries,
            stars,
            medianSeconds: median(attemptSeconds),
            ticks: lastTicks,
            ms: stageMs,
            result: resultForNext,
          };
          report.push(row);
          previousResult = resultForNext;
          console.log(
            `[j8d soak] crew=${crew} seed=0x${runSeed.toString(16).padStart(8, '0')} `
            + `campaign=${campaign.id} stage=${row.stageId} clears=${row.clears} `
            + `tries=${row.tries} medianSec=${row.medianSeconds.toFixed(1)} `
            + `stars=${row.stars} ticks=${row.ticks} ms=${row.ms.toFixed(0)}`,
          );
        }
        const campaignMs = Date.now() - campaignStarted;
        const stageRows = report.filter((row) => row.campaignId === campaign.id);
        const status = forcedStages.length > 0
          ? `stopped at ${forcedStages[0]}`
          : 'finished';
        console.log(
          `[j8d soak] campaign=${campaign.id} crew=${crew} `
          + `seed=0x${runSeed.toString(16).padStart(8, '0')} status=${status} `
          + `stages=${stageRows.length} clears=${actualClears} `
          + `forced=${forcedStages.length} tries=${totalTries} `
          + `stars=${totalStars} ms=${campaignMs.toFixed(0)}`,
        );
      }
      const runMs = Date.now() - runStarted;
      const rows = report.length;
      console.log(
        `[j8d soak] summary crew=${crew} seed=0x${runSeed.toString(16).padStart(8, '0')} `
        + `stages=${rows} clears=${report.reduce((sum, row) => sum + row.clears, 0)} `
        + `forced=${report.filter((row) => row.clears === 0).length} `
        + `stars=${report.reduce((sum, row) => sum + row.stars, 0)} `
        + `ms=${runMs.toFixed(0)}`,
      );
    }
  }
});
