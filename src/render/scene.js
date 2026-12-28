// Scene, lights and fog. One key light casts a 1024 shadow map and tracks the
// camera focus; a hemisphere light provides fill. Fog is recomputed from the
// camera distance every frame so it stays well outside the playable diorama.
import * as THREE from 'three';
import { getTheme } from '../art/themes.js';
import { lightFor } from './light-art.js';

/** Minimum distance from the camera focus to the start of fog. */
export const FOG_BEYOND_FOCUS = 15;
/** Depth of the fog band after its start. */
export const FOG_RANGE = 110;
/** Shadow map resolution, fixed by the rendering budget. */
export const SHADOW_MAP_SIZE = 1024;
/** Shadow map resolution while the Version 2 environment light is on. */
export const SHADOW_MAP_SIZE_V2 = 2048;

/** Largest horizontal distance from the camera focus the shadow camera must hold. */
export const SHADOW_REGION_RADIUS = 26;
/** Tallest point above the arena that must stay inside the shadow camera. */
export const SHADOW_REGION_HEIGHT = 12;
/** Distance from the camera focus to the key light along its fixed direction. */
export const SHADOW_LIGHT_DISTANCE = 64;

/** Direction from the arena focus towards the key light. */
const KEY_OFFSET = Object.freeze({ x: 12, y: 16, z: 9 });
const KEY_OFFSET_LENGTH = Math.hypot(KEY_OFFSET.x, KEY_OFFSET.y, KEY_OFFSET.z);
const KEY_DISTANCE = Object.freeze({
  x: (KEY_OFFSET.x / KEY_OFFSET_LENGTH) * SHADOW_LIGHT_DISTANCE,
  y: (KEY_OFFSET.y / KEY_OFFSET_LENGTH) * SHADOW_LIGHT_DISTANCE,
  z: (KEY_OFFSET.z / KEY_OFFSET_LENGTH) * SHADOW_LIGHT_DISTANCE,
});

const asColor = (value) => new THREE.Color(value);

/**
 * Creates the renderer scene with its two lights and fog.
 * @param {{ theme?: import('../art/themes.js').Theme, reducedMotion?: boolean }} [options]
 */
export function createScene({ theme = getTheme('graybox'), reducedMotion = false } = {}) {
  const scene = new THREE.Scene();
  const hemisphere = new THREE.HemisphereLight(theme.sky, theme.ground, 1.15);
  hemisphere.name = 'hemisphere';

  const keyLight = new THREE.DirectionalLight(theme.keyLight, 2.2);
  keyLight.name = 'key';
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  keyLight.shadow.camera.left = -40;
  keyLight.shadow.camera.right = 40;
  keyLight.shadow.camera.top = 40;
  keyLight.shadow.camera.bottom = -40;
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 128;
  keyLight.shadow.bias = -0.0005;
  keyLight.position.set(KEY_DISTANCE.x, KEY_DISTANCE.y, KEY_DISTANCE.z);
  keyLight.target.position.set(0, 0, 0);
  scene.add(hemisphere, keyLight, keyLight.target);

  const fog = new THREE.Fog(theme.fog, 40, 150);
  scene.fog = fog;
  scene.background = asColor(theme.sky);
  scene.environmentIntensity = 1;

  let currentTheme = theme;
  let reduced = reducedMotion === true;

  /**
   * Applies the V2 arena look while the environment is set, or restores the V1
   * levels. Also resizes the key shadow map, dropping the old one so three
   * allocates a map at the new size.
   */
  function applyLight() {
    const v2 = Boolean(scene.environment);
    let mapSize = SHADOW_MAP_SIZE;
    if (v2) {
      const look = lightFor(currentTheme);
      scene.environmentIntensity = look.environment;
      scene.environmentRotation.y = look.turn;
      hemisphere.intensity = look.hemisphere;
      keyLight.intensity = look.key;
      mapSize = SHADOW_MAP_SIZE_V2;
    } else {
      scene.environmentIntensity = 1;
      scene.environmentRotation.y = 0;
      hemisphere.intensity = 1.15;
      keyLight.intensity = 2.2;
    }
    if (keyLight.shadow.mapSize.x === mapSize && keyLight.shadow.mapSize.y === mapSize) return;
    keyLight.shadow.mapSize.set(mapSize, mapSize);
    if (keyLight.shadow.map) {
      keyLight.shadow.map.dispose();
      keyLight.shadow.map = null;
    }
  }

  /** Applies a theme's sky, fog and light colours. @param {object} nextTheme */
  function setTheme(nextTheme) {
    if (!nextTheme) return;
    currentTheme = nextTheme;
    scene.background = asColor(nextTheme.sky);
    hemisphere.color.set(nextTheme.sky);
    hemisphere.groundColor.set(nextTheme.ground);
    keyLight.color.set(nextTheme.keyLight);
    fog.color.set(nextTheme.fog);
    applyLight();
  }

  /**
   * Moves the light rig with the camera focus and places fog beyond the pose.
   * @param {{ focus: {x:number,y:number,z:number}, distance: number }} pose
   */
  function update(pose) {
    if (!pose) return;
    const focus = pose.focus ?? { x: 0, y: 0, z: 0 };
    const fx = Number.isFinite(focus.x) ? focus.x : 0;
    const fy = Number.isFinite(focus.y) ? focus.y : 0;
    const fz = Number.isFinite(focus.z) ? focus.z : 0;
    keyLight.position.set(fx + KEY_DISTANCE.x, fy + KEY_DISTANCE.y, fz + KEY_DISTANCE.z);
    keyLight.target.position.set(fx, fy, fz);
    keyLight.updateMatrixWorld(true);
    keyLight.target.updateMatrixWorld();
    if (keyLight.shadow?.camera) keyLight.shadow.camera.updateProjectionMatrix();
    const distance = Number.isFinite(pose.distance) ? Math.max(0, pose.distance) : 0;
    fog.near = distance + FOG_BEYOND_FOCUS;
    fog.far = fog.near + FOG_RANGE;
    if (typeof reduced === 'boolean') keyLight.castShadow = true;
  }

  function setReducedMotion(on) {
    reduced = on === true;
  }

  /**
   * Applies the Version 2 environment map with its dimmer lights, or restores
   * the Version 1 levels when the texture is null.
   * @param {object|null} texture
   */
  function setEnvironment(texture) {
    scene.environment = texture ?? null;
    applyLight();
  }

  function dispose() {
    setEnvironment(null);
    scene.remove(hemisphere, keyLight, keyLight.target);
    if (typeof scene.clear === 'function') scene.clear();
    scene.fog = null;
  }

  return {
    scene,
    keyLight,
    hemiLight: hemisphere,
    hemisphere,
    fog,
    get theme() { return currentTheme; },
    setTheme,
    setEnvironment,
    update,
    setReducedMotion,
    dispose,
  };
}

export const createRenderScene = createScene;
