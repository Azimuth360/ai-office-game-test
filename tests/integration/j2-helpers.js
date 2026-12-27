// Shared fakes and harness for the J2 couch battle integration tests.
import { BUTTON, MAX_PLAYERS, TICK_RATE } from '../../src/contracts/constants.js';
import { assertImplements } from '../../src/contracts/interfaces.js';
import { createInputFrame } from '../../src/contracts/types.js';
import { createSim } from '../../src/sim/index.js';
import { createMatch } from '../../src/modes/index.js';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { createLocalTransport, createPressBuffer } from '../../src/net/index.js';
import { createUI } from '../../src/ui/index.js';
import { createBattle } from '../../src/app/battle.js';
import { createFakeDom } from '../ui/helpers/fake-dom.js';

export const TICK_MS = 1000 / TICK_RATE;

/**
 * A Node fake of the couch input manager. Like the real one, one menu press is queued in
 * both pollMenu and pollDevices, while sample drains pending button presses.
 *
 * @returns {object} fake InputSource with test controls
 */
export function createFakeInput() {
  const devices = new Set();
  const assignments = new Map();
  const assignCalls = [];
  const deviceQueue = [];
  const menuQueue = [];
  const pendingPress = new Map();
  const held = new Map();
  const counts = { pollDevices: 0, pollMenu: 0, sample: 0 };
  let disposed = false;
  let disposeCalls = 0;

  const source = {
    counts,
    assignments,
    assignCalls,
    addDevice(deviceId) { devices.add(deviceId); },
    queue(deviceId, intent, { press = 0, menu = true } = {}) {
      devices.add(deviceId);
      deviceQueue.push({ deviceId, intent });
      if (menu) menuQueue.push(intent);
      if (press) pendingPress.set(deviceId, (pendingPress.get(deviceId) ?? 0) | press);
    },
    confirm(deviceId, { pressBomb = true, menu = true } = {}) {
      source.queue(deviceId, 'confirm', { press: pressBomb ? BUTTON.BOMB : 0, menu });
    },
    intent(deviceId, intent, { pressBomb = false, menu = true } = {}) {
      source.queue(deviceId, intent, { press: pressBomb ? BUTTON.BOMB : 0, menu });
    },
    tapBomb(deviceId) {
      pendingPress.set(deviceId, (pendingPress.get(deviceId) ?? 0) | BUTTON.BOMB);
    },
    queueMenuOnly(intent) { menuQueue.push(intent); },
    menuQueueLength() { return menuQueue.length; },
    hold(deviceId, moveX, moveZ) { held.set(deviceId, { moveX, moveZ }); },
    clearPending(deviceId) { pendingPress.set(deviceId, 0); },
    sample() {
      counts.sample += 1;
      const frames = Array.from({ length: MAX_PLAYERS }, () => createInputFrame());
      for (const [seat, deviceId] of assignments) {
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
    listDevices() { return [...devices].sort(); },
    assign(seat, deviceId) {
      assignCalls.push([seat, deviceId]);
      if (!Number.isInteger(seat) || seat < 0 || seat >= MAX_PLAYERS) return;
      if (deviceId === null || deviceId === undefined) {
        assignments.delete(seat);
        return;
      }
      for (const [otherSeat, id] of [...assignments]) {
        if (otherSeat !== seat && id === deviceId) assignments.delete(otherSeat);
      }
      assignments.set(seat, deviceId);
    },
    dispose() {
      disposeCalls += 1;
      if (disposed) return;
      disposed = true;
    },
    get disposed() { return disposed; },
    get disposeCalls() { return disposeCalls; },
  };
  return assertImplements('InputSource', source);
}

/**
 * A fake renderer that records arena loads and every rendered frame.
 *
 * @returns {object} fake Renderer with test spies
 */
export function createFakeRenderer() {
  const renderer = {
    loads: [],
    renderFrames: [],
    resizeCalls: 0,
    disposed: false,
    disposeCalls: 0,
    loadArena(arena) { renderer.loads.push(arena); },
    render(frame) { renderer.renderFrames.push(frame); },
    resize() { renderer.resizeCalls += 1; },
    getTimeScale: () => 1,
    getStats: () => ({ geometries: 0, textures: 0, drawCalls: 7, pooledActive: 0 }),
    setReducedMotion() {},
    dispose() {
      renderer.disposeCalls += 1;
      renderer.disposed = true;
    },
  };
  return assertImplements('Renderer', renderer);
}

/** Real factories passed to createBattle, with optional per-test overrides. */
export function realFactories(overrides = {}) {
  return {
    createMatch,
    createSim,
    createBot,
    createBossBrain,
    getArena,
    listArenas,
    createLocalTransport,
    createPressBuffer,
    ...overrides,
  };
}

/**
 * Builds a battle app wired to the real UI, real match and real modules, with fake devices
 * and a fake renderer. Also records commands, intents and the latest UI model.
 *
 * @param {object} [options] fixture and factory overrides
 * @returns {object} harness
 */
export function createBattleHarness(options = {}) {
  const devices = options.devices ?? ['pad:0', 'pad:1'];
  const input = createFakeInput();
  for (const deviceId of devices) input.addDevice(deviceId);
  const renderer = options.renderer ?? createFakeRenderer();
  const overlay = options.overlay ?? { textContent: '' };
  const { root, document } = createFakeDom();
  const commands = [];
  const intents = [];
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
  const originalHandleIntents = ui.handleIntents.bind(ui);
  ui.handleIntents = (entries) => {
    if (Array.isArray(entries)) intents.push(...entries);
    else intents.push(entries);
    originalHandleIntents(entries);
  };
  const originalShowScreen = ui.showScreen.bind(ui);
  ui.showScreen = (screen, data) => {
    screenCalls.push({ screen, data });
    originalShowScreen(screen, data);
  };

  let seedIndex = 0;
  const seedSource = options.seedSource ?? (() => {
    const value = (0x51a7c0de + seedIndex) >>> 0;
    seedIndex += 1;
    return value;
  });
  const factories = realFactories(options.factories);

  battle = createBattle({
    input,
    renderer,
    ui,
    seedSource,
    factories,
    now: options.now ?? (() => 0),
    overlay,
    lobby: options.lobby,
    bomb: options.bomb,
    getTimeScale: options.getTimeScale,
    profileStorage: options.profileStorage ?? null,
  });

  /**
   * Runs one or more frames.
   *
   * @param {number} [count] number of frames
   * @param {number} [dtMs] frame time
   * @returns {object[]} the returned frames
   */
  function advance(count = 1, dtMs = TICK_MS) {
    const frames = [];
    for (let i = 0; i < count; i += 1) frames.push(battle.advance(dtMs));
    return frames;
  }

  /**
   * Queues one device menu intent and runs a frame.
   *
   * @param {string} deviceId device id
   * @param {string} intent MenuIntent
   * @param {object} [opts] press/menu options
   * @returns {object|null} the frame
   */
  function press(deviceId, intent, opts) {
    if (intent === 'confirm') input.confirm(deviceId, opts);
    else input.intent(deviceId, intent, opts);
    return battle.advance(TICK_MS);
  }

  /**
   * Runs frames until a condition holds or a limit is reached.
   *
   * @param {(app: object) => boolean} predicate stop condition
   * @param {number} [limit] maximum frames
   * @param {(frame: object, app: object) => void} [onFrame] inspector per frame
   * @returns {number} frames run
   */
  function runUntil(predicate, limit = 5000, onFrame = null) {
    let count = 0;
    while (count < limit && !predicate(battle)) {
      const frame = battle.advance(TICK_MS);
      count += 1;
      if (typeof onFrame === 'function') onFrame(frame, battle);
    }
    if (count >= limit && !predicate(battle)) {
      throw new Error(`runUntil stopped making progress after ${limit} frames`);
    }
    return count;
  }

  /**
   * Clicks a menu row with the given label inside a container.
   *
   * @param {object} container DOM-like container
   * @param {string} label row label
   * @returns {object} the clicked row
   */
  function clickRow(container, label) {
    const row = container.querySelectorAll('.ui-item').find(
      (item) => (item.querySelector('.ui-item__label')?.textContent ?? '') === label,
    );
    if (!row) throw new Error(`missing menu row "${label}"`);
    row.click();
    return row;
  }

  return {
    input,
    renderer,
    overlay,
    root,
    document,
    ui,
    battle,
    commands,
    intents,
    screenCalls,
    setModelCalls,
    getModel: () => model,
    advance,
    press,
    runUntil,
    clickRow,
  };
}
