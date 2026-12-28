import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON } from '../../src/contracts/constants.js';
import { createInput } from '../../src/input/index.js';
import {
  createTouchOverlay, shouldShowTouchOverlay, touchControlsActive,
} from '../../src/app/browser.js';

const { BOMB, GRAB, PUMP, DETONATE } = BUTTON;

function makeStorage() {
  const data = new Map();
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
  };
}

/**
 * Window-like target with real viewport fields and no element-style size fields.
 *
 * @param {{innerWidth?: number, innerHeight?: number, visualViewport?: object}} [options]
 * @returns {object} event target
 */
function makeWindowTarget({ innerWidth = 844, innerHeight = 390, visualViewport } = {}) {
  const listeners = new Map();
  const target = {
    innerWidth,
    innerHeight,
    hidden: false,
    visibilityState: 'visible',
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      const list = listeners.get(type);
      if (!list) return;
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(type, event = {}) {
      const base = {
        type, target: this, preventDefault() {}, ...event,
      };
      for (const handler of [...(listeners.get(type) ?? [])]) handler(base);
      return base;
    },
  };
  if (visualViewport !== undefined) target.visualViewport = visualViewport;
  return target;
}

function touch(id, clientX, clientY) {
  return { identifier: id, clientX, clientY, pageX: clientX, pageY: clientY };
}

function makeElement(tag) {
  return {
    tagName: String(tag).toUpperCase(),
    style: {},
    children: [],
    parentNode: null,
    hidden: false,
    className: '',
    textContent: '',
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const index = this.children.indexOf(child);
      if (index >= 0) this.children.splice(index, 1);
      child.parentNode = null;
      return child;
    },
  };
}

function makeFakeDocument() {
  const doc = {
    body: makeElement('body'),
    createElement(tag) { return makeElement(tag); },
  };
  return doc;
}

function tapBomb(target, source, id) {
  const layout = source.getTouchLayout();
  const bomb = layout.buttons.find((button) => button.id === 'bomb');
  const point = touch(id, bomb.x * target.innerWidth, bomb.y * target.innerHeight);
  target.dispatch('touchstart', { changedTouches: [point], touches: [point] });
  return point;
}

function checkViewport(innerWidth, innerHeight) {
  const target = makeWindowTarget({ innerWidth, innerHeight });
  const source = createInput({ target, getGamepads: () => [], storage: makeStorage() });
  source.assign(0, 'touch');
  const layout = source.getTouchLayout();
  const scale = Math.min(innerWidth, innerHeight);

  const stickStart = touch(1, layout.stick.x * innerWidth, layout.stick.y * innerHeight);
  target.dispatch('touchstart', { changedTouches: [stickStart], touches: [stickStart] });
  assert.ok(source.listDevices().includes('touch'));
  let frame = source.sample()[0];
  assert.equal(frame.moveX, 0);
  assert.equal(frame.moveZ, 0);

  const radiusPx = layout.stick.radius * scale;
  const movedRight = touch(
    1,
    layout.stick.x * innerWidth + radiusPx,
    layout.stick.y * innerHeight,
  );
  target.dispatch('touchmove', { changedTouches: [movedRight], touches: [movedRight] });
  frame = source.sample()[0];
  assert.ok(frame.moveX > 0.99, `${innerWidth}x${innerHeight} right move`);
  assert.ok(Math.abs(frame.moveZ) < 1e-9, `${innerWidth}x${innerHeight} right z`);

  const movedDown = touch(
    1,
    layout.stick.x * innerWidth,
    layout.stick.y * innerHeight + radiusPx,
  );
  target.dispatch('touchmove', { changedTouches: [movedDown], touches: [movedDown] });
  frame = source.sample()[0];
  assert.ok(Math.abs(frame.moveX) < 1e-9, `${innerWidth}x${innerHeight} down x`);
  assert.ok(frame.moveZ > 0.99, `${innerWidth}x${innerHeight} down move`);

  target.dispatch('touchend', { changedTouches: [movedDown], touches: [] });
  frame = source.sample()[0];
  assert.equal(frame.moveX, 0);
  assert.equal(frame.moveZ, 0);

  for (const button of layout.buttons) {
    const centre = touch(7, button.x * innerWidth, button.y * innerHeight);
    target.dispatch('touchstart', { changedTouches: [centre], touches: [centre] });
    frame = source.sample()[0];
    assert.equal(frame.pressed, button.bit, `${innerWidth}x${innerHeight} ${button.id} pressed`);
    assert.equal(frame.held, button.bit, `${innerWidth}x${innerHeight} ${button.id} held`);
    target.dispatch('touchend', { changedTouches: [centre], touches: [] });
    frame = source.sample()[0];
    assert.equal(frame.held, 0, `${innerWidth}x${innerHeight} ${button.id} released`);
  }
  source.dispose();
}

test('touch stick and every button hit on phone landscape and portrait viewports', () => {
  checkViewport(844, 390);
  checkViewport(390, 844);
});

test('touch overlay is hidden until a real touch during a hud match and follows resize', () => {
  const target = makeWindowTarget({ innerWidth: 844, innerHeight: 390 });
  const source = createInput({ target, getGamepads: () => [], storage: makeStorage() });
  const doc = makeFakeDocument();
  let baseX = 0.22;
  const overlay = createTouchOverlay({
    document: doc,
    window: target,
    getLayout: () => {
      const layout = source.getTouchLayout();
      layout.stick.x = baseX;
      layout.stick.baseX = baseX;
      return layout;
    },
  });
  const hud = { matchActive: true, screen: 'hud' };

  assert.equal(touchControlsActive(hud), true);
  assert.equal(touchControlsActive({ matchActive: true, screen: 'pause' }), false);
  assert.equal(touchControlsActive({ matchActive: false, screen: 'hud' }), false);
  assert.equal(shouldShowTouchOverlay({ matchActive: true, screen: 'hud', touched: true }), true);
  for (const screen of [
    'title', 'modeSelect', 'lobby', 'setup', 'campaign', 'online', 'pause', 'results', 'options',
  ]) {
    assert.equal(
      shouldShowTouchOverlay({ matchActive: true, screen, touched: true }),
      false,
      `${screen} never shows the overlay`,
    );
  }
  assert.equal(
    shouldShowTouchOverlay({ matchActive: false, screen: 'hud', touched: true }),
    false,
  );

  assert.equal(overlay.update(hud), false);
  assert.equal(overlay.root.hidden, true);
  target.dispatch('pointerdown', { pointerType: 'mouse' });
  assert.equal(overlay.hasTouched(), false);
  assert.equal(overlay.update(hud), false);
  target.dispatch('pointerdown', { pointerType: 'touch' });
  assert.equal(overlay.hasTouched(), true);
  assert.equal(overlay.update(hud), true);
  assert.equal(overlay.root.hidden, false);

  assert.equal(overlay.root.children.length, 5, 'one stick and four buttons');
  const stick = overlay.root.children[0];
  assert.equal(stick.children.length, 2, 'base and knob');
  const buttonNodes = overlay.root.children.slice(1);
  const layout = source.getTouchLayout();
  assert.deepEqual(
    buttonNodes.map((node) => node.children[0].textContent),
    layout.buttons.map((button) => button.label),
  );
  for (let index = 0; index < layout.buttons.length; index += 1) {
    const button = layout.buttons[index];
    assert.equal(buttonNodes[index].style.left, `${button.x * 100}%`);
    assert.equal(buttonNodes[index].style.top, `${button.y * 100}%`);
  }
  assert.equal(stick.children[0].style.left, '22%');

  for (const screen of ['title', 'lobby', 'pause', 'results']) {
    assert.equal(overlay.update({ matchActive: true, screen }), false, `${screen} hides overlay`);
    assert.equal(overlay.root.hidden, true);
  }
  assert.equal(overlay.update({ matchActive: false, screen: 'hud' }), false);
  assert.equal(overlay.root.hidden, true);
  assert.equal(overlay.update(hud), true);
  assert.equal(overlay.root.hidden, false);

  baseX = 0.4;
  target.dispatch('resize');
  assert.equal(stick.children[0].style.left, '40%');
  baseX = 0.35;
  target.dispatch('orientationchange');
  assert.equal(stick.children[0].style.left, '35%');

  assert.equal(overlay.update({ matchActive: true, screen: 'pause' }), false);
  assert.equal(overlay.root.hidden, true);
  overlay.dispose();

  const second = createTouchOverlay({
    document: doc,
    window: target,
    getLayout: () => source.getTouchLayout(),
  });
  assert.equal(second.hasTouched(), false);
  target.dispatch('touchstart', { changedTouches: [], touches: [] });
  assert.equal(second.hasTouched(), true);
  assert.equal(second.update(hud), true);
  second.dispose();
  source.dispose();
});

test('touch buttons emit nothing while a menu is open and work during an active match', () => {
  const target = makeWindowTarget({ innerWidth: 844, innerHeight: 390 });
  const source = createInput({ target, getGamepads: () => [], storage: makeStorage() });
  source.assign(0, 'touch');

  source.setTouchControlsActive(false);
  const menuTap = tapBomb(target, source, 10);
  assert.deepEqual(source.pollMenu(), []);
  assert.deepEqual(source.pollDevices(), []);
  let frame = source.sample()[0];
  assert.equal(frame.pressed & BOMB, 0);
  assert.equal(frame.held & BOMB, 0);
  target.dispatch('touchend', { changedTouches: [menuTap], touches: [] });

  const layout = source.getTouchLayout();
  const stick = touch(11, layout.stick.x * 844, layout.stick.y * 390);
  target.dispatch('touchstart', { changedTouches: [stick], touches: [stick] });
  target.dispatch('touchmove', {
    changedTouches: [touch(11, layout.stick.x * 844 + 100, layout.stick.y * 390)],
    touches: [stick],
  });
  frame = source.sample()[0];
  assert.equal(frame.moveX, 0);
  assert.equal(frame.moveZ, 0);
  target.dispatch('touchend', { changedTouches: [stick], touches: [] });

  source.setTouchControlsActive(true);
  const activeTap = tapBomb(target, source, 12);
  frame = source.sample()[0];
  assert.equal(frame.pressed & BOMB, BOMB);
  assert.equal(frame.held & BOMB, BOMB);
  assert.deepEqual(source.pollDevices(), [{ deviceId: 'touch', intent: 'confirm' }]);
  assert.deepEqual(source.pollMenu(), ['confirm']);

  source.setTouchControlsActive(false);
  frame = source.sample()[0];
  assert.equal(frame.pressed, 0, 'opening a menu clears pending presses');
  assert.equal(frame.held, 0, 'opening a menu releases held buttons');
  source.setTouchControlsActive(true);
  frame = source.sample()[0];
  assert.equal(frame.held, 0, 'a button held across the menu does not come back');
  target.dispatch('touchend', { changedTouches: [activeTap], touches: [] });
  source.dispose();
});

test('missing, zero and non-finite sizes never yield NaN or throw; visualViewport is a fallback', () => {
  const tiny = makeWindowTarget({ innerWidth: 0, innerHeight: 0 });
  const tinySource = createInput({ target: tiny, getGamepads: () => [], storage: makeStorage() });
  tinySource.assign(0, 'touch');
  const point = touch(1, 0, 0);
  assert.doesNotThrow(() => tiny.dispatch('touchstart', {
    changedTouches: [point], touches: [point],
  }));
  const tinyLayout = tinySource.getTouchLayout();
  for (const value of [
    tinyLayout.stick.x, tinyLayout.stick.y, tinyLayout.stick.knobX, tinyLayout.stick.knobY,
    ...tinyLayout.buttons.flatMap((button) => [button.x, button.y]),
  ]) {
    assert.ok(Number.isFinite(value));
  }
  tinySource.dispose();

  const weird = makeWindowTarget({ innerWidth: Number.NaN, innerHeight: Infinity });
  const weirdSource = createInput({ target: weird, getGamepads: () => [], storage: makeStorage() });
  weirdSource.assign(0, 'touch');
  assert.doesNotThrow(() => weird.dispatch('touchstart', {
    changedTouches: [touch(1, 10, 10)], touches: [touch(1, 10, 10)],
  }));
  assert.doesNotThrow(() => weirdSource.sample());
  assert.doesNotThrow(() => weirdSource.getTouchLayout());
  assert.deepEqual(weirdSource.pollMenu(), []);
  weirdSource.dispose();

  const visual = makeWindowTarget({
    innerWidth: 0,
    innerHeight: 0,
    visualViewport: { width: 844, height: 390 },
  });
  const visualSource = createInput({ target: visual, getGamepads: () => [], storage: makeStorage() });
  visualSource.assign(0, 'touch');
  const layout = visualSource.getTouchLayout();
  const bomb = layout.buttons.find((button) => button.id === 'bomb');
  const bombPoint = touch(2, bomb.x * 844, bomb.y * 390);
  visual.dispatch('touchstart', { changedTouches: [bombPoint], touches: [bombPoint] });
  const frame = visualSource.sample()[0];
  assert.equal(frame.pressed & BOMB, BOMB);
  assert.equal(frame.held & BOMB, BOMB);
  visualSource.dispose();
});

test('button bit constants covered by the touch tests are distinct', () => {
  assert.notEqual(BOMB, GRAB);
  assert.notEqual(GRAB, PUMP);
  assert.notEqual(PUMP, DETONATE);
});
