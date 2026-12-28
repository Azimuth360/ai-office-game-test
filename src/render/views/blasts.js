// Blast view: layered plasma fireballs, swept floor rings and pooled smoke,
// embers, scorch marks and chain tethers. All batches are redrawn every frame;
// a fixed pool of 32 blast records is reused and never rebuilt.
import * as THREE from 'three';
import { liveSolidBoxes } from '../../contracts/types.js';
import { createPlasmaBatch, plasmaLook } from '../../art/shaders/plasma.js';
import { createRingBatch, floorsOf } from '../../art/shaders/shockring.js';
import { createVfx } from '../../art/vfx.js';
import { assetsOf } from '../assets/index.js';
import { viewResources } from './common.js';

/** Fixed blast record pool, matching BLAST.maxActive. */
export const BLAST_POOL_SIZE = 32;
const FORGET_MS = 1000; // longest of the plasma and ring lifetimes, with room to spare

function makeBlastRecord() {
  return {
    active: false, ageMs: 0, lifeMs: FORGET_MS,
    x: 0, y: 0, z: 0, radius: 0, shockwaveRadius: 0,
    variant: 'standard', tier: 1, chainIndex: 1, chainId: 0,
    blastId: 0, seed: 0, look: null, flash: true,
  };
}

/**
 * Creates the blasts view.
 * @param {{ scene: object, textures: object, shadows: object, reducedMotion: boolean }} ctx
 */
export function createBlastsView(ctx) {
  const { scene } = ctx;
  const res = viewResources(scene);
  const root = new THREE.Group();
  root.name = 'blasts';
  root.userData = { view: 'blasts' };
  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;
  let arenaRef = null;
  let floors = [];
  let floorLength = 0;
  const floorStages = [];
  const floorTopple = [];

  const plasma = createPlasmaBatch();
  const rings = createRingBatch();
  const vfx = createVfx({ res, reducedMotion });
  // Added once, at the origin, and never hidden, scaled or count-adjusted.
  root.add(plasma.mesh, rings.mesh, vfx.root);

  const pool = [];
  for (let i = 0; i < BLAST_POOL_SIZE; i++) pool.push(makeBlastRecord());
  let poolCursor = 0;
  let activeBlasts = 0;
  let lastRingCount = 0;

  function rebuildFloors(arena, curr) {
    arenaRef = arena ?? null;
    floors = arenaRef ? floorsOf(liveSolidBoxes(arenaRef, curr), arenaRef.ramps ?? []) : [];
    const solids = curr && Array.isArray(curr.solids) ? curr.solids : [];
    floorLength = solids.length;
    floorStages.length = solids.length;
    floorTopple.length = solids.length;
    for (let i = 0; i < solids.length; i++) {
      floorStages[i] = solids[i]?.stage ?? '';
      floorTopple[i] = solids[i]?.toppleDir ?? '';
    }
  }

  function syncFloors(arena, curr) {
    if ((arena ?? null) !== arenaRef) {
      rebuildFloors(arena, curr);
      return floors;
    }
    if (!arenaRef) return floors;
    const solids = curr && Array.isArray(curr.solids) ? curr.solids : [];
    let changed = solids.length !== floorLength;
    if (!changed) {
      for (let i = 0; i < solids.length; i++) {
        const solid = solids[i];
        if ((solid?.stage ?? '') !== floorStages[i] || (solid?.toppleDir ?? '') !== floorTopple[i]) {
          changed = true;
          break;
        }
      }
    }
    if (changed) rebuildFloors(arena, curr);
    return floors;
  }

  function clearBlasts() {
    for (const record of pool) {
      record.active = false;
      record.ageMs = 0;
    }
    poolCursor = 0;
    activeBlasts = 0;
  }

  function load(arena, _theme) {
    clearBlasts();
    vfx.reset();
    const assets = assetsOf(scene);
    const tier1 = assets && typeof assets.get === 'function' ? assets.get('bomb.tier1') : null;
    vfx.setSoft(Boolean(tier1 && tier1.scene));
    plasma.begin();
    plasma.end();
    rings.begin();
    rings.end();
    rebuildFloors(arena, null);
    lastRingCount = 0;
    res.setPooled?.('blasts', 0);
    res.setPooled?.('blastRings', 0);
    res.setPooled?.('blastVfx', 0);
  }

  function takeRecord(event, reduced) {
    const record = pool[poolCursor];
    poolCursor = (poolCursor + 1) % BLAST_POOL_SIZE;
    const pos = event.pos ?? null;
    record.active = true;
    record.ageMs = 0;
    record.x = Number.isFinite(pos?.x) ? pos.x : 0;
    record.y = Number.isFinite(pos?.y) ? pos.y : 0;
    record.z = Number.isFinite(pos?.z) ? pos.z : 0;
    record.radius = Number.isFinite(event.radius) ? event.radius : 0;
    record.shockwaveRadius = Number.isFinite(event.shockwaveRadius) ? event.shockwaveRadius : 0;
    record.variant = event.variant === 'mini' ? 'mini' : 'standard';
    record.tier = Number.isInteger(event.tier) ? event.tier : 1;
    record.chainIndex = Number.isInteger(event.chainIndex) ? event.chainIndex : 1;
    record.chainId = Number.isInteger(event.chainId) ? event.chainId : 0;
    record.blastId = Number.isInteger(event.blastId) ? event.blastId : 0;
    record.seed = record.blastId;
    record.look = plasmaLook(record.variant, record.tier, record.chainIndex);
    record.flash = reduced !== true;
    return record;
  }

  function update(frame = {}) {
    if (disposed) return;
    const curr = frame.curr ?? null;
    const arena = frame.arena ?? arenaRef;
    const dtMs = Number.isFinite(frame.dtMs) ? Math.max(0, frame.dtMs) : 0;
    const events = Array.isArray(frame.events) ? frame.events : [];
    // Age existing effects FIRST.
    for (let i = 0; i < pool.length; i++) {
      const record = pool[i];
      if (!record.active) continue;
      record.ageMs += dtMs;
      if (record.ageMs >= record.lifeMs) record.active = false;
    }
    vfx.update(dtMs);
    const activeFloors = syncFloors(arena, curr);

    // Then read this frame's events; each new blast starts at ageMs 0.
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (!event || event.type !== 'blast') continue;
      const record = takeRecord(event, reducedMotion);
      vfx.spawnBlast(record, activeFloors);
    }
    vfx.sync();

    activeBlasts = 0;
    rings.begin();
    plasma.begin();
    for (let i = 0; i < pool.length; i++) {
      const record = pool[i];
      if (!record.active) continue;
      record.flash = !reducedMotion;
      if (record.ageMs >= FORGET_MS) {
        record.active = false;
        continue;
      }
      activeBlasts += 1;
      rings.addShock(activeFloors, record);
      plasma.addBlast(record);
    }
    plasma.end();
    rings.end();

    lastRingCount = rings.count;
    res.setPooled?.('blasts', activeBlasts);
    res.setPooled?.('blastRings', lastRingCount);
    const vfxCounts = vfx.counts();
    res.setPooled?.('blastVfx', vfxCounts.smoke + vfxCounts.embers + vfxCounts.scorch + vfxCounts.tethers);
  }

  function setReducedMotion(on) {
    reducedMotion = on === true;
    vfx.setReducedMotion(reducedMotion);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearBlasts();
    vfx.dispose();
    plasma.dispose();
    rings.dispose();
    if (root.parent) root.parent.remove(root);
    root.clear();
    res.setPooled?.('blasts', 0);
    res.setPooled?.('blastRings', 0);
    res.setPooled?.('blastVfx', 0);
  }

  return { root, load, update, setReducedMotion, dispose };
}
