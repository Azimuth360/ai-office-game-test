// Helpers for the O1 online-session integration tests: a fake relay on the real room
// manager, a virtual clock, fake devices/renderer/sound/UI, and app harnesses.
import assert from 'node:assert/strict';

import { BUTTON, MAX_PLAYERS, TICK_RATE } from '../../src/contracts/constants.js';
import { createInputFrame, hashState, rngNext } from '../../src/contracts/types.js';
import { createMatch, reduceLobby, canStart, toMatchConfig } from '../../src/modes/index.js';
import { createSim } from '../../src/sim/index.js';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { createPressBuffer } from '../../src/net/index.js';
import { createOnline } from '../../src/app/online.js';
import { createUI } from '../../src/ui/index.js';
import { createRoomManager } from '../../tools/relay/rooms.mjs';
import { createFakeClock, createRtcWorld } from '../net/client/fake-rtc.js';
import { createFakeDom } from '../ui/helpers/fake-dom.js';

export const FRAME_MS = 1000 / TICK_RATE;
export { createFakeClock, createRtcWorld };

/**
 * A Node fake InputSource with per-device held sticks and queued menu intents.
 * @param {string[]} [devices] initial local device ids
 * @returns {object} fake input source with test controls
 */
export function createFakeInput(devices = ['pad:0']) {
  const deviceSet = new Set(devices);
  const assignments = new Map();
  const held = new Map();
  const pendingPress = new Map();
  const rawFrames = new Map();
  const deviceQueue = [];
  const menuQueue = [];
  const counts = { pollMenu: 0, pollDevices: 0, sample: 0, assign: 0 };
  const assignCalls = [];

  const source = {
    counts,
    assignments,
    assignCalls,
    addDevice(deviceId) { deviceSet.add(deviceId); },
    removeDevice(deviceId) { deviceSet.delete(deviceId); },
    queue(deviceId, intent, { press = 0, menu = true } = {}) {
      deviceQueue.push({ deviceId, intent });
      if (menu) menuQueue.push(intent);
      if (press) pendingPress.set(deviceId, (pendingPress.get(deviceId) ?? 0) | press);
    },
    confirm(deviceId, { pressBomb = false, menu = true } = {}) {
      source.queue(deviceId, 'confirm', { press: pressBomb ? BUTTON.BOMB : 0, menu });
    },
    intent(deviceId, intent, { pressBomb = false, menu = true } = {}) {
      source.queue(deviceId, intent, { press: pressBomb ? BUTTON.BOMB : 0, menu });
    },
    tapBomb(deviceId) {
      pendingPress.set(deviceId, (pendingPress.get(deviceId) ?? 0) | BUTTON.BOMB);
    },
    hold(deviceId, moveX, moveZ) {
      held.set(deviceId, { moveX, moveZ });
    },
    setFrame(deviceId, frame) {
      rawFrames.set(deviceId, frame && typeof frame === 'object' ? { ...frame } : null);
    },
    clearFrame(deviceId) { rawFrames.delete(deviceId); },
    clearPending(deviceId) { pendingPress.set(deviceId, 0); },
    sample() {
      counts.sample += 1;
      const frames = new Array(MAX_PLAYERS).fill(null);
      for (const [seat, deviceId] of assignments) {
        if (typeof deviceId !== 'string' || !deviceId) continue;
        const raw = rawFrames.get(deviceId);
        if (raw && typeof raw === 'object') {
          frames[seat] = createInputFrame({
            moveX: Number.isFinite(raw.moveX) ? raw.moveX : 0,
            moveZ: Number.isFinite(raw.moveZ) ? raw.moveZ : 0,
            held: (raw.held ?? 0) >>> 0,
            pressed: ((raw.pressed ?? 0) | (pendingPress.get(deviceId) ?? 0)) >>> 0,
          });
          pendingPress.set(deviceId, 0);
          continue;
        }
        const move = held.get(deviceId) ?? { moveX: 0, moveZ: 0 };
        const pressed = pendingPress.get(deviceId) ?? 0;
        frames[seat] = createInputFrame({ moveX: move.moveX, moveZ: move.moveZ, pressed });
      }
      for (const deviceId of [...pendingPress.keys()]) pendingPress.set(deviceId, 0);
      return frames;
    },
    pollMenu() {
      counts.pollMenu += 1;
      return menuQueue.splice(0);
    },
    pollDevices() {
      counts.pollDevices += 1;
      return deviceQueue.splice(0);
    },
    listDevices() { return [...deviceSet].sort(); },
    assign(seat, deviceId) {
      counts.assign += 1;
      assignCalls.push([seat, deviceId]);
      if (!Number.isInteger(seat) || seat < 0 || seat >= MAX_PLAYERS) return;
      if (deviceId === null || deviceId === undefined) {
        assignments.delete(seat);
        return;
      }
      if (typeof deviceId !== 'string' || deviceId.length === 0) return;
      for (const [otherSeat, id] of [...assignments]) {
        if (otherSeat !== seat && id === deviceId) assignments.delete(otherSeat);
      }
      assignments.set(seat, deviceId);
    },
    dispose() {},
  };
  return source;
}

/**
 * A fake Renderer that records arena loads and every rendered frame.
 * @param {{timeScale?: () => number}} [options] optional hitstop time scale
 * @returns {object} fake renderer
 */
export function createFakeRenderer(options = {}) {
  const renderer = {
    loads: [],
    renderFrames: [],
    resizeCalls: 0,
    disposed: false,
    disposeCalls: 0,
    loadArena(arena) { renderer.loads.push(arena); },
    render(frame) { renderer.renderFrames.push(frame); },
    resize() { renderer.resizeCalls += 1; },
    getTimeScale: () => (typeof options.timeScale === 'function' ? options.timeScale() : 1),
    getStats: () => ({ geometries: 0, textures: 0, drawCalls: 7, pooledActive: 0 }),
    setReducedMotion() {},
    dispose() {
      renderer.disposeCalls += 1;
      renderer.disposed = true;
    },
  };
  return renderer;
}

/**
 * A fake sound controller recording every call and delivered event.
 * @returns {object} fake sound
 */
export function createFakeSound() {
  const sound = {
    calls: [],
    events: [],
    eventCalls: 0,
    arenas: [],
    music: [],
    cues: [],
    update() { sound.calls.push('update'); },
    handleEvents(events, state) {
      sound.calls.push('handleEvents');
      sound.eventCalls += 1;
      if (Array.isArray(events)) sound.events.push(...events);
      sound.lastState = state;
    },
    setArena(arenaId) {
      sound.calls.push('setArena');
      sound.arenas.push(arenaId);
    },
    setMusic(state) {
      sound.calls.push('setMusic');
      if (sound.music.at(-1) !== state) sound.music.push(state);
    },
    playCue(name, data) {
      sound.calls.push('playCue');
      sound.cues.push({ name, data });
    },
    setVolume() {},
    setMuted() {},
    setNightMode() {},
    updateCalls: 0,
    dispose() { sound.calls.push('dispose'); },
  };
  return sound;
}

/**
 * A minimal UI double that records model pushes, screens, events and updates.
 * @returns {object} fake UI plus inspection helpers
 */
export function createFakeUi() {
  const state = {
    screen: 'title',
    model: { lobby: null, startConfig: null, net: null, arenas: null },
    screens: [],
    events: [],
    eventCalls: 0,
    updates: [],
    intents: [],
    modelCalls: 0,
    disposeCalls: 0,
    commandHandler: null,
  };
  const ui = {
    state,
    showScreen(screen, data) {
      state.screen = screen;
      state.screens.push({ screen, data });
    },
    getScreen: () => state.screen,
    update(simState, view) {
      state.updates.push({ state: simState, view });
    },
    handleEvents(events) {
      state.eventCalls += 1;
      if (Array.isArray(events)) state.events.push(...events);
    },
    handleIntents(entries) {
      const list = Array.isArray(entries) ? entries : [entries];
      state.intents.push(...list);
      if (typeof state.commandHandler === 'function') {
        for (const entry of list) state.commandHandler(entry);
      }
    },
    setModel(partial) {
      state.modelCalls += 1;
      state.model = { ...state.model, ...partial };
    },
    dispose() { state.disposeCalls += 1; },
  };
  return ui;
}

/**
 * Builds one valid battle MatchConfig with real sim and bots.
 * @param {object} [over] fields to override
 * @returns {object} valid MatchConfig
 */
export function makeConfig(over = {}) {
  const base = {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    seed: 0x51a7c0de,
    slots: createSlots4(['human', 'human', 'off', 'off']),
    roundsToWin: 1,
    campaignId: null,
    stage: 0,
    rules: {
      roundTicks: 360,
      startHearts: 1,
      chaos: 0,
      mutators: [],
      suddenDeath: true,
      friendlyFire: true,
      classicStats: false,
      preset: 'none',
      startTier: 1,
      bridgeRestoreTicks: 0,
    },
  };
  const merged = { ...base, ...over };
  return merged;
}

/** Local copy of the four-slot helper so tests do not depend on UI fixtures. */
function createSlots4(kinds, difficulty = 'normal') {
  return kinds.map((kind, index) => ({
    kind,
    charId: ['tuggs', 'pipla', 'mox', 'dob'][index % 4],
    palette: 0,
    team: index,
    difficulty,
    assist: 'off',
    startHearts: null,
    loadout: null,
  }));
}

/**
 * Builds the shared relay table: fake WebSocket sockets around the real room manager
 * on one virtual clock, with fake direct peer connections.
 * @param {{seed?: number, relayMs?: number, openDelay?: number}} [options] table options
 * @returns {object} table harness
 */
export function createTable({ seed = 1, relayMs = 20, openDelay = 5, jitterMs = 0 } = {}) {
  const clock = createFakeClock();
  const world = createRtcWorld(clock);
  const rng = { rng: seed >>> 0 };
  const jitterRng = { rng: (seed ^ 0x9e3779b9) >>> 0 };
  const manager = createRoomManager({
    now: clock.now,
    randomInt: (n) => Math.floor(rngNext(rng) * n),
  });
  const table = {
    clock, world, manager, relayMs, openDelay, jitterMs,
    sockets: [], conns: new Map(), nextConn: 0, attempts: 0, seedValue: seed * 1000,
    apps: [], sent: [], relayed: [], closedActions: [],
    failConnections: false, neverOpen: false, badUrl: null,
  };

  table.applyActions = (actions) => {
    for (const action of actions) {
      let delay = table.relayMs;
      if (table.jitterMs > 0 && typeof action.text === 'string') {
        try {
          const parsed = JSON.parse(action.text);
          const type = parsed && parsed.msg ? parsed.msg.type : null;
          if (['input', 'hash', 'drop', 'signal'].includes(type)) {
            delay += Math.floor(rngNext(jitterRng) * (table.jitterMs + 1));
          }
        } catch {
          // Only relay text passes through here.
        }
      }
      table.clock.setTimeout(() => {
        if (Object.hasOwn(action, 'close')) {
          table.closedActions.push(action);
          const sock = table.conns.get(action.close);
          if (sock) sock.serverClose(action.reason);
          return;
        }
        const sock = table.conns.get(action.to);
        if (!sock || sock.readyState !== 1) return;
        try {
          const parsed = JSON.parse(action.text);
          if (parsed && typeof parsed === 'object' && !Object.hasOwn(parsed, 'close')) {
            table.relayed.push({
              at: table.clock.now(), from: parsed.from, type: parsed.msg?.type, msg: parsed.msg,
            });
          }
        } catch {
          // Only relay text passes through here.
        }
        sock.onmessage?.({ data: action.text });
      }, delay);
    }
  };

  class FakeWebSocket {
    constructor(url) {
      if (table.badUrl !== null && url === table.badUrl) throw new Error('bad relay address');
      if (table.failConnections) {
        table.attempts += 1;
        throw new Error('relay unreachable');
      }
      table.attempts += 1;
      this.url = url;
      this.readyState = 0;
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      this.connId = table.nextConn;
      table.nextConn += 1;
      this.openTimerId = null;
      this.closedByUser = false;
      table.sockets.push(this);
      table.conns.set(this.connId, this);
      if (table.neverOpen) return;
      this.openTimerId = table.clock.setTimeout(() => {
        this.openTimerId = null;
        if (this.readyState !== 0) return;
        table.applyActions(table.manager.connect(this.connId, `addr-${this.connId}`));
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.onopen?.({});
      }, table.openDelay);
    }

    send(text) {
      if (this.readyState !== 1) throw new Error('socket is not open');
      table.sent.push({ connId: this.connId, text });
      table.applyActions(table.manager.receive(this.connId, text));
    }

    close() {
      if (this.closedByUser) return;
      this.closedByUser = true;
      if (this.openTimerId !== null) {
        table.clock.clearTimeout(this.openTimerId);
        this.openTimerId = null;
      }
      if (this.readyState === 3) return;
      this.readyState = 3;
      table.applyActions(table.manager.disconnect(this.connId));
    }

    serverClose(reason) {
      if (this.readyState === 3) return;
      if (this.openTimerId !== null) {
        table.clock.clearTimeout(this.openTimerId);
        this.openTimerId = null;
      }
      this.readyState = 3;
      this.onclose?.({ reason, code: 1008 });
    }
  }
  table.FakeWebSocket = FakeWebSocket;
  table.advance = (ms) => clock.advance(ms);

  /**
   * Adds one online app with its fake input, renderer, sound and UI.
   * @param {object} [options] app options
   * @returns {object} app harness
   */
  table.addApp = ({
    devices = [`pad:${table.apps.length}`],
    rtc = true,
    localSeats = 1,
    realUi = false,
    renderer = null,
    sound = null,
    ui = null,
    input = null,
    factoryOverrides = {},
    onlineOptions = {},
  } = {}) => {
    const index = table.apps.length;
    const app = {
      index, devices, sockets: [], online: null, statuses: [], screenCalls: [],
      matchLogs: [], hashes: [], innerMatches: [], botsCreated: [], pressBuffers: 0,
      disposed: false,
    };
    app.input = input ?? createFakeInput(devices);
    app.renderer = renderer ?? createFakeRenderer();
    app.sound = sound ?? createFakeSound();
    app.fixture = { commands: [], events: [], model: { lobby: null, startConfig: null, net: null, arenas: null } };

    if (ui !== null) {
      app.ui = ui;
    } else if (realUi) {
      const dom = createFakeDom();
      app.dom = dom;
      let model = {
        lobby: null, startConfig: null, net: null, arenas: null,
      };
      let onlineRef = null;
      const real = createUI({
        root: dom.root,
        onCommand: (command) => {
          app.fixture.commands.push(command);
          if (onlineRef) onlineRef.handleCommand(command);
        },
      });
      app.realUi = real;
      const origShow = real.showScreen.bind(real);
      real.showScreen = (screen, data) => {
        app.screenCalls.push({ screen, data });
        origShow(screen, data);
      };
      const origSetModel = real.setModel.bind(real);
      real.setModel = (partial) => {
        app.fixture.model = { ...app.fixture.model, ...partial };
        origSetModel(partial);
      };
      const origHandleEvents = real.handleEvents.bind(real);
      real.handleEvents = (events) => {
        app.fixture.events.push(...(Array.isArray(events) ? events : []));
        origHandleEvents(events);
      };
      app.ui = real;
      onlineRef = null;
      app.realUiOnlineRef = (next) => { onlineRef = next; };
    } else {
      app.ui = createFakeUi();
    }

    class AppWebSocket extends FakeWebSocket {
      constructor(url) {
        super(url);
        app.sockets.push(this);
      }
    }

    const wrapMatch = (config, deps) => {
      const inner = typeof factoryOverrides.createMatch === 'function'
        ? factoryOverrides.createMatch(config, deps)
        : createMatch(config, deps);
      app.innerMatches.push(inner);
      const log = [];
      app.matchLogs.push(log);
      app.hashes = log;
      const wrapped = {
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
      return wrapped;
    };
    const wrapBot = (args) => {
      app.botsCreated.push({ ...args });
      if (typeof factoryOverrides.createBot === 'function') return factoryOverrides.createBot(args);
      return createBot(args);
    };
    const factories = {
      createMatch: wrapMatch,
      createSim: factoryOverrides.createSim ?? createSim,
      createBot: wrapBot,
      createBossBrain: factoryOverrides.createBossBrain ?? createBossBrain,
      getArena: factoryOverrides.getArena ?? getArena,
      listArenas: factoryOverrides.listArenas ?? listArenas,
      createPressBuffer: (() => {
        app.pressBuffers += 1;
        return (factoryOverrides.createPressBuffer ?? createPressBuffer)();
      }),
    };

    const online = createOnline({
      input: app.input,
      renderer: app.renderer,
      ui: app.ui,
      sound: app.sound,
      reduceLobby,
      canStart,
      toMatchConfig,
      createSeed: () => {
        table.seedValue += 1;
        return table.seedValue;
      },
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      WebSocket: AppWebSocket,
      RTCPeerConnection: rtc ? world.peerConnection(index) : null,
      localSeats,
      factories,
      ...onlineOptions,
    });
    app.online = online;
    if (realUi) app.realUiOnlineRef(online);
    app.updates = () => {
      const match = app.online.getMatch();
      if (!match) return 0;
      return typeof match.updateCount === 'function' ? match.updateCount() : 0;
    };
    table.apps.push(app);
    return app;
  };

  table.dropPeer = (app, reason = '') => {
    const sock = app.sockets.at(-1);
    if (!sock || sock.readyState === 3) return;
    sock.readyState = 3;
    if (sock.openTimerId !== null) {
      table.clock.clearTimeout(sock.openTimerId);
      sock.openTimerId = null;
    }
    table.applyActions(table.manager.disconnect(sock.connId));
    sock.onclose?.({ reason, code: 1006 });
  };

  /**
   * Opens or joins a room for one app.
   * @param {object} app app harness
   * @param {{relay?: string, room?: string|null, wait?: number}} [options] relay options
   * @returns {Promise<object>} the app
   */
  table.serve = async (app, { relay = 'relay.test', room = null, wait = 150 } = {}) => {
    assert.equal(app.online.handleCommand({ type: 'online', relay, room }), true);
    await table.advance(wait);
    app.online.advance(FRAME_MS);
    return app;
  };

  /**
   * Marks every human seat owned by the app ready.
   * @param {object} app app harness
   * @param {number} [ms] virtual time to wait after ready actions
   * @returns {Promise<void>}
   */
  table.ready = async (app, ms = 250) => {
    app.online.advance(FRAME_MS);
    const model = app.realUi ? app.fixture.model : app.ui.state.model;
    const lobby = model && model.lobby;
    if (lobby && Array.isArray(lobby.seats)) {
      for (let seat = 0; seat < lobby.seats.length; seat += 1) {
        const entry = lobby.seats[seat];
        const own = entry && entry.kind === 'human'
          && !(typeof entry.deviceId === 'string' && entry.deviceId.startsWith('peer:'));
        if (own && !entry.ready) {
          app.online.handleCommand({
            type: 'lobby',
            lobby: { type: 'setReady', seat, value: true },
          });
        }
      }
    }
    await table.advance(ms);
    app.online.advance(FRAME_MS);
  };

  /**
   * Advances virtual time and runs one frame for every app in the list.
   * @param {object|object[]} apps app or list of apps
   * @param {number} [dtMs] virtual frame time
   * @returns {Promise<object[]>} returned frame from each app
   */
  table.frame = async (apps = table.apps, dtMs = FRAME_MS) => {
    const list = Array.isArray(apps) ? apps : [apps];
    await table.advance(dtMs);
    return list.map((app) => app.online.advance(dtMs));
  };

  /**
   * Runs a number of frames for a list of apps.
   * @param {object|object[]} apps app or list
   * @param {number} count frame count
   * @param {number} [dtMs] frame time
   * @returns {Promise<void>}
   */
  table.frames = async (apps, count, dtMs = FRAME_MS) => {
    const list = Array.isArray(apps) ? apps : [apps];
    for (let i = 0; i < count; i += 1) await table.frame(list, dtMs);
  };

  /**
   * Runs frames until every app has at least `ticks` match updates.
   * @param {object} apps app or list
   * @param {number} ticks target updates
   * @param {number} [limit] maximum frames
   * @param {number} [dtMs] frame time
   * @returns {Promise<void>}
   */
  table.play = async (apps, ticks, limit = ticks * 5, dtMs = FRAME_MS) => {
    const list = Array.isArray(apps) ? apps : [apps];
    for (let i = 0; i < limit && !list.every((app) => app.updates() >= ticks); i += 1) {
      await table.frame(list, dtMs);
    }
    const counts = list.map((app) => app.updates());
    assert.ok(counts.every((n) => n >= ticks), `stuck at ${counts} after ${clock.now()} ms`);
  };

  /**
   * Runs apps at different frame times on the shared virtual clock.
   * @param {object[]} apps app list
   * @param {number[]} frameTimesMs one frame time per app
   * @param {(apps: object[]) => boolean} until stop predicate
   * @param {number} maxMs virtual time cap
   * @returns {Promise<void>}
   */
  table.runRates = async (apps, frameTimesMs, until, maxMs = 60000) => {
    const start = clock.now();
    const next = apps.map((_, index) => start + frameTimesMs[index]);
    while (clock.now() - start < maxMs && !until(apps)) {
      const due = Math.min(...next);
      if (due > start + maxMs) break;
      await table.advance(Math.max(0, due - clock.now()));
      for (let index = 0; index < apps.length; index += 1) {
        while (next[index] <= clock.now() + 1e-9) {
          apps[index].online.advance(frameTimesMs[index]);
          next[index] += frameTimesMs[index];
        }
      }
    }
    if (!until(apps)) throw new Error(`runRates stalled at ${clock.now() - start} ms`);
  };

  table.closeAll = () => {
    for (const app of table.apps) app.online.dispose();
    assert.equal(table.world.open().length, 0);
  };

  return table;
}

/**
 * Waits for pending virtual timers to settle.
 * @param {object} table relay table
 * @param {number} [ms] virtual wait
 * @returns {Promise<void>}
 */
export async function settle(table, ms = 50) {
  await table.advance(ms);
}

/**
 * Asserts every app in the list recorded the same hash on every shared update.
 * @param {object[]} apps app harnesses with per-match hash logs
 * @param {number} [count] prefix length
 * @returns {void}
 */
export function assertEqualHashes(apps, count) {
  const logs = apps.map((app) => app.hashes);
  const shared = count ?? Math.min(...logs.map((log) => log.length));
  assert.ok(shared > 0, 'no updates ran');
  for (let tick = 0; tick < shared; tick += 1) {
    const expected = logs[0][tick];
    for (let index = 1; index < apps.length; index += 1) {
      assert.equal(logs[index][tick], expected, `hash differs at update ${tick} on app ${apps[index].index}`);
    }
  }
}

/** Returns the model from either fake or real UI fixture. */
export function modelOf(app) {
  return app.realUi ? app.fixture.model : app.ui.state.model;
}

/** Returns the list of events delivered to either fake or real UI. */
export function uiEventsOf(app) {
  return app.realUi ? app.fixture.events : app.ui.state.events;
}

/** Returns the model setModel call count for fake or real spy UI. */
export function modelCallsOf(app) {
  if (!app.realUi) return app.ui.state.modelCalls;
  return app.modelCalls ?? app.fixture.modelCalls ?? 0;
}

/** Exported for tests that need a direct config without the lobby. */
export { reduceLobby, canStart, toMatchConfig };
