// Couch input manager. It builds the keyboard halves, gamepad pads and touch device, keeps
// seat assignments and emits four InputFrames per tick.
import { MAX_PLAYERS } from '../contracts/constants.js';
import { assertImplements } from '../contracts/interfaces.js';
import {
  createKeyboardDevice, KEYBOARD_LAYOUT, KEYBOARD_LAYOUTS,
} from './keyboard.js';
import { createGamepadDevice, PAD_IDS } from './gamepad.js';
import { createTouchDevice, TOUCH_LAYOUT } from './touch.js';

const STORAGE_KEY = 'fuse-riot.input.assignments.v1';
const MAX_MENU_QUEUE = 64;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Safely reads saved seat assignments from the injected storage. */
function loadAssignments(storage, assignments, assignedHardware) {
  if (!storage || typeof storage.getItem !== 'function') return;
  let raw;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return;
  }
  if (typeof raw !== 'string' || raw.length === 0) return;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return;
  }

  let seats = null;
  let hardware = null;
  if (Array.isArray(data)) {
    seats = data;
  } else if (isObject(data)) {
    if (Array.isArray(data.seats)) seats = data.seats;
    else if (Array.isArray(data.assignments)) seats = data.assignments;
    else if (isObject(data.assignments)) {
      seats = Array.from({ length: MAX_PLAYERS }, (_, seat) => data.assignments[seat] ?? data.assignments[String(seat)]);
    } else {
      seats = Array.from({ length: MAX_PLAYERS }, (_, seat) => data[seat] ?? data[String(seat)]);
    }
    if (Array.isArray(data.hardware)) hardware = data.hardware;
    else if (isObject(data.hardware)) hardware = data.hardware;
  }
  if (!Array.isArray(seats)) return;

  const seenDevices = new Set();
  for (let seat = 0; seat < MAX_PLAYERS; seat++) {
    const deviceId = seats[seat];
    if (typeof deviceId !== 'string' || deviceId.length === 0) continue;
    if (seenDevices.has(deviceId)) continue;
    seenDevices.add(deviceId);
    assignments.set(seat, deviceId);
    let hw = null;
    if (Array.isArray(hardware)) hw = hardware[seat];
    else if (isObject(hardware)) hw = hardware[seat] ?? hardware[String(seat)];
    if (typeof hw === 'string') assignedHardware.set(seat, hw);
  }
}

/**
 * Creates the couch InputSource.
 *
 * Seat assignments are stored in `storage` so they survive a reload. No browser globals are used:
 * only `target`, `getGamepads` and `storage` are touched, and all three may be missing or throw.
 *
 * @param {object} [options]
 * @param {EventTarget} [options.target] element/window that dispatches keyboard and touch events
 * @param {() => Array<object>} [options.getGamepads] returns the connected gamepads
 * @param {Storage} [options.storage] localStorage-like object
 * @returns {import('../contracts/interfaces.js').InputSource & object} the InputSource
 */
export function createInput({ target, getGamepads, storage } = {}) {
  const devices = [];
  const deviceById = new Map();
  const assignments = new Map();
  const assignedHardware = new Map();
  const menuQueue = [];
  const deviceMenuQueue = [];
  let disposed = false;
  let globalListening = false;
  let touchControlsActive = true;
  const globalListeners = [];

  assignedHardware.clear();
  loadAssignments(storage, assignments, assignedHardware);

  function pushBounded(queue, item) {
    if (queue.length >= MAX_MENU_QUEUE) queue.shift();
    queue.push(item);
  }

  function emitMenu(deviceId, intent) {
    if (disposed) return;
    if (typeof intent !== 'string') return;
    pushBounded(menuQueue, intent);
    pushBounded(deviceMenuQueue, { deviceId, intent });
  }

  function register(device) {
    devices.push(device);
    deviceById.set(device.id, device);
  }

  const left = createKeyboardDevice({
    target, id: 'kb:left', layout: KEYBOARD_LAYOUT.left, onMenu: emitMenu,
  });
  const right = createKeyboardDevice({
    target, id: 'kb:right', layout: KEYBOARD_LAYOUT.right, onMenu: emitMenu,
  });
  register(left);
  register(right);

  const touch = createTouchDevice({ target, onMenu: emitMenu });
  register(touch);

  const pads = PAD_IDS.map((_, index) => createGamepadDevice(index, emitMenu));
  for (const pad of pads) register(pad);

  function saveAssignments() {
    if (!storage || typeof storage.setItem !== 'function') return;
    const seats = [];
    const hardware = [];
    for (let seat = 0; seat < MAX_PLAYERS; seat++) {
      seats.push(assignments.has(seat) ? assignments.get(seat) : null);
      hardware.push(assignedHardware.has(seat) ? assignedHardware.get(seat) : null);
    }
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, seats, hardware }));
    } catch {
      // Throwing storage is ignored.
    }
  }

  function hardwareOfDevice(device) {
    if (!device || device.kind !== 'pad') return null;
    return typeof device.hardwareId === 'string' ? device.hardwareId : '';
  }

  function clearDeviceClaim(device) {
    if (device && device.kind === 'pad') device.claimedSeat = null;
  }

  function findSeatForDevice(device) {
    if (device.kind === 'pad') {
      const seat = device.claimedSeat;
      return Number.isInteger(seat) && seat >= 0 && seat < MAX_PLAYERS
        && assignments.get(seat) === device.id ? seat : -1;
    }
    for (let seat = 0; seat < MAX_PLAYERS; seat++) {
      if (assignments.get(seat) === device.id) return seat;
    }
    return -1;
  }

  function deviceForSeat(seat) {
    const deviceId = assignments.get(seat);
    if (!deviceId) return null;
    const device = deviceById.get(deviceId);
    if (!device) return null;
    if (device.kind === 'pad') {
      if (!device.connected || device.claimedSeat !== seat) return null;
    } else if (!device.isActive()) {
      return null;
    }
    return device;
  }

  function claimSeat(device, seat) {
    if (!device || !Number.isInteger(seat) || seat < 0 || seat >= MAX_PLAYERS) return;
    // A device holds one seat.
    for (let s = 0; s < MAX_PLAYERS; s++) {
      if (s !== seat && assignments.get(s) === device.id) {
        assignments.delete(s);
        assignedHardware.delete(s);
      }
    }
    // The seat holds one device.
    const previous = assignments.get(seat);
    if (previous && previous !== device.id) {
      const oldDevice = deviceById.get(previous);
      clearDeviceClaim(oldDevice);
      assignedHardware.delete(seat);
    }
    assignments.set(seat, device.id);
    if (device.kind === 'pad') {
      device.claimedSeat = seat;
      device.unresolvedSeats = [];
      assignedHardware.set(seat, hardwareOfDevice(device));
    } else {
      assignedHardware.delete(seat);
    }
  }

  function moveClaimToDevice(device, seat) {
    claimSeat(device, seat);
    saveAssignments();
  }

  function resolvePadClaim(device) {
    const hardware = hardwareOfDevice(device);

    // Exact id plus index match first: a returning pad gets its own seat back.
    let exactSeat = -1;
    for (let seat = 0; seat < MAX_PLAYERS; seat++) {
      if (assignments.get(seat) === device.id) {
        exactSeat = seat;
        break;
      }
    }
    if (exactSeat >= 0) {
      const recorded = assignedHardware.get(exactSeat);
      if (recorded === undefined || recorded === null || recorded === hardware) {
        device.claimedSeat = exactSeat;
        device.unresolvedSeats = [];
        assignedHardware.set(exactSeat, hardware);
        return;
      }
    }

    // A pad with the same hardware id may have returned at another index. Count every seat
    // that could claim it; if more than one could, wait for a button press to resolve it.
    const candidates = [];
    for (let seat = 0; seat < MAX_PLAYERS; seat++) {
      const otherId = assignments.get(seat);
      if (!otherId || otherId === device.id) continue;
      const other = deviceById.get(otherId);
      if (!other || other.kind !== 'pad') continue;
      if (other.connected && other.claimedSeat === seat) continue;
      const recorded = assignedHardware.get(seat);
      if (recorded === hardware) candidates.push(seat);
    }

    if (candidates.length === 1) {
      moveClaimToDevice(device, candidates[0]);
      assignedHardware.set(candidates[0], hardware);
      return;
    }
    device.claimedSeat = null;
    device.unresolvedSeats = candidates.length > 1 ? candidates : [];
  }

  function connectPad(device, hardwareId) {
    device.connect(hardwareId);
    resolvePadClaim(device);
  }

  function onPadButtonDown(device) {
    if (!device.unresolvedSeats || device.unresolvedSeats.length === 0) return;
    const candidates = device.unresolvedSeats;
    const pick = candidates.find((seat) => deviceForSeat(seat) === null);
    if (pick === undefined) {
      device.unresolvedSeats = [];
      return;
    }
    moveClaimToDevice(device, pick);
  }

  function pollPads() {
    let raw = [];
    try {
      raw = typeof getGamepads === 'function' ? getGamepads() : [];
    } catch {
      raw = [];
    }
    if (!raw || (typeof raw !== 'object' && typeof raw !== 'function')) raw = [];
    const present = new Map();
    const length = typeof raw.length === 'number' ? raw.length : 0;
    for (let i = 0; i < length; i++) {
      const pad = raw[i];
      if (!pad || typeof pad !== 'object') continue;
      if (pad.connected === false) continue;
      const index = Number.isInteger(pad.index) ? pad.index : i;
      if (index < 0 || index >= pads.length) continue;
      present.set(index, pad);
    }

    for (let index = 0; index < pads.length; index++) {
      const device = pads[index];
      const pad = present.get(index);
      if (!pad) {
        if (device.connected) device.disconnect();
        continue;
      }
      const hardwareId = typeof pad.id === 'string' ? pad.id : '';
      if (!device.connected) {
        connectPad(device, hardwareId);
      } else if (device.hardwareId !== hardwareId) {
        device.disconnect();
        connectPad(device, hardwareId);
      }
      device.poll(pad, onPadButtonDown);
    }
  }

  function onReleaseAll() {
    if (disposed) return;
    for (const device of devices) device.releaseAll();
    menuQueue.length = 0;
    deviceMenuQueue.length = 0;
  }

  function onVisibility(event) {
    const source = event?.target ?? target;
    const hidden = source?.hidden ?? target?.hidden;
    const state = source?.visibilityState ?? target?.visibilityState;
    if (event?.hidden === true || event?.visibilityState === 'hidden'
      || hidden === true || state === 'hidden' || (hidden === undefined && state === undefined)) {
      onReleaseAll();
    }
  }

  function addGlobalListener(type, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    try {
      target.addEventListener(type, handler);
      globalListeners.push([type, handler]);
    } catch {
      // Ignore a throwing target; input still works for whatever could be attached.
    }
  }

  addGlobalListener('blur', onReleaseAll);
  addGlobalListener('pagehide', onReleaseAll);
  addGlobalListener('visibilitychange', onVisibility);
  globalListening = globalListeners.length > 0;

  function sample() {
    if (disposed) return [null, null, null, null];
    pollPads();
    const frames = new Array(MAX_PLAYERS).fill(null);
    for (const device of devices) {
      if (!device.isActive()) continue;
      const frame = device.sampleFrame();
      const seat = findSeatForDevice(device);
      if (seat >= 0 && deviceForSeat(seat) === device) frames[seat] = frame;
    }
    return frames;
  }

  function pollMenu() {
    if (disposed) return [];
    pollPads();
    const result = menuQueue.slice();
    menuQueue.length = 0;
    return result;
  }

  function pollDevices() {
    if (disposed) return [];
    pollPads();
    const result = deviceMenuQueue.map((entry) => ({ deviceId: entry.deviceId, intent: entry.intent }));
    deviceMenuQueue.length = 0;
    return result;
  }

  function listDevices() {
    if (disposed) return [];
    pollPads();
    const ids = [];
    for (const device of devices) {
      if (device.kind === 'pad') {
        if (device.connected) ids.push(device.id);
      } else if (device.kind === 'touch') {
        if (typeof device.isListed === 'function' ? device.isListed() : device.isActive()) ids.push(device.id);
      } else if (device.isActive()) {
        ids.push(device.id);
      }
    }
    return ids.sort();
  }

  function assign(seat, deviceId) {
    if (disposed) return;
    if (!Number.isInteger(seat) || seat < 0 || seat >= MAX_PLAYERS) return;
    pollPads();

    if (deviceId === null || deviceId === undefined) {
      const previous = assignments.get(seat);
      assignments.delete(seat);
      assignedHardware.delete(seat);
      if (previous) clearDeviceClaim(deviceById.get(previous));
      saveAssignments();
      return;
    }
    if (typeof deviceId !== 'string' || deviceId.length === 0) return;

    const device = deviceById.get(deviceId);
    // Remove this device from every other seat so it holds at most one.
    for (let s = 0; s < MAX_PLAYERS; s++) {
      if (s !== seat && assignments.get(s) === deviceId) {
        assignments.delete(s);
        assignedHardware.delete(s);
      }
    }
    // Replace whatever held this seat.
    const previous = assignments.get(seat);
    if (previous && previous !== deviceId) clearDeviceClaim(deviceById.get(previous));

    assignments.set(seat, deviceId);
    assignedHardware.delete(seat);
    if (device && device.kind === 'pad') {
      device.claimedSeat = seat;
      device.unresolvedSeats = [];
      if (device.connected) assignedHardware.set(seat, hardwareOfDevice(device));
    }
    saveAssignments();
  }

  function setKeyboardLayout(name) {
    if (disposed) return;
    if (name === 'numpad') right.setLayout(KEYBOARD_LAYOUTS.numpad.right);
    else if (name === 'default') right.setLayout(KEYBOARD_LAYOUTS.default.right);
  }

  function getTouchLayout() {
    if (typeof touch.getTouchLayout === 'function') return touch.getTouchLayout();
    return { stick: { ...TOUCH_LAYOUT.stick }, buttons: TOUCH_LAYOUT.buttons.map((b) => ({ ...b })) };
  }

  /**
   * Enables or disables touch gameplay controls. Disabling releases held touches and drops
   * any uncollected touch menu intents so a menu cannot receive them.
   *
   * @param {boolean} active true only during an active match on the HUD screen
   * @returns {void}
   */
  function setTouchControlsActive(active) {
    if (disposed) return;
    const next = active !== false;
    if (next === touchControlsActive) return;
    touchControlsActive = next;
    if (typeof touch.setControlsActive === 'function') touch.setControlsActive(next);
    if (!next && deviceMenuQueue.length > 0) {
      const keepTagged = [];
      const keepPlain = [];
      for (let index = 0; index < deviceMenuQueue.length; index += 1) {
        if (deviceMenuQueue[index].deviceId !== 'touch') {
          keepTagged.push(deviceMenuQueue[index]);
          keepPlain.push(menuQueue[index]);
        }
      }
      deviceMenuQueue.length = 0;
      deviceMenuQueue.push(...keepTagged);
      menuQueue.length = 0;
      menuQueue.push(...keepPlain);
    }
  }

  function dispose() {
    if (disposed) return;
    for (const device of devices) device.releaseAll();
    menuQueue.length = 0;
    deviceMenuQueue.length = 0;
    disposed = true;
    for (const device of devices) device.dispose();
    if (target && typeof target.removeEventListener === 'function') {
      for (const [type, handler] of globalListeners) {
        try {
          target.removeEventListener(type, handler);
        } catch {
          // Ignore a throwing target while shutting down.
        }
      }
    }
    globalListeners.length = 0;
    globalListening = false;
  }

  const source = {
    sample,
    pollMenu,
    pollDevices,
    listDevices,
    assign,
    dispose,
    setKeyboardLayout,
    getTouchLayout,
    setTouchControlsActive,
  };
  // Keep the flag referenced so static analysis sees it is meaningful state.
  void globalListening;
  return assertImplements('InputSource', source);
}
