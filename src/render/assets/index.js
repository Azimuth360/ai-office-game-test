// Browser entry point for Version 2 art assets: the shipped manifest, the .glb
// parser and the async cache wired to same-origin fetch.
import { V2_MANIFEST, validateManifest, MAX_GLB_BYTES } from './manifest.js';
import { inspectGlb, parseGlb } from './glb.js';
import { createAssetCache } from './cache.js';

export { V2_MANIFEST, validateManifest, MAX_GLB_BYTES, inspectGlb, parseGlb, createAssetCache };

/**
 * Builds the browser asset cache. Bytes are fetched relative to assets/v2/ on
 * this same origin; a missing or failed file fails only that asset.
 * @param {{ fetch?: Function, warn?: (message: string) => void }} [options]
 * @returns {ReturnType<typeof createAssetCache>}
 */
export function createBrowserAssets({ fetch, warn } = {}) {
  const fetcher = typeof fetch === 'function' ? fetch : globalThis.fetch;
  return createAssetCache({
    manifest: V2_MANIFEST,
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
