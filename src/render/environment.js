// Version 2 environment light: a tiny procedural sky scene baked into a
// prefiltered environment map with PMREMGenerator. Failures (for example a
// stripped-down fake WebGL renderer) return null so the renderer keeps V1 light.
import * as THREE from 'three';

/** Sky dome radius in metres. */
export const ENVIRONMENT_RADIUS = 10;
/** Sun sphere radius in metres. */
export const SUN_RADIUS = 2.2;
/** Sun position in the environment scene. */
export const SUN_POSITION = Object.freeze({ x: 4, y: 7, z: 3 });
/** Sun colour in linear RGB, brighter than white for a bright highlight. */
export const SUN_COLOR = Object.freeze({ r: 9, g: 8.4, b: 7 });
/** Sky gradient colours. */
export const SKY_LOW = '#5E7F62';
export const SKY_HIGH = '#D6ECFF';
/** PMREM blur factor. */
export const ENVIRONMENT_SIGMA = 0.03;

/** Hermite smoothstep over [edge0, edge1]. */
function smoothstep(x, edge0, edge1) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Calls a dispose method without letting it throw. */
function safeDispose(value) {
  if (!value) return;
  try {
    if (typeof value.dispose === 'function') value.dispose();
  } catch (_error) {
    // Disposal must not turn a fallback into an exception.
  }
}

/**
 * Creates the Version 2 environment light.
 * @param {object|null} gl a WebGL renderer
 * @param {{ makeGenerator?: (gl: object) => object }} [options]
 * @returns {{ texture: object, dispose: () => void }|null}
 */
export function createEnvironment(gl, options = {}) {
  if (!gl) return null;
  const makeGenerator = typeof options?.makeGenerator === 'function'
    ? options.makeGenerator
    : (renderer) => new THREE.PMREMGenerator(renderer);
  let dome = null;
  let sun = null;
  let scene = null;
  let generator = null;
  let target = null;
  try {
    scene = new THREE.Scene();

    const domeGeometry = new THREE.SphereGeometry(ENVIRONMENT_RADIUS, 32, 16);
    const position = domeGeometry.getAttribute('position');
    const colors = new Float32Array(position.count * 3);
    const low = new THREE.Color(SKY_LOW);
    const high = new THREE.Color(SKY_HIGH);
    const mixed = new THREE.Color();
    for (let i = 0; i < position.count; i += 1) {
      const y = position.getY(i) / ENVIRONMENT_RADIUS;
      const t = smoothstep(y, -0.25, 0.4);
      mixed.copy(low).lerp(high, t);
      colors[i * 3] = mixed.r;
      colors[i * 3 + 1] = mixed.g;
      colors[i * 3 + 2] = mixed.b;
    }
    domeGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const domeMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
    });
    dome = new THREE.Mesh(domeGeometry, domeMaterial);
    dome.name = 'environmentDome';
    scene.add(dome);

    sun = new THREE.Mesh(
      new THREE.SphereGeometry(SUN_RADIUS, 24, 12),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(SUN_COLOR.r, SUN_COLOR.g, SUN_COLOR.b) }),
    );
    sun.name = 'environmentSun';
    sun.position.set(SUN_POSITION.x, SUN_POSITION.y, SUN_POSITION.z);
    scene.add(sun);

    generator = makeGenerator(gl);
    if (!generator || typeof generator.fromScene !== 'function') {
      throw new Error('environment: no PMREM generator');
    }
    target = generator.fromScene(scene, ENVIRONMENT_SIGMA);
    if (!target || !target.texture) throw new Error('environment: no render target');
    const texture = target.texture;

    // The temporary sky scene and generator are no longer needed once baked.
    safeDispose(dome.geometry);
    safeDispose(dome.material);
    safeDispose(sun.geometry);
    safeDispose(sun.material);
    safeDispose(generator);
    generator = null;
    scene.clear();
    let disposed = false;
    return {
      texture,
      dispose() {
        if (disposed) return;
        disposed = true;
        safeDispose(target);
        target = null;
      },
    };
  } catch (_error) {
    safeDispose(target);
    if (dome) {
      safeDispose(dome.geometry);
      safeDispose(dome.material);
    }
    if (sun) {
      safeDispose(sun.geometry);
      safeDispose(sun.material);
    }
    safeDispose(generator);
    if (scene && typeof scene.clear === 'function') scene.clear();
    return null;
  }
}
