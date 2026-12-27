// Run by hand: node --import ./tools/three-loader.mjs tests/integration/o1-online.soak.js
// Twelve whole two-peer online matches, every finished arena, two rounds, Normal bots on the
// sticks and a 60 ms jittery relay. Prints ticks, stalls and the final hash of every match.
import assert from 'node:assert/strict';

import { listArenas } from '../../src/arenas/index.js';
import { createBot } from '../../src/ai/index.js';
import { hashState } from '../../src/contracts/types.js';
import { createTable, FRAME_MS, toMatchConfig } from './o1-helpers.js';

const MATCH_COUNT = 12;
const ROUNDS_TO_WIN = 2;
const ROUND_TICKS = 360;
const RELAY_MS = 60;
const JITTER_MS = 20;

/**
 * Builds a short two-round config for one soak arena.
 * @param {string} arenaId finished arena id
 * @returns {(lobby: object, seed: number) => object} config override
 */
function soakToMatchConfig(arenaId) {
  return (lobby, seed) => {
    const base = toMatchConfig(lobby, seed);
    return {
      ...base,
      arenaId,
      roundsToWin: ROUNDS_TO_WIN,
      rules: {
        ...base.rules,
        roundTicks: ROUND_TICKS,
        startHearts: 1,
        chaos: 0,
        mutators: [],
        preset: 'none',
        suddenDeath: true,
      },
    };
  };
}

/**
 * Puts a Normal bot at one local device's stick. The bot thinks once per sampled tick on the
 * current match state and returns its frame for the app's own seat.
 * @param {object} app app harness
 * @param {string} deviceId local device id
 * @param {number} seat local seat index
 * @param {number} seed match seed
 * @returns {void}
 */
function attachDriverBot(app, deviceId, seat, seed) {
  const originalSample = app.input.sample.bind(app.input);
  let driver = null;
  let sourceArena = null;
  app.input.sample = () => {
    const match = app.online.getMatch();
    if (match && !match.getResult()) {
      const arena = match.getArena();
      if (driver === null || sourceArena !== arena) {
        sourceArena = arena;
        driver = createBot({
          playerId: seat,
          difficulty: 'normal',
          seed: (seed + seat) >>> 0,
          arena: structuredClone(arena),
        });
      }
      app.input.setFrame(deviceId, driver.think(match.getState()));
    } else {
      app.input.clearFrame(deviceId);
    }
    return originalSample();
  };
}

/**
 * Runs one whole soak match and returns its report line.
 * @param {number} index match number, from zero
 * @param {string} arenaId arena for this match
 * @returns {Promise<object>} match report
 */
async function runSoakMatch(index, arenaId) {
  const table = createTable({
    seed: 9000 + index * 17 + arenaId.length,
    relayMs: RELAY_MS,
    jitterMs: JITTER_MS,
  });
  const host = table.addApp({
    devices: ['pad:0'],
    onlineOptions: { toMatchConfig: soakToMatchConfig(arenaId) },
  });
  const guest = table.addApp({ devices: ['pad:1'] });
  await table.serve(host, { wait: 250 });
  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code, wait: 250 });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  await table.ready(host, 350);
  await table.ready(guest, 350);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(250);
  await table.frame([host, guest]);
  const config = host.online.getMatch().getConfig();
  assert.equal(config.arenaId, arenaId);
  assert.equal(config.roundsToWin, ROUNDS_TO_WIN);
  assert.equal(guest.online.getMatch().getConfig().seed, config.seed);

  attachDriverBot(host, 'pad:0', 0, config.seed);
  attachDriverBot(guest, 'pad:1', 1, config.seed);

  let maxStall = 0;
  let stalledFrames = 0;
  let frames = 0;
  let done = false;
  const limit = 60000;
  while (frames < limit && !done) {
    await table.frame([host, guest]);
    frames += 1;
    for (const app of [host, guest]) {
      const status = app.online.getStatus();
      if (Number.isFinite(status.stalledTicks)) {
        maxStall = Math.max(maxStall, status.stalledTicks);
      }
      if (status.phase === 'stalled') stalledFrames += 1;
    }
    done = host.online.getStatus().phase === 'lobby'
      && guest.online.getStatus().phase === 'lobby'
      && host.ui.state.screens.some((call) => call.screen === 'results')
      && guest.ui.state.screens.some((call) => call.screen === 'results');
  }
  assert.equal(done, true, `match ${index + 1} on ${arenaId} did not finish in ${limit} frames`);

  const hostMatch = host.online.getMatch();
  const guestMatch = guest.online.getMatch();
  const hostLog = host.matchLogs.at(-1);
  const guestLog = guest.matchLogs.at(-1);
  const shared = Math.min(hostLog.length, guestLog.length);
  assert.ok(shared > 0, 'no ticks ran');
  for (let tick = 0; tick < shared; tick += 1) {
    assert.equal(guestLog[tick], hostLog[tick], `match ${index + 1}: hash differs at update ${tick}`);
  }
  assert.deepEqual(hostMatch.getResult(), guestMatch.getResult());
  const hash = hashState(hostMatch.getState());
  assert.equal(hash, hashState(guestMatch.getState()));
  const updates = host.updates();
  assert.equal(updates, guest.updates());
  const result = hostMatch.getResult();
  const rounds = hostMatch.getView().round;
  const report = {
    match: index + 1,
    arenaId,
    seed: config.seed,
    ticks: updates,
    resultTicks: result ? result.ticks : null,
    rounds,
    stalls: maxStall,
    stalledFrames,
    hash,
    frames,
  };
  table.closeAll();
  await table.advance(100);
  assert.equal(table.clock.count(), 0);
  return report;
}

async function main() {
  const arenas = [...listArenas()];
  console.log(`soak: ${MATCH_COUNT} matches, ${arenas.length} arenas, ${ROUNDS_TO_WIN} rounds, `
    + `${RELAY_MS} ms relay with ${JITTER_MS} ms jitter, bots at both sticks`);
  const reports = [];
  for (let index = 0; index < MATCH_COUNT; index += 1) {
    const arenaId = arenas[index % arenas.length];
    const report = await runSoakMatch(index, arenaId);
    reports.push(report);
    console.log(
      `match ${String(report.match).padStart(2, '0')}: arena=${report.arenaId} seed=${report.seed} `
      + `ticks=${report.ticks} resultTicks=${report.resultTicks} rounds=${report.rounds} `
      + `stalls=${report.stalls} (${report.stalledFrames} stalled app-frames) hash=${report.hash}`,
    );
  }
  const tickSum = reports.reduce((sum, report) => sum + report.ticks, 0);
  const stallMax = Math.max(...reports.map((report) => report.stalls));
  console.log(`soak done: ${reports.length} matches, ${tickSum} total ticks, max stall ${stallMax} ticks`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
