// Small procedural texture library. In a browser the textures are painted on
// canvases; with no document (Node tests, workers) every texture falls back to
// a flat-colour DataTexture so the renderer still builds without a DOM.
import * as THREE from 'three';

/** True when a usable canvas can be created. @param {object|null} doc */
export function hasDocument(doc = null) {
  const source = doc ?? (typeof globalThis !== 'undefined' ? globalThis.document : null);
  return !!(source && typeof source.createElement === 'function');
}

/** Converts a colour value to [r, g, b] bytes in sRGB. @param {string|number} color */
function colorBytes(color) {
  if (typeof color === 'string') {
    const text = color.replace('#', '').trim();
    if (text.length === 6 && /^[0-9a-fA-F]{6}$/.test(text)) {
      return [0, 2, 4].map((i) => Number.parseInt(text.slice(i, i + 2), 16));
    }
    if (text.length === 3 && /^[0-9a-fA-F]{3}$/.test(text)) {
      return [0, 2, 4].map((i) => Number.parseInt(text[i] + text[i], 16));
    }
  }
  const c = new THREE.Color(color);
  const hex = c.getHex(THREE.SRGBColorSpace);
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

/**
 * Flat-colour DataTexture fallback used when there is no document.
 * @param {string|number} color
 * @param {number} [size]
 * @param {number} [alpha]
 * @returns {THREE.DataTexture}
 */
export function createFlatTexture(color, size = 4, alpha = 1) {
  const n = Math.max(1, Math.floor(Number.isFinite(size) ? size : 4));
  const [r, g, b] = colorBytes(color);
  const a = Math.max(0, Math.min(255, Math.round((Number.isFinite(alpha) ? alpha : 1) * 255)));
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  const texture = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Creates a per-renderer texture cache. Entries are reused until dispose().
 * @param {{ tracker?: object|null, doc?: object|null }} [options]
 */
export function createTextureLibrary({ tracker = null, doc = null } = {}) {
  const cache = new Map();
  const sourceDoc = doc ?? (typeof globalThis !== 'undefined' ? globalThis.document : null);

  function register(texture) {
    if (tracker?.addTexture) tracker.addTexture(texture);
    return texture;
  }

  /**
   * Returns a cached texture. `draw(ctx, size, texture)` is called only when a
   * real canvas is available; otherwise the flat DataTexture fallback is used.
   * @param {string} key
   * @param {{ color?: string|number, size?: number, alpha?: number, repeat?: [number, number],
   *   draw?: (ctx: object, size: number, texture: object) => void }} [options]
   * @returns {THREE.Texture}
   */
  function get(key, options = {}) {
    if (cache.has(key)) return cache.get(key);
    const name = String(key ?? 'texture');
    const color = options.color ?? '#ffffff';
    const size = Math.max(2, Math.floor(Number.isFinite(options.size) ? options.size : 64));
    const alpha = Number.isFinite(options.alpha) ? options.alpha : 1;
    let texture = null;

    if (hasDocument(sourceDoc) && typeof options.draw === 'function') {
      try {
        const canvas = sourceDoc.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
        if (ctx) {
          ctx.fillStyle = typeof color === 'string' ? color : `#${new THREE.Color(color).getHexString()}`;
          ctx.fillRect(0, 0, size, size);
          options.draw(ctx, size, texture);
          texture = new THREE.CanvasTexture(canvas);
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.wrapS = THREE.RepeatWrapping;
          texture.wrapT = THREE.RepeatWrapping;
        }
      } catch (_error) {
        texture = null;
      }
    }

    if (!texture) texture = createFlatTexture(color, 4, alpha);
    if (Array.isArray(options.repeat) && options.repeat.length === 2) {
      texture.repeat.set(Number(options.repeat[0]) || 1, Number(options.repeat[1]) || 1);
    }
    texture.name = name;
    register(texture);
    cache.set(name, texture);
    return texture;
  }

  function dispose() {
    for (const texture of cache.values()) {
      if (tracker?.releaseTexture) tracker.releaseTexture(texture);
      else texture.dispose();
    }
    cache.clear();
  }

  return {
    get,
    dispose,
    has: (key) => cache.has(key),
    get size() { return cache.size; },
  };
}

export const createTextures = createTextureLibrary;
export const createTextureSet = createTextureLibrary;
