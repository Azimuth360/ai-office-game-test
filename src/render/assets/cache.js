// Asynchronous Version 2 asset cache. It owns the parsed glTF resources,
// loads assets with a bounded worker pool and only exposes finished assets after
// latch() is called when an arena loads.

/**
 * Returns a readable failure reason from an unknown thrown value.
 * @param {unknown} error
 * @returns {string}
 */
function reasonOf(error) {
  if (error && typeof error.message === 'string' && error.message.length > 0) {
    return error.message;
  }
  try {
    return String(error);
  } catch (_error) {
    return 'unknown error';
  }
}

/**
 * Creates the asset cache.
 * @param {{ manifest: { assets: object[] }, loadBytes: (entry: object) => unknown,
 *   parse: (bytes: unknown) => unknown, warn?: (message: string) => void,
 *   concurrency?: number }} options
 * @returns {{ preload: () => Promise<object>, latch: () => void,
 *   get: (id: string) => ({ id: string, scene: object|null, animations: object[] }|null),
 *   status: () => { state: string, total: number, loaded: number, latched: number,
 *     failed: { id: string, reason: string }[] },
 *   unloadTextures: (keep: (entry: object) => boolean) => number,
 *   dispose: () => void }}
 */
export function createAssetCache({
  manifest, loadBytes, parse, warn, concurrency = 4,
} = {}) {
  const entries = Array.isArray(manifest?.assets) ? manifest.assets.slice() : [];
  const limit = Number.isFinite(concurrency) && concurrency >= 1
    ? Math.floor(concurrency)
    : 4;
  const finished = new Map();
  const latchedIds = new Set();
  const failures = new Map();
  const releasedGeometries = new Set();
  const releasedMaterials = new Set();
  const releasedTextures = new Set();
  let loadedCount = 0;
  let started = false;
  let completed = false;
  let disposed = false;
  let preloadPromise = null;

  /** Releases a texture once, closing an image bitmap when it supports close(). */
  function releaseTexture(texture) {
    if (!texture || releasedTextures.has(texture)) return;
    releasedTextures.add(texture);
    const image = texture.image;
    if (image && typeof image.close === 'function') {
      try {
        image.close();
      } catch (_error) {
        // Closing an image bitmap must not stop cache disposal.
      }
    }
    if (typeof texture.dispose === 'function') texture.dispose();
  }

  /** Releases a material once and every texture attached to it. */
  function releaseMaterial(material) {
    if (!material || releasedMaterials.has(material)) return;
    releasedMaterials.add(material);
    for (const value of Object.values(material)) {
      if (!value) continue;
      if (value.isTexture) releaseTexture(value);
      else if (Array.isArray(value)) {
        for (const item of value) {
          if (item && item.isTexture) releaseTexture(item);
        }
      }
    }
    if (typeof material.dispose === 'function') material.dispose();
  }

  /** Releases a geometry once. */
  function releaseGeometry(geometry) {
    if (!geometry || releasedGeometries.has(geometry)) return;
    releasedGeometries.add(geometry);
    if (typeof geometry.dispose === 'function') geometry.dispose();
  }

  /** Releases every geometry, material and texture under a parsed scene once. */
  function releaseScene(scene) {
    if (!scene) return;
    const visit = (node) => {
      if (!node) return;
      if (node.geometry) releaseGeometry(node.geometry);
      if (node.material) {
        if (Array.isArray(node.material)) {
          for (const material of node.material) releaseMaterial(material);
        } else {
          releaseMaterial(node.material);
        }
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) visit(child);
      }
    };
    if (typeof scene.traverse === 'function') scene.traverse(visit);
    else visit(scene);
  }

  /** Records one failed asset and calls warn once; a throwing warn is ignored. */
  function recordFailure(index, entry, reason) {
    failures.set(index, { id: entry?.id, reason });
    const message = `asset ${entry?.id}: ${reason}`;
    if (typeof warn === 'function') {
      try {
        warn(message);
      } catch (_error) {
        // A failing warning callback must not fail the preload.
      }
    }
  }

  /** Loads, checks, parses and stores one asset. */
  async function processEntry(index, entry) {
    let bytes;
    try {
      bytes = await loadBytes(entry);
    } catch (error) {
      recordFailure(index, entry, reasonOf(error));
      return;
    }
    try {
      const actual = bytes && typeof bytes === 'object' ? bytes.byteLength : undefined;
      if (actual !== entry.bytes) {
        recordFailure(index, entry, `byte length ${actual} does not match ${entry.bytes}`);
        return;
      }
      const parsed = await parse(bytes);
      loadedCount += 1;
      if (disposed) {
        releaseScene(parsed && parsed.scene);
        return;
      }
      finished.set(entry.id, {
        id: entry.id,
        scene: parsed && parsed.scene !== undefined ? parsed.scene : null,
        animations: parsed && parsed.animations !== undefined ? parsed.animations : [],
      });
    } catch (error) {
      recordFailure(index, entry, reasonOf(error));
    }
  }

  /** Runs the bounded worker pool once and resolves with status(). */
  async function run() {
    started = true;
    if (entries.length > 0) {
      let nextIndex = 0;
      const worker = async () => {
        while (true) {
          const index = nextIndex;
          if (index >= entries.length) return;
          nextIndex += 1;
          try {
            await processEntry(index, entries[index]);
          } catch (error) {
            recordFailure(index, entries[index], reasonOf(error));
          }
        }
      };
      const workers = [];
      const count = Math.min(limit, entries.length);
      for (let i = 0; i < count; i += 1) workers.push(worker());
      try {
        await Promise.all(workers);
      } catch (_error) {
        // Workers record their own failures; preload still resolves.
      }
    }
    completed = true;
    return status();
  }

  /** Computes the cache state from its progress. */
  function computeState() {
    if (!started) return 'idle';
    if (!completed) return 'loading';
    if (entries.length === 0) return 'ready';
    if (loadedCount === entries.length) return 'ready';
    if (loadedCount === 0) return 'failed';
    return 'partial';
  }

  /**
   * Returns a fresh status object describing the cache.
   * @returns {{ state: string, total: number, loaded: number, latched: number,
   *   failed: { id: string, reason: string }[] }}
   */
  function status() {
    const failed = [];
    for (let index = 0; index < entries.length; index += 1) {
      const failure = failures.get(index);
      if (failure) failed.push({ id: failure.id, reason: failure.reason });
    }
    return {
      state: computeState(),
      total: entries.length,
      loaded: loadedCount,
      latched: latchedIds.size,
      failed,
    };
  }

  /** Starts loading once; repeated calls return the same promise. */
  function preload() {
    if (!preloadPromise) preloadPromise = run();
    return preloadPromise;
  }

  /** Makes every finished asset visible to get(). */
  function latch() {
    if (disposed) return;
    for (const id of finished.keys()) latchedIds.add(id);
  }

  /**
   * Returns a latched asset, or null.
   * @param {string} id
   * @returns {{ id: string, scene: object|null, animations: object[] }|null}
   */
  function get(id) {
    if (disposed) return null;
    if (!latchedIds.has(id)) return null;
    return finished.get(id) ?? null;
  }

  /**
   * Releases the GPU copy of every texture of latched assets that keep()
   * rejects. Pictures stay in memory and the cache still closes them in
   * dispose(). Returns the number of textures released by this call.
   * @param {(entry: object) => boolean} keep receives each latched entry
   * @returns {number}
   */
  function unloadTextures(keep) {
    if (disposed || typeof keep !== 'function') return 0;
    const keptTextures = new Set();
    const droppedScenes = [];
    for (const entry of entries) {
      if (!entry || !latchedIds.has(entry.id)) continue;
      const asset = finished.get(entry.id);
      if (!asset) continue;
      if (keep(entry)) collectTextures(asset.scene, keptTextures);
      else droppedScenes.push(asset.scene);
    }
    const seen = new Set();
    let freed = 0;
    const release = (texture) => {
      if (!texture || keptTextures.has(texture) || seen.has(texture)) return;
      seen.add(texture);
      if (typeof texture.dispose !== 'function') return;
      try {
        texture.dispose();
        freed += 1;
      } catch (_error) {
        // A throwing texture must not stop the others.
      }
    };
    const visitScene = (scene) => {
      if (!scene || typeof scene.traverse !== 'function') return;
      scene.traverse((node) => {
        if (!node) return;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of materials) {
          if (!material) continue;
          for (const value of Object.values(material)) {
            if (!value) continue;
            if (value.isTexture) release(value);
            else if (Array.isArray(value)) {
              for (const item of value) {
                if (item && item.isTexture) release(item);
              }
            }
          }
        }
      });
    };
    for (const scene of droppedScenes) visitScene(scene);
    return freed;
  }

  /** Adds every texture referenced by materials under a scene to a set. */
  function collectTextures(scene, target) {
    if (!scene || typeof scene.traverse !== 'function') return;
    scene.traverse((node) => {
      if (!node) return;
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) {
        if (!material) continue;
        for (const value of Object.values(material)) {
          if (!value) continue;
          if (value.isTexture) target.add(value);
          else if (Array.isArray(value)) {
            for (const item of value) {
              if (item && item.isTexture) target.add(item);
            }
          }
        }
      }
    });
  }

  /** Releases every finished asset now and any asset that finishes later. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const asset of finished.values()) releaseScene(asset.scene);
    finished.clear();
    latchedIds.clear();
  }

  return { preload, latch, get, status, unloadTextures, dispose };
}
