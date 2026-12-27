// OPUS PACK (R3). Protected: report a bug here, do not edit.
// Splits a box into 4 to 8 chunky bevelled shards, always the same ones for the same seed.
//
// How: cut the biggest piece in two with a slightly tilted plane until there are enough pieces, then plane off every
// edge. Every step is "keep what lies behind a plane", so a shard is always convex and closed, whatever the seed.
// Before bevelling, the pieces fill the box exactly. Put each shard at its `center` and the box is whole again.
//
// Building is for load time only. Get shards through `createFractureLibrary`, which builds each set once and hands out
// the same geometries afterwards. While playing, meshes only point at them.
import * as THREE from 'three';
import { rngNext } from '../contracts/types.js';

export const MIN_SHARDS = 4;
export const MAX_SHARDS = 8;
/** Width of the bevel in metres. Small shards get a narrower one. */
export const BEVEL = 0.05;

const BEVEL_SHARE = 0.12; // of a shard's thinnest side
const CUT_FROM = 0.4; // cuts lie between 40% and 60% along the longest side
const TILT = 0.2; // how far a cut leans, as a slope
const SHORT_EDGE = 0.3; // of the thinnest side. On a shorter edge the two bevels at its ends would meet.
const TRIES = 12; // cuts drawn to avoid short edges
const FLAT = 0.98; // edges between faces closer to parallel than this stay sharp
const EPS = 1e-7; // metres

/**
 * @typedef {object} Shard
 * @property {THREE.BufferGeometry} geometry   shared, centred on the shard's centre of mass. Never change or scale it:
 *   scale the mesh. Has position, flat normal and uv, where uv continues the picture of the whole box.
 * @property {{x: number, y: number, z: number}} center   where it sits in the box, measured from the middle of the box
 * @property {number} radius   distance from its centre to its furthest corner
 *
 * @typedef {object} Poly   a convex solid
 * @property {number[][]} points   may hold corners that no face uses any more
 * @property {{normal: number[], loop: number[]}[]} faces   point indices, anticlockwise from outside
 */

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.sqrt(dot(v, v)); return [v[0] / l, v[1] / l, v[2] / l]; };

/** A box around the origin. @returns {Poly} */
function boxPoly({ x, y, z }) {
  const points = [];
  for (let i = 0; i < 8; i++) points.push([(i & 1 ? x : -x) / 2, (i & 2 ? y : -y) / 2, (i & 4 ? z : -z) / 2]);
  return {
    points,
    faces: [
      { normal: [1, 0, 0], loop: [1, 3, 7, 5] }, { normal: [-1, 0, 0], loop: [0, 4, 6, 2] },
      { normal: [0, 1, 0], loop: [2, 6, 7, 3] }, { normal: [0, -1, 0], loop: [0, 1, 5, 4] },
      { normal: [0, 0, 1], loop: [4, 5, 7, 6] }, { normal: [0, 0, -1], loop: [0, 2, 3, 1] },
    ],
  };
}

/**
 * Keeps the part of a solid where dot(normal, p) <= offset and closes the hole with a new face. Both faces along a
 * cut edge get the very same new corner, by index, so no crack can open between them.
 * @returns {Poly}
 */
function cut(poly, normal, offset) {
  const above = poly.points.map((p) => dot(normal, p) - offset);
  const points = [...poly.points];
  const corners = new Map(); // "inner,outer" -> index of the new corner on that edge
  const corner = (inner, outer) => {
    if (above[outer] <= EPS) return outer; // the plane passes through this corner already
    const key = `${inner},${outer}`;
    if (!corners.has(key)) {
      const t = above[inner] / (above[inner] - above[outer]);
      const [a, b] = [points[inner], points[outer]];
      corners.set(key, points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]) - 1);
    }
    return corners.get(key);
  };
  const faces = [];
  const rim = new Map(); // edges of the new face, start -> end
  for (const face of poly.faces) {
    const loop = [];
    let leave = -1;
    let enter = -1;
    face.loop.forEach((a, i) => {
      const b = face.loop[(i + 1) % face.loop.length];
      const [aInside, bInside] = [above[a] < -EPS, above[b] < -EPS];
      if (aInside) loop.push(a);
      if (aInside && !bInside) { leave = corner(a, b); loop.push(leave); }
      if (!aInside && bInside) { enter = corner(b, a); loop.push(enter); }
    });
    const kept = loop.filter((p, i) => p !== loop[(i + 1) % loop.length]);
    if (kept.length < 3) continue;
    faces.push({ normal: face.normal, loop: kept });
    if (leave !== enter) rim.set(enter, leave);
  }
  const loop = [];
  let at = rim.keys().next().value;
  while (at !== undefined && !loop.includes(at)) { loop.push(at); at = rim.get(at); }
  if (loop.length >= 3) faces.push({ normal, loop });
  return { points, faces };
}

/** Volume and centre of mass, from tetrahedra between the origin and every triangle. */
function massOf(poly) {
  let volume = 0;
  const sum = [0, 0, 0];
  for (const { loop } of poly.faces) {
    const a = poly.points[loop[0]];
    for (let i = 1; i + 1 < loop.length; i++) {
      const b = poly.points[loop[i]];
      const c = poly.points[loop[i + 1]];
      const v = dot(a, cross(b, c)) / 6;
      volume += v;
      for (let k = 0; k < 3; k++) sum[k] += (v * (a[k] + b[k] + c[k])) / 4;
    }
  }
  return { volume, center: sum.map((s) => s / volume) };
}

/** Lowest corner and size along x, y and z. */
function extentOf(poly) {
  const used = [...new Set(poly.faces.flatMap((f) => f.loop))].map((i) => poly.points[i]);
  const min = [0, 1, 2].map((k) => Math.min(...used.map((p) => p[k])));
  return { min, size: [0, 1, 2].map((k) => Math.max(...used.map((p) => p[k])) - min[k]) };
}

const shortestEdge = ({ points, faces }) => Math.min(...faces.flatMap(({ loop }) => loop.map((a, i) => {
  const edge = minus(points[a], points[loop[(i + 1) % loop.length]]);
  return Math.sqrt(dot(edge, edge));
})));

/**
 * Cuts a solid in two across its longest side. A cut that passes close to a corner leaves a sliver of a face there, so
 * it is drawn again. If every try does, the best one is used.
 * @returns {Poly[]} two solids
 */
function split(poly, random) {
  const { min, size } = extentOf(poly);
  const axis = size.indexOf(Math.max(...size));
  let best = null;
  let longest = -1;
  for (let i = 0; i < TRIES && longest < SHORT_EDGE * Math.min(...size); i++) {
    const middle = min.map((m, k) => m + size[k] / 2);
    middle[axis] = min[axis] + size[axis] * (CUT_FROM + (1 - 2 * CUT_FROM) * random());
    const slope = [0, 0, 0];
    slope[axis] = 1;
    slope[(axis + 1) % 3] = (random() * 2 - 1) * TILT;
    slope[(axis + 2) % 3] = (random() * 2 - 1) * TILT;
    const normal = unit(slope);
    const offset = dot(normal, middle);
    const halves = [cut(poly, normal, offset), cut(poly, normal.map((n) => -n), -offset)];
    const shortest = Math.min(...halves.map(shortestEdge));
    if (shortest > longest) { longest = shortest; best = halves; }
  }
  return best;
}

/** Planes off every edge. Each bevel starts `width` metres in from the edge on both faces. */
function bevel(poly, width) {
  const owner = new Map(); // directed edge -> normal of its face
  for (const { normal, loop } of poly.faces) {
    loop.forEach((a, i) => owner.set(`${a},${loop[(i + 1) % loop.length]}`, normal));
  }
  let result = poly;
  for (const [edge, n1] of owner) {
    const [a, b] = edge.split(',').map(Number);
    if (a > b) continue; // every edge appears once each way
    const n2 = owner.get(`${b},${a}`);
    const cos = dot(n1, n2);
    if (cos > FLAT) continue;
    const normal = unit([n1[0] + n2[0], n1[1] + n2[1], n1[2] + n2[2]]);
    result = cut(result, normal, dot(normal, poly.points[a]) - width * Math.sqrt((1 - cos) / 2));
  }
  return result;
}

/** The uv a BoxGeometry of this size has at this point, for a face looking this way. */
function uvAt([x, y, z], normal, size) {
  const [u, v, w] = [x / size.x, y / size.y, z / size.z];
  const [ax, ay, az] = normal.map(Math.abs);
  if (ax >= ay && ax >= az) return [0.5 - Math.sign(normal[0]) * w, 0.5 + v];
  if (ay >= az) return [0.5 + u, 0.5 - Math.sign(normal[1]) * w];
  return [0.5 + Math.sign(normal[2]) * u, 0.5 + v];
}

/** @returns {Shard} */
function toShard(poly, size, name) {
  const { center } = massOf(poly);
  const position = [];
  const normals = [];
  const uv = [];
  let radius = 0;
  for (const { normal, loop } of poly.faces) {
    for (let i = 1; i + 1 < loop.length; i++) {
      for (const index of [loop[0], loop[i], loop[i + 1]]) {
        const p = poly.points[index];
        const local = minus(p, center);
        position.push(...local);
        normals.push(...normal);
        uv.push(...uvAt(p, normal, size));
        radius = Math.max(radius, Math.sqrt(dot(local, local)));
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.name = name;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return Object.freeze({
    geometry, center: Object.freeze({ x: center[0], y: center[1], z: center[2] }), radius,
  });
}

/**
 * Splits a box and builds new geometries. Use the library below instead, unless you dispose of them yourself.
 * @param {{x: number, y: number, z: number}} size   of the box in metres
 * @param {number} seed   a uint. The same size, seed and count give the same shards.
 * @param {number|null} [count]   4 to 8. Left out, the seed decides.
 * @returns {readonly Shard[]}
 */
export function fractureBox(size, seed, count = null) {
  if (![size.x, size.y, size.z].every((v) => Number.isFinite(v) && v > 0)) {
    throw new RangeError('fractureBox: every side must be above 0');
  }
  if (count !== null && !(Number.isInteger(count) && count >= MIN_SHARDS && count <= MAX_SHARDS)) {
    throw new RangeError(`fractureBox: count must be ${MIN_SHARDS} to ${MAX_SHARDS}`);
  }
  const holder = { rng: seed >>> 0 };
  const random = () => rngNext(holder);
  const drawn = MIN_SHARDS + Math.floor(random() * (MAX_SHARDS - MIN_SHARDS + 1));
  const pieces = [{ poly: boxPoly(size), volume: size.x * size.y * size.z }];
  while (pieces.length < (count ?? drawn)) {
    let big = 0;
    pieces.forEach((piece, i) => { if (piece.volume > pieces[big].volume) big = i; });
    const halves = split(pieces[big].poly, random).map((poly) => ({ poly, volume: massOf(poly).volume }));
    pieces.splice(big, 1, ...halves);
  }
  return Object.freeze(pieces.map(({ poly }, i) => {
    const width = Math.min(BEVEL, BEVEL_SHARE * Math.min(...extentOf(poly).size));
    return toShard(bevel(poly, width), size, `shard:${seed >>> 0}:${i}`);
  }));
}

/**
 * Shard sets that are built once and shared by every mesh that shows them.
 * @param {object|null} [tracker]   the scene's resource tracker, so getStats counts the geometries
 */
export function createFractureLibrary(tracker = null) {
  /** @type {Map<string, readonly Shard[]>} */
  const sets = new Map();
  return {
    /** The set for this size, seed and count. Builds it on the first call only. @returns {readonly Shard[]} */
    shards(size, seed, count = null) {
      const key = `${size.x},${size.y},${size.z},${seed >>> 0},${count}`;
      let set = sets.get(key);
      if (set === undefined) {
        set = fractureBox(size, seed, count);
        for (const { geometry } of set) tracker?.addGeometry(geometry);
        sets.set(key, set);
      }
      return set;
    },
    /** Releases every geometry. The library can be filled again afterwards. */
    dispose() {
      for (const { geometry } of [...sets.values()].flat()) {
        if (tracker) tracker.releaseGeometry(geometry);
        else geometry.dispose();
      }
      sets.clear();
    },
  };
}
