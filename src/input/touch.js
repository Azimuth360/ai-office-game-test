// Touch device for one player: a floating stick on the left and pill buttons on the right.
import { BUTTON } from '../contracts/constants.js';
import { createInputFrame } from '../contracts/types.js';

const STICK = Object.freeze({ x: 0.22, y: 0.68, radius: 0.14 });

const BUTTONS = Object.freeze([
  Object.freeze({
    id: 'bomb', button: 'BOMB', bit: BUTTON.BOMB, label: 'B',
    menu: 'confirm', x: 0.78, y: 0.58, radius: 0.09,
  }),
  Object.freeze({
    id: 'grab', button: 'GRAB', bit: BUTTON.GRAB, label: 'G',
    menu: 'back', x: 0.66, y: 0.76, radius: 0.085,
  }),
  Object.freeze({
    id: 'pump', button: 'PUMP', bit: BUTTON.PUMP, label: 'P',
    menu: null, x: 0.90, y: 0.76, radius: 0.085,
  }),
  Object.freeze({
    id: 'detonate', button: 'DETONATE', bit: BUTTON.DETONATE, label: 'D',
    menu: null, x: 0.78, y: 0.91, radius: 0.085,
  }),
]);

/** Static layout data, with every position and radius as a fraction of the target size. */
export const TOUCH_LAYOUT = Object.freeze({ stick: STICK, buttons: BUTTONS });
export const TOUCH_BUTTONS = BUTTONS;

/** Static drawable layout; a live device's method also includes the active stick position. */
export function getTouchLayout() {
  return {
    stick: { ...STICK },
    buttons: BUTTONS.map((button) => ({ ...button })),
  };
}

function touchList(event, key) {
  const value = event && event[key];
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value.length === 'number') return Array.from(value);
  return [];
}

function touchId(touch, fallback) {
  return touch && touch.identifier !== undefined && touch.identifier !== null
    ? touch.identifier : fallback;
}

function touchPoint(touch) {
  const numberOr = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
  const x = touch
    ? numberOr(touch.clientX, numberOr(touch.pageX, numberOr(touch.x, 0)))
    : 0;
  const y = touch
    ? numberOr(touch.clientY, numberOr(touch.pageY, numberOr(touch.y, 0)))
    : 0;
  return { x, y };
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/**
 * Creates the touch device. It listens to touch events only and becomes listed after its first
 * touch. `getTouchLayout` returns drawable positions as fractions of the target size.
 *
 * @param {object} [options]
 * @param {EventTarget} [options.target] target that dispatches touch events
 * @param {(deviceId: string, intent: string) => void} [options.onMenu]
 * @returns {object} touch device
 */
export function createTouchDevice({ target, onMenu = null } = {}) {
  let seen = false;
  let disposed = false;
  let listening = false;
  let controlsActive = true;
  const listeners = [];
  const activeTouches = new Set();
  const buttonTouches = new Map(); // touch key -> button record
  const buttonTouchCounts = new Map(); // button id -> count
  let stickTouchKey = null;
  let stickAnchorPx = null;
  let stickAnchorFrac = { x: STICK.x, y: STICK.y };
  let stickMoveX = 0;
  let stickMoveZ = 0;
  let pendingPressed = 0;

  function rectOf() {
    let left = 0;
    let top = 0;
    let width = 0;
    let height = 0;
    if (target && typeof target.getBoundingClientRect === 'function') {
      try {
        const rect = target.getBoundingClientRect();
        if (rect && typeof rect === 'object') {
          left = finiteNumber(rect.left, 0);
          top = finiteNumber(rect.top, 0);
          width = positiveNumber(rect.width)
            || (typeof rect.right === 'number' ? positiveNumber(rect.right - left) : 0);
          height = positiveNumber(rect.height)
            || (typeof rect.bottom === 'number' ? positiveNumber(rect.bottom - top) : 0);
        }
      } catch {
        // Fall through to width/height properties.
      }
    }
    if (!width) width = positiveNumber(target?.clientWidth) || positiveNumber(target?.width);
    if (!height) height = positiveNumber(target?.clientHeight) || positiveNumber(target?.height);
    if (!width) width = positiveNumber(target?.innerWidth);
    if (!height) height = positiveNumber(target?.innerHeight);
    const visual = target?.visualViewport;
    if (!width) width = positiveNumber(visual?.width);
    if (!height) height = positiveNumber(visual?.height);
    const root = typeof globalThis === 'object' ? globalThis : null;
    if (!width) width = positiveNumber(root?.innerWidth) || positiveNumber(root?.visualViewport?.width);
    if (!height) height = positiveNumber(root?.innerHeight) || positiveNumber(root?.visualViewport?.height);
    if (!width) width = 1;
    if (!height) height = 1;
    return { left, top, width, height };
  }

  function fractionOf(touch) {
    const rect = rectOf();
    const point = touchPoint(touch);
    return {
      x: (point.x - rect.left) / rect.width,
      y: (point.y - rect.top) / rect.height,
      px: point.x,
      py: point.y,
      rect,
    };
  }

  function hitButton(frac) {
    if (frac.x < 0.5) return null;
    const rect = frac.rect;
    const scale = Math.min(rect.width, rect.height);
    let best = null;
    let bestDistance = Infinity;
    for (const button of BUTTONS) {
      const bx = rect.left + button.x * rect.width;
      const by = rect.top + button.y * rect.height;
      const dx = frac.px - bx;
      const dy = frac.py - by;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const radiusPx = button.radius * scale;
      if (distance <= radiusPx && distance < bestDistance) {
        best = button;
        bestDistance = distance;
      }
    }
    return best;
  }

  function isButtonDown(buttonId) {
    return (buttonTouchCounts.get(buttonId) ?? 0) > 0;
  }

  function heldButtons() {
    let held = 0;
    for (const button of BUTTONS) if (isButtonDown(button.id)) held |= button.bit;
    return held;
  }

  function pressButton(button) {
    if (!controlsActive) return;
    const count = buttonTouchCounts.get(button.id) ?? 0;
    buttonTouchCounts.set(button.id, count + 1);
    if (count === 0) {
      pendingPressed |= button.bit;
      if (button.menu && typeof onMenu === 'function') onMenu('touch', button.menu);
    }
  }

  function releaseButton(buttonId) {
    const count = buttonTouchCounts.get(buttonId) ?? 0;
    if (count <= 1) buttonTouchCounts.delete(buttonId);
    else buttonTouchCounts.set(buttonId, count - 1);
  }

  function updateStickFromFrac(frac) {
    if (!stickAnchorPx) return;
    const rect = frac.rect;
    const radiusPx = STICK.radius * Math.min(rect.width, rect.height);
    const dx = frac.px - stickAnchorPx.x;
    const dy = frac.py - stickAnchorPx.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (!(radiusPx > 0) || !(len > 1e-9)) {
      stickMoveX = 0;
      stickMoveZ = 0;
      return;
    }
    const mag = Math.min(1, len / radiusPx);
    stickMoveX = (dx / len) * mag;
    stickMoveZ = (dy / len) * mag;
  }

  function releaseStick() {
    stickTouchKey = null;
    stickAnchorPx = null;
    stickAnchorFrac = { x: STICK.x, y: STICK.y };
    stickMoveX = 0;
    stickMoveZ = 0;
  }

  function releaseTouch(key) {
    activeTouches.delete(key);
    if (key === stickTouchKey) releaseStick();
    const button = buttonTouches.get(key);
    if (button) {
      buttonTouches.delete(key);
      releaseButton(button.id);
    }
  }

  function releaseAll() {
    activeTouches.clear();
    buttonTouches.clear();
    buttonTouchCounts.clear();
    releaseStick();
    pendingPressed = 0;
  }

  function startTouch(touch, fallbackKey) {
    const key = touchId(touch, fallbackKey);
    const frac = fractionOf(touch);
    activeTouches.add(key);
    if (frac.x < 0.5) {
      if (stickTouchKey === null) {
        stickTouchKey = key;
        stickAnchorPx = { x: frac.px, y: frac.py };
        stickAnchorFrac = { x: frac.x, y: frac.y };
        stickMoveX = 0;
        stickMoveZ = 0;
      }
      return;
    }
    const button = hitButton(frac);
    if (button && !buttonTouches.has(key)) {
      buttonTouches.set(key, button);
      pressButton(button);
    }
  }

  function moveTouch(touch, fallbackKey) {
    const key = touchId(touch, fallbackKey);
    if (key !== stickTouchKey) return;
    updateStickFromFrac(fractionOf(touch));
  }

  function endTouch(touch, fallbackKey) {
    releaseTouch(touchId(touch, fallbackKey));
  }

  function onTouchStart(event) {
    if (disposed) return;
    seen = true;
    if (!controlsActive) return;
    let changed = touchList(event, 'changedTouches');
    if (!changed.length) changed = touchList(event, 'touches');
    changed.forEach((touch, index) => startTouch(touch, index));
  }

  function onTouchMove(event) {
    if (disposed || !controlsActive) return;
    const changed = touchList(event, 'changedTouches');
    const list = changed.length ? changed : touchList(event, 'touches');
    list.forEach((touch, index) => moveTouch(touch, index));
  }

  function onTouchEnd(event, cancelled = false) {
    if (disposed || !controlsActive) return;
    const changed = touchList(event, 'changedTouches');
    if (changed.length) {
      changed.forEach((touch, index) => endTouch(touch, index));
      return;
    }
    const remaining = touchList(event, 'touches');
    if (remaining.length) {
      const live = new Set(remaining.map((touch, index) => touchId(touch, index)));
      for (const key of [...activeTouches]) if (!live.has(key)) releaseTouch(key);
      return;
    }
    if (cancelled || !remaining.length) releaseAll();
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
    addListener('touchstart', onTouchStart);
    addListener('touchmove', onTouchMove);
    addListener('touchend', (event) => onTouchEnd(event, false));
    addListener('touchcancel', (event) => onTouchEnd(event, true));
    addListener('blur', onBlur);
    addListener('pagehide', onBlur);
    addListener('visibilitychange', onVisibility);
    listening = listeners.length > 0;
  }

  function sampleFrame() {
    if (!controlsActive) return createInputFrame();
    const frame = createInputFrame({
      moveX: stickMoveX, moveZ: stickMoveZ, held: heldButtons(), pressed: pendingPressed,
    });
    pendingPressed = 0;
    return frame;
  }

  /**
   * Drawable layout: the stick (with its live base and knob positions) and the pill buttons.
   * Every position and radius is a fraction of the target size.
   */
  function getTouchLayout() {
    const rect = rectOf();
    const scale = Math.min(rect.width, rect.height) || 1;
    const knobX = Math.max(0, Math.min(1, stickAnchorFrac.x + (stickMoveX * STICK.radius * scale) / rect.width));
    const knobY = Math.max(0, Math.min(1, stickAnchorFrac.y + (stickMoveZ * STICK.radius * scale) / rect.height));
    return {
      stick: {
        id: 'stick',
        x: STICK.x,
        y: STICK.y,
        radius: STICK.radius,
        homeX: STICK.x,
        homeY: STICK.y,
        active: stickTouchKey !== null,
        baseX: stickAnchorFrac.x,
        baseY: stickAnchorFrac.y,
        knobX,
        knobY,
        dx: stickMoveX,
        dy: stickMoveZ,
      },
      buttons: BUTTONS.map((button) => ({
        id: button.id,
        button: button.button,
        bit: button.bit,
        label: button.label,
        menu: button.menu,
        x: button.x,
        y: button.y,
        radius: button.radius,
        held: isButtonDown(button.id),
      })),
      leftHalf: 0.5,
    };
  }

  function isActive() {
    return !disposed && listening && seen;
  }

  function isListed() {
    return !disposed && seen;
  }

  /**
   * Enables or disables gameplay touches. While disabled, touches still count for the
   * "first touch happened" state but never move the stick, press buttons or emit menu intents.
   * Disabling releases every held touch so nothing fires later.
   *
   * @param {boolean} active true only while an active match is on the HUD screen
   * @returns {void}
   */
  function setControlsActive(active) {
    const next = active !== false;
    if (next === controlsActive) return;
    controlsActive = next;
    if (!controlsActive) releaseAll();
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
    id: 'touch',
    kind: 'touch',
    sampleFrame,
    releaseAll,
    getTouchLayout,
    setControlsActive,
    isActive,
    isListed,
    dispose,
  };
}
