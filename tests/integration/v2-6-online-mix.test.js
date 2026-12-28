// V2-6c release checks: Version 1 and Version 2 players share one online match
// without sending art data over the relay.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createTable, assertEqualHashes, toMatchConfig, uiEventsOf,
} from './o1-helpers.js';
import { createRenderer } from '../../src/render/index.js';
import { createFakeGlFactory } from '../render/helpers/fake-gl.js';
import { loadRealAssets } from '../render/assets/helpers.js';

const ZERO_COUNTS = Object.freeze({ geometries: 0, materials: 0, textures: 0 });
const WIRE_BANNED = ['.glb', 'assets/v2', '"art"'];

/** Identity comparison that never prints objects on failure. @param {*} a @param {*} b @param {string} message */
function assertSame(a, b, message) {
  assert.ok(a === b, message);
}

/**
 * Asserts a renderer's tracker released every geometry, material and texture.
 * @param {object} renderer real renderer
 * @param {string} label failure context
 * @returns {void}
 */
function assertEmptyTracker(renderer, label) {
  const counts = renderer.tracker.counts();
  assert.equal(counts.geometries, ZERO_COUNTS.geometries, `${label}: geometries`);
  assert.equal(counts.materials, ZERO_COUNTS.materials, `${label}: materials`);
  assert.equal(counts.textures, ZERO_COUNTS.textures, `${label}: textures`);
}

/**
 * Builds the short tidelock config that settles a two-player online match.
 * @param {object} lobby lobby state from the host
 * @param {number} seed match seed
 * @returns {object} valid MatchConfig
 */
function shortTidelockConfig(lobby, seed) {
  const base = toMatchConfig(lobby, seed);
  return {
    ...base,
    arenaId: 'tidelock',
    roundsToWin: 1,
    rules: {
      ...base.rules,
      roundTicks: 360,
      startHearts: 1,
      chaos: 0,
      mutators: [],
      preset: 'none',
      suddenDeath: true,
    },
  };
}

/**
 * Asserts the two renderers really draw different art while a match runs.
 * @param {object} v1Renderer renderer created without assets
 * @param {object} v2Renderer renderer created with latched real assets
 * @param {string} label failure context
 * @returns {void}
 */
function assertArtDiffers(v1Renderer, v2Renderer, label) {
  assert.ok(v1Renderer.arenaRoot, `${label}: V1 arena is loaded`);
  assert.ok(v2Renderer.arenaRoot, `${label}: V2 arena is loaded`);
  assert.equal(v1Renderer.arena.id, 'tidelock', `${label}: V1 arena id`);
  assert.equal(v2Renderer.arena.id, 'tidelock', `${label}: V2 arena id`);
  const v1Art = v1Renderer.arenaRoot.userData.arenaArt;
  const v2Art = v2Renderer.arenaRoot.userData.arenaArt;
  assert.ok(v1Art === null || v1Art === undefined, `${label}: V1 player has no V2 arena art`);
  assert.ok(v2Art !== null && v2Art !== undefined, `${label}: V2 player draws V2 arena art`);
}

/**
 * Asserts the lockstep messages took the expected way, and that no message on either way,
 * relay or direct link, carries a filename, asset path or art field.
 * @param {object} table relay table with sent messages
 * @param {'relay'|'direct'} way how the match messages must have travelled
 * @returns {void}
 */
function assertArtStaysLocal(table, way) {
  const matchMessages = (list) => list.filter(({ text }) => /"type":"(input|hash)"/.test(text)).length;
  const direct = table.world.sent;
  assert.ok(table.sent.length > 0, 'the match sent relay messages');
  assert.ok(matchMessages(way === 'relay' ? table.sent : direct) > 100, `the match ran over the ${way} way`);
  if (way === 'relay') assert.equal(direct.length, 0, 'no direct link was used');
  for (const { text } of [...table.sent, ...direct]) {
    for (const token of WIRE_BANNED) {
      assert.equal(text.includes(token), false, `message leaked ${token}`);
    }
  }
}

/**
 * Checks both apps never entered a final failure phase.
 * @param {object[]} apps online app harnesses
 * @param {string} label failure context
 * @returns {void}
 */
function assertPhasesHealthy(apps, label) {
  for (const app of apps) {
    const phase = app.online.getStatus().phase;
    assert.ok(phase !== 'desync' && phase !== 'closed', `${label}: app ${app.index} phase ${phase}`);
  }
}

/**
 * Checks both players placed at least one bomb according to the delivered events.
 * @param {object[]} apps online app harnesses
 * @returns {void}
 */
function assertBothPlayersBombed(apps) {
  for (const app of apps) {
    const placed = uiEventsOf(app).filter((event) => event.type === 'bomb_placed');
    assert.ok(placed.some((event) => event.ownerId === 0), `app ${app.index}: seat 0 placed a bomb`);
    assert.ok(placed.some((event) => event.ownerId === 1), `app ${app.index}: seat 1 placed a bomb`);
  }
}

test('V1 host and V2 guest finish the same match over a jittery relay', async () => {
  const table = createTable({ seed: 61, relayMs: 40, jitterMs: 15 });
  const v2Assets = await loadRealAssets();
  const v1Renderer = createRenderer({ glFactory: createFakeGlFactory().factory });
  v1Renderer.resize(1280, 720, 1);
  const v2Renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: v2Assets,
  });
  v2Renderer.resize(1280, 720, 1);

  const host = table.addApp({
    devices: ['pad:0'],
    rtc: false, // a direct link would carry the match past the jittery relay
    renderer: v1Renderer,
    onlineOptions: { toMatchConfig: shortTidelockConfig },
  });
  const guest = table.addApp({ devices: ['pad:1'], rtc: false, renderer: v2Renderer });

  await table.serve(host, { wait: 250 });
  const roomCode = host.online.getStatus().roomCode;
  await table.serve(guest, { room: roomCode, wait: 250 });
  host.online.handleCommand({
    type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false },
  });
  host.online.handleCommand({
    type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 },
  });
  await table.ready(host, 350);
  await table.ready(guest, 350);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(250);
  await table.frame([host, guest]);

  const config = host.online.getMatch().getConfig();
  assert.equal(config.arenaId, 'tidelock');
  assert.equal(config.roundsToWin, 1);
  assert.equal(config.rules.roundTicks, 360);
  assert.equal(config.rules.startHearts, 1);
  assert.equal(guest.online.getMatch().getConfig().seed, config.seed);

  host.input.hold('pad:0', 0.9, 0.3);
  guest.input.hold('pad:1', -0.9, 0.3);

  const bothShowedResults = () => host.ui.state.screens.some((call) => call.screen === 'results')
    && guest.ui.state.screens.some((call) => call.screen === 'results');
  let frames = 0;
  let artChecked = false;
  const maxFrames = 6000;
  while (frames < maxFrames && !bothShowedResults()) {
    const liveEnough = host.updates() >= 340 && guest.updates() >= 340;
    if (liveEnough && frames % 25 === 0) {
      host.input.tapBomb('pad:0');
      guest.input.tapBomb('pad:1');
    }
    await table.frame([host, guest]);
    frames += 1;
    assertPhasesHealthy([host, guest], `frame ${frames}`);
    if (!artChecked && host.updates() > 0 && guest.updates() > 0) {
      const hostMatch = host.online.getMatch();
      const guestMatch = guest.online.getMatch();
      if (hostMatch && guestMatch && !hostMatch.getResult() && !guestMatch.getResult()) {
        assertArtDiffers(v1Renderer, v2Renderer, 'V1 host / V2 guest');
        artChecked = true;
      }
    }
  }
  assert.ok(artChecked, 'art was compared while the match ran');
  assert.ok(bothShowedResults(), `results screen missing after ${frames} frames`);
  assertPhasesHealthy([host, guest], 'after results');

  const hostLog = host.matchLogs.at(-1);
  const guestLog = guest.matchLogs.at(-1);
  assert.ok(hostLog.length > 0, 'host logged updates');
  assert.equal(guestLog.length, hostLog.length, 'both logs have the same length');
  assertEqualHashes([host, guest]);
  const hostResult = host.online.getMatch().getResult();
  const guestResult = guest.online.getMatch().getResult();
  assert.ok(hostResult, 'host has a result');
  assert.ok(guestResult, 'guest has a result');
  assert.equal(JSON.stringify(guestResult), JSON.stringify(hostResult), 'results match as JSON text');
  assertBothPlayersBombed([host, guest]);
  assertArtStaysLocal(table, 'relay');

  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0, 'no timer left');
  v1Renderer.dispose();
  v2Renderer.dispose();
  assertEmptyTracker(v1Renderer, 'V1 renderer after dispose');
  assertEmptyTracker(v2Renderer, 'V2 renderer after dispose');
});

test('V2 host and V1 guest stay in step for 600 updates at different frame times', async () => {
  const table = createTable({ seed: 62 });
  const v2Assets = await loadRealAssets();
  const v2Renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: v2Assets,
  });
  v2Renderer.resize(1280, 720, 1);
  const v1Renderer = createRenderer({ glFactory: createFakeGlFactory().factory });
  v1Renderer.resize(1280, 720, 1);

  const host = table.addApp({
    devices: ['pad:0'],
    renderer: v2Renderer,
    onlineOptions: { toMatchConfig: shortTidelockConfig },
  });
  const guest = table.addApp({ devices: ['pad:1'], renderer: v1Renderer });

  await table.serve(host, { wait: 250 });
  const roomCode = host.online.getStatus().roomCode;
  await table.serve(guest, { room: roomCode, wait: 250 });
  host.online.handleCommand({
    type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false },
  });
  host.online.handleCommand({
    type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 },
  });
  await table.ready(host, 350);
  await table.ready(guest, 350);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(250);
  await table.frame([host, guest]);

  const config = host.online.getMatch().getConfig();
  assert.equal(config.arenaId, 'tidelock');
  assert.equal(config.roundsToWin, 1);
  assert.equal(config.rules.roundTicks, 360);
  assert.equal(config.rules.startHearts, 1);

  let artChecked = false;
  await table.runRates([host, guest], [16, 33], (apps) => {
    assertPhasesHealthy(apps, 'runRates');
    if (!artChecked && host.updates() > 0 && guest.updates() > 0) {
      const hostMatch = host.online.getMatch();
      const guestMatch = guest.online.getMatch();
      if (hostMatch && guestMatch && !hostMatch.getResult() && !guestMatch.getResult()) {
        assertArtDiffers(v1Renderer, v2Renderer, 'V2 host / V1 guest');
        artChecked = true;
      }
    }
    return apps.every((app) => app.updates() >= 600);
  }, 30000);
  assert.ok(artChecked, 'art was compared while the match ran');
  assert.ok(host.updates() >= 600, 'host ran 600 updates');
  assert.ok(guest.updates() >= 600, 'guest ran 600 updates');
  assertPhasesHealthy([host, guest], 'after 600 updates');
  assertEqualHashes([host, guest]);
  assertArtStaysLocal(table, 'direct');

  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0, 'no timer left');
  v1Renderer.dispose();
  v2Renderer.dispose();
  assertEmptyTracker(v1Renderer, 'V1 renderer after dispose');
  assertEmptyTracker(v2Renderer, 'V2 renderer after dispose');
});
