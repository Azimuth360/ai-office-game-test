// Browser-object adapters used by src/main.js. Every browser call is guarded so Node tests can pass fakes.

/**
 * Reads window.localStorage inside its own try: a locked-down browser can throw on the property read itself.
 * @param {object|null|undefined} win
 * @returns {Storage|null}
 */
export function readStorage(win) {
  try {
    return win?.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Reads how many people on this computer play online from ?seats=1 to ?seats=4. Each gets a seat in the room.
 * @param {object|null|undefined} win
 * @returns {number} 1 to 4, and 1 for a missing or wrong value
 */
export function readLocalSeats(win) {
  try {
    const value = new URLSearchParams(win?.location?.search ?? '').get('seats');
    if (value !== null && /^[1-4]$/.test(value)) return Number(value);
  } catch {
    // A malformed address simply means one player.
  }
  return 1;
}

/**
 * Reads ?art=v2 from the address. Everything else draws the procedural Version 1 picture.
 * @param {object|null|undefined} win
 * @returns {'v1'|'v2'} the accepted art version
 */
export function readArtMode(win) {
  try {
    const value = new URLSearchParams(win?.location?.search ?? '').get('art');
    if (value === 'v2') return 'v2';
  } catch {
    // A malformed address simply means Version 1.
  }
  return 'v1';
}

/**
 * Reads the reduced-motion media query without letting a browser quirk stop startup.
 * @param {object|null|undefined} win
 * @returns {boolean}
 */
export function readReducedMotion(win) {
  try {
    return typeof win?.matchMedia === 'function'
      && win.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
  } catch {
    return false;
  }
}

/**
 * Builds the InputSource from a window-like object.
 * @param {{window: object, createInput: (options: object) => object}} options
 * @returns {object} the InputSource
 */
export function createBrowserInput({ window: win, createInput }) {
  const getGamepads = () => {
    try {
      const navigatorObject = win?.navigator;
      return typeof navigatorObject?.getGamepads === 'function'
        ? navigatorObject.getGamepads()
        : [];
    } catch {
      return [];
    }
  };
  return createInput({
    target: win,
    getGamepads,
    storage: readStorage(win),
  });
}

/**
 * Builds the Renderer from a window-like object and a canvas. Renderer failures propagate so the caller can
 * put their message in the error box.
 * @param {{window: object, canvas: object, createRenderer: (options: object) => object,
 *   assets?: object|null}} options
 * @returns {object} the Renderer
 */
export function createBrowserRenderer({ window: win, canvas, createRenderer, assets = null }) {
  const options = {
    canvas,
    reducedMotion: readReducedMotion(win),
  };
  if (assets !== null && assets !== undefined) options.assets = assets;
  return createRenderer(options);
}

/**
 * True while a match is on screen on the HUD and gameplay touch controls may act.
 *
 * @param {{matchActive: boolean, screen: string}} state current play and UI state
 * @returns {boolean} true only when a match is active on the hud screen
 */
export function touchControlsActive({ matchActive, screen } = {}) {
  return matchActive === true && screen === 'hud';
}

/**
 * True when the touch overlay should be visible: a real touch has happened and an active match
 * is on the HUD screen. Menus, title, lobby, pause, results and keyboard-only play stay hidden.
 *
 * @param {{matchActive: boolean, screen: string, touched: boolean}} state current state
 * @returns {boolean} true when the overlay should show
 */
export function shouldShowTouchOverlay({ matchActive, screen, touched } = {}) {
  return touched === true && touchControlsActive({ matchActive, screen });
}

/**
 * Places an overlay element at a fraction of the viewport, sized by a fraction of the shorter side.
 *
 * @param {object} element overlay DOM element
 * @param {number} x horizontal fraction
 * @param {number} y vertical fraction
 * @param {number} radius radius as a fraction of the shorter viewport side
 * @returns {void}
 */
function placeTouchElement(element, x, y, radius) {
  if (!element || !element.style) return;
  const safeX = Number.isFinite(x) ? x : 0;
  const safeY = Number.isFinite(y) ? y : 0;
  element.style.left = `${safeX * 100}%`;
  element.style.top = `${safeY * 100}%`;
  if (Number.isFinite(radius) && radius > 0) {
    const size = `${radius * 200}vmin`;
    element.style.width = size;
    element.style.height = size;
  }
  element.style.transform = 'translate(-50%, -50%)';
}

/**
 * Toggles a class name on a DOM or fake DOM element.
 *
 * @param {object} element target element
 * @param {string} name class name
 * @param {boolean} on whether the class should be present
 * @returns {void}
 */
function toggleTouchClass(element, name, on) {
  if (!element) return;
  if (element.classList && typeof element.classList.toggle === 'function') {
    element.classList.toggle(name, Boolean(on));
    return;
  }
  const current = typeof element.className === 'string'
    ? element.className.split(/\s+/).filter(Boolean) : [];
  const has = current.includes(name);
  if (Boolean(on) === has) return;
  const next = on ? [...current, name] : current.filter((entry) => entry !== name);
  element.className = next.join(' ');
}

/**
 * Builds and drives the touch-controls overlay. The overlay is pointer-events: none and shows
 * the live stick and buttons from getTouchLayout() only after a real touch during an active
 * match on the hud screen.
 *
 * @param {object} options
 * @param {object} options.document document-like object used to create the overlay DOM
 * @param {object} options.window window-like object that dispatches touch, resize and orientation events
 * @param {() => object|null} options.getLayout returns the live touch layout
 * @returns {object} overlay controller
 */
export function createTouchOverlay({ document: doc, window: win, getLayout } = {}) {
  let touched = false;
  let visible = false;
  let disposed = false;
  const listeners = [];

  if (!doc || typeof doc.createElement !== 'function') {
    return {
      update: () => false,
      render: () => {},
      hasTouched: () => touched,
      isVisible: () => visible,
      root: null,
      dispose: () => {},
    };
  }

  const root = doc.createElement('div');
  root.className = 'ui-touch-overlay';
  if (typeof root.setAttribute === 'function') root.setAttribute('aria-hidden', 'true');
  root.hidden = true;

  const stick = doc.createElement('div');
  stick.className = 'ui-touch-stick';
  const stickBase = doc.createElement('div');
  stickBase.className = 'ui-touch-stick__base';
  const stickKnob = doc.createElement('div');
  stickKnob.className = 'ui-touch-stick__knob';
  stick.appendChild(stickBase);
  stick.appendChild(stickKnob);
  root.appendChild(stick);

  const buttonNodes = new Map();

  /** Creates or updates one button element from layout data. */
  function syncButton(button) {
    if (!button || typeof button.id !== 'string') return;
    let entry = buttonNodes.get(button.id);
    if (!entry) {
      const element = doc.createElement('div');
      element.className = 'ui-touch-button';
      const label = doc.createElement('span');
      label.className = 'ui-touch-button__label';
      element.appendChild(label);
      root.appendChild(element);
      entry = { element, label };
      buttonNodes.set(button.id, entry);
    }
    entry.label.textContent = button.label ?? '';
    placeTouchElement(entry.element, button.x, button.y, button.radius);
    toggleTouchClass(entry.element, 'ui-touch-button--held', button.held === true);
  }

  /** Redraws the stick and buttons from the current layout. */
  function render() {
    if (disposed || typeof getLayout !== 'function') return;
    let layout = null;
    try {
      layout = getLayout();
    } catch {
      layout = null;
    }
    if (!layout || typeof layout !== 'object') return;
    const stickLayout = layout.stick && typeof layout.stick === 'object' ? layout.stick : {};
    const baseX = Number.isFinite(stickLayout.baseX) ? stickLayout.baseX : stickLayout.x;
    const baseY = Number.isFinite(stickLayout.baseY) ? stickLayout.baseY : stickLayout.y;
    placeTouchElement(stickBase, baseX, baseY, stickLayout.radius);
    const knobX = Number.isFinite(stickLayout.knobX) ? stickLayout.knobX : baseX;
    const knobY = Number.isFinite(stickLayout.knobY) ? stickLayout.knobY : baseY;
    const knobRadius = Number.isFinite(stickLayout.radius) ? stickLayout.radius * 0.45 : 0;
    placeTouchElement(stickKnob, knobX, knobY, knobRadius);
    toggleTouchClass(stick, 'ui-touch-stick--active', stickLayout.active === true);
    const buttons = Array.isArray(layout.buttons) ? layout.buttons : [];
    for (const button of buttons) syncButton(button);
  }

  /**
   * Applies visibility for the current play/UI state and redraws when visible.
   *
   * @param {{matchActive: boolean, screen: string}} state current play and UI state
   * @returns {boolean} whether the overlay is visible
   */
  function update(state = {}) {
    if (disposed) return false;
    visible = shouldShowTouchOverlay({
      matchActive: state.matchActive,
      screen: state.screen,
      touched,
    });
    root.hidden = !visible;
    if (visible) render();
    return visible;
  }

  if (doc.body && typeof doc.body.appendChild === 'function') doc.body.appendChild(root);

  function addOverlayListener(type, handler) {
    if (!win || typeof win.addEventListener !== 'function') return;
    try {
      win.addEventListener(type, handler);
      listeners.push([type, handler]);
    } catch {
      // A throwing target is treated as unavailable.
    }
  }

  function onTouchStart() {
    touched = true;
  }

  function onPointerDown(event) {
    if (event && event.pointerType === 'touch') touched = true;
  }

  function onResize() {
    if (visible) render();
  }

  addOverlayListener('touchstart', onTouchStart);
  addOverlayListener('pointerdown', onPointerDown);
  addOverlayListener('resize', onResize);
  addOverlayListener('orientationchange', onResize);

  return {
    update,
    render,
    hasTouched: () => touched,
    isVisible: () => visible,
    root,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (win && typeof win.removeEventListener === 'function') {
        for (const [type, handler] of listeners) {
          try {
            win.removeEventListener(type, handler);
          } catch {
            // Ignore a throwing target while shutting down.
          }
        }
      }
      listeners.length = 0;
      if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
        root.parentNode.removeChild(root);
      }
    },
  };
}
