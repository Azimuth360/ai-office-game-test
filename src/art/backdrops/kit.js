// Shared arena-frame reading and resource ownership helpers for the two
// bonus-arena backdrops.

const DEFAULT_FRAME = Object.freeze({
  xmin: -18, xmax: 18, zmin: -14, zmax: 14,
  ymin: -1, ymax: 6, killY: -5,
});

const finite = (value, fallback) => (Number.isFinite(value) ? value : fallback);

/**
 * Reads only the four allowed arena fields (id, boundsMin, boundsMax, killY)
 * and returns finite, ordered bounds.
 * @param {object|null} arena
 * @returns {{ id: string, xmin: number, xmax: number, zmin: number, zmax: number,
 *   ymin: number, ymax: number, killY: number }}
 */
export function readArenaFrame(arena) {
  const id = typeof arena?.id === 'string' ? arena.id : '';
  let xmin = finite(arena?.boundsMin?.x, DEFAULT_FRAME.xmin);
  let xmax = finite(arena?.boundsMax?.x, DEFAULT_FRAME.xmax);
  let zmin = finite(arena?.boundsMin?.z, DEFAULT_FRAME.zmin);
  let zmax = finite(arena?.boundsMax?.z, DEFAULT_FRAME.zmax);
  let ymin = finite(arena?.boundsMin?.y, DEFAULT_FRAME.ymin);
  let ymax = finite(arena?.boundsMax?.y, DEFAULT_FRAME.ymax);
  if (!(xmax > xmin)) { xmin = DEFAULT_FRAME.xmin; xmax = DEFAULT_FRAME.xmax; }
  if (!(zmax > zmin)) { zmin = DEFAULT_FRAME.zmin; zmax = DEFAULT_FRAME.zmax; }
  if (!(ymax > ymin)) { ymin = DEFAULT_FRAME.ymin; ymax = DEFAULT_FRAME.ymax; }
  let killY = finite(arena?.killY, ymin - 4);
  if (!(killY < ymin)) killY = ymin - 4;
  return { id, xmin, xmax, zmin, zmax, ymin, ymax, killY };
}

/**
 * Tracks geometries and materials owned by a backdrop. When an optional
 * resource tracker is supplied, all objects are registered with it too.
 * @param {object|null} [tracker]
 * @returns {{ ownGeometry: Function, ownMaterial: Function, release: Function }}
 */
export function createResourceBag(tracker = null) {
  const geometries = new Set();
  const materials = new Set();
  return {
    /** @param {THREE.BufferGeometry} geometry */
    ownGeometry(geometry) {
      if (!geometry || geometries.has(geometry)) return geometry;
      geometries.add(geometry);
      tracker?.addGeometry?.(geometry);
      return geometry;
    },
    /** @param {THREE.Material} material */
    ownMaterial(material) {
      if (!material || materials.has(material)) return material;
      materials.add(material);
      tracker?.addMaterial?.(material);
      return material;
    },
    release() {
      for (const geometry of geometries) {
        if (tracker?.releaseGeometry) tracker.releaseGeometry(geometry);
        else geometry.dispose();
      }
      for (const material of materials) {
        if (tracker?.releaseMaterial) tracker.releaseMaterial(material);
        else material.dispose();
      }
      geometries.clear();
      materials.clear();
    },
  };
}

/**
 * Reads a theme colour safely, falling back when missing or malformed.
 * @param {object|null} theme
 * @param {string} key
 * @param {string} fallback
 * @returns {string}
 */
export function themeColor(theme, key, fallback) {
  const value = theme?.[key];
  return typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value) ? value : fallback;
}

/** Clamps a clock step to [0, 100] ms, or returns null for broken inputs. */
export function safeStep(dtMs) {
  if (!Number.isFinite(dtMs)) return null;
  return Math.min(100, Math.max(0, dtMs));
}
