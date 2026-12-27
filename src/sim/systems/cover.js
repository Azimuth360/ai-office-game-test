// Crates (S1), cover damage (S5) and toppling pillars (Opus pack, S5).
// Everything between the two OPUS PACK lines is protected: report a bug there, do not edit it.
import { COVER, DEBRIS, PLAYER, SCORE } from '../../contracts/constants.js';
import { coverDamageFor } from '../../contracts/battle-rules.js';
import { cosTurns, len2, sinTurns } from '../../contracts/dmath.js';
import { boxDistanceXZ, groundHeightAt, isOccluded, solidBoxAt } from '../../contracts/types.js';
import { PLAYER_SHAPE, moveBody } from '../collision.js';
import * as effective from '../effective.js';
import * as ko from '../ko.js';
import { creditFor } from './shockwave.js';

const CRATE_HALF = 0.5;
const CRATE_HEIGHT = 1;

/** True when the blast sphere reaches the 1 m crate cube. */
function sphereHitsCrate(center, radius, crate) {
  const minX = crate.pos.x - CRATE_HALF;
  const maxX = crate.pos.x + CRATE_HALF;
  const minY = crate.pos.y;
  const maxY = crate.pos.y + CRATE_HEIGHT;
  const minZ = crate.pos.z - CRATE_HALF;
  const maxZ = crate.pos.z + CRATE_HALF;
  const nx = Math.min(Math.max(center.x, minX), maxX);
  const ny = Math.min(Math.max(center.y, minY), maxY);
  const nz = Math.min(Math.max(center.z, minZ), maxZ);
  const horizontal = len2(center.x - nx, center.z - nz);
  return len2(horizontal, center.y - ny) <= radius;
}

/**
 * Cracks or breaks every living crate reached by the blast. Crates never occlude; solids do.
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function hit(ctx, blast) {
  const damage = coverDamageFor('crate', blast.variant, effective.coverTier(ctx, blast), 1);
  if (!(damage > 0)) return;
  const ownerId = blast.ownerId ?? null;
  for (const crate of ctx.state.crates) {
    if (!crate.alive) continue;
    if (!sphereHitsCrate(blast.pos, blast.radius, crate)) continue;
    const center = { x: crate.pos.x, y: crate.pos.y + CRATE_HALF, z: crate.pos.z };
    if (isOccluded(ctx.arena, ctx.state, blast.pos, center)) continue;

    if (crate.hp <= damage) {
      crate.hp = 0;
      crate.alive = false;
      if (ownerId !== null) {
        const owner = ctx.state.players[ownerId];
        if (owner) owner.points += SCORE.crate;
      }
      ctx.emit('crate_broken', { crateId: crate.id, pos: { ...crate.pos }, byId: ownerId });
      ctx.hooks.onCrateBroken(crate, ownerId);
    } else {
      crate.hp -= damage;
      ctx.emit('crate_cracked', { crateId: crate.id, pos: { ...crate.pos } });
    }
  }

  const chain = ctx.state.chains.find((candidate) => candidate.id === blast.chainId);
  const count = chain ? chain.count : 1;
  const byId = creditFor(ctx, blast);
  const reached = [];
  for (const solid of ctx.state.solids) {
    const def = ctx.arena.solids.find((candidate) => candidate.id === solid.id);
    if (!def) continue;
    if (def.coverClass !== 'light' && def.coverClass !== 'heavy') continue;
    if (def.kind === 'bridge' || def.kind === 'crumble') continue;
    if (solid.stage !== 'intact' && solid.stage !== 'cracked') continue;
    const solidDamage = coverDamageFor(def.coverClass, blast.variant, effective.coverTier(ctx, blast), count);
    if (!(solidDamage > 0)) continue;
    const point = nearestPoint(def, blast.pos);
    if (distance3(blast.pos, point) > blast.radius) continue;
    if (isOccluded(ctx.arena, ctx.state, blast.pos, point)) continue;
    reached.push({ solid, def, damage: solidDamage });
  }
  for (const { solid, def, damage: solidDamage } of reached) {
    const pos = boxCentre(def);
    if (solid.hp <= solidDamage) {
      if (startTopple(ctx, solid, blast)) continue;
      solid.stage = 'gone';
      solid.status = 'gone';
      solid.hp = 0;
      ctx.emit('cover_shattered', { solidId: solid.id, pos, byId });
      ctx.emit('solid_changed', { solidId: solid.id, status: 'gone' });
      for (let i = 0; i < 2; i++) addDebris(ctx, 'stoneChunk', pos, scatterVelocity(ctx));
    } else {
      solid.hp -= solidDamage;
      solid.stage = 'cracked';
      ctx.emit('cover_cracked', { solidId: solid.id, pos });
    }
  }
}

/** The point of a box nearest to `from`, in three dimensions. */
function nearestPoint(box, from) {
  return {
    x: Math.min(Math.max(from.x, box.min.x), box.max.x),
    y: Math.min(Math.max(from.y, box.min.y), box.max.y),
    z: Math.min(Math.max(from.z, box.min.z), box.max.z),
  };
}

const distance3 = (a, b) => len2(len2(a.x - b.x, a.z - b.z), a.y - b.y);

/** The centre of an axis-aligned box. */
function boxCentre(box) {
  return {
    x: (box.min.x + box.max.x) / 2,
    y: (box.min.y + box.max.y) / 2,
    z: (box.min.z + box.max.z) / 2,
  };
}

/**
 * A fresh debris launch velocity: 2 to 5 m/s, in a seeded random direction.
 * @param {object} ctx
 * @returns {{x: number, y: number, z: number}}
 */
export function scatterVelocity(ctx) {
  const speed = 2 + ctx.random() * 3;
  const heading = ctx.random();
  const lift = 0.06 + ctx.random() * 0.03;
  const flat = len2(1, lift);
  return {
    x: (cosTurns(heading) * speed) / flat,
    y: (lift * speed) / flat,
    z: (sinTurns(heading) * speed) / flat,
  };
}

// ==== OPUS PACK (S5) BEGIN: toppling. Protected. ====
// A pillar tips when `startTopple` is called, is a 'warning' for COVER.toppleTicks, and then falls in `tick`.
// Where it lies is `solidBoxAt` in the contracts and nothing else, so the sim, the bots and the art agree.
//
// state.aux.cover.topples holds one {solidId, dir, landsAt, byId} per falling pillar. Only solids listed there are
// counted down here. The ring and the bridges count their own 'warning' solids, and may take a falling pillar over:
// once its stage or direction is no longer ours, the record is dropped and nothing lands.

/** How long a pillar stuns the players it lands on. */
export const TOPPLE_STUN_TICKS = 20;

/** Three stone chunks fly on over the edge, m/s: 'along' the fall, 'up', and 'across' to the left, middle and right. */
const CHUNK_SPEED = Object.freeze({ along: 3, up: 2, across: 1 });
const CLEARANCE = 0.01; // metres left between a shoved player and the pillar
const TIE = 1e-9; // metres

const midX = (box) => (box.min.x + box.max.x) / 2;
const midZ = (box) => (box.min.z + box.max.z) / 2;
const solidDef = (ctx, id) => ctx.arena.solids.find((def) => def.id === id);

/**
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.cover = { topples: [] };
}

/**
 * The direction a pillar falls: away from the side the blast is on. The side is the one the blast lies furthest
 * outside of, so a wide bulkhead hit near its end still falls over its face. A tie falls along x.
 * @returns {'+x'|'-x'|'+z'|'-z'}
 */
function directionAway(def, from) {
  const dx = midX(def) - from.x;
  const dz = midZ(def) - from.z;
  const outsideX = Math.abs(dx) - (def.max.x - def.min.x) / 2;
  const outsideZ = Math.abs(dz) - (def.max.z - def.min.z) / 2;
  if (outsideZ > outsideX + TIE) return dz < 0 ? '-z' : '+z';
  return dx < 0 ? '-x' : '+x';
}

/**
 * Tips a pillar over. Call it when a blast has taken the last hp of a solid that is still 'intact' or 'cracked'.
 * Emits pillar_toppled and solid_changed, so the caller emits nothing.
 * @param {object} ctx
 * @param {object} solid   its SolidState
 * @param {object} blast
 * @returns {boolean} false, with nothing changed, if this solid cannot topple. Then the caller shatters it.
 */
export function startTopple(ctx, solid, blast) {
  const def = solidDef(ctx, solid.id);
  if (!def.toppleable || (solid.stage !== 'intact' && solid.stage !== 'cracked')) return false;
  const byId = creditFor(ctx, blast);
  const dir = directionAway(def, blast.pos);
  solid.status = 'warning';
  solid.stage = 'warning';
  solid.hp = 0;
  solid.ticks = COVER.toppleTicks;
  solid.toppleDir = dir;
  ctx.state.aux.cover.topples.push({
    solidId: solid.id, dir, landsAt: ctx.state.tick + COVER.toppleTicks, byId,
  });
  const pos = { x: midX(def), y: (def.min.y + def.max.y) / 2, z: midZ(def) };
  ctx.emit('pillar_toppled', { solidId: solid.id, dir, pos, byId });
  ctx.emit('solid_changed', { solidId: solid.id, status: 'warning' });
  return true;
}

/**
 * Phase 1: counts falling pillars down and lands them. One tipped during tick T is a 'warning' in the states after
 * ticks T to T + 29, and has landed in the state after tick T + 30.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  const { state } = ctx;
  const falling = [];
  for (const topple of state.aux.cover.topples) {
    const solid = state.solids.find((s) => s.id === topple.solidId);
    if (solid.stage !== 'warning' || solid.toppleDir !== topple.dir) continue; // taken over
    solid.ticks = Math.max(0, topple.landsAt - state.tick);
    if (solid.ticks > 0) falling.push(topple);
    else land(ctx, solid, topple.byId);
  }
  state.aux.cover.topples = falling;
}

function land(ctx, solid, byId) {
  const { state } = ctx;
  const def = solidDef(ctx, solid.id);
  const box = solidBoxAt(def, { stage: 'toppled', toppleDir: solid.toppleDir });
  // The upright pillar goes first, so it neither holds the fallen one up nor stands in a shoved player's way.
  solid.status = 'gone';
  solid.stage = 'gone';
  if (groundHeightAt(ctx.arena, state, midX(box), midZ(box), def.min.y) === null) {
    dropChunks(ctx, box, solid.toppleDir);
    ctx.emit('solid_changed', { solidId: solid.id, status: 'gone' });
    return;
  }
  // Players leave while the space is still open. Afterwards `blocksBody` would hold them on their side of the middle.
  const hit = ctx.standing().filter((player) => isUnder(box, player.pos));
  for (const player of hit) shoveOut(ctx, box, player);
  solid.status = 'intact';
  solid.stage = 'toppled';
  ctx.emit('solid_changed', { solidId: solid.id, status: 'intact' });
  for (const player of hit) {
    ko.stun(ctx, player, TOPPLE_STUN_TICKS, byId);
    if (byId !== null && !isFriendly(ctx, player, byId)) ko.credit(ctx, player, byId);
  }
}

/** True when a player with their feet at `pos` is inside the box. */
const isUnder = (box, pos) => boxDistanceXZ(box, pos.x, pos.z) < PLAYER.radius
  && pos.y < box.max.y && pos.y + PLAYER.height > box.min.y;

/** With friendly fire off a teammate is still shoved, but nobody earns their ring-out. The same rule as a blast. */
const isFriendly = (ctx, player, byId) => byId !== player.id && !ctx.rules.friendlyFire
  && ctx.state.players[byId].team === player.team;

/**
 * Moves a player off the landing box: along its short side, to the nearer edge first. If a wall is in the way they go
 * to the other edge, and only when both are closed along the long side. `moveBody` sweeps every try, so nobody ends up
 * in a wall. Someone closed in on all sides stays where they are, and `blocksBody` lets them walk out.
 */
function shoveOut(ctx, box, player) {
  const { pos } = player;
  const short = box.max.x - box.min.x <= box.max.z - box.min.z ? 'x' : 'z';
  for (const axis of [short, short === 'x' ? 'z' : 'x']) {
    const out = PLAYER.radius + CLEARANCE;
    const tries = [box.max[axis] + out - pos[axis], box.min[axis] - out - pos[axis]];
    if (-tries[1] < tries[0]) tries.reverse();
    for (const distance of tries) {
      const body = { pos: { ...pos }, vel: { x: 0, y: 0, z: 0 } };
      body.vel[axis] = distance; // metres in one step of one second
      const { grounded } = moveBody(ctx.world, ctx.state, body, PLAYER_SHAPE, {
        grounded: player.grounded, blockers: ctx.blockers(player), dt: 1,
      });
      if (isUnder(box, body.pos)) continue;
      player.pos = body.pos;
      player.grounded = grounded;
      return;
    }
  }
}

/** The pillar broke on the edge: three chunks along the fallen length, thrown on in the direction of the fall. */
function dropChunks(ctx, box, dir) {
  const axis = dir[1];
  const side = axis === 'x' ? 'z' : 'x';
  const sign = dir[0] === '+' ? 1 : -1;
  const length = box.max[axis] - box.min[axis];
  for (let i = -1; i <= 1; i++) {
    const pos = { x: midX(box), y: box.min.y + COVER.toppledHeight / 2, z: midZ(box) };
    pos[axis] += (sign * i * length) / 4;
    const vel = { x: 0, y: CHUNK_SPEED.up, z: 0 };
    vel[axis] = sign * CHUNK_SPEED.along;
    vel[side] = i * CHUNK_SPEED.across;
    addDebris(ctx, 'stoneChunk', pos, vel);
  }
}

/**
 * The one way a debris piece enters the state. At DEBRIS.cap the oldest piece makes room.
 * @param {object} ctx
 * @param {string} kind   a DebrisKind
 * @param {{x: number, y: number, z: number}} pos   its centre
 * @param {{x: number, y: number, z: number}} vel
 * @returns {object} the new DebrisState
 */
export function addDebris(ctx, kind, pos, vel) {
  const { debris } = ctx.state;
  while (debris.length >= DEBRIS.cap) debris.shift();
  const piece = { id: ctx.newId(), kind, pos: { ...pos }, vel: { ...vel }, ttl: DEBRIS.ttlTicks, grounded: false };
  debris.push(piece);
  return piece;
}
// ==== OPUS PACK (S5) END ====
