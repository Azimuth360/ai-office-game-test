// Standard-mapping gamepad devices for couch play, with a radial dead zone and hot-plug state.
import { BUTTON } from '../contracts/constants.js';
import { createInputFrame } from '../contracts/types.js';

/** Radial movement dead zone. Movement starts from zero at its edge, after rescaling. */
export const GAMEPAD_DEAD_ZONE = 0.18;
export const PAD_DEADZONE = GAMEPAD_DEAD_ZONE;
export const DEAD_ZONE = GAMEPAD_DEAD_ZONE;
export const PAD_IDS = Object.freeze(['pad:0', 'pad:1', 'pad:2', 'pad:3']);

const BUTTON_MAP = Object.freeze([
  [0, BUTTON.BOMB], // A
  [2, BUTTON.GRAB], // X
  [7, BUTTON.PUMP], // right trigger
  [5, BUTTON.PUMP], // right bumper
  [1, BUTTON.DETONATE], // B
  [3, BUTTON.TAUNT], // Y
]);

const DPAD_UP = 12;
const DPAD_DOWN = 13;
const DPAD_LEFT = 14;
const DPAD_RIGHT = 15;
const START = 9;

function isDown(button) {
  if (button === true) return true;
  if (typeof button === 'number') return button > 0.5;
  if (!button || typeof button !== 'object') return false;
  if (button.pressed === true) return true;
  if (typeof button.value === 'number') return button.value > 0.5;
  if (button.down === true) return true;
  return false;
}

function rawButton(pad, index) {
  const buttons = pad && Array.isArray(pad.buttons) ? pad.buttons : [];
  return isDown(buttons[index]);
}

function rawAxes(pad) {
  const axes = pad && Array.isArray(pad.axes) ? pad.axes : [];
  const x = typeof axes[0] === 'number' && Number.isFinite(axes[0]) ? axes[0] : 0;
  const y = typeof axes[1] === 'number' && Number.isFinite(axes[1]) ? axes[1] : 0;
  return [x, y];
}

/**
 * Creates the state of one gamepad slot. The manager feeds it the current pad object from
 * getGamepads() and handles seat claims and hot-plug identity.
 *
 * @param {number} index slot index 0..3
 * @param {(deviceId: string, intent: string) => void} [onMenu]
 * @returns {object} pad device
 */
export function createGamepadDevice(indexOrOptions = 0, onMenu = null) {
  const options = indexOrOptions && typeof indexOrOptions === 'object' ? indexOrOptions : null;
  const index = options ? (options.index ?? 0) : indexOrOptions;
  const menu = options ? (options.onMenu ?? onMenu) : onMenu;
  const id = PAD_IDS[index];
  let connected = false;
  let hardwareId = '';
  let prevButtons = [];
  let prevHeld = 0;
  let held = 0;
  let pendingPressed = 0;
  let moveX = 0;
  let moveZ = 0;
  let prevDirs = [false, false, false, false]; // up, down, left, right
  let suspended = false;
  const device = {
    id,
    kind: 'pad',
    index,
    connected: false,
    hardwareId: '',
    claimedSeat: null,
    unresolvedSeats: [],
  };

  function resetState() {
    prevButtons = [];
    prevHeld = 0;
    held = 0;
    pendingPressed = 0;
    moveX = 0;
    moveZ = 0;
    prevDirs = [false, false, false, false];
    suspended = false;
  }

  function connect(nextHardwareId) {
    connected = true;
    hardwareId = typeof nextHardwareId === 'string' ? nextHardwareId : '';
    resetState();
    device.connected = true;
    device.hardwareId = hardwareId;
  }

  function disconnect() {
    connected = false;
    resetState();
    device.connected = false;
    device.hardwareId = hardwareId;
    device.claimedSeat = null;
    device.unresolvedSeats = [];
  }

  function releaseAll() {
    held = 0;
    pendingPressed = 0;
    moveX = 0;
    moveZ = 0;
    prevDirs = [false, false, false, false];
    suspended = true;
  }

  function emit(intent) {
    if (typeof menu === 'function') menu(id, intent);
  }

  /**
   * Reads one poll of the current pad snapshot. Calls onButtonDown when any physical button goes
   * down, so an ambiguous hot-plug can be resolved before its press is sampled.
   */
  function poll(pad, onButtonDown) {
    if (!connected) return;
    const buttons = pad && Array.isArray(pad.buttons) ? pad.buttons : [];
    const length = Math.max(prevButtons.length, buttons.length, 16);
    const current = new Array(length).fill(false);
    for (let i = 0; i < buttons.length; i++) current[i] = isDown(buttons[i]);

    let anyButtonDown = false;
    const pressedNow = [];
    for (let i = 0; i < length; i++) {
      const was = prevButtons[i] === true;
      const is = current[i] === true;
      if (is && !was) {
        anyButtonDown = true;
        pressedNow.push(i);
      }
    }
    prevButtons = current;

    if (anyButtonDown && typeof onButtonDown === 'function') onButtonDown(device, pressedNow);

    let nextHeld = 0;
    for (const [buttonIndex, bit] of BUTTON_MAP) {
      if (current[buttonIndex]) nextHeld |= bit;
    }
    pendingPressed |= nextHeld & ~prevHeld;
    prevHeld = nextHeld;
    held = nextHeld;

    // Rescale the radial dead zone, then clamp the final vector after adding the D-pad.
    const [ax, ay] = rawAxes(pad);
    if (suspended) {
      prevButtons = current;
      prevHeld = 0;
      held = 0;
      pendingPressed = 0;
      moveX = 0;
      moveZ = 0;
      // Stay released until every button and the stick are back to neutral.
      if (!anyButtonDown && !current.some(Boolean) && Math.abs(ax) <= 0.5 && Math.abs(ay) <= 0.5) {
        suspended = false;
      }
      return;
    }
    const mag = Math.sqrt(ax * ax + ay * ay);
    let mx = 0;
    let mz = 0;
    if (Number.isFinite(mag) && mag > GAMEPAD_DEAD_ZONE) {
      const scale = (mag - GAMEPAD_DEAD_ZONE) / (1 - GAMEPAD_DEAD_ZONE);
      mx = (ax / mag) * scale;
      mz = (ay / mag) * scale;
    }

    const dpadLeft = current[DPAD_LEFT];
    const dpadRight = current[DPAD_RIGHT];
    const dpadUp = current[DPAD_UP];
    const dpadDown = current[DPAD_DOWN];
    if (dpadLeft) mx -= 1;
    if (dpadRight) mx += 1;
    if (dpadUp) mz -= 1;
    if (dpadDown) mz += 1;
    const len = Math.sqrt(mx * mx + mz * mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }
    moveX = mx;
    moveZ = mz;

    // Menu directions: stick past 0.5 or D-pad, one intent per push and no auto-repeat.
    const dirs = [
      ay < -0.5 || dpadUp,
      ay > 0.5 || dpadDown,
      ax < -0.5 || dpadLeft,
      ax > 0.5 || dpadRight,
    ];
    const names = ['up', 'down', 'left', 'right'];
    for (let i = 0; i < dirs.length; i++) {
      if (dirs[i] && !prevDirs[i]) emit(names[i]);
    }
    prevDirs = dirs;

    // Face buttons and Start also drive menus.
    for (const i of pressedNow) {
      if (i === 0) emit('confirm');
      else if (i === 1) emit('back');
      else if (i === START) emit('pause');
    }
  }

  function sampleFrame() {
    const frame = createInputFrame({ moveX, moveZ, held, pressed: pendingPressed });
    pendingPressed = 0;
    return frame;
  }

  function isActive() {
    return connected;
  }

  function dispose() {
    disconnect();
  }

  Object.assign(device, {
    connect,
    disconnect,
    poll,
    releaseAll,
    sampleFrame,
    isActive,
    dispose,
  });
  return device;
}
