// Helpers for the J8B online-menu integration tests: a play app on the real battle, online
// and UI modules with a fake DOM, renderer, input, audio and the o1 fake relay table.
import assert from 'node:assert/strict';

import { NET } from '../../src/contracts/net.js';
import { hashState } from '../../src/contracts/types.js';
import { createMatch } from '../../src/modes/index.js';
import { createSim } from '../../src/sim/index.js';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { createLocalTransport, createPressBuffer } from '../../src/net/index.js';
import { createPlay } from '../../src/app/play.js';
import { createUI } from '../../src/ui/index.js';
import { createFakeDom } from '../ui/helpers/fake-dom.js';
import {
  FRAME_MS, createFakeInput, createFakeRenderer, createTable,
} from './o1-helpers.js';

export { FRAME_MS, createFakeInput, createFakeRenderer, createTable };

/**
 * Builds a fake AudioSystem that records every call, including music and cues.
 *
 * @returns {object} fake audio system with inspection arrays
 */
export function createFakeAudio() {
  const audio = {
    calls: [],
    music: [],
    cues: [],
    volumes: [],
    muted: [],
    arenas: [],
    updates: 0,
    events: 0,
    disposeCalls: 0,
    unlockCalls: 0,
    nightMode: [],
    unlock() {
      audio.unlockCalls += 1;
      audio.calls.push('unlock');
      return Promise.resolve();
    },
    update() {
      audio.updates += 1;
      audio.calls.push('update');
    },
    handleEvents() {
      audio.events += 1;
      audio.calls.push('handleEvents');
    },
    setMusic(state) {
      audio.calls.push(['setMusic', state]);
      audio.music.push(state);
    },
    setArena(arenaId) {
      audio.calls.push(['setArena', arenaId]);
      audio.arenas.push(arenaId);
    },
    playCue(name, data) {
      audio.calls.push(['playCue', name]);
      audio.cues.push({ name, data });
    },
    setVolume(bus, value) {
      audio.calls.push(['setVolume', bus, value]);
      audio.volumes.push({ bus, value });
    },
    setMuted(value) {
      audio.calls.push(['setMuted', value]);
      audio.muted.push(value);
    },
    setNightMode(on) {
      audio.calls.push(['setNightMode', on]);
      audio.nightMode.push(on);
    },
    getStats: () => ({ voices: 0, fuseVoices: 0, music: audio.music.at(-1) ?? 'menu' }),
    dispose() {
      audio.disposeCalls += 1;
      audio.calls.push('dispose');
    },
  };
  return audio;
}

/**
 * A minimal UI-shaped bridge used before createUI returns, mirroring main.js.
 *
 * @returns {{ui: object, attach: (realUi: object) => void}} bridge and attach hook
 */
function createUiBridge() {
  let realUi = null;
  const pendingModels = [];
  const pendingClearLeave = [];
  const ui = {
    showScreen: (...args) => realUi?.showScreen(...args),
    getScreen: () => (realUi ? realUi.getScreen() : 'title'),
    update: (...args) => realUi?.update(...args),
    handleEvents: (...args) => realUi?.handleEvents(...args),
    handleIntents: (...args) => realUi?.handleIntents(...args),
    setModel: (partial) => {
      if (realUi) realUi.setModel(partial);
      else pendingModels.push(partial);
    },
    onCampaignClearLeave: (handler) => {
      if (typeof handler !== 'function') return;
      if (realUi && typeof realUi.onCampaignClearLeave === 'function') {
        realUi.onCampaignClearLeave(handler);
      } else {
        pendingClearLeave.push(handler);
      }
    },
    dispose: () => realUi?.dispose(),
  };
  return {
    ui,
    attach(nextUi) {
      realUi = nextUi;
      for (const partial of pendingModels.splice(0)) realUi.setModel(partial);
      if (typeof realUi.onCampaignClearLeave === 'function') {
        for (const handler of pendingClearLeave.splice(0)) {
          realUi.onCampaignClearLeave(handler);
        }
      } else {
        pendingClearLeave.length = 0;
      }
    },
  };
}

/**
 * Adds one app driven through createPlay and the real UI on the shared relay table.
 *
 * @param {object} table table from createTable
 * @param {object} [options] devices, rtc, storage, controlsHint and profile storage
 * @returns {object} play app harness
 */
export function addPlayApp(table, {
  devices = null,
  rtc = true,
  storage = null,
  profileStorage = null,
  controlsHint = { hidden: false, textContent: '' },
} = {}) {
  const index = table.apps.length;
  const app = {
    index,
    devices: devices ?? [`pad:${index}`],
    input: null,
    renderer: null,
    audio: null,
    dom: null,
    ui: null,
    play: null,
    sockets: [],
    matches: [],
    matchLogs: [],
    commands: [],
    screenCalls: [],
    setModelCalls: [],
    reducedMotion: [],
    model: { lobby: null, startConfig: null, net: null, arenas: null },
    controlsHint,
  };
  app.input = createFakeInput(app.devices);
  app.renderer = createFakeRenderer();
  const setReducedMotion = app.renderer.setReducedMotion.bind(app.renderer);
  app.renderer.setReducedMotion = (on) => {
    app.reducedMotion.push(on);
    setReducedMotion(on);
  };
  app.audio = createFakeAudio();
  app.dom = createFakeDom();

  const wrapMatch = (config, deps) => {
    const inner = createMatch(config, deps);
    const log = [];
    app.matches.push(inner);
    app.matchLogs.push(log);
    return {
      update(inputs) {
        const events = inner.update(inputs);
        log.push(hashState(inner.getState()));
        return events;
      },
      snapshot: () => inner.snapshot(),
      getState: () => inner.getState(),
      getView: () => inner.getView(),
      getResult: () => inner.getResult(),
      getArena: () => inner.getArena(),
      getConfig: () => config,
      dispose: () => inner.dispose(),
      updateCount: () => log.length,
    };
  };
  const factories = {
    createMatch: wrapMatch,
    createSim,
    createBot,
    createBossBrain,
    getArena,
    listArenas,
    createLocalTransport,
    createPressBuffer,
  };

  class AppWebSocket extends table.FakeWebSocket {
    constructor(url) {
      super(url);
      app.sockets.push(this);
    }
  }

  let seed = (table.seedValue + index * 100000) >>> 0;
  const nextSeed = () => {
    seed = (seed + 1) >>> 0;
    return seed;
  };
  const bridge = createUiBridge();
  app.play = createPlay({
    input: app.input,
    renderer: app.renderer,
    ui: bridge.ui,
    audio: app.audio,
    seedSource: nextSeed,
    factories,
    now: table.clock.now,
    overlay: null,
    controlsHint: app.controlsHint,
    bomb: null,
    profileStorage,
    online: {
      createSeed: nextSeed,
      now: table.clock.now,
      setTimeout: table.clock.setTimeout,
      clearTimeout: table.clock.clearTimeout,
      WebSocket: AppWebSocket,
      RTCPeerConnection: rtc ? table.world.peerConnection(index) : null,
    },
  });

  const realUi = createUI({
    root: app.dom.root,
    storage,
    onCommand: (command) => {
      app.commands.push(command);
      app.play.handleCommand(command);
    },
  });
  const setModel = realUi.setModel.bind(realUi);
  realUi.setModel = (partial) => {
    app.setModelCalls.push(partial);
    app.model = { ...app.model, ...partial };
    setModel(partial);
  };
  const showScreen = realUi.showScreen.bind(realUi);
  realUi.showScreen = (screen, data) => {
    app.screenCalls.push({ screen, data });
    showScreen(screen, data);
  };
  app.ui = realUi;
  bridge.attach(realUi);
  table.apps.push(app);
  return app;
}

/**
 * Advances the virtual clock and runs one frame on every app in the list.
 * o1-helpers' table.frame targets app.online.advance, so play apps use this instead.
 *
 * @param {object} table relay table
 * @param {object|object[]} apps app or list
 * @param {number} [dtMs] frame time
 * @returns {Promise<object[]>} frame returned by every app
 */
export async function frame(table, apps, dtMs = FRAME_MS) {
  const list = Array.isArray(apps) ? apps : [apps];
  await table.advance(dtMs);
  return list.map((app) => app.play.advance(dtMs));
}

/**
 * Runs a number of frames for a list of play apps.
 *
 * @param {object} table relay table
 * @param {object|object[]} apps app or list
 * @param {number} count frame count
 * @param {number} [dtMs] frame time
 * @returns {Promise<void>}
 */
export async function frames(table, apps, count, dtMs = FRAME_MS) {
  const list = Array.isArray(apps) ? apps : [apps];
  for (let index = 0; index < count; index += 1) await frame(table, list, dtMs);
}

/**
 * Runs frames until a predicate holds, or throws after a limit.
 *
 * @param {object} table relay table
 * @param {object|object[]} apps app or list
 * @param {() => boolean} predicate stop condition
 * @param {{limit?: number, label?: string}} [options] wait options
 * @returns {Promise<void>}
 */
export async function waitFor(table, apps, predicate, { limit = 600, label = 'condition' } = {}) {
  const list = Array.isArray(apps) ? apps : [apps];
  for (let index = 0; index < limit; index += 1) {
    if (predicate()) return;
    await frame(table, list);
  }
  throw new Error(`waitFor timed out waiting for ${label}`);
}

/**
 * Queues one device menu intent on an app and runs one frame for the group.
 *
 * @param {object} table relay table
 * @param {object} app target app
 * @param {object|object[]} apps app or list that advances this frame
 * @param {string} intent MenuIntent
 * @param {string|null} [deviceId] device that pressed, defaults to the app's first device
 * @returns {Promise<void>}
 */
export async function press(table, app, apps, intent, deviceId = app.devices[0]) {
  if (intent === 'confirm') app.input.confirm(deviceId);
  else app.input.intent(deviceId, intent);
  await frame(table, apps);
}

/**
 * Presses the same intent several times, one frame each.
 *
 * @param {object} table relay table
 * @param {object} app target app
 * @param {object|object[]} apps app or list
 * @param {string} intent MenuIntent
 * @param {number} count repetitions
 * @param {string|null} [deviceId] device that pressed
 * @returns {Promise<void>}
 */
export async function pressMany(table, app, apps, intent, count, deviceId = app.devices[0]) {
  for (let index = 0; index < count; index += 1) {
    await press(table, app, apps, intent, deviceId);
  }
}

/**
 * Navigates title -> mode select -> Online using menu intents.
 *
 * @param {object} table relay table
 * @param {object} app target app
 * @param {object|object[]} apps app or list
 * @param {string} deviceId device that presses
 * @returns {Promise<void>}
 */
export async function openOnlineMenu(table, app, apps, deviceId = app.devices[0]) {
  assert.equal(app.ui.getScreen(), 'title');
  await press(table, app, apps, 'confirm', deviceId);
  assert.equal(app.ui.getScreen(), 'modeSelect');
  await pressMany(table, app, apps, 'down', 2, deviceId);
  await press(table, app, apps, 'confirm', deviceId);
  assert.equal(app.ui.getScreen(), 'online');
}

/**
 * Creates a room through the Online screen menu and waits for its room code.
 *
 * @param {object} table relay table
 * @param {object} host host app
 * @param {object|object[]} apps app or list
 * @param {string} deviceId device that chooses Create room
 * @returns {Promise<string>} room code
 */
export async function createRoomViaMenu(table, host, apps, deviceId = host.devices[0]) {
  await openOnlineMenu(table, host, apps, deviceId);
  await press(table, host, apps, 'confirm', deviceId);
  await waitFor(table, apps, () => (
    host.model.net && host.model.net.phase === 'lobby'
    && typeof host.model.net.roomCode === 'string' && host.model.net.roomCode.length > 0
    && host.model.lobby !== null && host.model.lobby !== undefined
  ), { label: 'host room lobby' });
  return host.model.net.roomCode;
}

/**
 * Joins a room with a five-character code through the gamepad code entry menu.
 *
 * @param {object} table relay table
 * @param {object} guest guest app
 * @param {object|object[]} apps app or list
 * @param {string} deviceId device that joins
 * @param {string} code five-character room code
 * @returns {Promise<void>}
 */
export async function joinRoomViaMenu(table, guest, apps, deviceId, code) {
  await openOnlineMenu(table, guest, apps, deviceId);
  await press(table, guest, apps, 'down', deviceId);
  await press(table, guest, apps, 'confirm', deviceId);
  const alphabet = NET.roomCodeAlphabet;
  for (const ch of code) {
    const position = alphabet.indexOf(ch);
    assert.ok(position >= 0, `code character ${ch} is in the alphabet`);
    const downs = position + 1;
    const ups = alphabet.length - position;
    if (ups < downs) await pressMany(table, guest, apps, 'up', ups, deviceId);
    else await pressMany(table, guest, apps, 'down', downs, deviceId);
    await press(table, guest, apps, 'confirm', deviceId);
  }
  await waitFor(table, apps, () => (
    guest.model.net && guest.model.net.phase === 'lobby'
    && guest.model.lobby !== null && guest.model.lobby !== undefined
  ), { label: 'guest room lobby' });
}

/**
 * Marks every human seat of both models as present, so a room is fully joined.
 *
 * @param {object[]} apps app list
 * @param {number} count expected human count
 * @returns {boolean} true when every model shows that many human seats
 */
export function roomHasHumans(apps, count) {
  return apps.every((app) => {
    const lobby = app.model && app.model.lobby;
    if (!lobby || !Array.isArray(lobby.seats)) return false;
    return lobby.seats.filter((seat) => seat && seat.kind === 'human').length === count;
  });
}

/**
 * Opens the shared lobby screen from the Online room view.
 *
 * @param {object} table relay table
 * @param {object} app target app
 * @param {object|object[]} apps app or list
 * @param {string} deviceId device that presses
 * @returns {Promise<void>}
 */
export async function enterLobbyScreen(table, app, apps, deviceId = app.devices[0]) {
  assert.equal(app.ui.getScreen(), 'online');
  await press(table, app, apps, 'confirm', deviceId);
  assert.equal(app.ui.getScreen(), 'lobby');
}

/**
 * Turns Bot fill off and Rounds to 1 through the lobby Setup screen.
 *
 * @param {object} table relay table
 * @param {object} app target app
 * @param {object|object[]} apps app or list
 * @param {string} deviceId device that drives the menu
 * @returns {Promise<void>}
 */
export async function setRoomRulesViaSetup(table, app, apps, deviceId = app.devices[0]) {
  assert.equal(app.ui.getScreen(), 'lobby');
  // Seat card rows: Character, Colour, Assist, Ready, Setup, Start.
  await pressMany(table, app, apps, 'down', 4, deviceId);
  await press(table, app, apps, 'confirm', deviceId);
  assert.equal(app.ui.getScreen(), 'setup');
  // Setup rows: Team mode, Arena, Rounds, Bot fill, ...
  await pressMany(table, app, apps, 'down', 3, deviceId);
  await press(table, app, apps, 'left', deviceId); // Bot fill off
  await press(table, app, apps, 'up', deviceId); // Rounds
  await pressMany(table, app, apps, 'left', 2, deviceId); // 3 -> 1
  await press(table, app, apps, 'back', deviceId);
  assert.equal(app.ui.getScreen(), 'lobby');
}

/**
 * Toggles the own seat ready from the lobby seat card's initial Character focus.
 *
 * @param {object} table relay table
 * @param {object} app target app
 * @param {object|object[]} apps app or list
 * @param {string} deviceId own device
 * @returns {Promise<void>}
 */
export async function readySeatInLobby(table, app, apps, deviceId = app.devices[0]) {
  assert.equal(app.ui.getScreen(), 'lobby');
  await pressMany(table, app, apps, 'down', 3, deviceId);
  await press(table, app, apps, 'right', deviceId);
}

/**
 * Presses the own card's Start row after that card's Ready row was toggled.
 *
 * @param {object} table relay table
 * @param {object} app host app
 * @param {object|object[]} apps app or list
 * @param {string} deviceId own device
 * @returns {Promise<void>}
 */
export async function startFromReadyInLobby(table, app, apps, deviceId = app.devices[0]) {
  await pressMany(table, app, apps, 'down', 2, deviceId);
  await press(table, app, apps, 'confirm', deviceId);
}

/**
 * Brings two play apps from title through menus into a started online Battle.
 * Optionally turns bots off and rounds to one so tests finish quickly.
 *
 * @param {object} table relay table
 * @param {object} host host app
 * @param {object} guest guest app
 * @param {object} [options] device ids and rule setup toggle
 * @returns {Promise<{roomCode: string}>} room facts
 */
export async function startOnlineBattleViaMenu(table, host, guest, {
  hostDevice = host.devices[0],
  guestDevice = guest.devices[0],
  configure = true,
} = {}) {
  const apps = [host, guest];
  const roomCode = await createRoomViaMenu(table, host, apps, hostDevice);
  await joinRoomViaMenu(table, guest, apps, guestDevice, roomCode);
  await waitFor(table, apps, () => roomHasHumans(apps, 2), { label: 'both seats joined' });
  await enterLobbyScreen(table, host, apps, hostDevice);
  await enterLobbyScreen(table, guest, apps, guestDevice);
  if (configure) {
    await setRoomRulesViaSetup(table, host, apps, hostDevice);
    await waitFor(table, apps, () => apps.every((app) => (
      app.model.lobby && app.model.lobby.botFill === false && app.model.lobby.roundsToWin === 1
    )), { label: 'room rules' });
  }
  await readySeatInLobby(table, host, apps, hostDevice);
  await readySeatInLobby(table, guest, apps, guestDevice);
  await waitFor(table, apps, () => (
    host.model.startConfig !== null && host.model.startConfig !== undefined
    && apps.every((app) => {
      const lobby = app.model.lobby;
      return lobby && lobby.seats.every((seat) => seat.kind !== 'human' || seat.ready === true);
    })
  ), { label: 'both players ready' });
  await startFromReadyInLobby(table, host, apps, hostDevice);
  await waitFor(table, apps, () => apps.every((app) => (
    app.play.isOnline() && app.play.getMatch() !== null && app.ui.getScreen() === 'hud'
  )), { label: 'online match start' });
  return { roomCode };
}

/**
 * Runs frames with opposite moving sticks until both apps reach the tick count.
 *
 * @param {object} table relay table
 * @param {object} host host app
 * @param {object} guest guest app
 * @param {string} hostDevice host stick device
 * @param {string} guestDevice guest stick device
 * @param {number} ticks target match updates
 * @returns {Promise<void>}
 */
export async function playMovingSticks(table, host, guest, hostDevice, guestDevice, ticks) {
  const apps = [host, guest];
  const updates = (app) => {
    if (app.play.getMatch() === null) return 0;
    const log = app.matchLogs.at(-1);
    return log ? log.length : 0;
  };
  for (let index = 0; index < ticks * 6; index += 1) {
    const direction = index % 8 < 4 ? 1 : -1;
    host.input.hold(hostDevice, direction, 0);
    guest.input.hold(guestDevice, 0, direction);
    await frame(table, apps);
    if (updates(host) >= ticks && updates(guest) >= ticks) return;
  }
  throw new Error(`moving sticks stalled at ${updates(host)}/${updates(guest)} updates`);
}

/**
 * Walks one player's stick outward until every app shows the results screen.
 *
 * @param {object} table relay table
 * @param {object[]} apps app list (two online players)
 * @param {object} mover app whose seat walks out
 * @param {string} moverDevice mover's own device
 * @param {object} other the other app
 * @param {string} otherDevice the other app's device
 * @returns {Promise<void>}
 */
export async function playToResultsViaSticks(table, apps, mover, moverDevice, other, otherDevice) {
  other.input.hold(otherDevice, 0, 0);
  await waitFor(table, apps, () => (
    apps.every((app) => {
      const match = app.play.getMatch();
      return match !== null && match.getView().phase === 'playing';
    })
  ), { label: 'playing before walking out' });
  const seat = [...mover.input.assignments.keys()][0] ?? 0;
  for (let index = 0; index < 6000; index += 1) {
    if (apps.every((app) => app.ui.getScreen() === 'results')) return;
    if (index % 15 === 0) {
      const match = mover.play.getMatch();
      const state = match ? match.getState() : null;
      const me = state && Array.isArray(state.players)
        ? state.players.find((player) => player.id === seat)
        : null;
      const x = me ? me.pos.x : -1;
      const z = me ? me.pos.z : 0;
      if (Math.abs(x) >= Math.abs(z)) {
        mover.input.hold(moverDevice, x === 0 ? 1 : Math.sign(x), 0);
      } else {
        mover.input.hold(moverDevice, 0, z === 0 ? 1 : Math.sign(z));
      }
    }
    await frame(table, apps);
  }
  throw new Error('walking out did not reach the results screen');
}

/**
 * Starts a couch Battle from the title screen using menu intents and one device.
 *
 * @param {object} table relay table
 * @param {object} app target app
 * @param {object|object[]} apps app or list
 * @param {string} deviceId device that plays
 * @returns {Promise<object>} the started couch match
 */
export async function startCouchBattleViaMenu(table, app, apps, deviceId = app.devices[0]) {
  assert.equal(app.ui.getScreen(), 'title');
  await press(table, app, apps, 'confirm', deviceId);
  assert.equal(app.ui.getScreen(), 'modeSelect');
  await press(table, app, apps, 'confirm', deviceId); // Battle
  assert.equal(app.ui.getScreen(), 'lobby');
  await press(table, app, apps, 'confirm', deviceId); // join the open seat
  await waitFor(table, apps, () => {
    const lobby = app.model.lobby;
    return Boolean(lobby && lobby.seats.some((seat) => seat.kind === 'human'
      && seat.deviceId === deviceId));
  }, { label: 'couch seat joined' });
  await readySeatInLobby(table, app, apps, deviceId);
  await waitFor(table, apps, () => (
    app.model.startConfig !== null && app.model.startConfig !== undefined
  ), { label: 'couch start config' });
  await startFromReadyInLobby(table, app, apps, deviceId);
  await waitFor(table, apps, () => (
    app.play.getMatch() !== null && app.ui.getScreen() === 'hud'
  ), { label: 'couch match start' });
  return app.play.getMatch();
}

/**
 * Disposes every play app in the table and checks timers and connections are gone.
 *
 * @param {object} table relay table
 * @param {object[]} apps play apps to dispose
 * @returns {Promise<void>}
 */
export async function closePlayTable(table, apps) {
  for (const app of apps) app.play.dispose();
  await table.advance(500);
  assert.equal(table.clock.count(), 0);
  assert.equal(table.world.open().length, 0);
  for (const app of apps) {
    for (const socket of app.sockets) assert.notEqual(socket.readyState, 1, 'no socket stays open');
  }
}
