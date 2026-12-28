// Prop, pickup and hazard geometry/material builders. Every builder returns a
// fresh object; views register it with the resource tracker and release it.
import * as THREE from 'three';
import { ENUMS, PROPS } from '../contracts/constants.js';
import { mergeGeometries, segmentMatrix } from './cover.js';

/** Primed props grow to this scale. */
export const PROP_STATUS_SCALE = 1.18;

/** Paints a plank pattern on a crate texture canvas. */
export function drawCrate(ctx, size) {
  ctx.fillStyle = '#C97A40';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#8E5430';
  ctx.lineWidth = Math.max(1, size / 24);
  for (let i = 1; i < 4; i++) {
    const y = (size * i) / 4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  ctx.strokeStyle = '#E0A568';
  ctx.lineWidth = Math.max(1, size / 32);
  ctx.strokeRect(size * 0.12, size * 0.12, size * 0.76, size * 0.76);
}

/**
 * Builds the geometry for one prop kind, at the exact PROPS size.
 * @param {string} kind
 * @returns {THREE.BufferGeometry}
 */
export function createPropGeometry(kind) {
  const spec = PROPS[kind] ?? PROPS.barrel;
  let geometry;
  if (kind === 'crystal') {
    geometry = new THREE.OctahedronGeometry(1, 0);
    geometry.scale(spec.radius, spec.height / 2, spec.radius);
    geometry.name = 'propCrystalGeometry';
  } else if (kind === 'mine') {
    const r = spec.radius;
    const h = spec.height;
    const profile = [
      new THREE.Vector2(0, -h / 2),
      new THREE.Vector2(r * 0.9, -h / 2),
      new THREE.Vector2(r, -h * 0.2),
      new THREE.Vector2(r, 0),
      new THREE.Vector2(r * 0.72, h * 0.16),
      new THREE.Vector2(r * 0.46, h * 0.28),
      new THREE.Vector2(r * 0.34, h / 2),
      new THREE.Vector2(0, h / 2),
    ];
    geometry = new THREE.LatheGeometry(profile, 20);
    geometry.name = 'propMineGeometry';
  } else {
    const r = spec.radius;
    const h = spec.height;
    // Bulging barrel with raised hoops, built as a lathe profile.
    const profile = [
      new THREE.Vector2(0, -h / 2),
      new THREE.Vector2(r * 0.8, -h / 2),
      new THREE.Vector2(r * 0.88, -h * 0.4),
      new THREE.Vector2(r * 0.95, -h * 0.32),
      new THREE.Vector2(r * 0.93, -h * 0.26),
      new THREE.Vector2(r, -h * 0.05),
      new THREE.Vector2(r * 0.93, h * 0.2),
      new THREE.Vector2(r * 0.95, h * 0.34),
      new THREE.Vector2(r * 0.86, h / 2),
      new THREE.Vector2(0, h / 2),
    ];
    geometry = new THREE.LatheGeometry(profile, 20);
    geometry.name = 'propBarrelGeometry';
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Flat ring showing a primed mine's trigger radius.
 * @returns {THREE.BufferGeometry}
 */
export function createPropTriggerRingGeometry() {
  const outer = PROPS.mine.triggerRadius;
  const geometry = new THREE.RingGeometry(outer * 0.88, outer, 40);
  geometry.rotateX(-Math.PI / 2);
  geometry.name = 'propMineTriggerRing';
  return geometry;
}

/**
 * Picks the armed mine body colour for a theme. The fascia tone reads on light
 * floors; when it is too close to either floor colour, a light steel replaces
 * it. Missing themes or colours keep the historical fascia fallback.
 * @param {object|null|undefined} theme
 * @returns {string}
 */
export function mineBodyColour(theme) {
  const fascia = theme?.fascia;
  if (typeof fascia !== 'string') return '#4F5A5E';
  const floorA = theme?.floorA;
  const floorB = theme?.floorB;
  if (typeof floorA !== 'string' || typeof floorB !== 'string') return fascia;
  const body = new THREE.Color(fascia);
  const first = new THREE.Color(floorA);
  const second = new THREE.Color(floorB);
  const luminance = (colour) => 0.2126 * colour.r + 0.7152 * colour.g + 0.0722 * colour.b;
  const contrast = (firstColour, secondColour) => {
    const a = luminance(firstColour);
    const b = luminance(secondColour);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  const readable = contrast(body, first) >= 1.5 && contrast(body, second) >= 1.5;
  return readable ? fascia : '#9AA3B5';
}

/**
 * Armed and primed materials for one prop kind. Primed materials carry an
 * emissive flash channel and differ in finish, not only colour.
 * @param {string} kind
 * @param {object|null} theme
 * @returns {{ armed: THREE.Material, primed: THREE.Material }}
 */
export function createPropMaterials(kind, theme) {
  const trim = theme?.trim ?? '#C5CEC9';
  const sky = theme?.sky ?? '#8ED4FF';
  let armed;
  let primed;
  if (kind === 'crystal') {
    armed = new THREE.MeshStandardMaterial({
      color: sky, roughness: 0.16, metalness: 0.12, emissive: sky, emissiveIntensity: 0.18,
      transparent: true, opacity: 0.94,
    });
    primed = new THREE.MeshStandardMaterial({
      color: '#FFF2A8', roughness: 0.08, metalness: 0.05, emissive: '#FFE066',
      emissiveIntensity: 1.1, transparent: true, opacity: 0.98,
    });
  } else if (kind === 'mine') {
    armed = new THREE.MeshStandardMaterial({
      color: mineBodyColour(theme), roughness: 0.66, metalness: 0.5,
    });
    primed = new THREE.MeshStandardMaterial({
      color: '#6B3434', roughness: 0.4, metalness: 0.35, emissive: '#FF3B2F',
      emissiveIntensity: 1.2,
    });
  } else {
    armed = new THREE.MeshStandardMaterial({
      color: trim, roughness: 0.52, metalness: 0.4,
    });
    primed = new THREE.MeshStandardMaterial({
      color: '#D9A15B', roughness: 0.34, metalness: 0.3, emissive: '#FF8A2B',
      emissiveIntensity: 1.2, transparent: true, opacity: 0.96,
    });
  }
  armed.name = `prop:${kind}:armed`;
  primed.name = `prop:${kind}:primed`;
  armed.userData = { part: 'prop', kind, status: 'armed' };
  primed.userData = { part: 'prop', kind, status: 'primed' };
  return { armed, primed };
}

/**
 * Builds one unique pickup silhouette. All nine kinds have different geometry.
 * @param {string} kind
 * @returns {THREE.BufferGeometry}
 */
export function createPickupGeometry(kind) {
  let geometry;
  switch (kind) {
    case 'bombUp':
      geometry = new THREE.SphereGeometry(0.26, 16, 12);
      break;
    case 'fireUp':
      geometry = new THREE.ConeGeometry(0.22, 0.55, 8);
      break;
    case 'speedUp':
      geometry = new THREE.TetrahedronGeometry(0.32, 0);
      break;
    case 'heart': {
      const shape = new THREE.Shape();
      shape.moveTo(0, -0.3);
      shape.bezierCurveTo(-0.38, -0.05, -0.32, 0.3, 0, 0.12);
      shape.bezierCurveTo(0.32, 0.3, 0.38, -0.05, 0, -0.3);
      geometry = new THREE.ExtrudeGeometry(shape, {
        depth: 0.16, bevelEnabled: true, bevelSize: 0.035, bevelThickness: 0.035,
        bevelSegments: 2, curveSegments: 8,
      });
      geometry.center();
      break;
    }
    case 'kick':
      geometry = new THREE.BoxGeometry(0.42, 0.3, 0.56);
      break;
    case 'remote':
      geometry = new THREE.CapsuleGeometry(0.1, 0.3, 4, 8);
      break;
    case 'megaCore':
      geometry = new THREE.OctahedronGeometry(0.34, 0);
      break;
    case 'miniPack':
      geometry = new THREE.TorusGeometry(0.22, 0.075, 8, 18);
      break;
    case 'hex':
      geometry = new THREE.CylinderGeometry(0.32, 0.36, 0.16, 6);
      break;
    default:
      geometry = new THREE.IcosahedronGeometry(0.28, 0);
      break;
  }
  geometry.name = `pickup:${kind}`;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * One material per pickup kind; finish, transmission and glow differ too.
 * @param {string} kind
 * @param {object|null} theme
 * @returns {THREE.Material}
 */
export function createPickupMaterial(kind, theme) {
  const trim = theme?.trim ?? '#C5CEC9';
  const sky = theme?.sky ?? '#8ED4FF';
  const ground = theme?.ground ?? '#3D6E48';
  const specs = {
    bombUp: { color: trim, roughness: 0.5, metalness: 0.3, emissive: '#000000', emissiveIntensity: 0 },
    fireUp: { color: '#FF7B2F', roughness: 0.34, metalness: 0.05, emissive: '#FF5A12', emissiveIntensity: 0.45 },
    speedUp: { color: sky, roughness: 0.22, metalness: 0.18, emissive: '#40D8FF', emissiveIntensity: 0.25 },
    heart: { color: '#E84A6B', roughness: 0.44, metalness: 0.04, emissive: '#C92C4E', emissiveIntensity: 0.28 },
    kick: { color: '#B87642', roughness: 0.72, metalness: 0.22, emissive: '#000000', emissiveIntensity: 0 },
    remote: { color: fasciaColor(ground), roughness: 0.38, metalness: 0.55, emissive: '#35E8FF', emissiveIntensity: 0.14 },
    megaCore: { color: '#FFD45E', roughness: 0.14, metalness: 0.24, emissive: '#FFB020', emissiveIntensity: 0.52 },
    miniPack: { color: '#7BF0B0', roughness: 0.48, metalness: 0.3, emissive: '#30C878', emissiveIntensity: 0.12 },
    hex: {
      color: '#5A2440', roughness: 0.28, metalness: 0.12, emissive: '#FF2A2A', emissiveIntensity: 0.8,
      transparent: true, opacity: 0.94, side: THREE.DoubleSide,
    },
  };
  const spec = specs[kind] ?? specs.bombUp;
  const material = new THREE.MeshStandardMaterial({ ...spec });
  material.name = `pickup:${kind}:material`;
  material.userData = { part: 'pickup', kind };
  return material;
}

/** Returns a muted remote colour from a theme ground tone. */
function fasciaColor(ground) {
  const color = new THREE.Color(ground);
  color.offsetHSL(0.5, -0.1, 0.05);
  return color;
}

/**
 * Flat hexagonal warning ring drawn around hex pickups.
 * @returns {THREE.BufferGeometry}
 */
export function createPickupHexRingGeometry() {
  const geometry = new THREE.RingGeometry(0.42, 0.54, 6, 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.name = 'pickupHexWarningRing';
  return geometry;
}

/** @returns {THREE.Material} */
export function createPickupHexRingMaterial() {
  const material = new THREE.MeshBasicMaterial({
    color: '#FF3A3A', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false,
  });
  material.name = 'pickupHexWarningRingMaterial';
  material.userData = { part: 'pickupRing', kind: 'hex' };
  return material;
}

/** @returns {THREE.BufferGeometry} */
export function createBouncePadGeometry() {
  const geometry = new THREE.CylinderGeometry(0.5, 0.56, 0.16, 20);
  geometry.name = 'hazardBouncePad';
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** @returns {THREE.BufferGeometry} */
export function createBounceSpringGeometry() {
  const geometry = new THREE.TorusGeometry(0.36, 0.055, 8, 20);
  geometry.rotateX(Math.PI / 2);
  geometry.name = 'hazardBounceSpring';
  return geometry;
}

/** @returns {THREE.BufferGeometry} */
export function createLavaGeometry() {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.name = 'hazardLavaSurface';
  return geometry;
}

/** @returns {THREE.BufferGeometry} */
export function createTideWaterGeometry() {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  geometry.name = 'hazardTideWater';
  return geometry;
}

/**
 * Flat rectangular outline of a tide pool: four bars, 0.08 m wide and
 * 0.03 m high, sized to the pool in world units and centred on the origin.
 * @param {number} width
 * @param {number} depth
 * @returns {THREE.BufferGeometry}
 */
export function createTideLineGeometry(width, depth) {
  const w = Math.max(0.05, Number.isFinite(width) ? width : 0.05);
  const d = Math.max(0.05, Number.isFinite(depth) ? depth : 0.05);
  const barWidth = 0.08;
  const barHeight = 0.03;
  const hx = w / 2;
  const hz = d / 2;
  const bars = [
    { a: [-hx, 0, -hz], b: [hx, 0, -hz], height: barHeight, depth: barWidth },
    { a: [-hx, 0, hz], b: [hx, 0, hz], height: barHeight, depth: barWidth },
    { a: [-hx, 0, -hz], b: [-hx, 0, hz], height: barHeight, depth: barWidth },
    { a: [hx, 0, -hz], b: [hx, 0, hz], height: barHeight, depth: barWidth },
  ];
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const geometry = mergeGeometries(bars.map(({ a, b, height, depth: barDepth }) => ({
    geometry: unitBox,
    matrix: segmentMatrix(a, b, height, barDepth),
  })));
  unitBox.dispose();
  geometry.name = 'hazardTideLine';
  return geometry;
}

/** @returns {THREE.BufferGeometry} */
export function createGustStreakGeometry() {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  geometry.name = 'hazardGustStreak';
  return geometry;
}

/** @returns {THREE.BufferGeometry} */
export function createGustSignGeometry() {
  const geometry = new THREE.ConeGeometry(0.2, 0.55, 5);
  geometry.name = 'hazardGustSign';
  return geometry;
}

/**
 * Materials for every hazard kind. Active and idle states differ in finish.
 * @param {object|null} theme
 * @returns {Record<string, THREE.Material>}
 */
export function createHazardMaterials(theme) {
  const trim = theme?.trim ?? '#C5CEC9';
  const fascia = theme?.fascia ?? '#4F5A5E';
  const make = (name, options) => {
    const material = new THREE.MeshStandardMaterial(options);
    material.name = name;
    return material;
  };
  const tideLine = new THREE.MeshBasicMaterial({
    color: '#E8FBFF', transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false,
  });
  tideLine.name = 'hazard:tide:line';
  const gustStreak = new THREE.MeshBasicMaterial({
    color: '#F4FBFF', transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false,
  });
  gustStreak.name = 'hazard:gust:streak';
  return {
    conveyorActive: make('hazard:conveyor:active', {
      color: trim, roughness: 0.42, metalness: 0.4, emissive: '#FFD45E', emissiveIntensity: 0.25,
    }),
    conveyorIdle: make('hazard:conveyor:idle', {
      color: fascia, roughness: 0.72, metalness: 0.18,
    }),
    bouncePadActive: make('hazard:bouncePad:active', {
      color: '#FF6A3D', roughness: 0.3, metalness: 0.25, emissive: '#FF4D1A', emissiveIntensity: 0.55,
    }),
    bouncePadIdle: make('hazard:bouncePad:idle', {
      color: fascia, roughness: 0.62, metalness: 0.4,
    }),
    bounceSpring: make('hazard:bouncePad:spring', {
      color: trim, roughness: 0.35, metalness: 0.72,
    }),
    lavaActive: make('hazard:lava:active', {
      color: '#FF5B16', roughness: 0.22, metalness: 0.05, emissive: '#FF7A18',
      emissiveIntensity: 1.4, transparent: true, opacity: 0.92, side: THREE.DoubleSide,
    }),
    lavaIdle: make('hazard:lava:idle', {
      color: '#3A211D', roughness: 0.86, metalness: 0.05,
    }),
    tideWater: make('hazard:tide:water', {
      color: '#3DB8E8', roughness: 0.12, metalness: 0.08, emissive: '#1E7FB0',
      emissiveIntensity: 0.25, transparent: true, opacity: 0.62, side: THREE.DoubleSide,
      depthWrite: false,
    }),
    tideLine,
    gustStreak,
    gustSign: make('hazard:gust:sign', {
      color: '#FFC94A', roughness: 0.4, metalness: 0.2, emissive: '#FF9D1A', emissiveIntensity: 0.6,
    }),
  };
}

/** Supported pickup kinds in enum order. */
export const PICKUP_KINDS = Object.freeze([...ENUMS.PickupKind]);
