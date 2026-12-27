// Permanent arena geometry: floor slabs with a subtle checker, darker side
// faces, 0.22 m trim lips on every drop of 1.2 m or more, slatted bridges,
// sloped ramps and a thick skirt under the diorama.
//
// Destructible solids, crates and props are deliberately absent here; the
// destruction view owns them so card R3 can restyle them without touching this
// module.
import * as THREE from 'three';
import { rampHeightAt } from '../contracts/types.js';
import { shadeHex } from '../art/themes.js';
import { resourcesOf } from './resources.js';

export const TRIM_SIZE = 0.22;
export const DROP_THRESHOLD = 1.2;
export const SIDE_DARKEN = 0.22;
export const SKIRT_MIN_DEPTH = 2.5;
export const SKIRT_MAX_DEPTH = 3.5;
export const SKIRT_DEPTH = 3;
export const CHECKER_CELL = 2;

const EPS = 1e-6;

/**
 * Merged geometry for a unit slatted deck, bounded by [-0.5, 0.5] on every
 * axis. Slats are separated by gaps along `axis` so bridges and crumble decks
 * read differently from solid ground when scaled to any box.
 * @param {number} [slats]
 * @param {number} [gapFraction]  gap width as a fraction of the unit box
 * @param {'x'|'z'} [axis]
 * @returns {THREE.BufferGeometry}
 */
export function createSlattedBoxGeometry(slats = 8, gapFraction = 0.08, axis = 'x') {
  const n = Math.max(2, Math.min(32, Math.floor(Number.isFinite(slats) ? slats : 8)));
  const gap = Math.max(0, Math.min(0.25, Number.isFinite(gapFraction) ? gapFraction : 0.08));
  const slatWidth = (1 - gap * (n - 1)) / n;
  const parts = [];
  for (let i = 0; i < n; i++) {
    const start = -0.5 + i * (slatWidth + gap);
    const center = start + slatWidth / 2;
    const part = axis === 'z'
      ? new THREE.BoxGeometry(1, 1, slatWidth)
      : new THREE.BoxGeometry(slatWidth, 1, 1);
    if (axis === 'z') part.translate(0, 0, center);
    else part.translate(center, 0, 0);
    parts.push(part);
  }

  let vertexCount = 0;
  let indexCount = 0;
  for (const part of parts) {
    vertexCount += part.attributes.position.count;
    indexCount += part.index ? part.index.count : part.attributes.position.count;
  }
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new (vertexCount > 65535 ? Uint32Array : Uint16Array)(indexCount);
  let vertexOffset = 0;
  let indexOffset = 0;
  for (const part of parts) {
    const pos = part.attributes.position;
    const nor = part.attributes.normal;
    const uv = part.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const v = vertexOffset + i;
      positions[v * 3] = pos.getX(i);
      positions[v * 3 + 1] = pos.getY(i);
      positions[v * 3 + 2] = pos.getZ(i);
      normals[v * 3] = nor.getX(i);
      normals[v * 3 + 1] = nor.getY(i);
      normals[v * 3 + 2] = nor.getZ(i);
      if (uv) {
        uvs[v * 2] = uv.getX(i);
        uvs[v * 2 + 1] = uv.getY(i);
      }
    }
    if (part.index) {
      for (let i = 0; i < part.index.count; i++) indices[indexOffset + i] = part.index.getX(i) + vertexOffset;
      indexOffset += part.index.count;
    } else {
      for (let i = 0; i < pos.count; i++) indices[indexOffset + i] = vertexOffset + i;
      indexOffset += pos.count;
    }
    vertexOffset += pos.count;
    part.dispose();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.userData = { slatted: true, slats: n, axis };
  return geometry;
}

/**
 * Builds one merged checker overlay geometry for a floor top, in local
 * coordinates centred on the slab. Two material groups alternate floor A/B.
 * @param {number} width
 * @param {number} depth
 * @param {number} [cell]
 * @returns {THREE.BufferGeometry}
 */
export function createCheckerGeometry(width, depth, cell = CHECKER_CELL) {
  const size = Math.max(0.25, Number.isFinite(cell) ? cell : CHECKER_CELL);
  const nx = Math.max(1, Math.ceil(width / size - 1e-9));
  const nz = Math.max(1, Math.ceil(depth / size - 1e-9));
  const thickness = 0.006;
  const positions = [];
  const normals = [];
  const indicesA = [];
  const indicesB = [];
  let vertex = 0;

  for (let group = 0; group < 2; group++) {
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        if (((ix + iz) & 1) !== group) continue;
        const x0 = -width / 2 + (width * ix) / nx;
        const x1 = -width / 2 + (width * (ix + 1)) / nx;
        const z0 = -depth / 2 + (depth * iz) / nz;
        const z1 = -depth / 2 + (depth * (iz + 1)) / nz;
        positions.push(
          x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1,
          x0, -thickness, z0, x1, -thickness, z0, x1, -thickness, z1, x0, -thickness, z1,
        );
        normals.push(
          0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
          0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0,
        );
        const target = group === 0 ? indicesA : indicesB;
        target.push(
          vertex, vertex + 2, vertex + 1, vertex, vertex + 3, vertex + 2,
          vertex + 4, vertex + 5, vertex + 6, vertex + 4, vertex + 6, vertex + 7,
        );
        vertex += 8;
      }
    }
  }

  const allPositions = new Float32Array(positions);
  const allNormals = new Float32Array(normals);
  const indices = new Uint32Array(indicesA.length + indicesB.length);
  indices.set(indicesA, 0);
  indices.set(indicesB, indicesA.length);
  // Both groups were appended to the same position list in sequence, so the
  // group B indices already point at their true vertices.
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(allPositions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(allNormals, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.addGroup(0, indicesA.length, 0);
  geometry.addGroup(indicesA.length, indicesB.length, 1);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const boxContains = (box, x, z) => x >= box.min.x - EPS && x <= box.max.x + EPS
  && z >= box.min.z - EPS && z <= box.max.z + EPS;

/** Highest adjacent top at (x, z), including same-level neighbours. */
function adjacentTopAt(arena, solid, x, z) {
  let best = null;
  for (const other of arena.solids ?? []) {
    if (other === solid) continue;
    if (!boxContains(other, x, z)) continue;
    if (best === null || other.max.y > best) best = other.max.y;
  }
  for (const ramp of arena.ramps ?? []) {
    if (!boxContains(ramp, x, z)) continue;
    const y = rampHeightAt(ramp, x, z);
    if (best === null || y > best) best = y;
  }
  if (best === null) {
    const base = Number.isFinite(arena.boundsMin?.y) ? arena.boundsMin.y : solid.min.y - 3;
    best = base;
  }
  return best;
}

/**
 * Finds every vertical face interval of a solid whose adjacent top drops by
 * 1.2 m or more. Exposed for tests and for reuse by later destruction art.
 * @param {object} arena
 * @param {object} solid
 * @returns {{edge: string, start: number, end: number, drop: number}[]}
 */
export function findDropSegments(arena, solid) {
  const segments = [];
  const faces = [
    { edge: '+x', axis: 'x', sign: 1, fixed: solid.max.x, along: 'z', lo: solid.min.z, hi: solid.max.z },
    { edge: '-x', axis: 'x', sign: -1, fixed: solid.min.x, along: 'z', lo: solid.min.z, hi: solid.max.z },
    { edge: '+z', axis: 'z', sign: 1, fixed: solid.max.z, along: 'x', lo: solid.min.x, hi: solid.max.x },
    { edge: '-z', axis: 'z', sign: -1, fixed: solid.min.z, along: 'x', lo: solid.min.x, hi: solid.max.x },
  ];
  const boxes = [...(arena.solids ?? []), ...(arena.ramps ?? [])];

  for (const face of faces) {
    const breaks = [face.lo, face.hi];
    for (const box of boxes) {
      if (box === solid) continue;
      const crossLo = face.axis === 'x' ? box.min.z : box.min.x;
      const crossHi = face.axis === 'x' ? box.max.z : box.max.x;
      const fixedLo = face.axis === 'x' ? box.min.x : box.min.z;
      const fixedHi = face.axis === 'x' ? box.max.x : box.max.z;
      if (face.axis === 'x') {
        if (fixedHi < face.fixed - EPS || fixedLo > face.fixed + EPS) continue;
      } else if (fixedHi < face.fixed - EPS || fixedLo > face.fixed + EPS) continue;
      for (const value of [crossLo, crossHi]) {
        if (value > face.lo + EPS && value < face.hi - EPS) breaks.push(value);
      }
    }
    breaks.sort((a, b) => a - b);
    const unique = [];
    for (const value of breaks) {
      if (!unique.length || value - unique[unique.length - 1] > EPS) unique.push(value);
    }
    let open = null;
    for (let i = 0; i < unique.length - 1; i++) {
      const start = unique[i];
      const end = unique[i + 1];
      if (end - start <= EPS) continue;
      const mid = (start + end) / 2;
      const sample = face.fixed + face.sign * 0.05;
      const x = face.axis === 'x' ? sample : mid;
      const z = face.axis === 'x' ? mid : sample;
      const adjacent = adjacentTopAt(arena, solid, x, z);
      const drop = solid.max.y - adjacent;
      if (drop >= DROP_THRESHOLD - EPS) {
        if (open && Math.abs(open.end - start) <= EPS) {
          open.end = end;
          open.drop = Math.max(open.drop, drop);
        } else {
          if (open) segments.push(open);
          open = { edge: face.edge, start, end, drop };
        }
      } else if (open) {
        segments.push(open);
        open = null;
      }
    }
    if (open) segments.push(open);
  }
  return segments;
}

/**
 * Builds the permanent arena mesh root.
 * @param {object} arena  a valid ArenaDef
 * @param {object} theme  a Theme
 * @param {object|null} [tracker]  resource tracker; inferred from nothing when absent
 * @returns {THREE.Group}
 */
export function createArenaMesh(arena, theme, tracker = null) {
  const res = tracker ?? resourcesOf(null) ?? null;
  const root = new THREE.Group();
  root.name = 'arena';
  root.userData = {
    layer: 'arena',
    arenaId: arena?.id ?? null,
    trimCount: 0,
    trimEdges: [],
    skirtDepth: 0,
    permanentSolids: [],
    ramps: [],
  };
  if (!arena) return root;

  const materials = new Map();
  const geometries = new Set();
  /** @param {string} key @param {() => object} make */
  function sharedMaterial(key, make) {
    if (!materials.has(key)) {
      const material = make();
      res?.addMaterial?.(material);
      materials.set(key, material);
    }
    return materials.get(key);
  }
  function ownGeometry(geometry) {
    res?.addGeometry?.(geometry);
    geometries.add(geometry);
    return geometry;
  }
  function sideMaterialFor(color) {
    const side = shadeHex(color, 1 - SIDE_DARKEN);
    return sharedMaterial(`side:${side}`, () => {
      const material = new THREE.MeshStandardMaterial({ color: side, roughness: 0.9, metalness: 0.02 });
      material.name = `arenaSide:${side}`;
      material.userData = { sideDarken: SIDE_DARKEN, baseColor: color };
      return material;
    });
  }
  function topMaterialFor(color) {
    return sharedMaterial(`top:${color}`, () => {
      const material = new THREE.MeshStandardMaterial({ color, roughness: 0.86, metalness: 0.02 });
      material.name = `arenaTop:${color}`;
      material.userData = { baseColor: color };
      return material;
    });
  }
  const trimMaterial = sharedMaterial(`trim:${theme.trim}`, () => {
    const material = new THREE.MeshStandardMaterial({ color: theme.trim, roughness: 0.55, metalness: 0.18 });
    material.name = 'arenaTrim';
    material.userData = { contrast: true, size: TRIM_SIZE };
    return material;
  });
  const fasciaColor = theme.fascia;
  const fasciaSide = sideMaterialFor(fasciaColor);
  const fasciaTop = topMaterialFor(fasciaColor);
  const checkerTopA = topMaterialFor(theme.floorA);
  const checkerTopB = topMaterialFor(theme.floorB);

  const permanent = (arena.solids ?? []).filter((solid) => !solid.destructible);
  root.userData.permanentSolids = permanent.map((solid) => solid.id);

  const slattedGeometries = new Map();
  function slattedGeometryFor(axis) {
    if (!slattedGeometries.has(axis)) {
      slattedGeometries.set(axis, ownGeometry(createSlattedBoxGeometry(8, 0.08, axis)));
    }
    return slattedGeometries.get(axis);
  }

  /** Adds and records a trim lip along one interval of a solid edge. */
  function addTrim(solid, segment) {
    const length = segment.end - segment.start;
    if (!(length > EPS)) return;
    const alongX = segment.edge[1] === 'x';
    const sign = segment.edge[0] === '+' ? 1 : -1;
    const geometry = ownGeometry(alongX
      ? new THREE.BoxGeometry(TRIM_SIZE, TRIM_SIZE, length)
      : new THREE.BoxGeometry(length, TRIM_SIZE, TRIM_SIZE));
    const mesh = new THREE.Mesh(geometry, trimMaterial);
    const mid = (segment.start + segment.end) / 2;
    const fixed = alongX
      ? (sign > 0 ? solid.max.x : solid.min.x)
      : (sign > 0 ? solid.max.z : solid.min.z);
    const offset = sign * (TRIM_SIZE / 2);
    if (alongX) {
      mesh.position.set(fixed + offset, solid.max.y - TRIM_SIZE / 2, mid);
    } else {
      mesh.position.set(mid, solid.max.y - TRIM_SIZE / 2, fixed + offset);
    }
    mesh.name = `trim:${solid.id}:${segment.edge}`;
    mesh.userData = {
      type: 'trim', layer: 'arena', part: 'trim', id: solid.id, solidId: solid.id, edge: segment.edge,
      drop: segment.drop, thickness: TRIM_SIZE, length,
    };
    root.add(mesh);
    root.userData.trimCount += 1;
    root.userData.trimEdges.push(segment.edge);
  }

  for (const solid of permanent) {
    const w = solid.max.x - solid.min.x;
    const h = solid.max.y - solid.min.y;
    const d = solid.max.z - solid.min.z;
    if (!(w > 0 && h > 0 && d > 0)) continue;
    const top = solid.kind === 'wall' || solid.kind === 'pillar' ? theme.floorB : theme.floorA;
    const sideColor = shadeHex(top, 1 - SIDE_DARKEN);
    const segments = findDropSegments(arena, solid);
    const trims = [...new Set(segments.map((segment) => segment.edge))];

    if (solid.kind === 'bridge') {
      const splitAlongX = w >= d;
      const geometry = slattedGeometryFor(splitAlongX ? 'x' : 'z');
      const material = topMaterialFor(theme.trim);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set((solid.min.x + solid.max.x) / 2, (solid.min.y + solid.max.y) / 2,
        (solid.min.z + solid.max.z) / 2);
      mesh.scale.set(w, h, d);
      mesh.name = `bridge:${solid.id}`;
      mesh.userData = {
        type: 'bridge', layer: 'arena', part: 'bridge', id: solid.id, solidId: solid.id, kind: 'bridge',
        destructible: false, slatted: true, slatAxis: splitAlongX ? 'x' : 'z',
        topColor: theme.trim, sideColor: shadeHex(theme.trim, 1 - SIDE_DARKEN),
        sideDarken: SIDE_DARKEN, trimEdges: trims,
      };
      root.add(mesh);
    } else {
      const geometry = ownGeometry(new THREE.BoxGeometry(w, h, d));
      const topMat = topMaterialFor(top);
      const sideMat = sideMaterialFor(top);
      const mesh = new THREE.Mesh(geometry, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
      mesh.position.set((solid.min.x + solid.max.x) / 2, (solid.min.y + solid.max.y) / 2,
        (solid.min.z + solid.max.z) / 2);
      mesh.name = `solid:${solid.id}`;
      mesh.userData = {
        type: 'solid', layer: 'arena', part: 'solid', id: solid.id, solidId: solid.id, kind: solid.kind,
        destructible: false, topColor: top, sideColor, sideDarken: SIDE_DARKEN,
        trimEdges: trims, dropSegments: segments.length,
      };
      root.add(mesh);

      if (solid.kind === 'floor') {
        const checkerGeometry = ownGeometry(createCheckerGeometry(w, d, CHECKER_CELL));
        const checker = new THREE.Mesh(checkerGeometry, [checkerTopA, checkerTopB]);
        checker.position.set((solid.min.x + solid.max.x) / 2, solid.max.y + 0.004,
          (solid.min.z + solid.max.z) / 2);
        checker.name = `checker:${solid.id}`;
        checker.userData = {
          type: 'checker', layer: 'arena', part: 'checker', id: solid.id, solidId: solid.id,
          colors: [theme.floorA, theme.floorB], cell: CHECKER_CELL,
        };
        root.add(checker);
      }
    }
    for (const segment of segments) addTrim(solid, segment);
  }

  for (const ramp of arena.ramps ?? []) {
    const dx = ramp.max.x - ramp.min.x;
    const dy = ramp.max.y - ramp.min.y;
    const dz = ramp.max.z - ramp.min.z;
    const alongX = ramp.rise[1] === 'x';
    const run = alongX ? dx : dz;
    const cross = alongX ? dz : dx;
    if (!(run > 0 && cross > 0)) continue;
    const slopeY = ramp.rise[0] === '+' ? dy : -dy;
    const length = Math.hypot(run, slopeY);
    const thickness = 0.16;
    const geometry = ownGeometry(new THREE.BoxGeometry(length, thickness, cross));
    const topMat = topMaterialFor(theme.floorB);
    const sideMat = sideMaterialFor(theme.floorB);
    const mesh = new THREE.Mesh(geometry, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
    mesh.position.set((ramp.min.x + ramp.max.x) / 2, (ramp.min.y + ramp.max.y) / 2,
      (ramp.min.z + ramp.max.z) / 2);
    if (alongX) mesh.rotation.z = Math.atan2(slopeY, dx);
    else mesh.rotation.x = -Math.atan2(slopeY, dz);
    mesh.name = `ramp:${ramp.id}`;
    mesh.userData = {
      type: 'ramp', layer: 'arena', part: 'ramp', id: ramp.id, rampId: ramp.id,
      topColor: theme.floorB,
      sideColor: shadeHex(theme.floorB, 1 - SIDE_DARKEN), sideDarken: SIDE_DARKEN,
    };
    root.add(mesh);
    root.userData.ramps.push(ramp.id);
  }

  // Thick floating slab skirt under the lowest floor footprint.
  const floors = (arena.solids ?? []).filter((solid) => solid.kind === 'floor');
  const skirtSource = floors.length ? floors : [];
  let minX = Number.isFinite(arena.boundsMin?.x) ? arena.boundsMin.x : -1;
  let maxX = Number.isFinite(arena.boundsMax?.x) ? arena.boundsMax.x : 1;
  let minZ = Number.isFinite(arena.boundsMin?.z) ? arena.boundsMin.z : -1;
  let maxZ = Number.isFinite(arena.boundsMax?.z) ? arena.boundsMax.z : 1;
  let baseY = Number.isFinite(arena.boundsMin?.y) ? arena.boundsMin.y : -1;
  if (skirtSource.length) {
    minX = Math.min(...skirtSource.map((solid) => solid.min.x));
    maxX = Math.max(...skirtSource.map((solid) => solid.max.x));
    minZ = Math.min(...skirtSource.map((solid) => solid.min.z));
    maxZ = Math.max(...skirtSource.map((solid) => solid.max.z));
    baseY = Math.min(...skirtSource.map((solid) => solid.min.y));
  }
  const skirtDepth = Math.min(SKIRT_MAX_DEPTH, Math.max(SKIRT_MIN_DEPTH, SKIRT_DEPTH));
  if (maxX > minX && maxZ > minZ) {
    const geometry = ownGeometry(new THREE.BoxGeometry(maxX - minX, skirtDepth, maxZ - minZ));
    const mesh = new THREE.Mesh(geometry, [fasciaSide, fasciaSide, fasciaTop, fasciaSide, fasciaSide, fasciaSide]);
    mesh.position.set((minX + maxX) / 2, baseY - skirtDepth / 2, (minZ + maxZ) / 2);
    mesh.name = 'skirt';
    mesh.userData = {
      type: 'skirt', layer: 'arena', part: 'skirt', depth: skirtDepth, fascia: fasciaColor,
      sideColor: shadeHex(fasciaColor, 1 - SIDE_DARKEN), sideDarken: SIDE_DARKEN,
    };
    root.add(mesh);
    root.userData.skirtDepth = skirtDepth;
  }

  root.userData.materials = materials.size;
  root.userData.geometries = geometries.size;
  root.userData.ownedGeometries = [...geometries];
  root.userData.ownedMaterials = [...materials.values()];
  return root;
}

export const buildArenaMesh = createArenaMesh;
export const createArena = createArenaMesh;
