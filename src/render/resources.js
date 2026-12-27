// GPU resource bookkeeping shared by the renderer and every view. A tracker is
// attached to the scene so view contexts can stay exactly { scene, textures,
// shadows, reducedMotion } while every geometry, material and texture is
// released exactly once.

/**
 * @typedef {object} ResourceTracker
 * @property {Set<object>} geometries
 * @property {Set<object>} materials
 * @property {Set<object>} textures
 * @property {() => number} pooledActive
 */

/**
 * Creates a resource tracker and optionally attaches it to a scene's userData.
 * @param {object|null} [scene]
 * @returns {ResourceTracker & object}
 */
export function createResourceTracker(scene = null) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const pools = new Map();

  /** @template T @param {T} geometry @returns {T} */
  function addGeometry(geometry) {
    if (geometry) geometries.add(geometry);
    return geometry;
  }

  /** @template T @param {T} material @returns {T} */
  function addMaterial(material) {
    if (material) materials.add(material);
    return material;
  }

  /** @template T @param {T} texture @returns {T} */
  function addTexture(texture) {
    if (texture) textures.add(texture);
    return texture;
  }

  /** @param {object|null} geometry */
  function releaseGeometry(geometry) {
    if (!geometry) return;
    if (geometries.delete(geometry)) geometry.dispose();
  }

  /** @param {object|null} material */
  function releaseMaterial(material) {
    if (!material) return;
    if (materials.delete(material)) material.dispose();
  }

  /** @param {object|null} texture */
  function releaseTexture(texture) {
    if (!texture) return;
    if (textures.delete(texture)) texture.dispose();
  }

  /** Releases all tracked resources referenced by a mesh. @param {object|null} mesh */
  function releaseMesh(mesh) {
    if (!mesh) return;
    releaseGeometry(mesh.geometry);
    if (Array.isArray(mesh.material)) {
      for (const material of mesh.material) releaseMaterial(material);
    } else {
      releaseMaterial(mesh.material);
    }
  }

  /**
   * Releases every mesh resource in a subtree and empties its children. The
   * root itself stays attached so a view can rebuild on the next loadArena.
   * @param {object|null} root
   */
  function releaseObject(root) {
    if (!root) return;
    if (typeof root.traverse === 'function') {
      root.traverse((node) => {
        if (node && node.isMesh) {
          releaseGeometry(node.geometry);
          if (Array.isArray(node.material)) for (const m of node.material) releaseMaterial(m);
          else releaseMaterial(node.material);
        }
      });
    }
    if (typeof root.clear === 'function') root.clear();
  }

  /** Releases every tracked geometry, material and texture. */
  function disposeAll() {
    for (const geometry of [...geometries]) {
      geometries.delete(geometry);
      geometry.dispose();
    }
    for (const material of [...materials]) {
      materials.delete(material);
      material.dispose();
    }
    for (const texture of [...textures]) {
      textures.delete(texture);
      texture.dispose();
    }
    pools.clear();
  }

  /**
   * Records how many objects a pool currently has active for getStats.
   * @param {string} owner
   * @param {number} count
   */
  function setPooled(owner, count) {
    const value = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    if (value === 0) pools.delete(owner);
    else pools.set(owner, value);
  }

  function pooledActive() {
    let total = 0;
    for (const value of pools.values()) total += value;
    return total;
  }

  function counts() {
    return { geometries: geometries.size, materials: materials.size, textures: textures.size };
  }

  const tracker = {
    geometries, materials, textures,
    addGeometry, addMaterial, addTexture,
    releaseGeometry, releaseMaterial, releaseTexture, releaseMesh, releaseObject,
    disposeAll, setPooled, pooledActive, counts,
  };
  if (scene) {
    if (!scene.userData) scene.userData = {};
    scene.userData.frResources = tracker;
  }
  return tracker;
}

/**
 * Returns the tracker attached to a scene, or null.
 * @param {object|null} scene
 */
export function resourcesOf(scene) {
  return scene?.userData?.frResources ?? null;
}
