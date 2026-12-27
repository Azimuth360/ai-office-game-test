// Clockloft belfry backdrop: a giant pendulum swings beneath the arena floor,
// spare gears lean beyond the side edges and pale skylight shafts stand
// beyond the far (-Z) edge. Nothing sits inside the play area above the floor
// and nothing is placed on the near (+Z) side.
import * as THREE from 'three';
import { colored, coloredMaterial, gearParts, mergeColored } from '../bosses/kit.js';
import {
  createResourceBag, readArenaFrame, safeStep, themeColor,
} from './kit.js';

/**
 * Adds one leaning gear beyond a side edge.
 * @param {object[]} parts
 * @param {{ centerX: number, centerY: number, centerZ: number, radius: number,
 *   teeth: number, thickness: number, color: string, toothColor: string,
 *   tiltX: number, tiltY: number, tiltZ: number }} options
 */
function addGear(parts, {
  centerX, centerY, centerZ, radius, teeth, thickness, color, toothColor,
  tiltX, tiltY, tiltZ,
}) {
  const gear = gearParts({
    radius, teeth, thickness, toothDepth: Math.max(0.12, radius * 0.13),
    color, toothColor,
  });
  for (const part of gear) {
    part.geometry.rotateX(tiltX);
    part.geometry.rotateZ(tiltZ);
    part.geometry.rotateY(tiltY);
    part.geometry.translate(centerX, centerY, centerZ);
    parts.push(part);
  }
}

/**
 * Builds the Clockloft belfry backdrop.
 * @param {{ arena: object, theme: object|null, reducedMotion?: boolean,
 *   tracker?: object|null }} options
 * @returns {{ root: object, update: Function, setReducedMotion: Function, dispose: Function }}
 */
export function createClockloftBackdrop({
  arena, theme = null, reducedMotion = false, tracker = null,
}) {
  const frame = readArenaFrame(arena);
  const { xmin, xmax, zmin, zmax, ymin, ymax, killY } = frame;
  const width = xmax - xmin;
  const spanY = ymax - ymin;
  const sideZ = zmin + Math.min(2.0, (zmax - zmin) * 0.15);
  const bag = createResourceBag(tracker);

  const trim = themeColor(theme, 'trim', '#DFB24C');
  const wood = themeColor(theme, 'fascia', '#4B2E1E');
  const woodDark = themeColor(theme, 'ground', '#4A3222');
  const iron = themeColor(theme, 'floorB', '#97673F');
  const paleA = themeColor(theme, 'keyLight', '#FFE4A8');

  const leftParts = [];
  const rightParts = [];
  const farParts = [];

  // Giant pendulum beneath the arena floor. Its pivot lies below boundsMin.y
  // and its whole local geometry extends downward, so rotation keeps it below
  // the floor at every swing angle.
  const pendulumX = xmin + width * 0.50;
  const pendulumZ = zmin + (zmax - zmin) * 0.42;
  const pivotY = ymin - 0.62;
  const depthBelow = ymin - killY;
  const rodLength = Math.min(3.4, Math.max(0.35, depthBelow - 1.55));
  const bobRadius = Math.min(0.46, Math.max(0.12, (depthBelow - rodLength) * 0.55));
  const rod = new THREE.CylinderGeometry(0.095, 0.14, rodLength, 6, 1, false);
  rod.translate(0, -rodLength / 2, 0);
  const pendulumParts = [colored(rod, woodDark)];
  const bob = new THREE.SphereGeometry(bobRadius, 10, 7);
  bob.scale(1.0, 0.92, 0.82);
  bob.translate(0, -rodLength, 0);
  pendulumParts.push(colored(bob, trim));
  const hub = new THREE.CylinderGeometry(bobRadius * 0.36, bobRadius * 0.36, bobRadius * 1.35, 8, 1, false);
  hub.rotateX(Math.PI / 2);
  hub.translate(0, -rodLength, 0);
  pendulumParts.push(colored(hub, iron));
  const pendulumGeom = mergeColored(pendulumParts, 'clockloft:pendulum', { part: 'pendulum' });

  // Spare gears leaning beyond the left and right side edges.
  addGear(leftParts, {
    centerX: xmin - 2.65, centerY: ymin + 1.25, centerZ: sideZ + 0.15,
    radius: 1.35, teeth: 12, thickness: 0.30,
    color: trim, toothColor: woodDark, tiltX: -0.15, tiltY: 0.42, tiltZ: 0.20,
  });
  addGear(rightParts, {
    centerX: xmax + 2.45, centerY: ymin + 1.08, centerZ: sideZ + 0.25,
    radius: 1.15, teeth: 10, thickness: 0.28,
    color: '#B58934', toothColor: woodDark, tiltX: 0.12, tiltY: -0.38, tiltZ: -0.16,
  });
  addGear(rightParts, {
    centerX: xmax + 2.05, centerY: ymin + 0.82, centerZ: sideZ - 0.25,
    radius: 0.82, teeth: 8, thickness: 0.22,
    color: iron, toothColor: wood, tiltX: 0.18, tiltY: -0.58, tiltZ: 0.12,
  });

  // Belfry frame beams beyond the far (-Z) edge.
  const beamZ = zmin - 1.55;
  const beamHeight = spanY + 4.5;
  for (const x of [xmin + width * 0.20, xmin + width * 0.80]) {
    const post = new THREE.BoxGeometry(0.46, beamHeight, 0.42);
    post.translate(x, ymin + beamHeight / 2, beamZ);
    farParts.push(colored(post, wood));
    const foot = new THREE.BoxGeometry(0.72, 0.36, 0.55);
    foot.translate(x, ymin + 0.18, beamZ);
    farParts.push(colored(foot, woodDark));
  }
  const topBeam = new THREE.BoxGeometry(width * 0.66, 0.42, 0.40);
  topBeam.translate(xmin + width * 0.50, ymin + beamHeight - 0.42, beamZ);
  farParts.push(colored(topBeam, woodDark));
  for (const [cx, sign] of [[xmin + width * 0.32, 1], [xmin + width * 0.68, -1]]) {
    const brace = new THREE.BoxGeometry(0.28, 2.3, 0.28);
    brace.rotateZ(sign * 0.55);
    brace.translate(cx, ymin + beamHeight - 1.35, beamZ);
    farParts.push(colored(brace, wood));
  }

  const leftGeom = mergeColored(leftParts, 'clockloft:static:left', { part: 'static' });
  const rightGeom = mergeColored(rightParts, 'clockloft:static:right', { part: 'static' });
  const farGeom = mergeColored(farParts, 'clockloft:static:far', { part: 'static' });

  // Pale skylight shafts standing beyond the far edge.
  const shaftParts = [];
  const shaftSpots = [
    { x: xmin + width * 0.24, top: 0.55, bottom: 0.84, extra: 7.4, color: '#FFF3D8' },
    { x: xmin + width * 0.50, top: 0.74, bottom: 1.02, extra: 8.8, color: '#FFEED0' },
    { x: xmin + width * 0.76, top: 0.50, bottom: 0.78, extra: 6.4, color: '#EAF2E6' },
  ];
  const shaftZ = zmin - 2.55;
  for (const spot of shaftSpots) {
    const height = spanY + spot.extra + 2.5;
    const shaft = new THREE.CylinderGeometry(spot.top, spot.bottom, height, 6, 1, true);
    shaft.translate(spot.x, ymin + height / 2, shaftZ);
    shaftParts.push(colored(shaft, spot.color));
    const halo = new THREE.CylinderGeometry(spot.top * 0.45, spot.bottom * 0.50, height * 0.86, 5, 1, true);
    halo.translate(spot.x, ymin + height * 0.48, shaftZ);
    shaftParts.push(colored(halo, paleA));
  }
  const shaftGeom = mergeColored(shaftParts, 'clockloft:skylight', { part: 'skylight' });

  const staticMaterial = coloredMaterial({
    name: 'backdrop:clockloft:static', roughness: 0.62, metalness: 0.22,
    userData: { part: 'backdropMaterial', arenaId: 'clockloft' },
  });
  const shaftMaterial = coloredMaterial({
    name: 'backdrop:clockloft:skylight', basic: true, opacity: 0.30,
    depthWrite: false, side: THREE.DoubleSide,
    userData: { part: 'backdropMaterial', arenaId: 'clockloft' },
  });
  bag.ownGeometry(pendulumGeom);
  bag.ownGeometry(leftGeom);
  bag.ownGeometry(rightGeom);
  bag.ownGeometry(farGeom);
  bag.ownGeometry(shaftGeom);
  bag.ownMaterial(staticMaterial);
  bag.ownMaterial(shaftMaterial);

  const root = new THREE.Group();
  root.name = 'backdrop:clockloft';
  root.userData = { type: 'backdrop', arenaId: 'clockloft' };

  const pendulumGroup = new THREE.Group();
  pendulumGroup.name = 'backdrop:clockloft:pendulumPivot';
  pendulumGroup.position.set(pendulumX, pivotY, pendulumZ);
  const pendulumMesh = new THREE.Mesh(pendulumGeom, staticMaterial);
  pendulumMesh.name = 'backdrop:clockloft:pendulum';
  pendulumMesh.castShadow = false;
  pendulumMesh.receiveShadow = false;
  pendulumGroup.add(pendulumMesh);

  const leftMesh = new THREE.Mesh(leftGeom, staticMaterial);
  leftMesh.name = 'backdrop:clockloft:gearLeft';
  leftMesh.castShadow = false;
  leftMesh.receiveShadow = false;
  const rightMesh = new THREE.Mesh(rightGeom, staticMaterial);
  rightMesh.name = 'backdrop:clockloft:gearRight';
  rightMesh.castShadow = false;
  rightMesh.receiveShadow = false;
  const farMesh = new THREE.Mesh(farGeom, staticMaterial);
  farMesh.name = 'backdrop:clockloft:belfry';
  farMesh.castShadow = false;
  farMesh.receiveShadow = false;
  const shaftMesh = new THREE.Mesh(shaftGeom, shaftMaterial);
  shaftMesh.name = 'backdrop:clockloft:skylight';
  shaftMesh.castShadow = false;
  shaftMesh.receiveShadow = false;
  shaftMesh.renderOrder = 1;

  root.add(pendulumGroup, leftMesh, rightMesh, farMesh, shaftMesh);

  let reduced = reducedMotion === true;
  let disposed = false;
  let clockMs = 0;

  /**
   * Advances the backdrop clock by at most 100 ms and swings the pendulum.
   * @param {number} dtMs
   */
  function update(dtMs) {
    if (disposed) return;
    const step = safeStep(dtMs);
    if (step === null) return;
    clockMs += step;
    const seconds = clockMs / 1000;
    pendulumGroup.rotation.z = reduced ? 0 : Math.sin(seconds * 1.25) * 0.38;
    root.updateMatrixWorld(true);
  }

  /** @param {boolean} on */
  function setReducedMotion(on) {
    reduced = on === true;
    if (reduced && !disposed) pendulumGroup.rotation.z = 0;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (root.parent) root.parent.remove(root);
    pendulumGroup.clear();
    root.clear();
    bag.release();
    pendulumGroup.rotation.z = 0;
  }

  return { root, update, setReducedMotion, dispose };
}

export const buildClockloftBackdrop = createClockloftBackdrop;
export const createClockloft = createClockloftBackdrop;
export default createClockloftBackdrop;
