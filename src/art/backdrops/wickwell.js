// Wickwell scrapyard backdrop at dusk: heaps of candle stubs, bent plates,
// lamps and sagging rope lines sit beyond the far (-Z) and side edges, with a
// hanging scrap that sways on the clock. Nothing is placed inside the arena
// bounds above the floor or on the near (+Z) side.
import * as THREE from 'three';
import { colored, coloredMaterial, mergeColored } from '../bosses/kit.js';
import {
  createResourceBag, readArenaFrame, safeStep, themeColor,
} from './kit.js';

const TAU = Math.PI * 2;

/** Deterministic small hash in [0, 1). */
function hash01(a, b = 0) {
  let x = (Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(b | 0, 0xc2b2ae35)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/**
 * Adds one melted candle stub (and its optional flame) to a parts list.
 * @param {object[]} parts
 * @param {{ x: number, z: number, baseY: number, height: number, radius: number,
 *   color: string, lit: boolean, index: number }} options
 */
function addCandleStub(parts, {
  x, z, baseY, height, radius, color, lit, index,
}) {
  const wax = new THREE.CylinderGeometry(radius * 0.80, radius, height, 6, 1, false);
  wax.translate(x, baseY + height / 2, z);
  parts.push(colored(wax, color));

  const melted = new THREE.SphereGeometry(radius * 1.12, 6, 4);
  melted.scale(1.0, 0.42, 1.0);
  melted.translate(x, baseY + radius * 0.32, z);
  parts.push(colored(melted, color));

  const wick = new THREE.BoxGeometry(radius * 0.22, 0.07, radius * 0.22);
  wick.translate(x, baseY + height + 0.035, z);
  parts.push(colored(wick, '#33262B'));

  if (lit) {
    const flame = new THREE.ConeGeometry(radius * 0.40, height * 0.38 + 0.20, 6);
    flame.translate(x, baseY + height + 0.13 + height * 0.16, z);
    parts.push(colored(flame, index % 2 === 0 ? '#FFE169' : '#FFB347'));
  }
}

/**
 * Adds a lamp post (pole, lantern and bright bulb) with its base at `baseY`.
 * @param {object[]} parts
 * @param {{ x: number, z: number, baseY: number, height: number, pole: string,
 *   dark: string, glowColor: string }} options
 */
function addLampPost(parts, {
  x, z, baseY, height, pole, dark, glowColor,
}) {
  const foot = new THREE.CylinderGeometry(0.24, 0.30, 0.28, 6, 1, false);
  foot.translate(x, baseY + 0.14, z);
  parts.push(colored(foot, dark));
  const shaft = new THREE.CylinderGeometry(0.085, 0.12, height, 6, 1, false);
  shaft.translate(x, baseY + height / 2, z);
  parts.push(colored(shaft, pole));
  const collar = new THREE.TorusGeometry(0.13, 0.035, 4, 7);
  collar.rotateX(Math.PI / 2);
  collar.translate(x, baseY + 0.34, z);
  parts.push(colored(collar, dark));

  const lanternBase = new THREE.ConeGeometry(0.27, 0.22, 6);
  lanternBase.rotateX(Math.PI);
  lanternBase.translate(x, baseY + height + 0.06, z);
  parts.push(colored(lanternBase, dark));
  const cap = new THREE.ConeGeometry(0.29, 0.20, 6);
  cap.translate(x, baseY + height + 0.46, z);
  parts.push(colored(cap, dark));
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * TAU;
    const bar = new THREE.BoxGeometry(0.035, 0.34, 0.035);
    bar.translate(x + Math.cos(angle) * 0.20, baseY + height + 0.25, z + Math.sin(angle) * 0.20);
    parts.push(colored(bar, dark));
  }
  const bulb = new THREE.SphereGeometry(0.17, 7, 5);
  bulb.translate(x, baseY + height + 0.24, z);
  parts.push(colored(bulb, glowColor));
}

/**
 * Adds one sagging rope tube between two points at a fixed z.
 * @param {object[]} parts
 * @param {{ x0: number, x1: number, y0: number, y1: number, z: number, sag: number,
 *   color: string }} options
 */
function addRope(parts, { x0, x1, y0, y1, z, sag, color }) {
  const points = [];
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    points.push(new THREE.Vector3(
      x0 + (x1 - x0) * t,
      y0 + (y1 - y0) * t - Math.sin(t * Math.PI) * sag,
      z,
    ));
  }
  const curve = new THREE.CatmullRomCurve3(points);
  const rope = new THREE.TubeGeometry(curve, 10, 0.045, 3, false);
  rope.name = 'wickwellRope';
  parts.push(colored(rope, color));
}

/**
 * Builds the Wickwell backdrop.
 * @param {{ arena: object, theme: object|null, reducedMotion?: boolean,
 *   tracker?: object|null }} options
 * @returns {{ root: object, update: Function, setReducedMotion: Function, dispose: Function }}
 */
export function createWickwellBackdrop({
  arena, theme = null, reducedMotion = false, tracker = null,
}) {
  const frame = readArenaFrame(arena);
  const { xmin, xmax, zmin, zmax, ymin } = frame;
  const width = xmax - xmin;
  const depth = zmax - zmin;
  const baseY = ymin;
  const farZ = zmin - 3.2;
  const sideL = xmin - 3.2;
  const sideR = xmax + 3.2;
  const sideZ = zmin + Math.min(2.0, depth * 0.15);
  const bag = createResourceBag(tracker);

  const rust = themeColor(theme, 'fascia', '#3A2C2E');
  const trim = themeColor(theme, 'trim', '#D9C07A');
  const lampGlow = themeColor(theme, 'keyLight', '#FFCB93');
  const plateA = themeColor(theme, 'ground', '#4A3340');

  const farParts = [];
  const leftParts = [];
  const rightParts = [];

  const stubColors = ['#E7D7B8', '#D9B98F', '#F2E8D5', '#C29A72', '#E5A95C'];
  const stubHeaps = [
    { x: xmin + width * 0.20, z: farZ - 0.15, count: 8 },
    { x: xmin + width * 0.50, z: farZ - 0.35, count: 9 },
    { x: xmin + width * 0.80, z: farZ - 0.05, count: 8 },
    { x: sideL - 0.35, z: sideZ + 0.15, count: 6 },
    { x: sideR + 0.35, z: sideZ + 0.25, count: 6 },
  ];
  for (let h = 0; h < stubHeaps.length; h++) {
    const heap = stubHeaps[h];
    const sideHeap = h >= 3;
    const target = h < 3 ? farParts : h === 3 ? leftParts : rightParts;
    const spreadX = sideHeap ? 0.75 : 1.35;
    const spreadZ = sideHeap ? 0.65 : 0.85;
    for (let i = 0; i < heap.count; i++) {
      const h1 = hash01(h * 17 + i, 3);
      const h2 = hash01(h * 17 + i, 7);
      const h3 = hash01(h * 17 + i, 11);
      const height = 0.32 + h1 * 1.05;
      const radius = 0.16 + h2 * 0.16;
      addCandleStub(target, {
        x: heap.x + (h3 * 2 - 1) * spreadX,
        z: heap.z + (h1 * 2 - 1) * spreadZ,
        baseY,
        height,
        radius,
        color: stubColors[(h + i) % stubColors.length],
        lit: (h < 3 && (i === 1 || i === heap.count - 2)),
        index: h * 10 + i,
      });
    }
  }

  // Bent plates leaning in the far and side heaps.
  const plateSpots = [
    { x: xmin + width * 0.10, z: farZ + 0.15, y: 0.50, rx: 0.35, rz: 0.22, color: rust },
    { x: xmin + width * 0.36, z: farZ + 0.05, y: 0.35, rx: -0.25, rz: 0.30, color: trim },
    { x: xmin + width * 0.66, z: farZ - 0.10, y: 0.55, rx: 0.20, rz: -0.28, color: plateA },
    { x: xmin + width * 0.91, z: farZ + 0.10, y: 0.42, rx: -0.32, rz: -0.20, color: rust },
    { x: sideL - 0.40, z: sideZ - 0.35, y: 0.45, rx: 0.28, rz: 0.25, color: plateA },
    { x: sideL - 0.15, z: sideZ + 0.55, y: 0.30, rx: -0.18, rz: -0.30, color: trim },
    { x: sideR + 0.20, z: sideZ - 0.25, y: 0.48, rx: 0.22, rz: -0.24, color: rust },
    { x: sideR + 0.55, z: sideZ + 0.45, y: 0.32, rx: -0.28, rz: 0.26, color: plateA },
  ];
  for (let i = 0; i < plateSpots.length; i++) {
    const spot = plateSpots[i];
    const target = i < 4 ? farParts : i < 6 ? leftParts : rightParts;
    const plate = new THREE.BoxGeometry(1.15, 0.42, 0.09);
    plate.rotateX(spot.rx);
    plate.rotateZ(spot.rz);
    plate.rotateY(i * 0.63);
    plate.translate(spot.x, baseY + spot.y, spot.z);
    target.push(colored(plate, spot.color));
  }

  // Lamp posts beyond the far edge and the side edges.
  const farPosts = [
    { x: xmin + width * 0.14, z: farZ - 0.45, height: 5.0 },
    { x: xmin + width * 0.50, z: farZ - 0.55, height: 5.5 },
    { x: xmin + width * 0.86, z: farZ - 0.45, height: 5.2 },
  ];
  for (const post of farPosts) {
    addLampPost(farParts, {
      x: post.x, z: post.z, baseY, height: post.height,
      pole: trim, dark: rust, glowColor: lampGlow,
    });
  }
  const sidePosts = [
    { x: sideL - 0.55, z: sideZ + 0.20, height: 4.8 },
    { x: sideR + 0.55, z: sideZ + 0.30, height: 5.0 },
  ];
  for (let i = 0; i < sidePosts.length; i++) {
    const post = sidePosts[i];
    addLampPost(i === 0 ? leftParts : rightParts, {
      x: post.x, z: post.z, baseY, height: post.height,
      pole: trim, dark: rust, glowColor: lampGlow,
    });
  }

  // Sagging rope lines between the far lamp posts.
  for (let i = 0; i < farPosts.length - 1; i++) {
    const a = farPosts[i];
    const b = farPosts[i + 1];
    addRope(farParts, {
      x0: a.x, x1: b.x,
      y0: baseY + a.height + 0.20, y1: baseY + b.height + 0.20,
      z: farZ - 0.50, sag: 0.75 + i * 0.16, color: rust,
    });
  }

  const farGeom = mergeColored(farParts, 'wickwell:static:far', { part: 'static' });
  const leftGeom = mergeColored(leftParts, 'wickwell:static:left', { part: 'static' });
  const rightGeom = mergeColored(rightParts, 'wickwell:static:right', { part: 'static' });
  const swingParts = [];
  const swingRope = new THREE.CylinderGeometry(0.035, 0.035, 2.0, 5, 1, false);
  swingRope.translate(0, -1.0, 0);
  swingParts.push(colored(swingRope, rust));
  const scrap = new THREE.CylinderGeometry(0.24, 0.16, 0.38, 6, 1, false);
  scrap.translate(0, -2.04, 0);
  swingParts.push(colored(scrap, trim));
  const handle = new THREE.TorusGeometry(0.10, 0.035, 4, 8);
  handle.translate(0, -1.72, 0);
  swingParts.push(colored(handle, plateA));
  const swingGeom = mergeColored(swingParts, 'wickwell:swing', { part: 'swing' });

  const staticMaterial = coloredMaterial({
    name: 'backdrop:wickwell:static', roughness: 0.72, metalness: 0.08,
    userData: { part: 'backdropMaterial', arenaId: 'wickwell' },
  });
  bag.ownGeometry(farGeom);
  bag.ownGeometry(leftGeom);
  bag.ownGeometry(rightGeom);
  bag.ownGeometry(swingGeom);
  bag.ownMaterial(staticMaterial);

  const root = new THREE.Group();
  root.name = 'backdrop:wickwell';
  root.userData = { type: 'backdrop', arenaId: 'wickwell' };

  const farMesh = new THREE.Mesh(farGeom, staticMaterial);
  farMesh.name = 'backdrop:wickwell:far';
  farMesh.castShadow = false;
  farMesh.receiveShadow = false;
  const leftMesh = new THREE.Mesh(leftGeom, staticMaterial);
  leftMesh.name = 'backdrop:wickwell:left';
  leftMesh.castShadow = false;
  leftMesh.receiveShadow = false;
  const rightMesh = new THREE.Mesh(rightGeom, staticMaterial);
  rightMesh.name = 'backdrop:wickwell:right';
  rightMesh.castShadow = false;
  rightMesh.receiveShadow = false;

  const swingGroup = new THREE.Group();
  swingGroup.name = 'backdrop:wickwell:swingPivot';
  const swingZ = farZ - 0.40;
  swingGroup.position.set(xmin + width * 0.68, baseY + 4.55, swingZ);
  const swingMesh = new THREE.Mesh(swingGeom, staticMaterial);
  swingMesh.name = 'backdrop:wickwell:swing';
  swingMesh.castShadow = false;
  swingMesh.receiveShadow = false;
  swingGroup.add(swingMesh);
  root.add(farMesh, leftMesh, rightMesh, swingGroup);

  let reduced = reducedMotion === true;
  let disposed = false;
  let clockMs = 0;

  /**
   * Advances the backdrop clock by at most 100 ms and updates its motion.
   * @param {number} dtMs
   */
  function update(dtMs) {
    if (disposed) return;
    const step = safeStep(dtMs);
    if (step === null) return;
    clockMs += step;
    const seconds = clockMs / 1000;
    swingGroup.rotation.z = reduced ? 0 : Math.sin(seconds * 1.15) * 0.12;
    root.updateMatrixWorld(true);
  }

  /** @param {boolean} on */
  function setReducedMotion(on) {
    reduced = on === true;
    if (reduced && !disposed) {
      swingGroup.rotation.z = 0;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (root.parent) root.parent.remove(root);
    swingGroup.clear();
    root.clear();
    bag.release();
    swingGroup.rotation.z = 0;
  }

  return { root, update, setReducedMotion, dispose };
}

export const buildWickwellBackdrop = createWickwellBackdrop;
export const createWickwell = createWickwellBackdrop;
export default createWickwellBackdrop;
