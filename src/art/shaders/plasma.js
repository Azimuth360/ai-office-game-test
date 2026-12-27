// Fireball shells for every blast size, drawn as one instanced mesh, so 32 blasts still cost one draw call.
//
// The shells never lie about the blast:
//   - The outer shell grows to exactly `radius` and stops there. Its surface is dented inwards by noise and
//     never pushed outwards, so nothing is ever drawn beyond the radius that hurts.
//   - Shells are see-through in the middle and solid at the rim, so players inside stay visible.
//
// All timing is worked out here in plain JS. The GLSL only turns numbers into colour, so tests without a GPU
// can check everything except how it looks.
//
// Use it like this, once per frame, oldest blast first:
//   batch.begin();
//   for (const b of activeBlasts) batch.addBlast(b);
//   batch.end();
import * as THREE from 'three';
import { BLAST, CHAIN, TICK_RATE } from '../../contracts/constants.js';

/** Time for a blast to reach its full radius. Shells and floor rings share it. */
export const EXPAND_MS = BLAST.expandTicks * 1000 / TICK_RATE;

const START_SIZE = 0.3; // a blast is already this big on its first frame
const FRAME_MS = 1000 / 60;
const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** Share of the full radius reached at an age: 0.3 at first, exactly 1 from EXPAND_MS on. */
export function blastGrowth(ageMs) {
  if (ageMs >= EXPAND_MS) return 1;
  const left = 1 - clamp01(ageMs / EXPAND_MS);
  return START_SIZE + (1 - START_SIZE) * (1 - left * left * left);
}

/** 0: ordinary, 1: links 3 and 4, 2: Overcharge. `chainIndex` is the event's field and counts from 1. */
export function chainStep(chainIndex) {
  if (chainIndex >= CHAIN.overchargeAt) return 2;
  return chainIndex >= 3 ? 1 : 0;
}

/** Index of a size in every look table: 0 Mini, then Tiers 1 to 3. */
export const sizeIndex = (variant, tier) => (variant === 'mini' ? 0 : tier);

/** A colour as three linear floats, ready for an instance attribute. */
export const linearRgb = (hex) => Object.freeze(new THREE.Color(hex).toArray());

// ---------------------------------------------------------------------------------------------------------
// Looks

/**
 * @typedef {object} Shell
 * @property {number} size      share of the blast radius. The outermost shell is 1
 * @property {number} dent      deepest dent, as a share of the shell's own radius
 * @property {number} hollow    0 solid, 1 fully see-through in the middle
 * @property {number} freq      noise cells across the shell
 * @property {number} burnFrom  share of the life after which it starts to burn away
 * @property {number} burnTo    share of the life at which it is gone
 * @property {readonly number[]} hot
 * @property {readonly number[]} body
 * @property {readonly number[]} edge
 *
 * @typedef {object} PlasmaLook
 * @property {number} lifeMs         after this the blast draws nothing
 * @property {number} flashMs        core flash, skipped when `flash` is false
 * @property {number} flashSize      share of the radius
 * @property {number} boilRate       how fast the surface churns, noise cells per second
 * @property {readonly Shell[]} shells   inner first, because that is the order they are drawn in
 */

const FLASH = linearRgb('#FFFBE6');

const shell = (size, dent, hollow, freq, burnFrom, burnTo, hot, body, edge) => ({
  size, dent, hollow, freq, burnFrom, burnTo, hot, body, edge,
});

const SIZES = [
  { lifeMs: 220, flashMs: FRAME_MS, flashSize: 0.6, boilRate: 2, shells: [
    shell(1, 0.03, 0.12, 1.6, 0.42, 1, '#FFF2B2', '#FFE169', '#FF8C24'),
  ] },
  { lifeMs: 300, flashMs: 2 * FRAME_MS, flashSize: 0.8, boilRate: 2.4, shells: [
    shell(0.7, 0.05, 0.08, 1.8, 0.3, 0.8, '#FFFBE6', '#FFF2B2', '#FFAE2B'),
    shell(1, 0.05, 0.45, 2, 0.42, 1, '#FFF2B2', '#FFAE2B', '#FF4518'),
  ] },
  { lifeMs: 380, flashMs: 2 * FRAME_MS, flashSize: 0.8, boilRate: 2.8, shells: [
    shell(0.7, 0.12, 0.08, 2, 0.28, 0.8, '#FFFBE6', '#FFD27A', '#FF881A'),
    shell(1, 0.13, 0.5, 2.4, 0.38, 1, '#FFD27A', '#FF881A', '#FF3B18'),
  ] },
  { lifeMs: 480, flashMs: 3 * FRAME_MS, flashSize: 0.8, boilRate: 3.2, shells: [
    shell(0.5, 0.12, 0.05, 2, 0.22, 0.7, '#FFFBE6', '#FFF4C4', '#FFB13D'),
    shell(0.78, 0.16, 0.35, 2.6, 0.26, 0.85, '#FFF4C4', '#FF9A2E', '#FF6A00'),
    shell(1, 0.18, 0.65, 3, 0.32, 1, '#FFB13D', '#FF6A00', '#C81D25'),
  ] },
];

/** From link 3 the rim turns magenta over gold. At Overcharge it turns electric cyan over white. */
const CHAIN_TINT = [null, { hot: '#FFF2B2', body: '#FFE169', edge: '#FF4D8D' }, { hot: '#FFFFFF', body: '#FFFBE6', edge: '#4DF3FF' }];

const buildLook = (base, tint) => Object.freeze({
  ...base,
  shells: Object.freeze(base.shells.map((s, i) => {
    const outer = i === base.shells.length - 1;
    const hot = tint ? tint.hot : s.hot;
    const body = tint && !outer ? tint.body : s.body;
    return Object.freeze({
      ...s, hot: linearRgb(hot), body: linearRgb(body), edge: linearRgb(tint ? (outer ? tint.edge : tint.body) : s.edge),
    });
  })),
});

/** Every look, built once: PLASMA_LOOKS[sizeIndex][chainStep]. */
export const PLASMA_LOOKS = Object.freeze(SIZES.map((s) => Object.freeze(CHAIN_TINT.map((t) => buildLook(s, t)))));

/** @returns {PlasmaLook} */
export const plasmaLook = (variant, tier, chainIndex = 1) => PLASMA_LOOKS[sizeIndex(variant, tier)][chainStep(chainIndex)];

// ---------------------------------------------------------------------------------------------------------
// Instancing

/**
 * One mesh whose instances are rewritten every frame from a single float buffer. It allocates when it is
 * built and never again.
 * @param {{name: string, capacity: number, layout: [string, number][], positions: THREE.BufferAttribute,
 *   index?: THREE.BufferAttribute|null, material: THREE.Material, renderOrder: number}} options
 *   `layout` lists each instance attribute with its number of floats
 */
export function createInstanceBatch({ name, capacity, layout, positions, index = null, material, renderOrder }) {
  const stride = layout.reduce((sum, [, size]) => sum + size, 0);
  const data = new Float32Array(capacity * stride);
  const buffer = new THREE.InstancedInterleavedBuffer(data, stride, 1);
  buffer.setUsage(THREE.DynamicDrawUsage);
  const range = { start: 0, count: 0 }; // reused, so a frame uploads only what it wrote and creates nothing

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', positions);
  if (index) geometry.setIndex(index);
  let offset = 0;
  for (const [attribute, size] of layout) {
    geometry.setAttribute(attribute, new THREE.InterleavedBufferAttribute(buffer, size, offset));
    offset += size;
  }
  geometry.instanceCount = 0;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.renderOrder = renderOrder;
  mesh.frustumCulled = false; // its bounds change every frame, and an empty batch must still compile its shader
  mesh.matrixAutoUpdate = false;

  let used = 0;
  return {
    mesh,
    data,
    stride,
    capacity,
    get count() { return used; },
    begin() { used = 0; },
    /** Claims the next instance. Returns its first index in `data`, or -1 when the batch is full. */
    next() {
      if (used === capacity) return -1;
      used += 1;
      return (used - 1) * stride;
    },
    end() {
      geometry.instanceCount = used;
      if (used === 0) return;
      range.count = used * stride;
      buffer.updateRanges.length = 0;
      buffer.updateRanges.push(range);
      buffer.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// GLSL

// Integer hashing gives the same pattern on every GPU. The usual fract(sin()) trick does not.
const NOISE_GLSL = /* glsl */`
uvec4 scramble(uvec4 h) {
  h ^= h >> 15u; h *= 0x2C1B3C6Du;
  h ^= h >> 12u; h *= 0x297A2D39u;
  return h ^ (h >> 15u);
}
// Smooth value noise, 0 to 1.
float cellNoise(vec3 p) {
  vec3 cell = floor(p);
  vec3 f = p - cell;
  f = f * f * (3.0 - 2.0 * f);
  ivec3 i = ivec3(cell);
  uvec4 xy = uvec4(ivec4(i.x, i.x + 1, i.x, i.x + 1)) * 0x9E3779B1u
    ^ uvec4(ivec4(i.y, i.y, i.y + 1, i.y + 1)) * 0x85EBCA77u;
  vec4 near = vec4(scramble(xy ^ uint(i.z) * 0xC2B2AE3Du) >> 8u) / 16777215.0;
  vec4 far = vec4(scramble(xy ^ uint(i.z + 1) * 0xC2B2AE3Du) >> 8u) / 16777215.0;
  vec4 face = mix(near, far, f.z);
  vec2 row = mix(face.xy, face.zw, f.y);
  return mix(row.x, row.y, f.x);
}
// The surface churns upwards. x: noise cells, y: churn so far, z: seed.
vec3 boilPoint(vec3 dir, vec3 boil) {
  return dir * boil.x + vec3(boil.z * 1.7, boil.z * 0.9 - boil.y, -boil.z * 1.3);
}
`;

const VERTEX = /* glsl */`
attribute vec4 aSphere; // centre, radius of this shell right now
attribute vec4 aBoil;   // noise cells, churn so far, seed, deepest dent
attribute vec4 aFade;   // burnt share, hollow, alpha, flat colour (1 for the core flash)
attribute vec3 aHot;
attribute vec3 aBody;
attribute vec3 aEdge;
varying vec3 vDir;
varying vec3 vNormalView;
varying vec3 vToEye;
varying vec3 vBoil;
varying vec4 vFade;
varying vec3 vHot;
varying vec3 vBody;
varying vec3 vEdge;
${NOISE_GLSL}
void main() {
  // Dents only go inwards: the scale is never above 1.
  float bulge = smoothstep(0.22, 0.78, cellNoise(boilPoint(position, aBoil.xyz)));
  float reach = aSphere.w * (1.0 - aBoil.w * (1.0 - bulge));
  vec4 viewPosition = modelViewMatrix * vec4(aSphere.xyz + position * reach, 1.0);
  vDir = position;
  vNormalView = normalMatrix * position;
  vToEye = -viewPosition.xyz;
  vBoil = aBoil.xyz;
  vFade = aFade;
  vHot = aHot;
  vBody = aBody;
  vEdge = aEdge;
  gl_Position = projectionMatrix * viewPosition;
}
`;

const FRAGMENT = /* glsl */`
varying vec3 vDir;
varying vec3 vNormalView;
varying vec3 vToEye;
varying vec3 vBoil;
varying vec4 vFade;
varying vec3 vHot;
varying vec3 vBody;
varying vec3 vEdge;
${NOISE_GLSL}
void main() {
  float facing = clamp(dot(normalize(vNormalView), normalize(vToEye)), 0.0, 1.0);
  vec3 p = boilPoint(normalize(vDir), vBoil);
  float n = smoothstep(0.22, 0.78, cellNoise(p) * 0.68 + cellNoise(p * 2.3 + 7.0) * 0.32);

  // Burn away from the coolest patches. At 0 nothing is missing, at 1 nothing is left.
  float keep = n - mix(-0.16, 1.02, vFade.x);
  float cover = smoothstep(0.0, 0.06, keep);
  if (cover <= 0.0) discard;

  // Three flat bands of colour with soft joins, like a painted toy.
  float heat = n * 0.62 + facing * 0.5 - vFade.x * 0.3;
  vec3 color = mix(vEdge, vBody, smoothstep(0.32, 0.44, heat));
  color = mix(color, vHot, smoothstep(0.78, 0.92, heat));
  float rim = smoothstep(0.45, 0.85, 1.0 - facing);
  color = mix(color, vEdge, rim * 0.9);
  color = mix(vEdge, color, smoothstep(0.03, 0.13, keep));
  color = mix(color, vHot, vFade.w);

  float alpha = cover * vFade.z * (1.0 - vFade.y * (1.0 - rim));
  gl_FragColor = vec4(color, alpha);
  #include <colorspace_fragment>
  // Premultiplied. Keeping some of the background makes it glow a little on dark floors.
  gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha * 0.85);
}
`;

const LAYOUT = [['aSphere', 4], ['aBoil', 4], ['aFade', 4], ['aHot', 3], ['aBody', 3], ['aEdge', 3]];

/** Draw order of transparent effects. Rings lie under shells, whatever the camera does. */
export const RENDER_ORDER = Object.freeze({ ring: 2, plasma: 6 });

function createPlasmaMaterial() {
  return new THREE.ShaderMaterial({
    name: 'plasma', vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, premultipliedAlpha: true, depthWrite: false, fog: false, toneMapped: false,
  });
}

/**
 * @typedef {object} PlasmaBlast   one record per live blast, kept in a fixed pool by the caller
 * @property {number} x  blast centre
 * @property {number} y
 * @property {number} z
 * @property {number} radius       `radius` from the blast event, unchanged
 * @property {PlasmaLook} look     from plasmaLook()
 * @property {number} ageMs        0 on the frame the event arrives
 * @property {number} seed         any number, such as blastId. Changes the pattern only
 * @property {boolean} flash       false with reduced motion
 */

/**
 * @param {{capacity?: number}} [options]  instances. A blast needs at most 4, so 128 holds 32 of them
 */
export function createPlasmaBatch({ capacity = 128 } = {}) {
  const sphere = new THREE.IcosahedronGeometry(1, 6); // 980 triangles: the outline is within 0.4% of a circle
  const batch = createInstanceBatch({
    name: 'plasma', capacity, layout: LAYOUT, positions: sphere.attributes.position,
    material: createPlasmaMaterial(), renderOrder: RENDER_ORDER.plasma,
  });
  const { data } = batch;

  function write(blast, radius, freq, churn, dent, burnt, hollow, flat, hot, body, edge) {
    const at = batch.next();
    if (at < 0) return false;
    data[at] = blast.x; data[at + 1] = blast.y; data[at + 2] = blast.z; data[at + 3] = radius;
    data[at + 4] = freq; data[at + 5] = churn; data[at + 6] = blast.seed % 64; data[at + 7] = dent;
    data[at + 8] = burnt; data[at + 9] = hollow; data[at + 10] = 1; data[at + 11] = flat;
    for (let i = 0; i < 3; i++) {
      data[at + 12 + i] = hot[i];
      data[at + 15 + i] = body[i];
      data[at + 18 + i] = edge[i];
    }
    return true;
  }

  /**
   * Draws one blast at its age. Returns false if it is over or the batch is full.
   * @param {PlasmaBlast} blast
   */
  function addBlast(blast) {
    const { look, ageMs, radius } = blast;
    const life = ageMs / look.lifeMs;
    if (!(life >= 0 && life < 1)) return false;
    const growth = blastGrowth(ageMs);
    let ok = true;
    for (let i = 0; i < look.shells.length; i++) {
      const s = look.shells[i];
      const burnt = clamp01((life - s.burnFrom) / (s.burnTo - s.burnFrom));
      if (burnt >= 1) continue;
      ok = write(blast, radius * s.size * growth, s.freq, i * 5 + look.boilRate * ageMs / 1000, s.dent, burnt,
        s.hollow, 0, s.hot, s.body, s.edge) && ok;
    }
    if (blast.flash && ageMs < look.flashMs) {
      ok = write(blast, radius * look.flashSize, 1, 0, 0, 0, 0, 1, FLASH, FLASH, FLASH) && ok;
    }
    return ok;
  }

  return {
    mesh: batch.mesh, addBlast, begin: batch.begin, end: batch.end, dispose: batch.dispose, capacity,
    get count() { return batch.count; },
  };
}
