// R6B measurement library: plays real matches, renders every tick on the fake
// GL renderer and reports the busiest frames by total draw calls and triangles.
// This file only observes; it never changes the game or its renderer.
import { createBot, createBossBrain } from '../../../src/ai/index.js';
import { getArena, listArenas } from '../../../src/arenas/index.js';
import { campaignRegistry } from '../../../src/campaigns/index.js';
import { ENUMS } from '../../../src/contracts/constants.js';
import {
  createMatchRules, createSlots, hashState,
} from '../../../src/contracts/types.js';
import { createCampaignRun } from '../../../src/modes/campaign-run.js';
import { createRenderer } from '../../../src/render/index.js';
import { createSim } from '../../../src/sim/index.js';
import {
  countDrawCalls, countShadowDrawCalls, countTotalCalls,
} from '../helpers/draw-calls.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';

/** Rendering budgets for a single frame, including the shadow pass. */
export const FRAME_LIMITS = Object.freeze({
  calls: 250,
  triangles: 300000,
});

/** Default number of simulated ticks for one busiest-moment run. */
export const DEFAULT_TICKS = 3600;

/** Presets that break the arena as much as a single rule set allows. */
export const BREAKING_PRESETS = Object.freeze(['barrelParty', 'megaOnly']);

/**
 * Every category a visible mesh's draw and shadow calls are assigned to.
 * "other" is the fallback for meshes not owned by a known view or name.
 */
export const CALL_GROUPS = Object.freeze([
  'arena',
  'backdrop',
  'cratesAndCover',
  'debris',
  'bombs',
  'blasts',
  'actors',
  'props',
  'hazards',
  'ring',
  'pickups',
  'boss',
  'other',
]);

function emptyGroups() {
  const groups = {};
  for (const name of CALL_GROUPS) groups[name] = 0;
  return groups;
}

function meshCallCount(mesh) {
  if (Array.isArray(mesh.material)) {
    const groups = mesh.geometry?.groups;
    if (groups && groups.length) return groups.filter((group) => group.count > 0).length;
    return mesh.material.length;
  }
  return 1;
}

function meshIsTransparent(mesh) {
  const material = mesh.material;
  if (Array.isArray(material)) return material.some((entry) => entry && entry.transparent === true);
  return material && material.transparent === true;
}

function drawRangeTriangles(geometry) {
  const attributeCount = geometry?.index
    ? geometry.index.count
    : geometry?.attributes?.position?.count ?? 0;
  const range = geometry?.drawRange;
  const start = Number.isFinite(range?.start) ? Math.max(0, Math.floor(range.start)) : 0;
  const wanted = Number.isFinite(range?.count)
    ? Math.max(0, Math.floor(range.count))
    : attributeCount;
  const effective = Math.max(0, Math.min(attributeCount - start, wanted));
  return Math.floor(effective / 3);
}

function batchedTriangles(mesh) {
  const instanceInfo = mesh._instanceInfo;
  const geometryInfo = mesh._geometryInfo;
  if (!Array.isArray(instanceInfo) || !Array.isArray(geometryInfo)) return 0;
  let triangles = 0;
  for (const instance of instanceInfo) {
    if (!instance || instance.active === false || instance.visible === false) continue;
    const geometry = geometryInfo[instance.geometryIndex];
    if (!geometry) continue;
    const count = Number.isFinite(geometry.count)
      ? geometry.count
      : (Number.isFinite(geometry.indexCount) && geometry.indexCount > 0
        ? geometry.indexCount
        : geometry.vertexCount);
    if (Number.isFinite(count) && count > 0) triangles += Math.floor(count / 3);
  }
  return triangles;
}

/**
 * Triangles drawn by one visible mesh. InstancedMesh and InstancedBufferGeometry
 * multiply by their active instance count; BatchedMesh sums its visible
 * instances; drawRange and hidden branches are respected.
 * @param {object} mesh
 * @returns {number}
 */
export function trianglesForMesh(mesh) {
  if (!mesh || mesh.isMesh !== true) return 0;
  if (mesh.isBatchedMesh === true) return batchedTriangles(mesh);
  const geometry = mesh.geometry;
  if (!geometry) return 0;
  let triangles = drawRangeTriangles(geometry);
  if (mesh.isInstancedMesh) {
    const count = Number.isFinite(mesh.count) ? Math.max(0, Math.floor(mesh.count)) : 0;
    triangles *= count;
  } else if (geometry.isInstancedBufferGeometry === true) {
    const count = Number.isFinite(geometry.instanceCount)
      ? Math.max(0, Math.floor(geometry.instanceCount)) : 0;
    triangles *= count;
  }
  return triangles;
}

function rootContext(child) {
  const data = child.userData ?? {};
  if (data.layer === 'arena' || child.name === 'arena') return { kind: 'arena' };
  if (data.layer === 'shadows' || child.name === 'contactShadows') return { kind: 'shadows' };
  if (data.view === 'backdrop' || String(child.name ?? '').startsWith('backdrop')) {
    return { kind: 'backdrop' };
  }
  if (typeof data.view === 'string') return { kind: `view:${data.view}` };
  return { kind: 'other' };
}

function classifyShadow(mesh) {
  const data = mesh.userData ?? {};
  const key = typeof data.key === 'string' ? data.key : '';
  const source = data.source;
  if (source === 'player' || key.startsWith('player:')) return 'actors';
  if (source === 'bomb' || key.startsWith('bomb:')) return 'bombs';
  if (source === 'boss' || key === 'boss' || key.startsWith('boss:')) return 'boss';
  return 'other';
}

function classifyDestruction(mesh) {
  const data = mesh.userData ?? {};
  const type = data.type;
  const name = String(mesh.name ?? '');
  if (type === 'debris' || type === 'cosmetic'
    || name.startsWith('debris:') || name.startsWith('cosmetic:')) return 'debris';
  if (type === 'prop' || type === 'propRing' || type === 'propBatch'
    || name.startsWith('prop:') || name.startsWith('propTriggerRing:')
    || name.startsWith('destruction:propPool') || name.startsWith('destruction:props:')) {
    return 'props';
  }
  if (type === 'crate' || type === 'crateDetail' || type === 'destructibleSolid'
    || type === 'solidCrack' || type === 'solidChip' || type === 'solidOutline'
    || type === 'coverBand' || type === 'solidChevron' || type === 'toppleOutline'
    || name.startsWith('crate:') || name.startsWith('crateCrack:')
    || name.startsWith('destructible:') || name.startsWith('solidCrack:')
    || name.startsWith('solidChip:') || name.startsWith('solidOutline:')
    || name.startsWith('destruction:warningChevrons')
    || name.startsWith('destruction:heavyBands')
    || name.startsWith('destruction:toppleOutlines')) {
    return 'cratesAndCover';
  }
  return 'other';
}

function classifyMesh(mesh, context) {
  const kind = context.kind;
  if (kind === 'shadows') return classifyShadow(mesh);
  if (kind === 'arena') return 'arena';
  if (kind === 'backdrop') return 'backdrop';
  if (kind === 'view:actors') return 'actors';
  if (kind === 'view:bombs') return 'bombs';
  if (kind === 'view:blasts') return 'blasts';
  if (kind === 'view:destruction') return classifyDestruction(mesh);
  if (kind === 'view:hazards') return 'hazards';
  if (kind === 'view:ring') return 'ring';
  if (kind === 'view:pickups') return 'pickups';
  if (kind === 'view:boss') return 'boss';
  if (kind === 'view:backdrop') return 'backdrop';
  return 'other';
}

/**
 * Inspects a rendered scene once and returns call, triangle, mesh and grouped
 * call counts. Groups include normal and shadow-pass calls and sum to the total.
 * @param {object} scene
 */
export function inspectScene(scene) {
  let triangles = 0;
  let meshes = 0;
  let transparentMeshes = 0;
  const groups = emptyGroups();

  const visit = (object, parentVisible, context) => {
    if (!object) return;
    const visible = parentVisible && object.visible !== false;
    if (!visible) return;
    if (object.isMesh === true) {
      const group = classifyMesh(object, context);
      const normal = meshCallCount(object);
      const shadow = object.castShadow === true ? 1 : 0;
      groups[group] = (groups[group] ?? 0) + normal + shadow;
      triangles += trianglesForMesh(object);
      meshes += 1;
      if (meshIsTransparent(object)) transparentMeshes += 1;
    }
    for (const child of object.children ?? []) visit(child, visible, context);
  };

  for (const child of scene.children ?? []) {
    visit(child, true, rootContext(child));
  }
  return { triangles, meshes, transparentMeshes, groups };
}

/**
 * Builds the breaking rule set: chaos 3, all mutators, 9 hearts, Tier 3 and
 * one of the two maximum-load presets. `preset` is configurable because a
 * rules object holds a single BattlePreset.
 * @param {{ preset?: string, over?: object }} [options]
 * @returns {object}
 */
export function breakingRules({ preset = 'barrelParty', over = {} } = {}) {
  const chosen = BREAKING_PRESETS.includes(preset) ? preset : 'barrelParty';
  return createMatchRules({
    chaos: 3,
    startHearts: 9,
    startTier: 3,
    mutators: [...ENUMS.MutatorId],
    suddenDeath: true,
    friendlyFire: true,
    classicStats: false,
    preset: chosen,
    ...over,
  });
}

function botSeed(seed, id) {
  return (Math.imul((seed >>> 0) + 1, 0x9e3779b1) + Math.imul(id + 1, 0x85ebca6b)) >>> 0;
}

function bossBrainSeed(seed) {
  return (Math.imul((seed >>> 0) + 1, 0xc2b2ae35) + 0x165667b1) >>> 0;
}

function resolveSeats(arena, requested) {
  if (requested === 4 || requested === 8) return requested;
  const spawns = (arena.spawns?.length ?? 0) + (arena.rivalSpawns?.length ?? 0);
  return spawns >= 8 ? 8 : 4;
}

function liveProps(state) {
  return Array.isArray(state.props)
    ? state.props.filter((prop) => prop && prop.status !== 'spent').length : 0;
}

function rendererFor(arena) {
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  return renderer;
}

/**
 * Runs one real match in the sim, renders every tick on the fake GL renderer
 * and records a frame measurement for each tick.
 * @param {{ arena: object, config: object, seed: number, maxTicks?: number,
 *   bossBrain?: boolean, prepareState?: Function|null }} options
 * @returns {{ frames: object[], startProps: number, worstCalls: object, worstTriangles: object,
 *   finalHash: string }}
 */
export function runMeasuredMatch({
  arena, config, seed, maxTicks = DEFAULT_TICKS, bossBrain = false, prepareState = null,
}) {
  const sim = createSim(config);
  if (typeof prepareState === 'function') prepareState(sim.getState(), sim);
  const bots = config.slots.map((slot, id) => (slot.kind === 'bot' || slot.kind === 'human'
    ? createBot({
      playerId: id,
      difficulty: slot.difficulty ?? 'hard',
      seed: botSeed(seed, id),
      arena,
    })
    : null));
  const brain = bossBrain && config.boss
    ? createBossBrain({ seed: bossBrainSeed(seed), arena, boss: config.boss })
    : null;
  const renderer = rendererFor(arena);
  const frames = [];
  let prev = structuredClone(sim.getState());
  const startProps = liveProps(prev);
  let worstCalls = null;
  let worstTriangles = null;

  try {
    for (let step = 0; step < maxTicks; step++) {
      const live = sim.getState();
      const inputs = live.players.map((_, id) => (bots[id] ? bots[id].think(live) : null));
      const command = brain ? brain.think(live) : null;
      const events = sim.step(inputs, command);
      const curr = sim.getState();
      renderer.render({ prev, curr, alpha: 1, events, dtMs: 1000 / 60 });

      const drawCalls = countDrawCalls(renderer.scene);
      const shadowCalls = countShadowDrawCalls(renderer.scene);
      const totalCalls = countTotalCalls(renderer.scene);
      const sceneStats = inspectScene(renderer.scene);
      const frame = {
        tick: Number.isFinite(curr.tick) ? curr.tick : step + 1,
        drawCalls,
        shadowCalls,
        totalCalls,
        calls: totalCalls,
        triangles: sceneStats.triangles,
        meshes: sceneStats.meshes,
        transparentMeshes: sceneStats.transparentMeshes,
        liveBlasts: Array.isArray(curr.blasts) ? curr.blasts.length : 0,
        debris: Array.isArray(curr.debris) ? curr.debris.length : 0,
        bombs: Array.isArray(curr.bombs) ? curr.bombs.length : 0,
        props: liveProps(curr),
        bossStage: curr.boss ? curr.boss.stage : null,
        groups: sceneStats.groups,
      };
      frames.push(frame);
      if (worstCalls === null || frame.totalCalls > worstCalls.totalCalls) worstCalls = frame;
      if (worstTriangles === null || frame.triangles > worstTriangles.triangles) {
        worstTriangles = frame;
      }
      prev = structuredClone(curr);
    }
  } finally {
    renderer.dispose();
  }

  return {
    frames,
    startProps,
    worstCalls,
    worstTriangles,
    finalHash: hashState(sim.getState()),
  };
}

/**
 * Measures the busiest frames of a real battle on one arena and seed.
 * @param {string} arenaId
 * @param {number} seed
 * @param {{ maxTicks?: number, preset?: string, seats?: number }} [options]
 * @returns {object}
 */
export function busiestFrames(arenaId, seed = 1, options = {}) {
  const arena = getArena(arenaId);
  const maxTicks = Number.isFinite(options.maxTicks)
    ? Math.max(1, Math.floor(options.maxTicks)) : DEFAULT_TICKS;
  const seatCount = resolveSeats(arena, options.seats);
  const kinds = Array.from({ length: seatCount }, () => 'bot');
  const slots = createSlots(kinds, 'hard');
  const rules = breakingRules({ preset: options.preset ?? 'barrelParty' });
  const config = {
    seed: seed >>> 0,
    arena,
    slots,
    rules,
    boss: null,
  };
  const measured = runMeasuredMatch({ arena, config, seed, maxTicks });
  return {
    arenaId: arena.id,
    seed: seed >>> 0,
    seatCount,
    preset: rules.preset,
    ticks: measured.frames.length,
    frames: measured.frames,
    worstCalls: measured.worstCalls,
    worstTriangles: measured.worstTriangles,
    finalHash: measured.finalHash,
  };
}

/**
 * Builds the real demo-4 campaign setup with Kilnmaw in his third stage.
 * The campaign scaling is kept; the round rules are replaced with the breaking
 * rule set where the campaign setup allows.
 * @param {{ seed?: number, preset?: string }} [options]
 * @returns {{ arena: object, config: object, stage: object, boss: object }}
 */
export function bossStageSetup({ seed = 1, preset = 'megaOnly' } = {}) {
  const campaign = campaignRegistry.find((entry) => entry.id === 'demolition-rush');
  if (!campaign) throw new Error('busiest-lib: demolition-rush campaign is missing');
  const stageIndex = campaign.stages.findIndex((entry) => entry.id === 'demo-4');
  if (stageIndex < 0) throw new Error('busiest-lib: demo-4 stage is missing');
  const stage = campaign.stages[stageIndex];
  const arena = getArena(stage.arenaId);
  const crewSlots = createSlots(['bot', 'bot', 'bot', 'bot'], 'hard');
  const config = {
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: stage.arenaId,
    seed: seed >>> 0,
    slots: crewSlots,
    roundsToWin: 1,
    campaignId: campaign.id,
    stage: stageIndex,
    rules: createMatchRules(),
  };
  const run = createCampaignRun(config);
  const base = {
    arena,
    slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'hard'),
    rules: createMatchRules(),
    boss: null,
    objective: { kind: stage.objective ?? 'boss', target: stage.target ?? 1, clockTicks: stage.clockTicks ?? 0 },
  };
  const setup = run.setupRound(1, base);
  const rules = breakingRules({
    preset,
    over: {
      roundTicks: setup.rules.roundTicks,
      bridgeRestoreTicks: setup.rules.bridgeRestoreTicks,
    },
  });
  const simConfig = {
    seed: seed >>> 0,
    arena: setup.arena,
    slots: setup.slots,
    rules,
    boss: setup.boss,
  };
  return { arena: setup.arena, config: simConfig, stage, boss: setup.boss };
}

/**
 * Measures the busiest frames of the demo-4 campaign boss stage with Kilnmaw
 * already in his third stage (third-stage HP, attacks and triggers).
 * @param {number} seed
 * @param {{ maxTicks?: number, preset?: string }} [options]
 * @returns {object}
 */
export function busiestBossFrames(seed = 1, options = {}) {
  const maxTicks = Number.isFinite(options.maxTicks)
    ? Math.max(1, Math.floor(options.maxTicks)) : DEFAULT_TICKS;
  const { arena, config, stage, boss } = bossStageSetup({
    seed, preset: options.preset ?? 'megaOnly',
  });
  const measured = runMeasuredMatch({
    arena, config, seed, maxTicks, bossBrain: true,
    prepareState(state) {
      state.boss.stage = 3;
      state.boss.hp = config.boss.stageHp[2];
    },
  });
  return {
    ...measured,
    arenaId: arena.id,
    seed: seed >>> 0,
    stageId: stage.id,
    bossId: boss.id,
    preset: config.rules.preset,
    ticks: measured.frames.length,
  };
}

export { listArenas };
