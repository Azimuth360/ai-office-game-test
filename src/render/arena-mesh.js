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

const boxesOverlapXZ = (a, b) => a.min.x < b.max.x - EPS && a.max.x > b.min.x + EPS
  && a.min.z < b.max.z - EPS && a.max.z > b.min.z + EPS;

/**
 * A box that uses two material groups instead of BoxGeometry's six: group 0
 * covers the sides, bottom and ends, and group 1 is the top face. Indices are
 * reordered so the two groups are contiguous.
 * @param {number} width
 * @param {number} height
 * @param {number} depth
 * @returns {THREE.BufferGeometry}
 */
function createTopSplitBoxGeometry(width, height, depth) {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  const source = geometry.index.array;
  const reordered = new source.constructor(source.length);
  const faceSize = 6;
  let cursor = 0;
  for (let face = 0; face < 6; face++) {
    if (face === 2) continue; // +y is the top face
    reordered.set(source.subarray(face * faceSize, (face + 1) * faceSize), cursor);
    cursor += faceSize;
  }
  reordered.set(source.subarray(2 * faceSize, 3 * faceSize), cursor);
  geometry.index.array.set(reordered);
  geometry.clearGroups();
  geometry.addGroup(0, 5 * faceSize, 0);
  geometry.addGroup(5 * faceSize, faceSize, 1);
  return geometry;
}

/**
 * Merges translated axis-aligned boxes into one indexed geometry.
 * @param {{width:number, height:number, depth:number, x:number, y:number, z:number}[]} boxes
 * @returns {THREE.BufferGeometry}
 */
function mergeBoxGeometries(boxes) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vertexOffset = 0;
  for (const spec of boxes) {
    const part = new THREE.BoxGeometry(spec.width, spec.height, spec.depth);
    part.translate(spec.x, spec.y, spec.z);
    const pos = part.attributes.position;
    const nor = part.attributes.normal;
    const uv = part.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      if (uv) uvs.push(uv.getX(i), uv.getY(i));
    }
    const index = part.index;
    for (let i = 0; i < index.count; i++) indices.push(index.getX(i) + vertexOffset);
    vertexOffset += pos.count;
    part.dispose();
  }
  const IndexArray = vertexOffset > 65535 ? Uint32Array : Uint16Array;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  if (uvs.length) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(new IndexArray(indices), 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * True when a permanent solid rests on another solid or ramp in the arena.
 * @param {object} arena
 * @param {object} solid
 * @returns {boolean}
 */
function standsOnOtherGround(arena, solid) {
  const contact = 1e-4;
  for (const other of arena.solids ?? []) {
    if (other === solid) continue;
    if (Math.abs(other.max.y - solid.min.y) > contact) continue;
    if (boxesOverlapXZ(other, solid)) return true;
  }
  for (const ramp of arena.ramps ?? []) {
    if (!boxesOverlapXZ(ramp, solid)) continue;
    if (solid.min.y < ramp.min.y - contact || solid.min.y > ramp.max.y + contact) continue;
    if (Math.abs(rampHeightAt(ramp, (solid.min.x + solid.max.x) / 2, (solid.min.z + solid.max.z) / 2)
      - solid.min.y) <= contact) return true;
  }
  return false;
}

/** Appends one flat-shaded triangle whose winding and normal face outwards. */
function appendOutwardTriangle(positions, normals, a, b, c, interior) {
  const abx = b.x - a.x; const aby = b.y - a.y; const abz = b.z - a.z;
  const acx = c.x - a.x; const acy = c.y - a.y; const acz = c.z - a.z;
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const length = Math.hypot(nx, ny, nz);
  if (!(length > EPS)) return;
  nx /= length; ny /= length; nz /= length;
  const cx = (a.x + b.x + c.x) / 3; const cy = (a.y + b.y + c.y) / 3; const cz = (a.z + b.z + c.z) / 3;
  if (nx * (cx - interior.x) + ny * (cy - interior.y) + nz * (cz - interior.z) < 0) {
    nx = -nx; ny = -ny; nz = -nz;
    const swap = b; b = c; c = swap;
  }
  positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
}

/**
 * Appends a closed ramp wedge: its top face is the walking surface
 * (rampHeightAt) and its sides, high end and bottom reach ramp.min.y.
 * @param {object} ramp
 * @param {{positions:number[], normals:number[]}} side
 * @param {{positions:number[], normals:number[]}} top
 */
function appendRampWedge(ramp, side, top) {
  const alongX = ramp.rise[1] === 'x';
  const y0 = ramp.min.y;
  const y1 = ramp.max.y;
  let uLow;
  let uHigh;
  if (alongX) {
    const positive = ramp.rise[0] === '+';
    uLow = positive ? ramp.min.x : ramp.max.x;
    uHigh = positive ? ramp.max.x : ramp.min.x;
  } else {
    const positive = ramp.rise[0] === '+';
    uLow = positive ? ramp.min.z : ramp.max.z;
    uHigh = positive ? ramp.max.z : ramp.min.z;
  }
  const v0 = alongX ? ramp.min.z : ramp.min.x;
  const v1 = alongX ? ramp.max.z : ramp.max.x;
  const point = (u, v, y) => (alongX ? { x: u, y, z: v } : { x: v, y, z: u });
  const A0 = point(uLow, v0, y0);
  const A1 = point(uLow, v1, y0);
  const B0 = point(uHigh, v0, y1);
  const B1 = point(uHigh, v1, y1);
  const C0 = point(uHigh, v0, y0);
  const C1 = point(uHigh, v1, y0);
  const interior = point((uLow + uHigh) / 2, (v0 + v1) / 2, y0 + (y1 - y0) * 0.25);

  appendOutwardTriangle(top.positions, top.normals, A0, A1, B1, interior);
  appendOutwardTriangle(top.positions, top.normals, A0, B1, B0, interior);

  const flat = side.positions;
  const flatNormals = side.normals;
  appendOutwardTriangle(flat, flatNormals, B0, B1, C1, interior);
  appendOutwardTriangle(flat, flatNormals, B0, C1, C0, interior);
  appendOutwardTriangle(flat, flatNormals, A0, B0, C0, interior);
  appendOutwardTriangle(flat, flatNormals, A1, B1, C1, interior);
  appendOutwardTriangle(flat, flatNormals, A0, A1, C1, interior);
  appendOutwardTriangle(flat, flatNormals, A0, C1, C0, interior);
}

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
 * @param {{ skip?: Set<number>|number[]|null }} [options]  solid ids drawn elsewhere
 * @returns {THREE.Group}
 */
export function createArenaMesh(arena, theme, tracker = null, options = {}) {
  const res = tracker ?? resourcesOf(null) ?? null;
  const skippedIds = options?.skip ?? null;
  const isSkipped = (id) => {
    if (!skippedIds) return false;
    if (typeof skippedIds.has === 'function') return skippedIds.has(id);
    return Array.isArray(skippedIds) && skippedIds.includes(id);
  };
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
  const trimBoxes = [];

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
    const mid = (segment.start + segment.end) / 2;
    const fixed = alongX
      ? (sign > 0 ? solid.max.x : solid.min.x)
      : (sign > 0 ? solid.max.z : solid.min.z);
    const offset = sign * (TRIM_SIZE / 2);
    trimBoxes.push({
      width: alongX ? TRIM_SIZE : length,
      height: TRIM_SIZE,
      depth: alongX ? length : TRIM_SIZE,
      x: alongX ? fixed + offset : mid,
      y: solid.max.y - TRIM_SIZE / 2,
      z: alongX ? mid : fixed + offset,
    });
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

    if (isSkipped(solid.id)) {
      // Drawn by the arena art meshes; only the trim below stays here.
    } else if (solid.kind === 'bridge') {
      const splitAlongX = w >= d;
      const geometry = slattedGeometryFor(splitAlongX ? 'x' : 'z');
      const material = topMaterialFor(theme.trim);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set((solid.min.x + solid.max.x) / 2, (solid.min.y + solid.max.y) / 2,
        (solid.min.z + solid.max.z) / 2);
      mesh.scale.set(w, h, d);
      mesh.name = `bridge:${solid.id}`;
      mesh.castShadow = standsOnOtherGround(arena, solid);
      mesh.receiveShadow = true;
      mesh.userData = {
        type: 'bridge', layer: 'arena', part: 'bridge', id: solid.id, solidId: solid.id, kind: 'bridge',
        destructible: false, slatted: true, slatAxis: splitAlongX ? 'x' : 'z',
        topColor: theme.trim, sideColor: shadeHex(theme.trim, 1 - SIDE_DARKEN),
        sideDarken: SIDE_DARKEN, trimEdges: trims,
      };
      root.add(mesh);
    } else {
      const geometry = ownGeometry(createTopSplitBoxGeometry(w, h, d));
      const topMat = topMaterialFor(top);
      const sideMat = sideMaterialFor(top);
      const mesh = new THREE.Mesh(geometry, [sideMat, topMat]);
      mesh.position.set((solid.min.x + solid.max.x) / 2, (solid.min.y + solid.max.y) / 2,
        (solid.min.z + solid.max.z) / 2);
      mesh.name = `solid:${solid.id}`;
      mesh.castShadow = standsOnOtherGround(arena, solid);
      mesh.receiveShadow = solid.kind === 'floor';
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
        checker.castShadow = false;
        checker.receiveShadow = true;
        checker.userData = {
          type: 'checker', layer: 'arena', part: 'checker', id: solid.id, solidId: solid.id,
          colors: [theme.floorA, theme.floorB], cell: CHECKER_CELL,
        };
        root.add(checker);
      }
    }
    for (const segment of segments) addTrim(solid, segment);
  }

  if (trimBoxes.length) {
    const geometry = ownGeometry(mergeBoxGeometries(trimBoxes));
    const mesh = new THREE.Mesh(geometry, trimMaterial);
    mesh.name = 'trim';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData = {
      type: 'trim', layer: 'arena', part: 'trim', thickness: TRIM_SIZE,
      count: root.userData.trimCount, edges: [...root.userData.trimEdges],
    };
    root.add(mesh);
  }

  const rampSide = { positions: [], normals: [] };
  const rampTop = { positions: [], normals: [] };
  const rampIds = [];
  for (const ramp of arena.ramps ?? []) {
    const dx = ramp.max.x - ramp.min.x;
    const dz = ramp.max.z - ramp.min.z;
    const alongX = ramp.rise[1] === 'x';
    const run = alongX ? dx : dz;
    const cross = alongX ? dz : dx;
    if (!(run > 0 && cross > 0)) continue;
    appendRampWedge(ramp, rampSide, rampTop);
    rampIds.push(ramp.id);
    root.userData.ramps.push(ramp.id);
  }
  if (rampIds.length) {
    const sideVertexCount = rampSide.positions.length / 3;
    const topVertexCount = rampTop.positions.length / 3;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(
      [...rampSide.positions, ...rampTop.positions], 3,
    ));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(
      [...rampSide.normals, ...rampTop.normals], 3,
    ));
    geometry.addGroup(0, sideVertexCount, 0);
    geometry.addGroup(sideVertexCount, topVertexCount, 1);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    ownGeometry(geometry);
    const topMat = topMaterialFor(theme.floorB);
    const sideMat = sideMaterialFor(theme.floorB);
    const mesh = new THREE.Mesh(geometry, [sideMat, topMat]);
    mesh.name = 'ramps';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.userData = {
      type: 'ramp', layer: 'arena', part: 'ramp', rampIds: [...rampIds],
      topColor: theme.floorB,
      sideColor: shadeHex(theme.floorB, 1 - SIDE_DARKEN), sideDarken: SIDE_DARKEN,
    };
    root.add(mesh);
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
    const geometry = ownGeometry(createTopSplitBoxGeometry(maxX - minX, skirtDepth, maxZ - minZ));
    const mesh = new THREE.Mesh(geometry, [fasciaSide, fasciaTop]);
    mesh.position.set((minX + maxX) / 2, baseY - skirtDepth / 2, (minZ + maxZ) / 2);
    mesh.name = 'skirt';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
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
