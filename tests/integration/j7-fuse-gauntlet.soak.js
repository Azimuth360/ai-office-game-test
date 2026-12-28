// Long real-match soak for J7: all four Fuse Gauntlet stages fuse-1 to fuse-4 in a row
// through createBattle, with carried power-ups and Normal bots on the human seats. Up to
// five tries per stage; there is no pass band, it prints clears, tries, stars and median
// seconds per stage. Verify runs only *.test.js, so run this by hand. Keep each command
// under two minutes by choosing crew and seeds from the environment:
//   J7_CREW=1 J7_SEEDS=0x51a7c0de,0x0badf00d node --import ./tools/three-loader.mjs --test tests/integration/j7-fuse-gauntlet.soak.js
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBattle } from '../../src/app/battle.js';
import { campaignRegistry } from '../../src/campaigns/index.js';
import { validateEvent } from '../../src/contracts/events.js';
import { createInputFrame, createLobbyState } from '../../src/contracts/types.js';
import { createBot } from '../../src/ai/index.js';
import { toMatchConfig } from '../../src/modes/index.js';

const TICK_MS = 1000 / 60;
const FRAME_TICKS = 5;
const MAX_FRAMES = 14400; // 72,000 updates per try: a match still running then counts as a bug
const MAX_TRIES = 5;
const CHARS = ['tuggs', 'pipla', 'mox', 'dob'];
const CAMPAIGN_ID = 'fuse-gauntlet';
const STAGES = [0, 1, 2, 3];

/** Reads a comma-separated crew list from J7_CREW or J7_CREWS. */
function crewsFromEnv() {
  const raw = process.env.J7_CREW ?? process.env.J7_CREWS ?? '1,4';
  const values = raw.split(',').map((part) => Number(part.trim()))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= 4);
  return values.length > 0 ? values : [1, 4];
}

/** Reads a comma-separated seed list from J7_SEEDS or J7_SEED. */
function seedsFromEnv() {
  const raw = process.env.J7_SEEDS ?? process.env.J7_SEED
    ?? '0x51a7c0de,0x0badf00d,0x12345678,0xc0ffee42,0x9e3779b1';
  const values = raw.split(',').map((part) => {
    const value = Number(part.trim());
    return Number.isFinite(value) ? value >>> 0 : null;
  }).filter((value) => value !== null);
  return values.length > 0 ? values : [0x51a7c0de];
}

/** Returns the median of a numeric list, or 0 when empty. */
function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** Builds a ready campaign lobby with the given crew size. */
function stageLobby(stageIndex, crew) {
  const campaign = campaignRegistry.find((entry) => entry.id === CAMPAIGN_ID);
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
    campaignId: CAMPAIGN_ID,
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

test('J7 soak: fuse-1 to fuse-4 in a row through createBattle with Normal bots on the human seats', () => {
  const crews = crewsFromEnv();
  const seeds = seedsFromEnv();
  console.log(`[j7 soak] crews=${crews.join(',')} seeds=${seeds.map((seed) => `0x${seed.toString(16)}`).join(',')}`);
  const report = [];
  for (const crew of crews) {
    for (const runSeed of seeds) {
      const storage = createMemoryStorage();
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
      const runRows = [];
      let stagesCleared = 0;
      let totalTries = 0;
      const startedAt = Date.now();
      for (const stageIndex of STAGES) {
        const stage = campaignRegistry.find((entry) => entry.id === CAMPAIGN_ID).stages[stageIndex];
        let tries = 0;
        let cleared = false;
        let stars = 0;
        let ticks = 0;
        const attemptSeconds = [];
        let stageMs = 0;
        for (let attempt = 0; attempt < MAX_TRIES && !cleared; attempt += 1) {
          tries += 1;
          const matchSeed = (runSeed
            + Math.imul(stageIndex + 1, 0x9e3779b1)
            + Math.imul(attempt + 1, 0x85ebca6b)) >>> 0;
          const config = toMatchConfig(stageLobby(stageIndex, crew), matchSeed);
          uiStub.ui.showScreen('hud');
          battle.handleCommand({ type: 'start', config });
          assert.ok(
            battle.getMatch(),
            `crew=${crew} seed=0x${runSeed.toString(16)} stage=${stage.id} attempt=${attempt + 1}: match started`,
          );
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
                  `crew=${crew} seed=0x${runSeed.toString(16)} stage=${stage.id} invalid event ${JSON.stringify(event)}`,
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
            `crew=${crew} seed=0x${runSeed.toString(16)} stage=${stage.id} attempt=${attempt + 1}: match ended by itself`,
          );
          ticks = result.ticks;
          attemptSeconds.push(Math.max(0, result.ticks) / 60);
          const data = uiStub.getLastData();
          if (result.cleared === true) {
            cleared = true;
            stars = data && typeof data.stars === 'number' ? data.stars : 0;
          }
        }
        totalTries += tries;
        if (cleared) {
          stagesCleared += 1;
        }
        const row = {
          crew,
          seed: runSeed,
          stage: stage.id,
          clears: cleared ? 1 : 0,
          tries,
          stars,
          medianSeconds: median(attemptSeconds),
          ticks,
          ms: stageMs,
        };
        report.push(row);
        runRows.push(row);
        console.log(
          `[j7 soak] crew=${crew} seed=0x${runSeed.toString(16).padStart(8, '0')} `
          + `stage=${row.stage} clears=${row.clears} tries=${row.tries} `
          + `stars=${row.stars} `
          + `medianSec=${row.medianSeconds.toFixed(1)} `
          + `ticks=${row.ticks} ms=${row.ms.toFixed(0)}`,
        );
      }
      const runMs = Date.now() - startedAt;
      const fuse4 = runRows.find((row) => row.stage === 'fuse-4');
      const fuse4Cleared = Boolean(fuse4 && fuse4.clears === 1);
      const profile = uiStub.getModel().profile;
      const unlocked = profile && Array.isArray(profile.unlocked) ? profile.unlocked : [];
      const hasGildy = unlocked.includes('char:gildy');
      assert.equal(
        hasGildy,
        fuse4Cleared,
        `crew=${crew} seed=0x${runSeed.toString(16)}: profile holds Gildy exactly when fuse-4 was cleared`,
      );
      console.log(
        `[j7 soak] summary crew=${crew} seed=0x${runSeed.toString(16).padStart(8, '0')} `
        + `stages=${STAGES.length} clears=${stagesCleared} tries=${totalTries} `
        + `stars=${runRows.reduce((sum, row) => sum + row.stars, 0)} `
        + `gildy=${hasGildy ? 'yes' : 'no'} ms=${runMs.toFixed(0)}`,
      );
      battle.dispose();
    }
  }
  assert.equal(report.length, crews.length * seeds.length * STAGES.length);
});
