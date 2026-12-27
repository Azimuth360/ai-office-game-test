// Keyboard devices for couch play. Each half of the keyboard is an independent device.
import { BUTTON } from '../contracts/constants.js';
import { createInputFrame } from '../contracts/types.js';

const LEFT_LAYOUT = Object.freeze({
  moveUp: 'KeyW', moveDown: 'KeyS', moveLeft: 'KeyA', moveRight: 'KeyD',
  bomb: 'Space', grab: 'KeyE', pump: 'ShiftLeft', detonate: 'KeyQ', taunt: 'KeyT',
  pause: 'Escape',
});

const RIGHT_DEFAULT_LAYOUT = Object.freeze({
  moveUp: 'ArrowUp', moveDown: 'ArrowDown', moveLeft: 'ArrowLeft', moveRight: 'ArrowRight',
  bomb: 'Enter', grab: 'Period', pump: 'Slash', detonate: 'Comma', taunt: 'Semicolon',
  pause: null,
});

const RIGHT_NUMPAD_LAYOUT = Object.freeze({
  moveUp: 'Numpad8', moveDown: 'Numpad5', moveLeft: 'Numpad4', moveRight: 'Numpad6',
  bomb: 'Numpad0', grab: 'NumpadDecimal', pump: 'NumpadEnter',
  detonate: 'NumpadAdd', taunt: 'NumpadSubtract',
  pause: null,
});

/** The default layouts, as plain data for the UI and for tests. */
export const KEYBOARD_LAYOUT = Object.freeze({
  left: LEFT_LAYOUT,
  right: RIGHT_DEFAULT_LAYOUT,
});

/** Both selectable layouts: `default` and `numpad`. Left is the same in both. */
export const KEYBOARD_LAYOUTS = Object.freeze({
  default: KEYBOARD_LAYOUT,
  numpad: Object.freeze({ left: LEFT_LAYOUT, right: RIGHT_NUMPAD_LAYOUT }),
  left: LEFT_LAYOUT,
  right: RIGHT_DEFAULT_LAYOUT,
});

// Friendly aliases so callers can import the layout shape they find clearest.
export const LAYOUTS = KEYBOARD_LAYOUTS;
export const KEYBOARD_LEFT_LAYOUT = LEFT_LAYOUT;
export const KEYBOARD_RIGHT_LAYOUT = RIGHT_DEFAULT_LAYOUT;
export const KEYBOARD_RIGHT_NUMPAD_LAYOUT = RIGHT_NUMPAD_LAYOUT;
export const NUMPAD_LAYOUT = KEYBOARD_LAYOUTS.numpad;

const BUTTON_ACTIONS = Object.freeze([
  ['bomb', BUTTON.BOMB],
  ['grab', BUTTON.GRAB],
  ['pump', BUTTON.PUMP],
  ['detonate', BUTTON.DETONATE],
  ['taunt', BUTTON.TAUNT],
]);

const DIR_ACTIONS = Object.freeze([
  ['moveLeft', 'left'],
  ['moveRight', 'right'],
  ['moveUp', 'up'],
  ['moveDown', 'down'],
]);

const MENU_ACTIONS = Object.freeze([
  ['bomb', 'confirm'],
  ['grab', 'back'],
  ['pause', 'pause'],
]);

/** True when the event came from a text field where game keys must not be hijacked. */
function isEditableTarget(event) {
  const target = event?.target;
  if (!target || typeof target !== 'object') return false;
  const tag = typeof target.tagName === 'string' ? target.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return target.isContentEditable === true;
}

/** Uses only event.code as the stable physical key identity. */
function codeOf(event) {
  return event && typeof event.code === 'string' ? event.code : '';
}

function allCodes(layout) {
  const codes = new Set();
  for (const [action] of BUTTON_ACTIONS) if (layout[action]) codes.add(layout[action]);
  for (const [action] of DIR_ACTIONS) if (layout[action]) codes.add(layout[action]);
  if (layout.pause) codes.add(layout.pause);
  return codes;
}

function buttonForCode(layout, code) {
  for (const [action, bit] of BUTTON_ACTIONS) if (layout[action] === code) return bit;
  return 0;
}

function dirForCode(layout, code) {
  for (const [action, intent] of DIR_ACTIONS) if (layout[action] === code) return intent;
  return null;
}

function menuForCode(layout, code) {
  for (const [action, intent] of MENU_ACTIONS) if (layout[action] && layout[action] === code) {
    return intent;
  }
  return null;
}

/**
 * Creates one keyboard-half device. The manager in index.js normally creates the two halves;
 * this factory is exported so the layouts and halves can also be driven directly in tests.
 *
 * @param {object} [options]
 * @param {EventTarget} [options.target] target that dispatches key events
 * @param {string} [options.id] device id, `kb:left` or `kb:right`
 * @param {object} [options.layout] initial key layout
 * @param {(deviceId: string, intent: string) => void} [options.onMenu] menu-intent callback
 * @returns {object} device with sampleFrame, releaseAll, setLayout, isActive and dispose
 */
export function createKeyboardDevice({
  target, id = 'kb:left', layout = KEYBOARD_LAYOUT.left, onMenu = null,
} = {}) {
  let activeLayout = layout;
  const heldCodes = new Set();
  let pendingPressed = 0;
  let disposed = false;
  let listening = false;
  const listeners = [];

  function isEditable(event) {
    return isEditableTarget(event);
  }

  function preventGameKey(event, code) {
    if (isEditable(event)) return;
    if (!allCodes(activeLayout).has(code)) return;
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
  }

  function onKeyDown(event) {
    if (disposed) return;
    const code = codeOf(event);
    if (!code) return;
    if (isEditable(event) && code !== 'Escape') return;
    const isGame = allCodes(activeLayout).has(code);
    if (isGame) preventGameKey(event, code);
    if (!isGame) return;
    if (event.repeat === true) return;
    if (heldCodes.has(code)) return;
    heldCodes.add(code);

    const bit = buttonForCode(activeLayout, code);
    if (bit) pendingPressed |= bit;
    const dir = dirForCode(activeLayout, code);
    if (dir && typeof onMenu === 'function') onMenu(id, dir);
    const menu = menuForCode(activeLayout, code);
    if (menu && typeof onMenu === 'function') onMenu(id, menu);
  }

  function onKeyUp(event) {
    if (disposed) return;
    const code = codeOf(event);
    if (!code) return;
    const isGame = allCodes(activeLayout).has(code) || heldCodes.has(code);
    if (isGame) preventGameKey(event, code);
    heldCodes.delete(code);
  }

  function releaseAll() {
    heldCodes.clear();
    pendingPressed = 0;
  }

  function onBlur() {
    releaseAll();
  }

  function onVisibility(event) {
    const source = event?.target ?? target;
    const hidden = source?.hidden ?? target?.hidden;
    const state = source?.visibilityState ?? target?.visibilityState;
    if (event?.hidden === true || event?.visibilityState === 'hidden'
      || hidden === true || state === 'hidden' || (hidden === undefined && state === undefined)) {
      releaseAll();
    }
  }

  function onPageHide() {
    releaseAll();
  }

  function addListener(type, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    try {
      target.addEventListener(type, handler);
      listeners.push([type, handler]);
    } catch {
      // A throwing target is treated as unavailable.
    }
  }

  if (target && typeof target.addEventListener === 'function') {
    addListener('keydown', onKeyDown);
    addListener('keyup', onKeyUp);
    addListener('blur', onBlur);
    addListener('pagehide', onPageHide);
    addListener('visibilitychange', onVisibility);
    listening = listeners.length > 0;
  }

  function moveAxes() {
    const right = heldCodes.has(activeLayout.moveRight);
    const left = heldCodes.has(activeLayout.moveLeft);
    const down = heldCodes.has(activeLayout.moveDown);
    const up = heldCodes.has(activeLayout.moveUp);
    let x = (right ? 1 : 0) - (left ? 1 : 0);
    let z = (down ? 1 : 0) - (up ? 1 : 0);
    const len = Math.sqrt(x * x + z * z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  function heldButtons() {
    let held = 0;
    for (const [action, bit] of BUTTON_ACTIONS) {
      const code = activeLayout[action];
      if (code && heldCodes.has(code)) held |= bit;
    }
    return held;
  }

  /** Returns the frame for this device and clears only its pending presses. */
  function sampleFrame() {
    const axes = moveAxes();
    const held = heldButtons();
    const pressed = pendingPressed;
    pendingPressed = 0;
    return createInputFrame({ moveX: axes.x, moveZ: axes.z, held, pressed });
  }

  function setLayout(next) {
    if (next && typeof next === 'object') activeLayout = next;
  }

  function isActive() {
    return !disposed && listening;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    releaseAll();
    if (target && typeof target.removeEventListener === 'function') {
      for (const [type, handler] of listeners) {
        try {
          target.removeEventListener(type, handler);
        } catch {
          // Ignore a throwing target while shutting down.
        }
      }
    }
    listeners.length = 0;
    listening = false;
  }

  return {
    id,
    kind: 'keyboard',
    sampleFrame,
    releaseAll,
    setLayout,
    getLayout: () => activeLayout,
    isActive,
    dispose,
  };
}

/**
 * Creates both keyboard halves sharing one target. Extra helper for direct use; the main
 * `createInput` factory wires this into the seat manager.
 *
 * @param {object} [options]
 * @param {EventTarget} [options.target]
 * @param {(deviceId: string, intent: string) => void} [options.onMenu]
 */
export function createKeyboardDevices({ target, onMenu = null } = {}) {
  const left = createKeyboardDevice({
    target, id: 'kb:left', layout: KEYBOARD_LAYOUT.left, onMenu,
  });
  const right = createKeyboardDevice({
    target, id: 'kb:right', layout: KEYBOARD_LAYOUT.right, onMenu,
  });

  function setKeyboardLayout(name) {
    if (name === 'numpad') right.setLayout(KEYBOARD_LAYOUTS.numpad.right);
    else if (name === 'default') right.setLayout(KEYBOARD_LAYOUTS.default.right);
  }

  function dispose() {
    left.dispose();
    right.dispose();
  }

  return { left, right, devices: [left, right], setKeyboardLayout, dispose };
}
