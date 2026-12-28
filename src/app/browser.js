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
 * @param {{window: object, canvas: object, createRenderer: (options: object) => object}} options
 * @returns {object} the Renderer
 */
export function createBrowserRenderer({ window: win, canvas, createRenderer }) {
  return createRenderer({
    canvas,
    reducedMotion: readReducedMotion(win),
  });
}
