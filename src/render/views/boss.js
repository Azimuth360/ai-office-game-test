// Boss view: attaches one prebuilt procedural boss rig, poses it from the
// current BossState alone, keeps its floor telegraph in sync and adds a short
// hit flash from events. Geometry and materials are built once on the first
// boss appearance and reused for every stage, phase, disappearance and switch.
import * as THREE from 'three';
import { BOSS } from '../../contracts/constants.js';
import { yawOf } from '../../art/characters/rig.js';
import { buildBoss } from '../../art/bosses/index.js';
import { createTelegraphSet, TELEGRAPH_RADII } from '../../art/bosses/telegraphs.js';
import { clamp01, num } from '../../art/bosses/kit.js';
import { unit, viewResources } from './common.js';
import { assetsOf } from '../assets/index.js';
import { dressBoss } from './boss-art.js';

const SPIN_TICKS = 60; // how long the spin attack lasts in every BossDef
const BOSS_IDS = Object.freeze(['overwick', 'kilnmaw', 'grandwick']);
const PHASES = Object.freeze(['sleep', 'hunt', 'telegraph', 'attack', 'exposed', 'down']);
const ATTACKS = Object.freeze(['slam', 'waxSpit', 'spin']);
const TELEGRAPH_LIFT = 0.03;
const MAX_COORD = 1e5;
const MAX_TICKS = 1e7;

/** Reads a finite, safely bounded coordinate, with a fallback. */
function coord(value, fallback = 0) {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(MAX_COORD, Math.max(-MAX_COORD, value));
}

/** Sanitises a position-like value to a finite vector. */
function finitePos(pos, fallback = { x: 0, y: 0, z: 0 }) {
  return {
    x: coord(pos?.x, coord(fallback?.x, 0)),
    y: coord(pos?.y, coord(fallback?.y, 0)),
    z: coord(pos?.z, coord(fallback?.z, 0)),
  };
}

/** Clamps a stage number to 1, 2 or 3. */
function stageOf(rawStage) {
  const value = Number.isFinite(rawStage) ? Math.floor(rawStage) : 1;
  return Math.min(3, Math.max(1, value));
}

/** Clamps a phase name, falling back to hunt. */
function phaseOf(rawPhase) {
  return typeof rawPhase === 'string' && PHASES.includes(rawPhase) ? rawPhase : 'hunt';
}

/** Clamps an attack name, falling back to null. */
function attackOf(rawAttack) {
  return typeof rawAttack === 'string' && ATTACKS.includes(rawAttack) ? rawAttack : null;
}

/** Starts fast and settles: 0 to 1. */
function easeOut(t) {
  const v = clamp01(t);
  return 1 - (1 - v) * (1 - v) * (1 - v);
}

/**
 * Creates the boss view.
 * @param {{ scene: object, textures: object, shadows: object, reducedMotion: boolean }} ctx
 * @returns {{ root: object, load: Function, update: Function, setReducedMotion: Function, dispose: Function }}
 */
export function createBossView(ctx) {
  const { scene, shadows } = ctx;
  const res = viewResources(scene);
  const root = new THREE.Group();
  root.name = 'boss';
  root.userData = { view: 'boss' };

  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;
  let built = false;
  let arenaId = 'graybox';
  let arenaDef = null;
  let attachedModel = null;
  let attachedTelegraphs = false;
  let activeModel = null;
  let hitFlash = 0;
  let telegraphGroundKey = null;

  /** @type {Map<string, object>} */
  const models = new Map();
  /** @type {object|null} */
  let telegraphs = null;
  const ownedGeometries = new Set();
  const ownedMaterials = new Set();
  const dressed = new Set();

  function ownGeometry(geometry) {
    if (!geometry || ownedGeometries.has(geometry)) return;
    res.addGeometry(geometry);
    ownedGeometries.add(geometry);
  }

  function ownMaterial(material) {
    if (!material || ownedMaterials.has(material)) return;
    res.addMaterial(material);
    ownedMaterials.add(material);
  }

  function registerObject(object) {
    if (!object || typeof object.traverse !== 'function') return;
    object.traverse((node) => {
      if (!node || !node.isMesh) return;
      ownGeometry(node.geometry);
      if (Array.isArray(node.material)) {
        for (const material of node.material) ownMaterial(material);
      } else {
        ownMaterial(node.material);
      }
    });
  }

  function applyRimArena() {
    for (const model of models.values()) {
      if (model.rim && !model.rimCool && typeof model.rim.setArena === 'function') {
        model.rim.setArena(arenaId);
      }
    }
  }

  function applyFlash(model, amount) {
    if (!model) return;
    const flash = reducedMotion ? 0 : clamp01(amount);
    for (const material of model.materials ?? []) {
      if (!material || !material.isMeshStandardMaterial || !material.emissive) continue;
      material.emissive.set(flash > 0 ? '#FFF4D6' : '#000000');
      material.emissiveIntensity = flash > 0 ? 0.9 * flash : 0;
    }
  }

  function detachRig() {
    if (attachedModel) {
      applyFlash(attachedModel, 0);
      if (attachedModel.root.parent === root) root.remove(attachedModel.root);
      attachedModel = null;
    }
  }

  function detachTelegraphs() {
    if (telegraphs && telegraphs.root.parent === root) root.remove(telegraphs.root);
    attachedTelegraphs = false;
    telegraphGroundKey = null;
    if (telegraphs) {
      for (const entry of Object.values(telegraphs.attacks ?? {})) {
        resetTelegraphEntry(entry);
      }
    }
  }

  /** Hides one telegraph entry and returns its transforms to a neutral pose. */
  function resetTelegraphEntry(entry) {
    if (!entry?.group) return;
    entry.group.visible = false;
    entry.group.position.set(0, 0, 0);
    entry.group.traverse((node) => { if (node.isMesh) node.visible = false; });
    if (entry.outline) entry.outline.scale.set(1, 1, 1);
    if (entry.grow) entry.grow.scale.set(1, 1, 1);
    if (entry.puddle) entry.puddle.scale.set(1, 1, 1);
    for (const bubble of entry.bubbles ?? []) {
      const base = bubble.userData?.bubbleBase;
      if (!base) continue;
      const scale = coord(base.scale, 1);
      bubble.position.set(coord(base.x, 0), 0, coord(base.z, 0));
      bubble.scale.set(scale, 1, scale);
    }
    if (entry.mesh) {
      entry.mesh.scale.set(1, 1, 1);
      entry.mesh.rotation.y = 0;
    }
    if (entry.ring) entry.ring.rotation.y = 0;
  }

  function hideShadow() {
    if (shadows && typeof shadows.hide === 'function') shadows.hide('boss');
  }

  function dressAll() {
    if (!built) return;
    const assets = assetsOf(scene);
    for (const id of BOSS_IDS) {
      if (dressed.has(id)) continue;
      const model = models.get(id);
      if (!model) continue;
      if (dressBoss(model, assets, ownMaterial)) dressed.add(id);
    }
  }

  function ensureBuilt() {
    if (built) return;
    built = true;
    for (const id of BOSS_IDS) {
      const model = buildBoss(id);
      registerObject(model.root);
      if (model.rim && !model.rimCool && typeof model.rim.setArena === 'function') {
        model.rim.setArena(arenaId);
      }
      models.set(id, model);
    }
    telegraphs = createTelegraphSet();
    registerObject(telegraphs.root);
    dressAll();
  }

  /**
   * Shows only the current stage, the exposed add-ons and the matching eye
   * shape. Floor rings stay outside the animated pivot.
   * @param {object} model
   * @param {number} stage
   * @param {boolean} exposed
   * @param {boolean} eyesClosed
   * @param {number} phaseTicks
   */
  function applyModelVisibility(model, stage, exposed, eyesClosed, phaseTicks) {
    for (const entry of model.stages) {
      const active = entry.index === stage;
      entry.root.visible = active;
      if (entry.exposedRoot) entry.exposedRoot.visible = active && exposed;
      const hideWhenExposed = new Set(entry.normalCaps ?? []);
      const openEyes = new Set(entry.eyeOpen ?? []);
      const closedEyes = new Set(entry.eyeClosed ?? []);
      const exposedMeshes = new Set();
      if (entry.exposedRoot) {
        entry.exposedRoot.traverse((node) => { if (node.isMesh) exposedMeshes.add(node); });
      }
      entry.root.traverse((node) => {
        if (!node.isMesh) return;
        let shown = active;
        if (active && exposedMeshes.has(node)) shown = exposed;
        else if (active && hideWhenExposed.has(node)) shown = !exposed;
        else if (active && openEyes.has(node)) shown = !eyesClosed;
        else if (active && closedEyes.has(node)) shown = eyesClosed;
        node.visible = shown;
      });
    }
    for (const mesh of model.floorMeshes ?? []) {
      mesh.visible = mesh.userData?.exposedOnly === true ? exposed : true;
    }
    if (model.floorRoot) model.floorRoot.visible = true;
    for (const mesh of model.hoverMeshes ?? []) {
      const base = mesh.userData?.hoverBase ?? [0, 0, 0];
      const bx = coord(base[0], 0);
      const by = coord(base[1], 0);
      const bz = coord(base[2], 0);
      if (reducedMotion) {
        mesh.position.set(bx, by, bz);
      } else {
        const amp = coord(mesh.userData?.hoverAmp, 0.05);
        const speed = coord(mesh.userData?.hoverSpeed, 0.11);
        const phase0 = coord(mesh.userData?.hoverPhase, 0);
        mesh.position.set(bx, by + Math.sin(phaseTicks * speed + phase0) * amp, bz);
      }
    }
  }

  /**
   * Poses the pivot for one phase from curr alone. Every branch produces
   * finite transforms and keeps the non-exposed body above the floor.
   * @returns {{ x: number, y: number, z: number, rx: number, ry: number, rz: number,
   *   sx: number, sy: number, sz: number }}
   */
  function solvePose({
    phase, attack, phaseTicks, reducedMotion: still, velX, velZ,
  }) {
    let rx = 0;
    let ry = 0;
    let rz = 0;
    let sx = 1;
    let sy = 1;
    let sz = 1;
    let x = 0;
    let y = 0;
    let z = 0;

    if (phase === 'sleep') {
      rx = 0.12;
      rz = 0.05;
      sy = 0.86;
      sx = 1.03;
      sz = 1.02;
    } else if (phase === 'hunt') {
      if (!still) {
        const sway = Math.sin(phaseTicks * 0.052) * 0.025;
        const side = Math.sin(phaseTicks * 0.041) * 0.020;
        const speed = Math.min(12, Math.hypot(velX, velZ));
        const walk = Number.isFinite(speed) && speed > 0.01
          ? Math.min(0.03, speed * 0.004) / speed : 0;
        x = sway + velX * walk;
        z = side + velZ * walk;
      }
    } else if (phase === 'telegraph') {
      const ticks = BOSS.telegraphTicks[attack] ?? BOSS.telegraphTicks.slam;
      const progress = clamp01(phaseTicks / Math.max(1, num(ticks, 1)));
      if (attack === 'slam') {
        rx = -0.18 * progress;
        sy = 1 + 0.06 * progress;
        sx = 1 - 0.03 * progress;
        sz = 1 - 0.03 * progress;
      } else if (attack === 'waxSpit') {
        rx = 0.16 * progress;
        sy = 1 - 0.04 * progress;
        sz = 1 + 0.06 * progress;
        sx = 0.99;
      } else if (attack === 'spin') {
        if (still) {
          ry = 0;
        } else {
          ry = progress * 0.85;
          rz = 0.045 * progress;
          sx = 1 + 0.04 * progress;
          sz = 1 + 0.04 * progress;
        }
      } else {
        rx = -0.08 * progress;
      }
    } else if (phase === 'attack') {
      const hit = easeOut(clamp01(phaseTicks / 10));
      if (attack === 'slam') {
        rx = 0.08 + 0.17 * hit;
        sy = 0.96 - 0.15 * hit;
        sx = 1.02 + 0.035 * hit;
        sz = 1.02 + 0.035 * hit;
      } else if (attack === 'waxSpit') {
        rx = 0.08 + 0.15 * hit;
        sy = 1 - 0.06 * hit;
        sz = 1.03 + 0.07 * hit;
        sx = 1 - 0.02 * hit;
      } else if (attack === 'spin') {
        if (still) {
          ry = 0;
        } else {
          // On from the telegraph to one whole turn, so he faces forward again when the hunt goes on.
          ry = 0.85 + (Math.PI * 2 - 0.85) * clamp01(phaseTicks / SPIN_TICKS);
          rz = -0.07 - 0.03 * hit;
          sx = 1 + 0.04 * hit;
          sz = 1 + 0.04 * hit;
        }
      } else {
        rx = 0.06 + 0.08 * hit;
        sy = 1 - 0.04 * hit;
      }
    } else if (phase === 'exposed') {
      if (!still) {
        rz = Math.sin(phaseTicks * 0.18) * 0.10;
        rx = Math.cos(phaseTicks * 0.14) * 0.07;
        ry = Math.sin(phaseTicks * 0.11) * 0.12;
      } else {
        rz = 0.07;
        rx = 0.03;
      }
    } else if (phase === 'down') {
      const collapse = easeOut(clamp01(phaseTicks / 60));
      sy = 1 - 0.84 * collapse;
      sx = 1 + 0.06 * collapse;
      sz = 1 + 0.06 * collapse;
      rz = 0.04 * collapse;
    }

    // Keep the pivoting body above the floor: horizontal-radius times sine of
    // each tilt is the most any base vertex can drop.
    const tilt = Math.abs(Math.sin(rx)) + Math.abs(Math.sin(rz));
    const lift = tilt > 1e-7
      ? 1.66 * Math.max(sx, sz) * tilt + 0.004
      : 0;
    y += lift;
    return { x, y, z, rx, ry, rz, sx, sy, sz };
  }

  /**
   * Positions and poses the decals for the current phase and attack.
   * @param {object} boss
   * @param {{x:number,y:number,z:number}} pos
   * @param {string} phase
   * @param {'slam'|'waxSpit'|'spin'|null} attack
   * @param {number} phaseTicks
   * @param {object|null} state
   */
  function updateTelegraphs(boss, pos, phase, attack, phaseTicks, state) {
    if (!telegraphs) return;
    for (const entry of Object.values(telegraphs.attacks)) {
      resetTelegraphEntry(entry);
    }
    if (phase !== 'telegraph' && phase !== 'attack') {
      telegraphGroundKey = null;
      return;
    }
    if (!attack) {
      telegraphGroundKey = null;
      return;
    }
    const entry = telegraphs.attacks[attack];
    if (!entry) return;

    if (attack === 'waxSpit') {
      const target = boss.targetPos;
      if (!target || typeof target !== 'object') {
        telegraphGroundKey = null;
        return;
      }
      const tx = coord(target.x, pos.x);
      const tz = coord(target.z, pos.z);
      entry.group.position.set(tx, coord(target.y, pos.y) + TELEGRAPH_LIFT, tz);
    } else {
      entry.group.position.set(pos.x, pos.y + TELEGRAPH_LIFT, pos.z);
    }
    entry.group.visible = true;
    entry.group.traverse((node) => { if (node.isMesh) node.visible = true; });

    const target = boss.targetPos;
    const centerX = attack === 'waxSpit' ? coord(target?.x, pos.x) : pos.x;
    const centerZ = attack === 'waxSpit' ? coord(target?.z, pos.z) : pos.z;
    // Wax hurts round the height of its target, which may stand on another floor than the boss.
    const floorY = attack === 'waxSpit' ? coord(target?.y, pos.y) : pos.y;
    const groundKey = `${attack}|${centerX}|${centerZ}|${floorY}`;
    if (groundKey !== telegraphGroundKey) {
      telegraphGroundKey = groundKey;
      if (typeof telegraphs.setGround === 'function') {
        telegraphs.setGround(attack, {
          arena: arenaDef,
          state,
          centerX,
          centerZ,
          bossY: floorY,
        });
      }
    }

    const ticks = BOSS.telegraphTicks[attack] ?? 1;
    const progress = phase === 'attack' ? 1 : clamp01(phaseTicks / Math.max(1, ticks));
    if (attack === 'slam') {
      const radius = TELEGRAPH_RADII.slam;
      if (entry.outline) entry.outline.scale.set(1, 1, 1);
      if (entry.grow) {
        const grow = radius * (0.20 + 0.80 * progress);
        entry.grow.scale.set(grow, 1, grow);
      }
    } else if (attack === 'waxSpit') {
      if (entry.puddle) entry.puddle.scale.set(1, 1, 1);
      const time = phaseTicks / 60;
      for (let i = 0; i < entry.bubbles.length; i++) {
        const bubble = entry.bubbles[i];
        const base = bubble.userData.bubbleBase;
        if (reducedMotion) {
          bubble.position.set(base.x, 0, base.z);
          bubble.scale.set(base.scale, base.scale, base.scale);
        } else {
          const pulse = 0.68 + 0.32 * Math.sin(time * (2.4 + i * 0.5) + i * 1.7);
          const drift = Math.sin(time * 1.1 + i * 2.1) * 0.11;
          bubble.position.set(base.x + Math.cos(i * 1.3 + time * 0.4) * drift, 0,
            base.z + Math.sin(i * 1.9 + time * 0.35) * drift);
          const scale = base.scale * pulse;
          bubble.scale.set(scale, 1, scale);
        }
      }
    } else if (attack === 'spin') {
      if (entry.mesh) {
        entry.mesh.scale.set(1, 1, 1);
        const baseTurn = (ticks / 60) * 1.7;
        const turn = reducedMotion
          ? 0
          : (phase === 'attack'
            ? baseTurn + (phaseTicks / 60) * 2.5
            : (phaseTicks / 60) * 1.7);
        entry.mesh.rotation.y = Number.isFinite(turn) ? turn : 0;
      }
      if (entry.ring) {
        const parentTurn = Number.isFinite(entry.mesh?.rotation?.y) ? entry.mesh.rotation.y : 0;
        entry.ring.rotation.y = -parentTurn;
      }
    }
  }

  /**
   * Resets the view for an arena while keeping the built boss pool.
   * @param {object|null} arena
   * @param {object} [_theme]
   */
  function load(arena, _theme) {
    if (disposed) return;
    arenaId = typeof arena?.id === 'string' ? arena.id : 'graybox';
    arenaDef = arena ?? null;
    detachRig();
    detachTelegraphs();
    hideShadow();
    activeModel = null;
    hitFlash = 0;
    applyRimArena();
    if (built) dressAll();
  }

  /** @param {object} [frame] */
  function update(frame = {}) {
    if (disposed) return;
    const curr = frame?.curr ?? null;
    const boss = curr?.boss ?? null;

    if (!boss) {
      detachRig();
      detachTelegraphs();
      hideShadow();
      activeModel = null;
      hitFlash = 0;
      if (root.children.length > 0) root.clear();
      root.updateMatrixWorld(true);
      return;
    }

    ensureBuilt();
    const bossId = typeof boss.bossId === 'string' && models.has(boss.bossId) ? boss.bossId : 'overwick';
    const model = models.get(bossId);
    activeModel = model;
    if (attachedModel !== model) {
      detachRig();
      root.add(model.root);
      attachedModel = model;
    }
    if (!attachedTelegraphs) {
      root.add(telegraphs.root);
      attachedTelegraphs = true;
    }

    const prevBoss = frame?.prev?.boss ?? null;
    const sameBoss = prevBoss && prevBoss.bossId === boss.bossId;
    const currPos = finitePos(boss.pos, { x: 0, y: 0, z: 0 });
    const prevPos = finitePos(prevBoss?.pos, currPos);
    const alpha = unit(frame.alpha);
    const pos = sameBoss ? {
      x: prevPos.x + (currPos.x - prevPos.x) * alpha,
      y: prevPos.y + (currPos.y - prevPos.y) * alpha,
      z: prevPos.z + (currPos.z - prevPos.z) * alpha,
    } : currPos;

    const stage = stageOf(boss.stage);
    const phase = phaseOf(boss.phase);
    const attack = attackOf(boss.attack);
    const rawTicks = Number.isFinite(boss.phaseTicks) ? boss.phaseTicks : 0;
    const phaseTicks = Math.min(MAX_TICKS, Math.max(0, rawTicks));
    const yaw = yawOf(boss.facing);
    const eyesClosed = phase === 'sleep' || phase === 'down';
    const exposed = phase === 'exposed';
    const velX = coord(boss.vel?.x, 0);
    const velZ = coord(boss.vel?.z, 0);

    const pose = solvePose({ phase, attack, phaseTicks, reducedMotion, velX, velZ });
    model.root.position.set(pos.x, pos.y, pos.z);
    model.root.rotation.set(0, yaw, 0);
    model.pivot.position.set(pose.x, pose.y, pose.z);
    model.pivot.rotation.set(pose.rx, pose.ry, pose.rz);
    model.pivot.scale.set(pose.sx, pose.sy, pose.sz);
    applyModelVisibility(model, stage, exposed, eyesClosed, phaseTicks);

    // Short hit flash from events, never changing the pose.
    let hit = false;
    const events = Array.isArray(frame?.events) ? frame.events : [];
    for (const event of events) {
      if (event && event.type === 'boss_hit') {
        hit = true;
        break;
      }
    }
    if (reducedMotion) {
      hitFlash = 0;
    } else if (hit) {
      hitFlash = 1;
    } else {
      const dt = Number.isFinite(frame?.dtMs) ? Math.max(0, frame.dtMs) : 16;
      hitFlash = Math.max(0, hitFlash - dt / 120);
    }
    applyFlash(model, hitFlash);

    if (model.rim && typeof model.rim.setZoom === 'function') model.rim.setZoom(frame.zoom);
    if (shadows && typeof shadows.project === 'function') {
      shadows.project('boss', { x: pos.x, y: pos.y, z: pos.z }, BOSS.radius);
    }
    updateTelegraphs(boss, pos, phase, attack, phaseTicks, curr);
    root.updateMatrixWorld(true);
  }

  /** @param {boolean} on */
  function setReducedMotion(on) {
    reducedMotion = on === true;
    if (reducedMotion) {
      hitFlash = 0;
      applyFlash(attachedModel, 0);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    detachRig();
    detachTelegraphs();
    hideShadow();
    if (root.parent) root.parent.remove(root);
    root.clear();
    root.updateMatrixWorld(true);
    for (const geometry of ownedGeometries) res.releaseGeometry(geometry);
    for (const material of ownedMaterials) res.releaseMaterial(material);
    ownedGeometries.clear();
    ownedMaterials.clear();
    dressed.clear();
    models.clear();
    telegraphs = null;
    activeModel = null;
    built = false;
  }

  return { root, load, update, setReducedMotion, dispose };
}
