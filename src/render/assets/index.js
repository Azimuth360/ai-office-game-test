// Browser entry point for Version 2 art assets: the shipped manifest, the .glb
// parser and the async cache wired to same-origin fetch.
import { V2_MANIFEST, validateManifest, MAX_GLB_BYTES } from './manifest.js';
import { inspectGlb, parseGlb } from './glb.js';
import { createAssetCache } from './cache.js';

export { V2_MANIFEST, validateManifest, MAX_GLB_BYTES, inspectGlb, parseGlb, createAssetCache };

/**
 * Builds the browser asset cache. Bytes are fetched relative to assets/v2/ on
 * this same origin; a missing or failed file fails only that asset.
 * @param {{ fetch?: Function, warn?: (message: string) => void, manifest?: object }} [options]
 * @returns {ReturnType<typeof createAssetCache>}
 */
export function createBrowserAssets({ fetch, warn, manifest = V2_MANIFEST } = {}) {
  const fetcher = typeof fetch === 'function' ? fetch : globalThis.fetch;
  const problems = validateManifest(manifest);
  if (problems.length > 0) {
    const reason = `invalid manifest: ${problems.join('; ')}`;
    const rawAssets = Array.isArray(manifest?.assets) ? manifest.assets : [];
    const entries = rawAssets.map((entry, index) => ({
      id: typeof entry?.id === 'string' && entry.id.length > 0
        ? entry.id
        : `assets[${index}]`,
      file: typeof entry?.file === 'string' ? entry.file : '',
      bytes: Number.isInteger(entry?.bytes) ? entry.bytes : 0,
      sha256: typeof entry?.sha256 === 'string' ? entry.sha256 : '',
      group: typeof entry?.group === 'string' ? entry.group : 'core',
    }));
    return createAssetCache({
      manifest: { version: 1, assets: entries },
      loadBytes: async () => {
        throw new Error(reason);
      },
      parse: () => {
        throw new Error(reason);
      },
      warn,
    });
  }
  return createAssetCache({
    manifest,
    loadBytes: async (entry) => {
      const url = new URL(entry.file, new URL('../../../assets/v2/', import.meta.url));
      const response = await fetcher(url, {
        credentials: 'same-origin',
        redirect: 'error',
      });
      if (!response || !response.ok) {
        const status = response && response.status !== undefined ? response.status : 'no response';
        throw new Error(`failed to load ${entry.file}: ${status}`);
      }
      return response.arrayBuffer();
    },
    parse: (bytes) => parseGlb(bytes),
    warn,
  });
}

/**
 * Returns the asset cache attached to a renderer scene, or null.
 * @param {object|null} scene
 * @returns {object|null}
 */
export function assetsOf(scene) {
  return scene?.userData?.frAssets ?? null;
}

/**
 * Returns the mesh with the given name inside a latched asset, or null.
 * Missing assets, a null scene or a missing name all return null.
 * @param {object|null} assets
 * @param {string} id
 * @param {string} name
 * @returns {object|null}
 */
export function meshOf(assets, id, name) {
  if (!assets || typeof assets.get !== 'function') return null;
  const asset = assets.get(id);
  const scene = asset?.scene ?? null;
  if (!scene || typeof scene.traverse !== 'function') return null;
  let found = null;
  scene.traverse((node) => {
    if (found) return;
    if (node && node.isMesh === true && node.name === name) found = node;
  });
  return found;
}
