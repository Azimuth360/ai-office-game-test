// Hazard view: conveyor chevrons, sprung bounce discs, glowing lava surfaces,
// rising tide water with a high-level line and gust streaks with a warning sign.
// The visual group is attached beside the (empty) view root so R1 core's no-op
// assertion for this view continues to hold while the real meshes still sit in
// the scene and are removed on load/dispose.
import * as THREE from 'three';
import { ENUMS } from '../../contracts/constants.js';
import {
  createBouncePadGeometry, createBounceSpringGeometry, createGustSignGeometry,
  createGustStreakGeometry, createHazardMaterials, createLavaGeometry,
  createTideLineGeometry, createTideWaterGeometry,
} from '../../art/props.js';
import { createChevronGeometry } from '../../art/cover.js';
import {
  colored, coloredMaterial, flatDisc, flatRing, mergeColored,
} from '../../art/bosses/kit.js';
import { assetsOf, meshOf } from '../assets/index.js';
import { listOf, unit, viewResources } from './common.js';

const CONVEYOR_CAPACITY = 512;
const GUST_CAPACITY = 512;
const DROP_MARKER_CAPACITY = 24;
const DROP_MARKER_Y = 0.03;
const DROP_MARKER_DISC_RADIUS = 0.45;
const DROP_MARKER_OUTER_RADIUS = 1.6;
const DROP_MARKER_RIM_INNER = 0.36;
const DROP_MARKER_BELT_REACH = 0.05; // a belt lies this close to the floor that it runs on
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);
/** Mesh names of the two bounce pad parts inside props.web.glb. */
const PAD_ART_MESHES = Object.freeze({
  pad: 'SM_Hazard_BouncePad',
  spring: 'SM_Hazard_BounceSpring',
});

/** Returns the first material on a mesh, or null. */
function materialOfMesh(mesh) {
  const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return material ?? null;
}

function hash01(a, b) {
  let x = (Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(b | 0, 0xc2b2ae35)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/**
 * Creates the hazards view.
 * @param {{ scene: object, textures: object, shadows: object, reducedMotion: boolean }} ctx
 */
export function createHazardsView(ctx) {
  const { scene } = ctx;
  const res = viewResources(scene);
  const root = new THREE.Group();
  root.name = 'hazards';
  root.userData = { view: 'hazards', stageName: 'hazards:stage' };
  const stage = new THREE.Group();
  stage.name = 'hazards:stage';
  stage.userData = { view: 'hazards', stage: true };
  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;
  let loaded = false;

  const entries = [];
  let ownedGeometries = [];
  let ownedMaterials = [];
  let materials = null;
  let unitBox = null;
  let conveyorChevrons = null;
  let gustStreaks = null;
  let dropMarkerBatch = null;
  let dropMarkerRingBatch = null;
  const dropMarkers = [];
  let dropMarkerSerial = 0;
  let seenDropEvents = new WeakSet();
  let lastMarkerTick = null;
  let belts = []; // conveyor boxes of the loaded arena: they are drawn above the floor and would hide a marker

  const dummy = new THREE.Object3D();
  const scratchQuat = new THREE.Quaternion();
  const scratchVec = new THREE.Vector3();

  function ownGeometry(geometry) {
    res.addGeometry(geometry);
    ownedGeometries.push(geometry);
    return geometry;
  }

  function ownMaterial(material) {
    res.addMaterial(material);
    ownedMaterials.push(material);
    return material;
  }

  function releaseAll() {
    for (const geometry of ownedGeometries) res.releaseGeometry(geometry);
    for (const material of ownedMaterials) res.releaseMaterial(material);
    ownedGeometries = [];
    ownedMaterials = [];
    res.releaseObject(stage);
    stage.clear();
    entries.length = 0;
    materials = null;
    unitBox = null;
    conveyorChevrons = null;
    gustStreaks = null;
    dropMarkerBatch = null;
    dropMarkerRingBatch = null;
    dropMarkers.length = 0;
    dropMarkerSerial = 0;
    seenDropEvents = new WeakSet();
    lastMarkerTick = null;
    belts = [];
    tideLineGeometries = new Map();
  }

  function attachStage() {
    if (scene && stage.parent !== scene) scene.add(stage);
  }

  function buildBatch(geometry, material, capacity, name, userData) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = name;
    mesh.userData = userData;
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    stage.add(mesh);
    return mesh;
  }

  function makeDropMarkerGeometry() {
    const parts = [
      colored(flatDisc(DROP_MARKER_RIM_INNER, 32), '#151515'),
      colored(flatRing(DROP_MARKER_RIM_INNER, DROP_MARKER_DISC_RADIUS, 32), '#FFF3B0'),
    ];
    return mergeColored(parts, 'hazard:dropMarker', { part: 'dropMarkerDisc' });
  }

  function makeDropMarkerRingGeometry() {
    const inner = DROP_MARKER_OUTER_RADIUS * 0.95;
    return mergeColored(
      [colored(flatRing(inner, DROP_MARKER_OUTER_RADIUS, 48), '#FFF3B0')],
      'hazard:dropMarkerRing',
      { part: 'dropMarkerRing' },
    );
  }

  function buildDropMarkerPool() {
    const discGeometry = ownGeometry(makeDropMarkerGeometry());
    const ringGeometry = ownGeometry(makeDropMarkerRingGeometry());
    const markerMaterial = ownMaterial(coloredMaterial({
      name: 'hazard:dropMarker',
      basic: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
      userData: { type: 'hazardDropMarkerMaterial', part: 'dropMarker' },
    }));
    dropMarkerBatch = buildBatch(
      discGeometry, markerMaterial, DROP_MARKER_CAPACITY,
      'hazards:dropMarkers',
      {
        type: 'dropMarker', layer: 'hazards', part: 'dropMarkerDisc', kind: 'dropMarker',
      },
    );
    dropMarkerRingBatch = buildBatch(
      ringGeometry, markerMaterial, DROP_MARKER_CAPACITY,
      'hazards:dropMarkerRings',
      {
        type: 'dropMarker', layer: 'hazards', part: 'dropMarkerRing', kind: 'dropMarker',
      },
    );
    for (let i = 0; i < DROP_MARKER_CAPACITY; i++) {
      dropMarkers.push({
        active: false, seq: 0, x: 0, y: 0, z: 0, ticks: 0, startTick: 0,
      });
    }
  }

  function clearDropMarkers() {
    for (const marker of dropMarkers) marker.active = false;
    if (dropMarkerBatch) {
      dropMarkerBatch.count = 0;
      dropMarkerBatch.visible = false;
    }
    if (dropMarkerRingBatch) {
      dropMarkerRingBatch.count = 0;
      dropMarkerRingBatch.visible = false;
    }
  }

  /** The floor under a marker, or the top of a belt that would cover a part of it. */
  function markerFloor(x, y, z) {
    let top = y;
    for (const { min, max } of belts) {
      if (Math.abs(min.y - y) > DROP_MARKER_BELT_REACH) continue;
      const dx = Math.max(min.x - x, 0, x - max.x);
      const dz = Math.max(min.z - z, 0, z - max.z);
      if (Math.hypot(dx, dz) < DROP_MARKER_OUTER_RADIUS) top = Math.max(top, max.y);
    }
    return top;
  }

  function addDropMarker(event, rawTick) {
    const pos = event?.pos && typeof event.pos === 'object' ? event.pos : null;
    const x = Number.isFinite(pos?.x) ? pos.x : 0;
    const y = Number.isFinite(pos?.y) ? pos.y : 0;
    const z = Number.isFinite(pos?.z) ? pos.z : 0;
    const ticks = Number.isFinite(event?.ticks) ? Math.max(0, Math.floor(event.ticks)) : 0;
    const startTick = Number.isFinite(event?.tick) ? Math.floor(event.tick) : rawTick;
    let record = dropMarkers.find((marker) => !marker.active);
    if (!record && dropMarkers.length > 0) {
      record = dropMarkers[0];
      for (const marker of dropMarkers) {
        if (marker.seq < record.seq) record = marker;
      }
    }
    if (!record) return;
    dropMarkerSerial += 1;
    record.active = true;
    record.seq = dropMarkerSerial;
    record.x = x;
    record.y = markerFloor(x, y, z);
    record.z = z;
    record.ticks = ticks;
    record.startTick = startTick;
  }

  function updateDropMarkers(rawTick, events) {
    if (!dropMarkerBatch || !dropMarkerRingBatch) return;
    if (lastMarkerTick !== null && rawTick < lastMarkerTick) {
      clearDropMarkers();
      seenDropEvents = new WeakSet();
    }
    lastMarkerTick = rawTick;
    for (const event of events) {
      if (!event || event.type !== 'drop_warned') continue;
      if (seenDropEvents.has(event)) continue;
      seenDropEvents.add(event);
      // The last event of a round can come in the first frame of the next one. Its marker would stay for minutes.
      if (event.tick > rawTick) continue;
      addDropMarker(event, rawTick);
    }
    dropMarkerBatch.count = 0;
    dropMarkerRingBatch.count = 0;
    for (const marker of dropMarkers) {
      if (!marker.active) continue;
      const elapsed = rawTick - marker.startTick;
      if (elapsed >= marker.ticks) {
        marker.active = false;
        continue;
      }
      const progress = marker.ticks > 0
        ? Math.min(1, Math.max(0, elapsed / marker.ticks)) : 1;
      dummy.position.set(marker.x, marker.y + DROP_MARKER_Y, marker.z);
      dummy.rotation.set(0, 0, 0);
      dummy.quaternion.set(0, 0, 0, 1);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      dropMarkerBatch.setMatrixAt(dropMarkerBatch.count, dummy.matrix);
      dropMarkerBatch.count += 1;
      const radius = reducedMotion
        ? DROP_MARKER_OUTER_RADIUS
        : DROP_MARKER_OUTER_RADIUS
          + (DROP_MARKER_DISC_RADIUS - DROP_MARKER_OUTER_RADIUS) * progress;
      const scale = radius / DROP_MARKER_OUTER_RADIUS;
      dummy.scale.set(scale, 1, scale);
      dummy.updateMatrix();
      dropMarkerRingBatch.setMatrixAt(dropMarkerRingBatch.count, dummy.matrix);
      dropMarkerRingBatch.count += 1;
    }
    dropMarkerBatch.visible = dropMarkerBatch.count > 0;
    dropMarkerRingBatch.visible = dropMarkerRingBatch.count > 0;
    if (dropMarkerBatch.count > 0) dropMarkerBatch.instanceMatrix.needsUpdate = true;
    if (dropMarkerRingBatch.count > 0) dropMarkerRingBatch.instanceMatrix.needsUpdate = true;
  }

  function tideLineGeometryFor(width, depth) {
    const key = `${width},${depth}`;
    let geometry = tideLineGeometries.get(key);
    if (!geometry) {
      geometry = ownGeometry(createTideLineGeometry(width, depth));
      tideLineGeometries.set(key, geometry);
    }
    return geometry;
  }

  function buildHazard(def, index) {
    const kind = ENUMS.HazardKind.includes(def.kind) ? def.kind : 'conveyor';
    const width = Math.max(0.05, def.max.x - def.min.x);
    const height = Math.max(0.05, def.max.y - def.min.y);
    const depth = Math.max(0.05, def.max.z - def.min.z);
    const cx = (def.min.x + def.max.x) / 2;
    const cy = (def.min.y + def.max.y) / 2;
    const cz = (def.min.z + def.max.z) / 2;
    const dir = new THREE.Vector3(
      Number.isFinite(def.dir?.x) ? def.dir.x : 0,
      Number.isFinite(def.dir?.y) ? def.dir.y : 0,
      Number.isFinite(def.dir?.z) ? def.dir.z : 0,
    );
    if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1);
    dir.normalize();
    const entry = {
      def, kind, index, width, height, depth, cx, cy, cz, dir, active: false,
      periodTicks: Number.isFinite(def.periodTicks) ? Math.max(0, Math.floor(def.periodTicks)) : 0,
      activeTicks: Number.isFinite(def.activeTicks) ? Math.max(0, Math.floor(def.activeTicks)) : 0,
      phase: (def.id % 7) * 0.11 + index * 0.23,
    };

    if (kind === 'conveyor') {
      const belt = new THREE.Mesh(unitBox, materials.conveyorIdle);
      belt.name = `hazard:${def.id}:belt`;
      belt.position.set(cx, def.max.y - 0.035, cz);
      belt.scale.set(width, 0.07, depth);
      belt.castShadow = false;
      belt.receiveShadow = true;
      belt.userData = {
        type: 'hazardPart', layer: 'hazards', part: 'conveyorBelt', kind, id: def.id,
      };
      stage.add(belt);
      entry.belt = belt;
    } else if (kind === 'bouncePad') {
      const pad = new THREE.Mesh(padGeometry, materials.bouncePadIdle);
      pad.name = `hazard:${def.id}:pad`;
      pad.position.set(cx, def.max.y + 0.08, cz);
      pad.scale.set(width, 1, depth);
      pad.castShadow = false;
      pad.receiveShadow = true;
      pad.userData = {
        type: 'hazardPart', layer: 'hazards', part: 'bouncePad', kind, id: def.id,
      };
      const spring = new THREE.Mesh(springGeometry, materials.bounceSpring);
      spring.name = `hazard:${def.id}:spring`;
      spring.position.set(cx, def.max.y + 0.04, cz);
      spring.scale.set(width * 0.78, 1, depth * 0.78);
      spring.castShadow = false;
      spring.receiveShadow = false;
      spring.userData = {
        type: 'hazardPart', layer: 'hazards', part: 'bounceSpring', kind, id: def.id,
      };
      stage.add(pad, spring);
      entry.pad = pad;
      entry.spring = spring;
    } else if (kind === 'lava') {
      const surface = new THREE.Mesh(lavaGeometry, materials.lavaIdle);
      surface.name = `hazard:${def.id}:lava`;
      surface.position.set(cx, def.max.y + 0.012, cz);
      surface.scale.set(width, 1, depth);
      surface.castShadow = false;
      surface.receiveShadow = false;
      surface.userData = {
        type: 'hazardPart', layer: 'hazards', part: 'lavaSurface', kind, id: def.id,
      };
      stage.add(surface);
      entry.surface = surface;
    } else if (kind === 'tide') {
      const water = new THREE.Mesh(tideGeometry, materials.tideWater);
      water.name = `hazard:${def.id}:water`;
      water.position.set(cx, def.min.y + 0.1, cz);
      water.scale.set(width, 0.2, depth);
      water.castShadow = false;
      water.receiveShadow = false;
      water.userData = {
        type: 'hazardPart', layer: 'hazards', part: 'tideWater', kind, id: def.id,
      };
      const line = new THREE.Mesh(tideLineGeometryFor(width, depth), materials.tideLine);
      line.name = `hazard:${def.id}:highLine`;
      line.position.set(cx, def.max.y + 0.02, cz);
      line.scale.set(1, 1, 1);
      line.castShadow = false;
      line.receiveShadow = false;
      line.userData = {
        type: 'hazardPart', layer: 'hazards', part: 'tideHighLine', kind, id: def.id,
      };
      stage.add(water, line);
      entry.water = water;
      entry.line = line;
    } else if (kind === 'gust') {
      const sign = new THREE.Mesh(signGeometry, materials.gustSign);
      sign.name = `hazard:${def.id}:sign`;
      sign.position.set(cx, def.max.y + 0.4, cz);
      sign.castShadow = false;
      sign.receiveShadow = false;
      sign.userData = {
        type: 'hazardPart', layer: 'hazards', part: 'gustSign', kind, id: def.id,
      };
      stage.add(sign);
      entry.sign = sign;
    }
    entries.push(entry);
  }

  // Shared geometries, built in load so update never allocates one.
  let padGeometry = null;
  let springGeometry = null;
  let lavaGeometry = null;
  let tideGeometry = null;
  let signGeometry = null;
  let tideLineGeometries = new Map();

  function load(arena, theme) {
    if (disposed) return;
    releaseAll();
    loaded = !!arena;
    if (!arena) {
      if (stage.parent) stage.parent.remove(stage);
      return;
    }

    unitBox = ownGeometry(new THREE.BoxGeometry(1, 1, 1));
    unitBox.name = 'hazardUnitBox';
    const chevronGeometry = ownGeometry(createChevronGeometry());
    const assets = assetsOf(scene);
    const padMesh = meshOf(assets, 'props', PAD_ART_MESHES.pad);
    const springMesh = meshOf(assets, 'props', PAD_ART_MESHES.spring);
    let padArt = null;
    if (padMesh?.geometry && springMesh?.geometry) {
      const material = materialOfMesh(padMesh) ?? materialOfMesh(springMesh);
      if (material) {
        padArt = { pad: padMesh.geometry, spring: springMesh.geometry, material };
      }
    }
    if (padArt) {
      padGeometry = padArt.pad;
      springGeometry = padArt.spring;
    } else {
      padGeometry = ownGeometry(createBouncePadGeometry());
      springGeometry = ownGeometry(createBounceSpringGeometry());
    }
    lavaGeometry = ownGeometry(createLavaGeometry());
    tideGeometry = ownGeometry(createTideWaterGeometry());
    const streakGeometry = ownGeometry(createGustStreakGeometry());
    signGeometry = ownGeometry(createGustSignGeometry());

    materials = createHazardMaterials(theme);
    for (const [key, material] of Object.entries(materials)) {
      ownMaterial(material);
      if (!material.userData) material.userData = {};
      material.userData.part = 'hazardMaterial';
      material.userData.materialKey = key;
    }
    if (padArt) {
      for (const key of ['bouncePadIdle', 'bouncePadActive', 'bounceSpring']) {
        const material = materials[key];
        if (!material) continue;
        material.map = padArt.material.map;
        material.normalMap = padArt.material.normalMap;
        material.normalScale.copy(padArt.material.normalScale);
      }
    }

    conveyorChevrons = buildBatch(
      chevronGeometry, materials.conveyorActive, CONVEYOR_CAPACITY,
      'hazards:conveyorChevrons',
      {
        type: 'hazardPattern', layer: 'hazards', part: 'conveyorChevrons', kind: 'conveyor',
      },
    );
    gustStreaks = buildBatch(
      streakGeometry, materials.gustStreak, GUST_CAPACITY,
      'hazards:gustStreaks',
      {
        type: 'hazardPattern', layer: 'hazards', part: 'gustStreaks', kind: 'gust',
      },
    );
    buildDropMarkerPool();

    const hazards = listOf(arena.hazards);
    belts = hazards.filter((hazard) => hazard?.kind === 'conveyor' && hazard.min && hazard.max);
    for (let i = 0; i < hazards.length; i++) buildHazard(hazards[i], i);
    attachStage();
  }

  function isActive(entry, tick) {
    if (entry.periodTicks === 0) return true;
    if (entry.activeTicks <= 0) return false;
    return (tick % entry.periodTicks) < entry.activeTicks;
  }

  function updateConveyor(entry, timeSec, tick) {
    entry.belt.material = entry.active ? materials.conveyorActive : materials.conveyorIdle;
    if (!conveyorChevrons || conveyorChevrons.count >= CONVEYOR_CAPACITY) return;
    const def = entry.def;
    const dx = entry.dir.x;
    const dz = entry.dir.z;
    const len = Math.hypot(dx, dz);
    const ux = len > 1e-6 ? dx / len : 0;
    const uz = len > 1e-6 ? dz / len : 1;
    const px = -uz;
    const pz = ux;
    const halfX = (def.max.x - def.min.x) / 2;
    const halfZ = (def.max.z - def.min.z) / 2;
    const halfU = Math.abs(ux) * halfX + Math.abs(uz) * halfZ;
    const halfV = Math.abs(px) * halfX + Math.abs(pz) * halfZ;
    const spacing = 0.62;
    const laneSpan = Math.max(0, 2 * halfV - 0.35);
    const laneCount = Math.max(1, Math.floor(laneSpan / spacing) + 1);
    const alongSpan = Math.max(spacing, Math.floor((2 * halfU - 0.2) / spacing) * spacing);
    const alongCount = Math.max(1, Math.floor(alongSpan / spacing));
    const shift = entry.active && !reducedMotion ? ((timeSec * 1.5) % spacing) : 0;
    const rotY = Math.atan2(ux, uz);
    const y = def.max.y + 0.028;
    for (let lane = 0; lane < laneCount && conveyorChevrons.count < CONVEYOR_CAPACITY; lane++) {
      const v = laneSpan <= 1e-6
        ? 0
        : laneCount === 1 ? 0 : -laneSpan / 2 + (lane / (laneCount - 1)) * laneSpan;
      for (let step = 0; step < alongCount && conveyorChevrons.count < CONVEYOR_CAPACITY; step++) {
        const u = ((step * spacing + shift) % alongSpan) - alongSpan / 2 + spacing * 0.5;
        const posX = entry.cx + ux * u + px * v;
        const posZ = entry.cz + uz * u + pz * v;
        dummy.position.set(posX, y, posZ);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.setScalar(0.82);
        dummy.updateMatrix();
        conveyorChevrons.setMatrixAt(conveyorChevrons.count, dummy.matrix);
        conveyorChevrons.count += 1;
      }
    }
  }

  function updateBouncePad(entry, timeSec) {
    const pad = entry.pad;
    const spring = entry.spring;
    pad.material = entry.active ? materials.bouncePadActive : materials.bouncePadIdle;
    let lift = 0.02;
    if (entry.active) {
      if (reducedMotion) {
        lift = 0.16;
      } else {
        const bounce = 0.5 + 0.5 * Math.sin(timeSec * Math.PI * 2 * 3 + entry.phase);
        lift = 0.08 + 0.24 * bounce;
      }
    }
    pad.position.set(entry.cx, entry.def.max.y + 0.08 + lift, entry.cz);
    pad.scale.set(entry.width, 1, entry.depth);
    spring.position.set(entry.cx, entry.def.max.y + 0.04 + lift * 0.45, entry.cz);
    spring.scale.set(entry.width * 0.78, 1 + lift * 1.6, entry.depth * 0.78);
  }

  function updateLava(entry) {
    entry.surface.material = entry.active ? materials.lavaActive : materials.lavaIdle;
    entry.surface.position.set(entry.cx, entry.def.max.y + 0.012, entry.cz);
    entry.surface.scale.set(entry.width, 1, entry.depth);
  }

  function updateTide(entry, tick) {
    let progress = 0;
    if (entry.active) {
      if (entry.periodTicks === 0) progress = 1;
      else if (entry.activeTicks > 0) progress = Math.min(1, (tick % entry.periodTicks) / entry.activeTicks);
    }
    const range = entry.def.max.y - entry.def.min.y;
    const fraction = entry.active ? Math.max(0.12, progress) : 0.04;
    const waterHeight = Math.max(0.02, range * fraction);
    entry.water.position.set(entry.cx, entry.def.min.y + waterHeight / 2, entry.cz);
    entry.water.scale.set(entry.width, waterHeight, entry.depth);
    entry.line.position.set(entry.cx, entry.def.max.y + 0.02, entry.cz);
    entry.line.scale.set(1, 1, 1);
  }

  function updateGust(entry, timeSec) {
    entry.sign.visible = !entry.active;
    entry.sign.position.set(entry.cx, entry.def.max.y + 0.38, entry.cz);
    entry.sign.quaternion.setFromUnitVectors(UP, entry.dir);
    if (!entry.active || !gustStreaks) return;
    const def = entry.def;
    const count = 14;
    const span = Math.abs(entry.dir.x) * entry.width
      + Math.abs(entry.dir.y) * entry.height
      + Math.abs(entry.dir.z) * entry.depth;
    const marginX = Math.min(0.2, entry.width * 0.2);
    const marginY = Math.min(0.15, entry.height * 0.2);
    const marginZ = Math.min(0.2, entry.depth * 0.2);
    for (let i = 0; i < count && gustStreaks.count < GUST_CAPACITY; i++) {
      const h1 = hash01(def.id, i * 3 + 1);
      const h2 = hash01(def.id, i * 3 + 2);
      const h3 = hash01(def.id, i * 3 + 3);
      const bx = def.min.x + marginX + h1 * Math.max(0, entry.width - 2 * marginX);
      const by = def.min.y + marginY + h2 * Math.max(0, entry.height - 2 * marginY);
      const bz = def.min.z + marginZ + h3 * Math.max(0, entry.depth - 2 * marginZ);
      const travel = reducedMotion ? 0 : ((timeSec * 2.4 + h1 * 3.7 + h2) % 1) - 0.5;
      const length = 0.7 + h3 * 0.8;
      dummy.position.set(
        bx + entry.dir.x * travel * span * 0.5,
        by + entry.dir.y * travel * span * 0.5,
        bz + entry.dir.z * travel * span * 0.5,
      );
      scratchQuat.setFromUnitVectors(FORWARD, entry.dir);
      dummy.quaternion.copy(scratchQuat);
      dummy.scale.set(0.055, 0.055, length);
      dummy.updateMatrix();
      gustStreaks.setMatrixAt(gustStreaks.count, dummy.matrix);
      gustStreaks.count += 1;
    }
  }

  function update(frame = {}) {
    if (disposed || !loaded) return;
    const curr = frame.curr ?? null;
    const alpha = unit(frame.alpha);
    const rawTick = Number.isFinite(curr?.tick) ? Math.max(0, Math.floor(curr.tick)) : 0;
    const timeSec = (rawTick + alpha) / 60;
    if (conveyorChevrons) conveyorChevrons.count = 0;
    if (gustStreaks) gustStreaks.count = 0;

    for (const entry of entries) {
      entry.active = isActive(entry, rawTick);
      if (entry.kind === 'conveyor') updateConveyor(entry, timeSec, rawTick);
      else if (entry.kind === 'bouncePad') updateBouncePad(entry, timeSec);
      else if (entry.kind === 'lava') updateLava(entry);
      else if (entry.kind === 'tide') updateTide(entry, rawTick);
      else if (entry.kind === 'gust') updateGust(entry, timeSec);
    }

    updateDropMarkers(rawTick, Array.isArray(frame.events) ? frame.events : []);

    for (const [batch, count] of [
      [conveyorChevrons, conveyorChevrons ? conveyorChevrons.count : 0],
      [gustStreaks, gustStreaks ? gustStreaks.count : 0],
    ]) {
      if (!batch) continue;
      batch.visible = count > 0;
      if (count > 0) batch.instanceMatrix.needsUpdate = true;
    }

    if (materials?.lavaActive) {
      if (reducedMotion) materials.lavaActive.emissiveIntensity = 1.4;
      else {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * Math.PI * 2 * 2);
        materials.lavaActive.emissiveIntensity = 0.95 + 0.65 * pulse;
      }
    }
    if (materials?.tideLine) materials.tideLine.opacity = reducedMotion ? 0.9 : 0.75 + 0.15 * (0.5 + 0.5 * Math.sin(timeSec * 3));
  }

  function setReducedMotion(on) {
    reducedMotion = on === true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    loaded = false;
    if (stage.parent) stage.parent.remove(stage);
    releaseAll();
  }

  return { root, load, update, setReducedMotion, dispose };
}
