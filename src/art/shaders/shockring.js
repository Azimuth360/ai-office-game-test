// Floor rings: the danger ring under a bomb, and the ring a blast sweeps across the floor. One draw call for all.
//
// A blast is a sphere and the arenas have several levels, so one flat disc would float over a drop and vanish
// inside a terrace. Instead, a ring is drawn as one patch per floor or ramp it reaches. For every pixel the
// shader works out how far the blast really reaches at that height. That matches the sim's rule, which measures
// from the blast centre to the nearest point of a standing body:
//   - On the bomb's own floor the ring is exactly `radius` wide.
//   - On higher ground, or a drop deeper than a player is tall, it is smaller, or gone.
//
// The OUTER edge of the stroke is the blast radius. Strokes get wider only inwards, so a thin ring that must
// stay visible at full zoom never claims ground that is safe. Never scale a ring.
//
// Use it like this:
//   const floors = floorsOf(liveSolidBoxes(arena, state), arena.ramps);   // again only after solid_changed
//   batch.begin();
//   for (const bomb of bombs) batch.addDanger(floors, record);
//   for (const blast of activeBlasts) batch.addShock(floors, record);
//   batch.end();
import * as THREE from 'three';
import { BLAST, PLAYER } from '../../contracts/constants.js';
import { shockwaveRadiusFor } from '../../contracts/battle-rules.js';
import { EXPAND_MS, RENDER_ORDER, blastGrowth, chainStep, createInstanceBatch, linearRgb, sizeIndex } from './plasma.js';

const LIFT = 0.03; // metres above the floor, against flicker
const MARGIN = 0.3; // room around the outermost ring for its soft edge
const DASH_LENGTH = 0.55; // metres of dash plus gap, at least
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const mix = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------------------------------------
// Looks

/**
 * @typedef {object} RingLook
 * @property {readonly number[]} color
 * @property {number} width           stroke of the danger ring, metres
 * @property {number} sweepWidth      stroke of the blast ring, metres
 * @property {number} cueAlpha        ring at the shockwave radius. 0 for none
 * @property {number} dashed          1 if that outer ring is dashed
 * @property {number} core            share of the radius that costs two hearts. 0 for none
 * @property {readonly number[]} coreColor
 * @property {number} lifeMs          of the blast ring
 */
const ring = (color, width, sweepWidth, cueAlpha, dashed, core, lifeMs) => Object.freeze({
  color: linearRgb(color), width, sweepWidth, cueAlpha, dashed, core, coreColor: linearRgb('#FF1E2A'), lifeMs,
});

/** RING_LOOKS[sizeIndex]. Sizes differ in stroke, core and outer ring as well as in colour. */
export const RING_LOOKS = Object.freeze([
  ring('#66F0FF', 0.06, 0.08, 0, 0, 0, 260),
  ring('#FFB830', 0.09, 0.14, 0, 0, 0, 340),
  ring('#FF6B2B', 0.13, 0.2, 0.4, 0, 0, 420),
  ring('#FF5500', 0.18, 0.28, 0.75, 1, BLAST.coreFraction, 520),
]);

const CHAIN_COLORS = Object.freeze([null, linearRgb('#FF4D8D'), linearRgb('#4DF3FF')]);

/** @returns {RingLook} */
export const ringLook = (variant, tier) => RING_LOOKS[sizeIndex(variant, tier)];

/** Opacity of a blast ring: full until it has reached its radius, then fading to 0 at `lifeMs`. */
export function sweepAlpha(ageMs, lifeMs) {
  const left = clamp01((lifeMs - ageMs) / (lifeMs - EXPAND_MS));
  return left * (2 - left);
}

// ---------------------------------------------------------------------------------------------------------
// Floors

/** Height between a blast centre and the nearest part of a player standing at `floorY`. */
const heightGap = (centreY, floorY) => Math.max(0, floorY - centreY, centreY - floorY - PLAYER.height);

/** How far a blast reaches across a floor at `floorY`, in metres. 0 if it does not. The shader uses the same rule. */
export function ringReach(radius, centreY, floorY) {
  const gap = heightGap(centreY, floorY);
  return gap >= radius ? 0 : Math.sqrt(radius * radius - gap * gap);
}

/**
 * @typedef {object} RingFloor   a rectangle whose height is y0 + slopeX * x + slopeZ * z
 * @property {number} minX
 * @property {number} minZ
 * @property {number} maxX
 * @property {number} maxZ
 * @property {number} y0
 * @property {number} slopeX
 * @property {number} slopeZ
 * @property {number} lowY
 * @property {number} highY
 */

/**
 * Every surface a ring can lie on. Walls and standing pillars are left out: their tops would only add clutter.
 * @param {{min: object, max: object, kind?: string}[]} boxes   liveSolidBoxes(arena, state)
 * @param {{min: object, max: object, rise: string}[]} [ramps]   arena.ramps
 * @returns {RingFloor[]}
 */
export function floorsOf(boxes, ramps = []) {
  const floors = [];
  const add = (b, y0, slopeX, slopeZ, lowY, highY) => floors.push({
    minX: b.min.x, minZ: b.min.z, maxX: b.max.x, maxZ: b.max.z, y0, slopeX, slopeZ, lowY, highY,
  });
  for (const box of boxes) {
    if (box.kind !== 'wall' && box.kind !== 'pillar') add(box, box.max.y, 0, 0, box.max.y, box.max.y);
  }
  for (const ramp of ramps) {
    const { min, max, rise } = ramp;
    const axis = rise[1];
    const slope = (max.y - min.y) / (max[axis] - min[axis]) * (rise[0] === '+' ? 1 : -1);
    const y0 = min.y - slope * (rise[0] === '+' ? min[axis] : max[axis]);
    add(ramp, y0, axis === 'x' ? slope : 0, axis === 'z' ? slope : 0, min.y, max.y);
  }
  return floors;
}

// ---------------------------------------------------------------------------------------------------------
// GLSL

const VERTEX = /* glsl */`
attribute vec4 aRect;    // min x, min z, max x, max z of this patch
attribute vec3 aPlane;   // height = x + y * worldX + z * worldZ
attribute vec4 aSphere;  // blast centre, radius
attribute vec4 aColor;   // ring colour, alpha
attribute vec4 aCore;    // core colour, alpha
attribute vec4 aStroke;  // stroke width, core radius, outer ring radius, outer ring alpha
attribute vec4 aFill;    // fill alpha, fill depth from the edge (0: all of it), dashes round the outer ring, turn
varying vec3 vAt;
varying vec4 vSphere;
varying vec4 vColor4;
varying vec4 vCore;
varying vec4 vStroke;
varying vec4 vFill;
void main() {
  vec2 at = mix(aRect.xy, aRect.zw, position.xz);
  vAt = vec3(at.x, aPlane.x + aPlane.y * at.x + aPlane.z * at.y, at.y);
  vSphere = aSphere;
  vColor4 = aColor;
  vCore = aCore;
  vStroke = aStroke;
  vFill = aFill;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vAt.x, vAt.y + ${LIFT.toFixed(3)}, vAt.z, 1.0);
}
`;

const FRAGMENT = /* glsl */`
#define BODY_HEIGHT ${PLAYER.height.toFixed(3)}
varying vec3 vAt;
varying vec4 vSphere;
varying vec4 vColor4;
varying vec4 vCore;
varying vec4 vStroke;
varying vec4 vFill;

// How far a sphere of this radius reaches at this height. Negative when it does not.
float reachAt(float radius, float gap) {
  return gap >= radius ? -1.0 : sqrt(radius * radius - gap * gap);
}
// Metres covered by one screen pixel, measured across the ring.
float pixelSize(float v) {
  return max(length(vec2(dFdx(v), dFdy(v))), 1e-5);
}
// 1 where v is above the mark, with an edge one pixel soft.
float above(float v, float mark, float px) {
  return clamp((v - mark) / px + 0.5, 0.0, 1.0);
}
// Puts a layer over what is already there. Colours are premultiplied.
vec4 over(vec4 under, vec3 color, float alpha) {
  return vec4(color * alpha + under.rgb * (1.0 - alpha), alpha + under.a * (1.0 - alpha));
}
void main() {
  vec2 offset = vAt.xz - vSphere.xz;
  float dist = length(offset);
  float gap = max(0.0, max(vAt.y - vSphere.y, vSphere.y - vAt.y - BODY_HEIGHT));

  // Depth inside each ring, in metres. Derivatives come before any branch or discard.
  float inside = reachAt(vSphere.w, gap) - dist;
  float px = pixelSize(dist);
  vec4 result = vec4(0.0);

  float whole = above(inside, 0.0, px);
  float fade = vFill.y > 0.0 ? 1.0 - smoothstep(0.0, vFill.y, inside) : 1.0;
  result = over(result, vColor4.rgb, whole * fade * vFill.x);

  if (vStroke.y > 0.0) {
    float coreInside = reachAt(vStroke.y, gap) - dist;
    float coreEdge = above(coreInside, 0.0, px) - above(coreInside, max(0.09, 2.0 * px), px);
    result = over(result, vCore.rgb, above(coreInside, 0.0, px) * vCore.a * 0.6);
    result = over(result, vCore.rgb, coreEdge * vCore.a);
  }

  // At least two pixels wide, growing inwards. A dark line inside it keeps it readable on pale floors.
  float width = max(vStroke.x, 2.0 * px);
  float casing = max(vStroke.x * 0.45, 1.6 * px);
  float stroke = whole - above(inside, width, px);
  float shade = whole - above(inside, width + casing, px);
  result = over(result, vec3(0.012, 0.010, 0.022), shade * vColor4.a * 0.8);
  result = over(result, vColor4.rgb, stroke * vColor4.a);

  if (vStroke.z > 0.0) {
    float cueInside = reachAt(vStroke.z, gap) - dist;
    float cueWidth = max(vStroke.x * 0.55, 1.6 * px);
    float cue = above(cueInside, 0.0, px) - above(cueInside, cueWidth, px);
    if (vFill.z > 0.0) {
      float turn = atan(offset.y, offset.x) / 6.28318531 * vFill.z + vFill.w;
      float dashMetres = 6.28318531 * dist / vFill.z;
      cue *= above((0.3 - abs(fract(turn) - 0.5)) * dashMetres, 0.0, px);
    }
    result = over(result, vColor4.rgb, cue * vStroke.w * vColor4.a);
  }

  if (result.a <= 0.003) discard;
  gl_FragColor = vec4(result.rgb / result.a, result.a);
  #include <colorspace_fragment>
  gl_FragColor.rgb *= gl_FragColor.a;
}
`;

const LAYOUT = [['aRect', 4], ['aPlane', 3], ['aSphere', 4], ['aColor', 4], ['aCore', 4], ['aStroke', 4], ['aFill', 4]];

function createRingMaterial() {
  return new THREE.ShaderMaterial({
    name: 'shockring', vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, premultipliedAlpha: true, depthWrite: false, fog: false, toneMapped: false,
  });
}

/**
 * @typedef {object} DangerRing
 * @property {number} x   the bomb's centre, as drawn
 * @property {number} y
 * @property {number} z
 * @property {number} radius     `blastRadius` from the bomb's state, unchanged
 * @property {string} variant
 * @property {number} tier
 * @property {number} heat       0 for a fresh fuse, 1 at the blast. Raises the opacity
 * @property {number} pulse      0 to 1, brightness of the Tier 3 core. Hold it at 1 with reduced motion
 * @property {number} turn       slow turn of the Tier 3 dashes. Hold it at 0 with reduced motion
 *
 * @typedef {object} ShockRing
 * @property {number} x   the blast centre
 * @property {number} y
 * @property {number} z
 * @property {number} radius            `radius` from the blast event, unchanged
 * @property {number} shockwaveRadius   `shockwaveRadius` from the blast event, unchanged
 * @property {string} variant
 * @property {number} tier
 * @property {number} chainIndex        from the blast event, 1 or more
 * @property {number} ageMs             0 on the frame the event arrives
 */

/**
 * @param {{capacity?: number}} [options]   patches. A ring needs one per floor it reaches, usually 1 to 4.
 *   When it is full, further rings are dropped, so keep it far above need. Only the used part is uploaded
 */
export function createRingBatch({ capacity = 2048 } = {}) {
  const corners = new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]), 3);
  const index = new THREE.BufferAttribute(new Uint16Array([0, 2, 1, 1, 2, 3]), 1);
  const batch = createInstanceBatch({
    name: 'shockring', capacity, layout: LAYOUT, positions: corners, index,
    material: createRingMaterial(), renderOrder: RENDER_ORDER.ring,
  });
  const { data } = batch;

  // Values for the ring being added. Kept here so that adding one creates nothing.
  const now = { x: 0, y: 0, z: 0, radius: 0, alpha: 0, coreAlpha: 0, width: 0, core: 0, cue: 0, cueAlpha: 0,
    fill: 0, fillDepth: 0, dashes: 0, turn: 0, color: null, coreColor: null };

  /** Writes one patch for every floor the ring reaches. Returns how many. */
  function lay(floors) {
    const widest = Math.max(now.radius, now.cue);
    const size = widest + MARGIN;
    let patches = 0;
    for (let i = 0; i < floors.length; i++) {
      const f = floors[i];
      const minX = Math.max(f.minX, now.x - size);
      const maxX = Math.min(f.maxX, now.x + size);
      const minZ = Math.max(f.minZ, now.z - size);
      const maxZ = Math.min(f.maxZ, now.z + size);
      if (minX >= maxX || minZ >= maxZ) continue;
      if (Math.max(0, f.lowY - now.y, now.y - f.highY - PLAYER.height) >= widest) continue;
      const at = batch.next();
      if (at < 0) return patches;
      patches += 1;
      data[at] = minX; data[at + 1] = minZ; data[at + 2] = maxX; data[at + 3] = maxZ;
      data[at + 4] = f.y0; data[at + 5] = f.slopeX; data[at + 6] = f.slopeZ;
      data[at + 7] = now.x; data[at + 8] = now.y; data[at + 9] = now.z; data[at + 10] = now.radius;
      data[at + 11] = now.color[0]; data[at + 12] = now.color[1]; data[at + 13] = now.color[2]; data[at + 14] = now.alpha;
      data[at + 15] = now.coreColor[0]; data[at + 16] = now.coreColor[1]; data[at + 17] = now.coreColor[2];
      data[at + 18] = now.coreAlpha;
      data[at + 19] = now.width; data[at + 20] = now.core; data[at + 21] = now.cue; data[at + 22] = now.cueAlpha;
      data[at + 23] = now.fill; data[at + 24] = now.fillDepth; data[at + 25] = now.dashes; data[at + 26] = now.turn;
    }
    return patches;
  }

  /**
   * The ring under a live bomb. Returns the number of patches drawn: 0 when no floor is in reach.
   * @param {RingFloor[]} floors
   * @param {DangerRing} bomb
   */
  function addDanger(floors, bomb) {
    const look = ringLook(bomb.variant, bomb.tier);
    const heat = clamp01(bomb.heat);
    now.x = bomb.x; now.y = bomb.y; now.z = bomb.z; now.radius = bomb.radius;
    now.color = look.color; now.coreColor = look.coreColor;
    now.alpha = mix(0.6, 1, heat);
    now.width = look.width;
    now.core = look.core * bomb.radius;
    now.coreAlpha = now.core > 0 ? mix(0.45, 0.85, clamp01(bomb.pulse)) : 0;
    now.cue = look.cueAlpha > 0 ? shockwaveRadiusFor(bomb.variant, bomb.tier, bomb.radius) : 0;
    now.cueAlpha = look.cueAlpha;
    now.fill = mix(0.05, 0.16, heat);
    now.fillDepth = 0;
    now.dashes = look.dashed ? Math.floor(2 * Math.PI * now.cue / DASH_LENGTH) : 0;
    now.turn = bomb.turn;
    return lay(floors);
  }

  /**
   * The ring a blast sweeps outwards. It stops at exactly `radius`, and the outer one at `shockwaveRadius`.
   * Returns the number of patches drawn: 0 once it is over.
   * @param {RingFloor[]} floors
   * @param {ShockRing} blast
   */
  function addShock(floors, blast) {
    const look = ringLook(blast.variant, blast.tier);
    if (!(blast.ageMs >= 0 && blast.ageMs < look.lifeMs)) return 0;
    const growth = blastGrowth(blast.ageMs);
    const alpha = sweepAlpha(blast.ageMs, look.lifeMs);
    now.x = blast.x; now.y = blast.y; now.z = blast.z; now.radius = blast.radius * growth;
    now.color = CHAIN_COLORS[chainStep(blast.chainIndex)] ?? look.color; now.coreColor = look.coreColor;
    now.alpha = alpha;
    now.width = look.sweepWidth;
    now.core = look.core * now.radius;
    now.coreAlpha = now.core > 0 ? alpha * 0.6 : 0;
    now.cue = look.cueAlpha > 0 ? blast.shockwaveRadius * growth : 0;
    now.cueAlpha = look.cueAlpha * 0.8;
    now.fill = 0.55 * alpha;
    now.fillDepth = Math.max(0.3, now.radius * 0.45);
    now.dashes = 0;
    now.turn = 0;
    return lay(floors);
  }

  return {
    mesh: batch.mesh, addDanger, addShock, begin: batch.begin, end: batch.end, dispose: batch.dispose, capacity,
    get count() { return batch.count; },
  };
}
