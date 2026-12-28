// FUSE RIOT renderer entry point (card R1 render core).
//
// View interface (fixed from R1 so later cards never edit this file):
//   create<Name>View(ctx) => { root, load(arena, theme), update(frame),
//                              setReducedMotion(on), dispose() }
//   - ctx is exactly { scene, textures, shadows, reducedMotion }.
//   - root is a THREE.Object3D placed in the scene by this module.
//   - load(arena, theme) rebuilds the view for a new arena and must not mutate
//     the arena or theme. It is called for every view in the fixed order below.
//   - update(frame) receives { ...frame, zoom, pixelsPerMetreAt }, where frame
//     is the object passed to Renderer.render (prev, curr, alpha, events,
//     dtMs). `pixelsPerMetreAt` is the CameraRig function; `zoom` is 0 at the
//     closest view and 1 when the whole 36 x 28 m arena is framed.
//   - setReducedMotion(on) receives every renderer-level motion change.
//   - dispose() releases everything the view allocated and is safe twice.
//
// Fixed call order:
//   loadArena: dispose old backdrop and remove its root; view.load(arena, theme)
//     for all eight views; create the backdrop and add its root if not null;
//     hitstop.reset(); rig.reset(arena); then, when the arena id has changed,
//     assets.unloadTextures frees the graphics memory of the other arenas and
//     of the bosses, also when the next arena is null. The old arena mesh is
//     disposed and the new one built alongside this sequence without changing
//     the order above.
//   render: hitstop.update(dtMs); hitstop.handleEvents(events);
//     const { zoom } = rig.update(frame); every view.update(viewFrame);
//     backdrop.update(dtMs); rig.apply(camera, hitstop.getShake()); draw.
//
// Only rig.apply may move, rotate or change the camera; the camera is never
// parented into the scene graph.
import * as THREE from 'three';
import { assertImplements } from '../contracts/interfaces.js';
import { THEMES, getTheme } from '../art/themes.js';
import { createTextureLibrary } from '../art/textures.js';
import { createBackdrop } from '../art/backdrops/index.js';
import { createBackdropArt } from './backdrop-art.js';
import { CAMERA, createCameraRig } from './camera.js';
import { createScene } from './scene.js';
import { createHitstop } from './hitstop.js';
import { createResourceTracker } from './resources.js';
import { createShadows } from './shadows.js';
import { createArenaMesh } from './arena-mesh.js';
import { createArenaArt } from './arena-art.js';
import { createEnvironment } from './environment.js';
import { batchArena } from '../art/batching.js';
import { createActorsView } from './views/actors.js';
import { createBombsView } from './views/bombs.js';
import { createBlastsView } from './views/blasts.js';
import { createDestructionView } from './views/destruction.js';
import { createHazardsView } from './views/hazards.js';
import { createPickupsView } from './views/pickups.js';
import { createRingView } from './views/ring.js';
import { createBossView } from './views/boss.js';

/** Fixed view construction order. */
const VIEW_FACTORIES = Object.freeze([
  ['actors', createActorsView],
  ['bombs', createBombsView],
  ['blasts', createBlastsView],
  ['destruction', createDestructionView],
  ['hazards', createHazardsView],
  ['pickups', createPickupsView],
  ['ring', createRingView],
  ['boss', createBossView],
]);

/**
 * Boss assets are in the core group, but every change of arena frees their
 * textures, and three uploads a texture again the next time it is drawn.
 */
const BOSS_IDS = Object.freeze(['overwick', 'grandwick', 'kilnmaw']);

/**
 * Creates the renderer. All rendering state is headless-safe: tests inject a
 * fake WebGL renderer through glFactory and run with no DOM.
 * @param {{ canvas?: object|null, reducedMotion?: boolean,
 *   glFactory?: (options: object) => object, assets?: object|null }} [options]
 * @returns {import('../contracts/interfaces.js').Renderer}
 */
export function createRenderer({
  canvas = null, reducedMotion = false, glFactory = null, assets = null,
  makeEnvironment = createEnvironment,
} = {}) {
  let reducedMotionValue = reducedMotion === true;
  let width = 1;
  let height = 1;
  let pixelRatio = 1;
  let disposed = false;

  const glOptions = { canvas, antialias: true, alpha: false };
  let gl = null;
  if (typeof glFactory === 'function') {
    gl = glFactory(glOptions);
  } else {
    try {
      gl = new THREE.WebGLRenderer(glOptions);
    } catch (error) {
      throw new Error('This browser could not start WebGL', { cause: error });
    }
  }
  if (gl) {
    try {
      if ('outputColorSpace' in gl) gl.outputColorSpace = THREE.SRGBColorSpace;
      if (gl.shadowMap) {
        gl.shadowMap.enabled = true;
        gl.shadowMap.type = THREE.PCFSoftShadowMap;
      }
      if (typeof gl.setPixelRatio === 'function') gl.setPixelRatio(pixelRatio);
      if (typeof gl.setSize === 'function') gl.setSize(width, height, false);
    } catch (_error) {
      // A stripped-down fake renderer may only implement render/dispose.
    }
  }

  let theme = getTheme('graybox');
  const sceneBundle = createScene({ theme, reducedMotion: reducedMotionValue });
  const scene = sceneBundle.scene;
  const tracker = createResourceTracker(scene);
  if (assets !== null && assets !== undefined) {
    if (!scene.userData) scene.userData = {};
    scene.userData.frAssets = assets;
  }
  const textures = createTextureLibrary({ tracker });
  const shadows = createShadows({
    scene, textures, tracker, reducedMotion: reducedMotionValue,
  });

  const ctx = {
    scene, textures, shadows, reducedMotion: reducedMotionValue,
  };
  const views = [];
  for (const [name, factory] of VIEW_FACTORIES) {
    const view = factory(ctx);
    if (view.root) {
      view.root.userData = { ...(view.root.userData ?? {}), view: name };
      scene.add(view.root);
    }
    views.push(view);
  }

  // Initialised here and only ever changed through rig.apply.
  const camera = new THREE.PerspectiveCamera(
    CAMERA.fovDeg, 16 / 9, CAMERA.near, CAMERA.far,
  );
  const rig = createCameraRig();
  const hitstop = createHitstop({ reducedMotion: reducedMotionValue });

  let arena = null;
  let arenaRoot = null;
  let backdrop = null;
  let backdropRoot = null;
  let environment = null;
  let environmentRequested = false;

  function disposeBackdrop() {
    if (!backdrop) return;
    const old = backdrop;
    const oldRoot = old.root ?? backdropRoot;
    backdrop = null;
    backdropRoot = null;
    old.dispose();
    if (oldRoot && oldRoot.parent) oldRoot.parent.remove(oldRoot);
  }

  function disposeArenaRoot() {
    if (!arenaRoot) return;
    if (arenaRoot.parent) arenaRoot.parent.remove(arenaRoot);
    const art = arenaRoot.userData.arenaArt ?? null;
    if (art && typeof art.dispose === 'function') art.dispose();
    for (const geometry of arenaRoot.userData.ownedGeometries ?? []) {
      tracker.releaseGeometry(geometry);
    }
    for (const material of arenaRoot.userData.ownedMaterials ?? []) {
      tracker.releaseMaterial(material);
    }
    tracker.releaseObject(arenaRoot);
    arenaRoot = null;
  }

  function unloadArenaTextures(previousArena, nextArena) {
    if (!previousArena || !assets || typeof assets.unloadTextures !== 'function') return;
    const nextId = nextArena ? nextArena.id : null;
    if (previousArena.id === nextId) return;
    assets.unloadTextures((entry) => Boolean(entry) && (
      (nextId !== null && entry.group === nextId)
      || (entry.group === 'core' && !BOSS_IDS.includes(entry.id))
    ));
  }

  /**
   * Disposes the previous arena and backdrop, then builds the new arena.
   * @param {object} nextArena  a valid ArenaDef
   */
  function loadArena(nextArena) {
    if (disposed) return;
    const previousArena = arena;
    if (assets && typeof assets.latch === 'function') assets.latch();
    if (!environmentRequested && assets && typeof assets.status === 'function') {
      const assetStatus = assets.status();
      if (assetStatus && Number(assetStatus.latched) > 0) {
        environmentRequested = true;
        let created = null;
        try {
          created = typeof makeEnvironment === 'function' ? makeEnvironment(gl) : null;
        } catch (_error) {
          created = null;
        }
        environment = created ?? null;
        sceneBundle.setEnvironment(environment?.texture ?? null);
      }
    }
    // 1. Dispose the old backdrop and remove its root.
    disposeBackdrop();
    // 2. Dispose the old arena mesh; the new one is built below.
    disposeArenaRoot();
    arena = nextArena ?? null;
    if (!arena) {
      theme = getTheme('graybox');
      sceneBundle.setTheme(theme);
      shadows.loadArena(null);
      for (const view of views) {
        if (view.root && view.root.parent !== scene) scene.add(view.root);
        view.load(null, theme);
      }
      hitstop.reset();
      rig.reset(null);
      unloadArenaTextures(previousArena, null);
      return;
    }
    theme = THEMES[arena.id] ?? getTheme('graybox');
    sceneBundle.setTheme(theme);
    const art = createArenaArt(arena, assets, theme);
    arenaRoot = batchArena(createArenaMesh(arena, theme, tracker, { skip: art?.skip }), tracker);
    arenaRoot.userData.layer = 'arena';
    if (art) {
      for (const mesh of art.meshes) arenaRoot.add(mesh);
      arenaRoot.userData.arenaArt = art;
    }
    scene.add(arenaRoot);
    shadows.loadArena(arena);
    // 3. Load every view in the fixed order.
    for (const view of views) {
      if (view.root && view.root.parent !== scene) scene.add(view.root);
      view.load(arena, theme);
    }
    // 4. Create the backdrop and add its root only when it is not null.
    backdrop = createBackdropArt({ arena, assets, reducedMotion: reducedMotionValue })
      ?? createBackdrop({ arena, theme, reducedMotion: reducedMotionValue });
    if (backdrop && backdrop.root !== null && backdrop.root !== undefined) {
      backdropRoot = backdrop.root;
      backdropRoot.userData = { ...(backdropRoot.userData ?? {}), view: 'backdrop' };
      if (backdropRoot.parent !== scene) scene.add(backdropRoot);
    }
    // 5. Reset hitstop, then reset the camera rig.
    hitstop.reset();
    rig.reset(arena);
    unloadArenaTextures(previousArena, arena);
  }

  /**
   * Renders one frame. `prev` may be null.
   * @param {{ prev?: object|null, curr?: object|null, alpha?: number,
   *   events?: object[], dtMs?: number }} [frame]
   */
  function render(frame = {}) {
    if (disposed) return;
    const source = frame && typeof frame === 'object' ? frame : {};
    const dtMs = Number.isFinite(source.dtMs) ? Math.max(0, source.dtMs) : 0;
    const events = Array.isArray(source.events) ? source.events : [];

    hitstop.update(dtMs);
    hitstop.handleEvents(events);
    const pose = rig.update(source);
    const zoom = pose?.zoom;
    sceneBundle.update(pose);
    const viewFrame = {
      ...source, events, zoom, pixelsPerMetreAt: rig.pixelsPerMetreAt,
    };
    shadows.beginFrame(source.curr ?? null);
    for (const view of views) view.update(viewFrame);
    shadows.endFrame();
    if (backdrop && typeof backdrop.update === 'function') backdrop.update(dtMs);
    rig.apply(camera, hitstop.getShake());
    if (gl && typeof gl.render === 'function') gl.render(scene, camera);
  }

  /**
   * Resizes the canvas backing store. DPR is capped at 2.
   * @param {number} nextWidth CSS pixels
   * @param {number} nextHeight CSS pixels
   * @param {number} nextDpr device pixel ratio
   */
  function resize(nextWidth, nextHeight, nextDpr) {
    if (disposed) return;
    const validSize = Number.isFinite(nextWidth) && Number.isFinite(nextHeight)
      && nextWidth > 0 && nextHeight > 0;
    if (validSize) {
      width = Math.max(1, Math.floor(nextWidth));
      height = Math.max(1, Math.floor(nextHeight));
      rig.resize(width, height);
    }
    pixelRatio = Number.isFinite(nextDpr) ? Math.max(1, Math.min(2, nextDpr)) : 1;
    if (gl) {
      if (typeof gl.setPixelRatio === 'function') gl.setPixelRatio(pixelRatio);
      if (validSize && typeof gl.setSize === 'function') gl.setSize(width, height, false);
    }
  }

  function getTimeScale() {
    return hitstop.getTimeScale();
  }

  function getStats() {
    const drawCalls = gl?.info?.render?.calls;
    return {
      geometries: tracker.geometries.size,
      textures: tracker.textures.size,
      drawCalls: Number.isFinite(drawCalls) ? drawCalls : 0,
      pooledActive: tracker.pooledActive(),
    };
  }

  /** @param {boolean} on */
  function setReducedMotion(on) {
    reducedMotionValue = on === true;
    hitstop.setReducedMotion(reducedMotionValue);
    if (backdrop && typeof backdrop.setReducedMotion === 'function') {
      backdrop.setReducedMotion(reducedMotionValue);
    }
    for (const view of views) {
      if (typeof view.setReducedMotion === 'function') view.setReducedMotion(reducedMotionValue);
    }
    if (shadows && typeof shadows.setReducedMotion === 'function') {
      shadows.setReducedMotion(reducedMotionValue);
    }
    sceneBundle.setReducedMotion(reducedMotionValue);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    disposeBackdrop();
    disposeArenaRoot();
    for (const view of views) {
      if (view.root && view.root.parent) view.root.parent.remove(view.root);
      view.dispose();
    }
    if (environment) {
      sceneBundle.setEnvironment(null);
      if (typeof environment.dispose === 'function') environment.dispose();
      environment = null;
    }
    if (assets && typeof assets.dispose === 'function') assets.dispose();
    if (shadows && typeof shadows.dispose === 'function') shadows.dispose();
    textures.dispose();
    tracker.disposeAll();
    sceneBundle.dispose();
    if (gl && typeof gl.dispose === 'function') gl.dispose();
    gl = null;
    arena = null;
    backdrop = null;
    backdropRoot = null;
    hitstop.reset();
  }

  const renderer = {
    loadArena,
    render,
    resize,
    getTimeScale,
    getStats,
    setReducedMotion,
    dispose,
    // Read-only inspection handles for tests and later integration cards.
    scene,
    camera,
    rig,
    hitstop,
    views,
    shadows,
    textures,
    tracker,
    get arenaRoot() { return arenaRoot; },
    get backdrop() { return backdrop; },
    get backdropRoot() { return backdropRoot; },
    get theme() { return theme; },
    get arena() { return arena; },
    get gl() { return gl; },
    get assets() { return assets; },
  };
  assertImplements('Renderer', renderer);
  return renderer;
}
