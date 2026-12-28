// Actor view: the six FUSE RIOT characters on the shared rig, one seat per
// player, with a true-radius floor ring, seven-segment seat digit, perk star
// and stun cogs. All geometry and materials are built once and shared.
import * as THREE from 'three';
import { BOMB, PLAYER } from '../../contracts/constants.js';
import { CHARACTERS } from '../../art/characters/index.js';
import {
  applyPose, buildModel, createRig, mergeParts, secondsOf, solvePose, yawOf,
} from '../../art/characters/rig.js';
import { paletteIndex } from '../../art/characters/kit.js';
import { createRim } from '../../art/shaders/fresnel.js';
import { assetsOf } from '../assets/index.js';
import { interpolateList } from '../interpolate.js';
import { listOf, unit, viewResources } from './common.js';
import {
  createCharacterRig, paintMask, paletteTones, readCharacter,
} from './character-art.js';

const RING_INNER = PLAYER.radius; // the true body radius, exactly
const RING_WIDTH = 0.065;
const RING_OUTER = RING_INNER + RING_WIDTH;
const RING_HEIGHT = 0.02;
const BELT_REACH = 0.05; // how far under a conveyor's top a player may stand and still get the ring on top of it
const DIGIT_CENTER_Z = RING_OUTER + 0.115;
const STAR_CENTER_Z = -(RING_OUTER + 0.115);
const RING_COLOR = '#F4EEDC';
const STAR_COLOR = '#FFD45E';
const COG_COLOR = '#C0C6D0';

const TAU = Math.PI * 2;

/** Non-finite numbers read as zero. */
const num = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);

/** Character palette index, folding unknown numbers into 0 or 1. */
function paletteOf(value) {
  return paletteIndex(value);
}

/**
 * Perk-ready rule for each character. The star on the ring is shown when this
 * returns true.
 * @param {object} player PlayerState-shaped object
 * @returns {boolean}
 */
export function perkReady(player) {
  if (!player || typeof player !== 'object') return false;
  const charId = player.charId;
  const carrying = Number.isInteger(player.carryingId);
  const pumpTicks = num(player.pumpTicks);
  switch (charId) {
    case 'tuggs':
      return num(player.perkCharges) > 0;
    case 'dob':
      return num(player.perkCooldown) === 0;
    case 'pipla':
      return carrying && pumpTicks >= BOMB.pumpTicks[2];
    case 'fenn':
      return carrying && pumpTicks < BOMB.pumpTicks[1];
    case 'gildy':
      return carrying && pumpTicks >= BOMB.pumpTicks[1] && pumpTicks < BOMB.pumpTicks[2];
    case 'mox':
      return player.action !== 'stunned';
    default:
      return false;
  }
}

// Seven-segment layout on the ground. Digit "up" points towards -Z so it reads
// upright from the camera, and the whole digit sits on the +Z side of the ring.
const SEGMENTS = Object.freeze({
  a: Object.freeze({ x: 0, v: 0.075, w: 0.085, d: 0.024 }),
  g: Object.freeze({ x: 0, v: 0, w: 0.085, d: 0.024 }),
  d: Object.freeze({ x: 0, v: -0.075, w: 0.085, d: 0.024 }),
  b: Object.freeze({ x: 0.042, v: 0.038, w: 0.024, d: 0.060 }),
  c: Object.freeze({ x: 0.042, v: -0.038, w: 0.024, d: 0.060 }),
  f: Object.freeze({ x: -0.042, v: 0.038, w: 0.024, d: 0.060 }),
  e: Object.freeze({ x: -0.042, v: -0.038, w: 0.024, d: 0.060 }),
});

const DIGIT_SEGMENTS = Object.freeze({
  1: Object.freeze(['b', 'c']),
  2: Object.freeze(['a', 'b', 'g', 'e', 'd']),
  3: Object.freeze(['a', 'b', 'g', 'c', 'd']),
  4: Object.freeze(['f', 'g', 'b', 'c']),
  5: Object.freeze(['a', 'f', 'g', 'c', 'd']),
  6: Object.freeze(['a', 'f', 'g', 'e', 'c', 'd']),
  7: Object.freeze(['a', 'b', 'c']),
  8: Object.freeze(['a', 'b', 'c', 'd', 'e', 'f', 'g']),
});

/**
 * A flat annular band on the XZ plane. The inner vertices are exactly at
 * RING_INNER; a dashed band leaves gaps for bots.
 * @param {boolean} dashed
 * @returns {THREE.BufferGeometry}
 */
function ringBandGeometry(dashed) {
  if (!dashed) {
    const geometry = new THREE.RingGeometry(RING_INNER, RING_OUTER, 40, 1);
    geometry.rotateX(-Math.PI / 2);
    geometry.name = 'seatRingBandSolid';
    return geometry;
  }
  const dashes = 16;
  const duty = 0.55;
  const positions = [];
  const normals = [];
  const push = (x, z) => {
    positions.push(x, 0, z);
    normals.push(0, 1, 0);
  };
  for (let i = 0; i < dashes; i++) {
    const a0 = (i / dashes) * TAU;
    const a1 = ((i + duty) / dashes) * TAU;
    const inner0 = [Math.cos(a0) * RING_INNER, Math.sin(a0) * RING_INNER];
    const outer0 = [Math.cos(a0) * RING_OUTER, Math.sin(a0) * RING_OUTER];
    const outer1 = [Math.cos(a1) * RING_OUTER, Math.sin(a1) * RING_OUTER];
    const inner1 = [Math.cos(a1) * RING_INNER, Math.sin(a1) * RING_INNER];
    push(...inner0); push(...outer0); push(...outer1);
    push(...inner0); push(...outer1); push(...inner1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.name = 'seatRingBandDashed';
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Flat box for one seven-segment bar at digit-local (x, v) mapped to world XZ.
 * @param {{ x: number, v: number, w: number, d: number }} segment
 * @returns {THREE.BufferGeometry}
 */
function segmentGeometry(segment) {
  const geometry = new THREE.BoxGeometry(segment.w, 0.012, segment.d);
  geometry.translate(segment.x, 0, DIGIT_CENTER_Z - segment.v);
  geometry.name = 'seatDigitSegment';
  return geometry;
}

/**
 * Merged ring and seven-segment digit for one seat and one seat kind.
 * @param {number} seat 1 to 8
 * @param {'human'|'bot'} kind
 * @returns {THREE.BufferGeometry}
 */
function buildSeatRingGeometry(seat, kind) {
  const parts = [{ geometry: ringBandGeometry(kind !== 'human'), color: RING_COLOR }];
  for (const key of DIGIT_SEGMENTS[seat]) {
    parts.push({ geometry: segmentGeometry(SEGMENTS[key]), color: RING_COLOR });
  }
  const merged = mergeParts(parts, [0, 0, 0]);
  merged.name = `seatRing:${seat}:${kind}`;
  for (const { geometry } of parts) geometry.dispose();
  return merged;
}

/**
 * Small four-pointed star lying flat on the XZ plane.
 * @param {number} outer
 * @returns {THREE.BufferGeometry}
 */
function starGeometry(outer = 0.085) {
  const inner = outer * 0.36;
  const positions = [];
  const normals = [];
  const colors = [];
  const tint = new THREE.Color(STAR_COLOR);
  const rim = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const r = i % 2 === 0 ? outer : inner;
    rim.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  for (let i = 0; i < 8; i++) {
    const a = rim[i];
    const b = rim[(i + 1) % 8];
    positions.push(0, 0, 0, a[0], 0, a[1], b[0], 0, b[1]);
    for (let k = 0; k < 3; k++) {
      normals.push(0, 1, 0);
      colors.push(tint.r, tint.g, tint.b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.name = 'perkStar';
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * A small gear used for the three stun cogs. The geometry carries its own
 * vertex colours so it can share a seat's metal material.
 * @returns {THREE.BufferGeometry}
 */
function cogGeometry() {
  const parts = [];
  const disc = new THREE.CylinderGeometry(0.075, 0.075, 0.035, 8, 1, false);
  disc.rotateX(Math.PI / 2);
  parts.push({ geometry: disc, color: COG_COLOR });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU;
    const tooth = new THREE.BoxGeometry(0.04, 0.05, 0.03);
    tooth.translate(0, 0.09, 0);
    tooth.rotateZ(a);
    parts.push({ geometry: tooth, color: STAR_COLOR });
  }
  const merged = mergeParts(parts, [0, 0, 0]);
  merged.name = 'stunCog';
  for (const { geometry } of parts) geometry.dispose();
  return merged;
}

/**
 * Creates the actors view.
 * @param {{ scene: object, textures: object, shadows: object, reducedMotion: boolean }} ctx
 */
export function createActorsView(ctx) {
  const { scene, shadows } = ctx;
  const res = viewResources(scene);
  const root = new THREE.Group();
  root.name = 'actors';
  root.userData = { view: 'actors' };
  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;

  const ownedGeometries = [];
  const ownedMaterials = [];

  /** @param {THREE.BufferGeometry} geometry */
  function ownGeometry(geometry) {
    res.addGeometry(geometry);
    ownedGeometries.push(geometry);
    return geometry;
  }

  /** @param {THREE.Material} material */
  function ownMaterial(material) {
    res.addMaterial(material);
    ownedMaterials.push(material);
    return material;
  }

  const rim = createRim();

  // Shared models: every character id in the registry, all five palettes.
  const models = new Map();
  for (const charId of Object.keys(CHARACTERS)) {
    for (const palette of [0, 1, 2, 3, 4]) {
      const model = buildModel(CHARACTERS[charId].spec(palette));
      for (const mesh of model.meshes) ownGeometry(mesh.geometry);
      models.set(`${charId}:${palette}`, model);
    }
  }

  // Shared ring/star/cog geometry and the single ring material.
  const ringGeometries = new Map();
  for (let seat = 1; seat <= 8; seat++) {
    for (const kind of ['human', 'bot']) {
      ringGeometries.set(`${seat}:${kind}`, ownGeometry(buildSeatRingGeometry(seat, kind)));
    }
  }
  const starGeo = ownGeometry(starGeometry());
  const cogGeo = ownGeometry(cogGeometry());

  const ringMaterial = ownMaterial(new THREE.MeshBasicMaterial({
    color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.9,
    side: THREE.DoubleSide, depthWrite: false,
  }));
  ringMaterial.name = 'actorSeatRing';

  /** @type {Map<number, object>} */
  const visuals = new Map();
  for (let id = 0; id < 8; id++) {
    const seat = id + 1;
    const painted = ownMaterial(new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.5, metalness: 0.08,
    }));
    painted.name = `actor:${id}:painted`;
    rim.apply(painted);
    const metal = ownMaterial(new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.4, metalness: 0.35,
    }));
    metal.name = `actor:${id}:metal`;
    rim.apply(metal);

    const group = new THREE.Group();
    group.name = `actor:${id}`;
    group.visible = false;
    group.userData = { type: 'actor', id, playerId: id, seat };

    const ringGroup = new THREE.Group();
    ringGroup.name = `seatRingGroup:${id}`;
    ringGroup.position.y = RING_HEIGHT;

    const ring = new THREE.Mesh(ringGeometries.get(`${seat}:bot`), ringMaterial);
    ring.name = `seatRing:${id}`;
    ring.castShadow = false;
    ring.userData = { type: 'seatRing', id, playerId: id, seat };

    const star = new THREE.Mesh(starGeo, ringMaterial);
    star.name = `perkStar:${id}`;
    star.position.set(0, 0, STAR_CENTER_Z);
    star.visible = false;
    star.castShadow = false;
    star.userData = { type: 'seatRingPerk', id, playerId: id, seat, ready: false };

    ringGroup.add(ring, star);
    group.add(ringGroup);

    const cogs = [];
    for (let i = 0; i < 3; i++) {
      const cog = new THREE.Mesh(cogGeo, metal);
      cog.name = `stunCog:${id}:${i}`;
      const a = (i / 3) * TAU;
      cog.position.set(Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28);
      cog.visible = false;
      cog.castShadow = false;
      cog.userData = { type: 'stunCog', id, playerId: id, seat };
      cogs.push(cog);
    }

    visuals.set(id, {
      id, seat, group, ringGroup, ring, star, cogs,
      materials: { painted, metal },
      rigs: new Map(),
      rig: null,
    });
  }

  let visibleCount = 0;
  let belts = []; // conveyor boxes of the loaded arena: their belts are drawn above the floor and would hide a ring
  /** @type {Map<string, object>} latched Version 2 art by character id */
  const characterV2 = new Map();

  /** Ring height above the feet: just over the belt for a player on a conveyor, else just over the floor. */
  function ringHeightAt(x, y, z) {
    for (const { min, max } of belts) {
      if (x >= min.x && x <= max.x && z >= min.z && z <= max.z
        && y >= min.y - BELT_REACH && y <= max.y + BELT_REACH) return max.y - y + RING_HEIGHT;
    }
    return RING_HEIGHT;
  }

  /**
   * Tags this seat's rig meshes for the renderer and shadow rules.
   * @param {object} visual
   * @param {object} rig
   */
  function decorateRig(visual, rig) {
    for (const mesh of rig.meshes) {
      const body = mesh.name === 'mesh_torso' || mesh.name === 'mesh_head'
        || mesh.isSkinnedMesh === true;
      mesh.castShadow = body || mesh.name === 'SM_Dob_Canopy';
      mesh.receiveShadow = false;
      mesh.userData = {
        type: body ? 'player' : 'playerPart',
        id: visual.id, playerId: visual.id, seat: visual.seat, part: mesh.name,
      };
    }
  }

  /**
   * Finds or builds the Version 1 rig for a character palette on this seat.
   * @param {object} visual
   * @param {string} charId
   * @param {number} palette
   * @returns {object}
   */
  function legacyRig(visual, charId, palette) {
    const key = `${charId}:${palette}`;
    let rig = visual.rigs.get(key);
    if (!rig) {
      rig = createRig(models.get(key), visual.materials);
      decorateRig(visual, rig);
      visual.rigs.set(key, rig);
    }
    return rig;
  }

  /**
   * Finds or builds the rig for a character palette on this seat. Rigs hold no
   * geometry or materials of their own, so this never touches the tracker.
   * @param {object} visual
   * @param {string} charId
   * @param {number} palette
   * @returns {object}
   */
  function rigFor(visual, charId, palette) {
    let rig = null;
    const art = characterV2.get(charId);
    if (art) {
      const key = `${charId}:v2:${palette}`;
      rig = visual.rigs.get(key);
      if (!rig) {
        const geometry = art.geometries.get(palette) ?? art.geometries.get(0);
        const rigidGeometry = art.source.rigid
          ? (art.rigidGeometries.get(palette) ?? art.rigidGeometries.get(0))
          : undefined;
        const rigidMaterial = art.rigidMaterials
          ? art.rigidMaterials.get(visual.id)
          : undefined;
        rig = createCharacterRig(
          art.source,
          geometry,
          art.materials.get(visual.id),
          rigidGeometry,
          rigidMaterial,
        );
        if (rig) {
          decorateRig(visual, rig);
          visual.rigs.set(key, rig);
        }
      }
    }
    if (!rig) rig = legacyRig(visual, charId, palette);
    if (visual.rig !== rig) {
      if (visual.rig?.root.parent) visual.rig.root.parent.remove(visual.rig.root);
      visual.rig = rig;
      visual.group.add(rig.root);
      rig.root.visible = visual.group.visible !== false;
      for (const cog of visual.cogs) rig.joints.pivot_fx_crown.add(cog);
    }
    return rig;
  }

  /**
   * Builds and registers one character's Version 2 geometries and per-seat
   * material clones. Returns null when any required input is missing.
   * @param {object|null} assets
   * @param {string} charId
   * @returns {object|null}
   */
  function buildCharacterV2(assets, charId) {
    const source = readCharacter(assets, charId);
    if (!source) return null;
    const geometries = new Map();
    const rigidGeometries = source.rigid ? new Map() : null;
    const materials = new Map();
    const rigidMaterials = source.rigid ? new Map() : null;
    const createdGeometries = [];
    const createdMaterials = [];
    const discard = () => {
      for (const geometry of createdGeometries) geometry.dispose();
      for (const material of createdMaterials) material.dispose();
    };
    try {
      for (let palette = 0; palette < 5; palette++) {
        const tones = paletteTones(charId, palette);
        if (!tones) {
          discard();
          return null;
        }
        const geometry = paintMask(source.skin, tones);
        if (!geometry) {
          discard();
          return null;
        }
        createdGeometries.push(geometry);
        geometries.set(palette, geometry);
        if (rigidGeometries) {
          const rigidGeometry = paintMask(source.rigid, tones);
          if (!rigidGeometry) {
            discard();
            return null;
          }
          createdGeometries.push(rigidGeometry);
          rigidGeometries.set(palette, rigidGeometry);
        }
      }
      for (const visual of visuals.values()) {
        const material = source.skin.material.clone();
        createdMaterials.push(material);
        material.name = `actor:${visual.id}:${charId}V2`;
        material.vertexColors = true;
        rim.apply(material);
        materials.set(visual.id, material);
        if (rigidMaterials) {
          const rigidMaterial = source.rigid.material.clone();
          createdMaterials.push(rigidMaterial);
          rigidMaterial.name = `actor:${visual.id}:${charId}V2:canopy`;
          rigidMaterial.vertexColors = true;
          rim.apply(rigidMaterial);
          rigidMaterials.set(visual.id, rigidMaterial);
        }
      }
    } catch (_error) {
      discard();
      return null;
    }
    for (const geometry of createdGeometries) ownGeometry(geometry);
    for (const material of createdMaterials) ownMaterial(material);
    return {
      source,
      geometries,
      rigidGeometries,
      materials,
      rigidMaterials,
    };
  }

  /** @param {object} visual @param {boolean} shown */
  function setShown(visual, shown) {
    visual.group.visible = shown;
    visual.ringGroup.visible = shown;
    if (visual.rig) visual.rig.root.visible = shown;
    if (!shown) {
      visual.star.visible = false;
      for (const cog of visual.cogs) cog.visible = false;
    }
  }

  /** @param {object|null} curr @param {number|undefined} carryingId */
  function bombFor(curr, carryingId) {
    if (!Number.isFinite(carryingId)) return null;
    const bombs = listOf(curr?.bombs);
    for (const bomb of bombs) {
      if (bomb && bomb.id === carryingId) return bomb;
    }
    return null;
  }

  /**
   * Reloads the view for an arena. Geometry and materials stay shared; only
   * the rim's arena tint and the seat visibility reset.
   * @param {object|null} arena
   * @param {object} [_theme]
   */
  function load(arena, _theme) {
    if (disposed) return;
    rim.setArena(arena?.id ?? 'graybox');
    const assets = assetsOf(scene);
    for (const charId of Object.keys(CHARACTERS)) {
      if (characterV2.has(charId)) continue;
      const art = buildCharacterV2(assets, charId);
      if (art) characterV2.set(charId, art);
    }
    belts = listOf(arena?.hazards).filter((hazard) => hazard.kind === 'conveyor');
    for (const visual of visuals.values()) {
      if (visual.group.parent === root) root.remove(visual.group);
      setShown(visual, false);
    }
    visibleCount = 0;
    res.setPooled?.('actors', 0);
  }

  /** @param {object} [frame] */
  function update(frame = {}) {
    if (disposed) return;
    const prev = frame.prev ?? null;
    const curr = frame.curr ?? null;
    const alpha = unit(frame.alpha);
    const players = curr ? interpolateList(prev?.players, listOf(curr.players), alpha) : [];
    const seconds = secondsOf((Number.isFinite(curr?.tick) ? curr.tick : 1) - 1, alpha);
    rim.setZoom(frame.zoom);

    const seen = new Set();
    let count = 0;

    for (const player of players) {
      const visual = visuals.get(player?.id);
      if (!visual) continue;
      seen.add(player.id);
      if (player.active !== true) {
        if (visual.group.parent !== root) root.add(visual.group);
        setShown(visual, false);
        continue;
      }
      if (player.alive !== true) {
        if (visual.group.parent === root) root.remove(visual.group);
        setShown(visual, false);
        continue;
      }

      if (visual.group.parent !== root) root.add(visual.group);
      setShown(visual, true);

      const charId = CHARACTERS[player.charId] ? player.charId : 'tuggs';
      const palette = paletteOf(player.palette);
      const rig = rigFor(visual, charId, palette);

      const pos = player.pos ?? { x: 0, y: 0, z: 0 };
      const x = num(pos.x);
      const y = num(pos.y);
      const z = num(pos.z);
      visual.group.position.set(x, y, z);
      visual.ringGroup.position.y = ringHeightAt(x, y, z);

      const bomb = bombFor(curr, player.carryingId);
      const pose = solvePose(player, { seconds, reducedMotion, bomb });
      applyPose(rig, pose);
      rig.root.rotation.y = yawOf(player.facing);
      CHARACTERS[charId].tell(rig, pose, reducedMotion);

      const glowAmount = num(pose.glow?.amount);
      const glowColor = pose.glow?.color ?? '#000000';
      visual.materials.painted.emissive.set(glowColor);
      visual.materials.painted.emissiveIntensity = glowAmount;
      visual.materials.metal.emissive.set(glowColor);
      visual.materials.metal.emissiveIntensity = glowAmount;
      const art = characterV2.get(charId);
      if (art) {
        const material = art.materials.get(visual.id);
        if (material) {
          material.emissive.set(glowColor);
          material.emissiveIntensity = glowAmount;
        }
        const rigidMaterial = art.rigidMaterials?.get(visual.id);
        if (rigidMaterial) {
          rigidMaterial.emissive.set(glowColor);
          rigidMaterial.emissiveIntensity = glowAmount;
        }
      }

      const showCogs = pose.crown?.cogs === true;
      for (const cog of visual.cogs) cog.visible = showCogs;

      const ready = perkReady(player.charId === charId ? player : { ...player, charId });
      visual.star.visible = ready;
      visual.star.userData.ready = ready;

      const kind = player.kind === 'human' ? 'human' : 'bot';
      const ringGeometry = ringGeometries.get(`${visual.seat}:${kind}`);
      if (visual.ring.geometry !== ringGeometry) visual.ring.geometry = ringGeometry;
      visual.ring.userData.kind = kind;

      if (shadows?.project) {
        shadows.project(`player:${player.id}`, { x, y, z }, PLAYER.radius * 1.35, {
          source: 'player', fromY: y,
        });
      }
      count += 1;
    }

    for (const [id, visual] of visuals) {
      if (!seen.has(id)) {
        if (visual.group.parent === root) root.remove(visual.group);
        setShown(visual, false);
      }
    }
    visibleCount = count;
    res.setPooled?.('actors', reducedMotion ? count : visibleCount);
  }

  /** @param {boolean} on */
  function setReducedMotion(on) {
    reducedMotion = on === true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const visual of visuals.values()) {
      for (const rig of visual.rigs.values()) {
        if (rig && rig.skeleton && typeof rig.skeleton.dispose === 'function') {
          rig.skeleton.dispose();
        }
      }
      if (visual.group.parent === root) root.remove(visual.group);
      visual.group.clear();
      visual.ringGroup.clear();
      visual.rigs.clear();
      visual.rig = null;
    }
    visuals.clear();
    if (root.parent) root.parent.remove(root);
    root.clear();
    for (const geometry of ownedGeometries) res.releaseGeometry(geometry);
    for (const material of ownedMaterials) res.releaseMaterial(material);
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
    ringGeometries.clear();
    models.clear();
    characterV2.clear();
    res.setPooled?.('actors', 0);
  }

  return { root, load, update, setReducedMotion, dispose };
}
