// Keyboard input for the one-player graybox. Keeps buffered presses for six samples.
import { BUTTON, INPUT_BUFFER_TICKS, MAX_PLAYERS } from '../contracts/constants.js';
import { createInputFrame } from '../contracts/types.js';

const MOVE_CODES = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);
const KEY_FALLBACK = new Map([
  ['w', 'KeyW'], ['a', 'KeyA'], ['s', 'KeyS'], ['d', 'KeyD'],
  ['arrowup', 'ArrowUp'], ['arrowdown', 'ArrowDown'],
  ['arrowleft', 'ArrowLeft'], ['arrowright', 'ArrowRight'],
  [' ', 'Space'], ['spacebar', 'Space'], ['space', 'Space'],
]);

/** Resolves a keyboard event to a stable code, accepting test fakes and browsers alike. */
function codeOf(event) {
  if (!event) return '';
  if (typeof event.code === 'string' && event.code.length) return event.code;
  const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
  return KEY_FALLBACK.get(key) ?? '';
}

/** True when the event originated in a text field where keys should not be hijacked. */
function isEditableTarget(event) {
  const target = event?.target;
  if (!target || typeof target !== 'object') return false;
  const tag = typeof target.tagName === 'string' ? target.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return target.isContentEditable === true;
}

/**
 * Creates an InputSource backed by keyboard events on `target`.
 *
 * Player 1 uses WASD or the arrow keys and Space for BOMB. A press stays in
 * `pressed` for six samples or until an `input_consumed` event clears its bit.
 * Blur releases every key and every buffered press.
 *
 * @param {object} options
 * @param {EventTarget} options.target Element or window that dispatches key events.
 * @returns {object} An InputSource implementation.
 */
export function createKeyboard({ target } = {}) {
  /** @type {Set<string>} */
  const heldCodes = new Set();
  /** @type {Map<number, number>} button bit -> remaining buffered samples */
  const pressBuffers = new Map();
  let disposed = false;

  /** @returns {number} held button bitmask for the local player */
  function heldButtons() {
    for (const code of heldCodes) {
      if (code === 'Space') return BUTTON.BOMB;
    }
    return 0;
  }

  /** Adds a fresh buffered press for a mapped button. */
  function bufferPress(button) {
    pressBuffers.set(button, INPUT_BUFFER_TICKS);
  }

  /** @param {Event} event */
  function onKeyDown(event) {
    if (disposed) return;
    const code = codeOf(event);
    if (code !== 'Space' && !MOVE_CODES.has(code)) return;
    if (!isEditableTarget(event) && typeof event.preventDefault === 'function') event.preventDefault();
    if (event.repeat === true) return;
    if (heldCodes.has(code)) return;
    heldCodes.add(code);
    if (code === 'Space') bufferPress(BUTTON.BOMB);
  }

  /** @param {Event} event */
  function onKeyUp(event) {
    if (disposed) return;
    const code = codeOf(event);
    if (code !== 'Space' && !MOVE_CODES.has(code)) return;
    if (!isEditableTarget(event) && typeof event.preventDefault === 'function') event.preventDefault();
    heldCodes.delete(code);
  }

  /** Releases every key and buffered press. */
  function releaseAll() {
    heldCodes.clear();
    pressBuffers.clear();
  }

  /** @param {Event} _event */
  function onBlur() {
    releaseAll();
  }

  const canListen = target && typeof target.addEventListener === 'function';
  if (canListen) {
    target.addEventListener('keydown', onKeyDown);
    target.addEventListener('keyup', onKeyUp);
    target.addEventListener('blur', onBlur);
  }

  /** @returns {number} current movement vector components, diagonal length at most 1 */
  function moveAxes() {
    const right = heldCodes.has('KeyD') || heldCodes.has('ArrowRight');
    const left = heldCodes.has('KeyA') || heldCodes.has('ArrowLeft');
    const down = heldCodes.has('KeyS') || heldCodes.has('ArrowDown');
    const up = heldCodes.has('KeyW') || heldCodes.has('ArrowUp');
    let x = (right ? 1 : 0) - (left ? 1 : 0);
    let z = (down ? 1 : 0) - (up ? 1 : 0);
    const len = Math.hypot(x, z);
    if (len > 0) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  /** @returns {number} bitmask of presses still inside their buffer window */
  function pressedButtons() {
    let bits = 0;
    for (const [button, ticks] of pressBuffers) {
      if (ticks > 0) bits |= button;
    }
    return bits;
  }

  /** @returns {(object|null)[]} four InputFrames, one per player slot */
  function sample() {
    const axes = moveAxes();
    const held = heldButtons();
    const pressed = pressedButtons();
    const frames = [];
    frames.push(createInputFrame({ moveX: axes.x, moveZ: axes.z, held, pressed }));
    for (let i = 1; i < MAX_PLAYERS; i++) frames.push(createInputFrame());

    // Output first, then age the buffers: a press is visible for exactly six samples.
    for (const [button, ticks] of [...pressBuffers]) {
      const next = ticks - 1;
      if (next <= 0) pressBuffers.delete(button);
      else pressBuffers.set(button, next);
    }
    return frames;
  }

  /**
   * Clears buffered presses named by input_consumed events.
   * @param {object[]} events
   */
  function handleEvents(events) {
    if (!Array.isArray(events)) return;
    for (const event of events) {
      if (!event || event.type !== 'input_consumed') continue;
      if (event.playerId !== 0) continue;
      pressBuffers.delete(event.button);
    }
  }

  /** @returns {string[]} menu intents since the last call (none in the graybox) */
  function pollMenu() {
    return [];
  }

  /** @returns {string[]} available device ids */
  function listDevices() {
    return ['keyboard'];
  }

  /**
   * Assigns a device to a player. The graybox keyboard is fixed to player 1.
   * @param {number} _playerId
   * @param {string|null} _deviceId
   */
  function assign(_playerId, _deviceId) {}

  /** Removes listeners and releases all keys. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    releaseAll();
    if (canListen && typeof target.removeEventListener === 'function') {
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      target.removeEventListener('blur', onBlur);
    }
  }

  return { sample, handleEvents, pollMenu, listDevices, assign, dispose };
}
