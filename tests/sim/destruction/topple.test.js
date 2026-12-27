// OPUS PACK (S5). Protected. Toppling pillars, through the real step order.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createContext, initRound, stepTick } from '../../../src/sim/step.js';
import { TOPPLE_STUN_TICKS, addDebris, startTopple } from '../../../src/sim/systems/cover.js';
import { BOMB, COVER, DEBRIS, PLAYER, SCORE } from '../../../src/contracts/constants.js';
import {
  boxDistanceXZ, createInitialState, createInputFrame, createMatchRules, createSlots, hashState, solidBoxAt, validate,
} from '../../../src/contracts/types.js';
import { makeArena, makeConfig } from '../helpers/arena.js';

const at = (x, y, z) => ({ x, y, z });
const box = (id, kind, min, max, over = {}) => ({
  id, kind, min: at(...min), max: at(...max), destructible: false, coverClass: 'none', maxHp: 0, toppleable: false,
  ...over,
});
const FLOOR = box(1, 'floor', [-16, -1, -16], [16, 0, 16]);
/** A heavy pillar, 0.8 x 1.5 x 0.8 m like the ones in the finished arenas unless told otherwise. */
const pillar = (min = [-0.4, 0, -0.4], max = [0.4, 1.5, 0.4], id = 2) => box(id, 'pillar', min, max, {
  destructible: true, coverClass: 'heavy', maxHp: 3, toppleable: true,
});
const FAR = [at(-12, 0, -12), at(-12, 0, 12)];

/** Two players far away, no crates or props, and only the given solids. */
function world(solids, { players = FAR, rules = {}, crates = [], oneTeam = false } = {}) {
  const slots = createSlots(players.map(() => 'human'));
  slots.forEach((slot, i) => { slot.team = oneTeam ? 0 : i; });
  const config = makeConfig({
    arena: { ...makeArena(), solids, ramps: [], crates, props: [] },
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, suddenDeath: false, ...rules }),
  });
  const state = createInitialState(config);
  const ctx = createContext(config, state);
  initRound(ctx);
  players.forEach((pos, i) => { state.players[i].pos = { ...pos }; });
  const run = (ticks, inputs = []) => {
    const events = [];
    for (let i = 0; i < ticks; i++) events.push(...stepTick(ctx, inputs));
    assert.deepEqual(validate('SimState', state), []);
    return events;
  };
  const solid = (id = 2) => state.solids.find((s) => s.id === id);
  return { ctx, state, run, solid };
}

/** Tips a pillar from outside a tick, so the state holds `ticks: 30` before the next step. */
function tip(w, from, { id = 2, ownerId = 0 } = {}) {
  w.ctx.events = [];
  const blast = { id: 900, ownerId, tier: 3, variant: 'standard', pos: from, radius: 4.75, chainId: 901 };
  const started = startTopple(w.ctx, w.solid(id), blast);
  return { started, events: w.ctx.events };
}

const landingBox = (w, id = 2) => solidBoxAt(w.ctx.arena.solids.find((s) => s.id === id), w.solid(id));
const isClear = (b, pos) => boxDistanceXZ(b, pos.x, pos.z) >= PLAYER.radius
  || pos.y >= b.max.y || pos.y + PLAYER.height <= b.min.y;
const near = (actual, expected, slack, text) => assert.ok(Math.abs(actual - expected) <= slack, `${text}: ${actual}`);

test('a pillar falls away from the blast in all four directions, after exactly 30 ticks of warning', () => {
  const cases = [
    [at(-2, 0.75, 0.3), '+x'], [at(2, 0.75, 0.3), '-x'], [at(0.3, 0.75, -2), '+z'], [at(0.3, 0.75, 2), '-z'],
  ];
  for (const [from, dir] of cases) {
    const w = world([FLOOR, pillar()]);
    const { started, events } = tip(w, from);
    assert.equal(started, true);
    assert.deepEqual(events, [
      { type: 'pillar_toppled', tick: 0, solidId: 2, dir, pos: at(0, 0.75, 0), byId: 0 },
      { type: 'solid_changed', tick: 0, solidId: 2, status: 'warning' },
    ]);
    for (let left = COVER.toppleTicks; left > 0; left--) {
      assert.deepEqual(w.solid(), { id: 2, status: 'warning', stage: 'warning', hp: 0, ticks: left, toppleDir: dir });
      const now = w.run(1).filter((e) => e.type === 'solid_changed' || e.type === 'pillar_toppled');
      assert.deepEqual(now, left > 1 ? [] : [{ type: 'solid_changed', tick: 30, solidId: 2, status: 'intact' }]);
    }
    assert.deepEqual(w.solid(), { id: 2, status: 'intact', stage: 'toppled', hp: 0, ticks: 0, toppleDir: dir });
    const lying = landingBox(w);
    assert.equal(lying.max.y, COVER.toppledHeight);
    // It lies on the far side of the blast.
    const centre = { x: (lying.min.x + lying.max.x) / 2, z: (lying.min.z + lying.max.z) / 2 };
    assert.ok(centre.x * from.x + centre.z * from.z < -1, dir);
    w.run(60);
    assert.equal(w.solid().stage, 'toppled');
    assert.deepEqual(w.state.aux.cover.topples, []);
  }
});

test('a wide bulkhead hit near its end falls over its face, and ties are settled the same way every time', () => {
  const wide = pillar([-1, 0, -0.3], [1, 1.5, 0.3]);
  const cases = [
    [wide, at(-0.95, 0.5, -1), '+z'], [wide, at(0.95, 0.5, 1), '-z'], [wide, at(-2, 0.5, -0.5), '+x'],
    [pillar(), at(-2, 0.5, -2), '+x'], [pillar(), at(2, 0.5, -2), '-x'], [pillar(), at(0, 2, 0), '+x'],
  ];
  for (const [def, from, dir] of cases) {
    const w = world([FLOOR, def]);
    tip(w, from);
    assert.equal(w.solid().toppleDir, dir);
  }
});

test('only a standing pillar can be tipped, and only once', () => {
  const w = world([FLOOR, pillar(), { ...pillar([4, 0, 4], [5, 2, 5], 3), toppleable: false }]);
  assert.deepEqual(tip(w, at(-2, 0.5, 0), { id: 3 }), { started: false, events: [] });
  assert.equal(w.solid(3).stage, 'intact');
  w.solid().stage = 'cracked';
  assert.equal(tip(w, at(-2, 0.5, 0)).started, true);
  w.run(10);
  // A second blast from the other side neither turns the pillar nor restarts the warning.
  assert.deepEqual(tip(w, at(2, 0.5, 0)), { started: false, events: [] });
  w.run(20);
  assert.equal(w.solid().stage, 'toppled');
  assert.equal(w.solid().toppleDir, '+x');
  assert.equal(tip(w, at(2, 0.5, 0)).started, false);
  assert.equal(w.solid().stage, 'toppled');
});

test('over a void the pillar is gone and leaves three stone chunks flying on', () => {
  for (const [from, dir, axis, sign] of [[at(-2, 0.5, 0), '+x', 'x', 1], [at(0, 0.5, 2), '-z', 'z', -1]]) {
    const players = [at(-0.8, 0, 0.8), at(0.8, 0, 0.8)];
    const w = world([box(1, 'floor', [-1, -1, -1], [1, 0, 1]), pillar()], { players });
    tip(w, from);
    w.run(COVER.toppleTicks - 1);
    assert.equal(w.solid().stage, 'warning');
    assert.deepEqual(w.state.debris, []);
    const changes = w.run(1).filter((e) => e.type === 'solid_changed');
    assert.deepEqual(changes, [{ type: 'solid_changed', tick: 30, solidId: 2, status: 'gone' }]);
    assert.deepEqual(w.solid(), { id: 2, status: 'gone', stage: 'gone', hp: 0, ticks: 0, toppleDir: dir });
    const chunks = w.state.debris;
    assert.deepEqual(chunks.map((d) => d.kind), ['stoneChunk', 'stoneChunk', 'stoneChunk']);
    chunks.forEach((chunk, i) => {
      near(chunk.pos[axis] * sign, 0.4 + (1.5 * (i + 1)) / 4, 0.15, 'spread along the fallen length');
      assert.ok(chunk.vel[axis] * sign > 0, 'on in the direction of the fall');
    });
    assert.equal(w.state.players[0].stunTicks + w.state.players[1].stunTicks, 0, 'nothing landed on anybody');
  }
});

test('the ledge rule looks at the landing centre, at any depth, when the pillar lands', () => {
  const centreX = 0.4 + 0.75;
  const upTo = (x) => box(1, 'floor', [-16, -1, -16], [x, 0, 16]);
  const stageAfter = (solids, during = () => {}) => {
    const w = world(solids);
    tip(w, at(-2, 0.5, 0));
    w.run(15);
    during(w);
    w.run(15);
    return w.solid().stage;
  };
  assert.equal(stageAfter([upTo(centreX + 0.01), pillar()]), 'toppled');
  assert.equal(stageAfter([upTo(centreX - 0.01), pillar()]), 'gone');
  // A lower terrace is not a void: the pillar lies level with its own base, where solidBoxAt puts it.
  assert.equal(stageAfter([upTo(0.5), box(9, 'floor', [0.5, -3, -16], [16, -2, 16]), pillar()]), 'toppled');
  // A bridge that falls while the pillar is falling no longer holds it.
  const bridge = box(5, 'bridge', [0.5, -0.3, -2], [6, 0, 2], { destructible: true, coverClass: 'light', maxHp: 2 });
  assert.equal(stageAfter([upTo(0.5), bridge, pillar()]), 'toppled');
  assert.equal(stageAfter([upTo(0.5), bridge, pillar()], (w) => {
    w.solid(5).status = 'gone';
    w.solid(5).stage = 'gone';
  }), 'gone');
});

test('players under the landing are shoved out along the short side and stunned for 20 ticks', () => {
  // The box runs from x 0.4 to 1.9 and z -0.4 to 0.4, so the short side is z. The second player is only half under it.
  const w = world([FLOOR, pillar()], { players: [at(1.2, 0, 0.1), at(1.2, 0, -0.7), at(1, 0, 0.76), at(-0.8, 0, 0)] });
  tip(w, at(-2, 0.5, 0));
  w.run(29);
  const before = w.state.players.map((p) => ({ ...p.pos }));
  const events = w.run(1);
  const lying = landingBox(w);
  const [a, b, beside, behind] = w.state.players;
  near(a.pos.z, 0.4 + PLAYER.radius, 0.02, 'nearest edge, +z');
  near(b.pos.z, -0.4 - PLAYER.radius, 0.02, 'nearest edge, -z');
  for (const p of [a, b]) {
    assert.equal(p.pos.x, before[p.id].x, 'not along the long side');
    assert.equal(p.stunTicks, TOPPLE_STUN_TICKS);
    assert.equal(p.hearts, 3);
    assert.ok(isClear(lying, p.pos));
  }
  assert.deepEqual([beside.pos, behind.pos], [before[2], before[3]], 'near misses are left alone');
  assert.deepEqual(events.filter((e) => e.type === 'player_stunned').map((e) => [e.playerId, e.byId, e.ticks]),
    [[0, 0, 20], [1, 0, 20]]);

  // They cannot act for 20 ticks, and then walk away.
  const walk = [createInputFrame({ moveZ: 1 })];
  const held = a.pos.z;
  w.run(TOPPLE_STUN_TICKS - 1, walk);
  assert.equal(a.pos.z, held);
  w.run(10, walk);
  assert.ok(a.pos.z > held + 0.2);
});

test('the short side of a wide bulkhead is the way it fell', () => {
  // It falls over +z: x -1.5 to 1.5, z 0.3 to 1.8. One player is nearer the free ground where it stood.
  const w = world([FLOOR, pillar([-1.5, 0, -0.3], [1.5, 1.5, 0.3])], { players: [at(0, 0, 0.9), at(0, 0, 1.4)] });
  tip(w, at(0, 0.5, -2));
  w.run(30);
  near(w.state.players[0].pos.z, 0.3 - PLAYER.radius, 0.02, 'back over the footprint');
  near(w.state.players[1].pos.z, 1.8 + PLAYER.radius, 0.02, 'onwards');
});

test('a wall sends the player out on the other side, and nobody ends up inside a wall', () => {
  const north = box(6, 'wall', [-2, 0, 0.5], [4, 2, 0.8]);
  const south = box(7, 'wall', [-2, 0, -0.8], [4, 2, -0.5]);
  const one = world([FLOOR, north, pillar()], { players: [at(1.2, 0, 0.1), FAR[0]] });
  tip(one, at(-2, 0.5, 0));
  one.run(30);
  near(one.state.players[0].pos.z, -0.4 - PLAYER.radius, 0.02, 'the open side');

  // Both sides closed: out at the nearer end of the corridor.
  const both = world([FLOOR, north, south, pillar()], { players: [at(1.4, 0, 0), at(0.6, 0, 0)] });
  tip(both, at(-2, 0.5, 0));
  both.run(30);
  near(both.state.players[0].pos.x, 1.9 + PLAYER.radius, 0.02, 'the far end');
  near(both.state.players[1].pos.x, 0.4 - PLAYER.radius, 0.02, 'where the pillar stood');

  // Closed on all sides: still under the pillar, stunned, and then free to move along it.
  const end = box(8, 'wall', [2, 0, -0.5], [2.3, 2, 0.5]);
  const back = box(9, 'wall', [0, 0, -0.5], [0.2, 2, 0.5]);
  const shut = world([FLOOR, north, south, end, back, pillar()], { players: [at(0.8, 0, 0), FAR[0]] });
  tip(shut, at(-2, 0.5, 0));
  shut.run(30);
  assert.equal(shut.state.players[0].stunTicks, TOPPLE_STUN_TICKS);
  assert.deepEqual(shut.state.players[0].pos, at(0.8, 0, 0));
  shut.run(40, [createInputFrame({ moveX: 1 })]);
  assert.ok(shut.state.players[0].pos.x > 1.2, 'blocksBody lets them move');
});

test('height decides who is under it: not on a crate, not on the terrace below, but in a low jump', () => {
  const crates = [{ id: 1, pos: at(1.2, 0, 0), loot: null, maxHp: 1 }];
  const onCrate = world([FLOOR, pillar()], { players: [at(1.2, 1, 0), FAR[0]], crates });
  tip(onCrate, at(-2, 0.5, 0));
  onCrate.run(30);
  assert.deepEqual(onCrate.state.players[0].pos, at(1.2, 1, 0));
  assert.equal(onCrate.state.players[0].stunTicks, 0);

  const upper = box(1, 'floor', [-16, -1, -16], [0.5, 0, 16]);
  const lower = box(9, 'floor', [-16, -3, -16], [16, -2, 16]);
  const below = world([upper, lower, pillar()], { players: [at(1.2, -2, 0), FAR[0]] });
  tip(below, at(-2, 0.5, 0));
  below.run(30);
  assert.equal(below.solid().stage, 'toppled');
  assert.deepEqual(below.state.players[0].pos, at(1.2, -2, 0));
  assert.equal(below.state.players[0].stunTicks, 0);

  const jumping = world([FLOOR, pillar()], { players: [at(1.2, 0, 0), FAR[0]] });
  tip(jumping, at(-2, 0.5, 0));
  jumping.run(29);
  Object.assign(jumping.state.players[0], { pos: at(1.2, 0.3, 0.1), grounded: false });
  jumping.run(1);
  assert.equal(jumping.state.players[0].stunTicks, TOPPLE_STUN_TICKS);
  assert.ok(isClear(landingBox(jumping), jumping.state.players[0].pos));
});

test('a player shoved off a ledge is a ring-out for whoever tipped the pillar', () => {
  const ledge = box(1, 'floor', [-16, -1, -16], [16, 0, 0.5]);
  // One team, friendly fire, and whether the ring-out is credited. The shove and the stun always happen.
  const cases = [[false, true, true], [false, false, true], [true, true, true], [true, false, false]];
  for (const [oneTeam, friendlyFire, paid] of cases) {
    const players = [at(-12, 0, -12), at(1.2, 0, 0.1)];
    const w = world([ledge, pillar()], { players, rules: { friendlyFire }, oneTeam });
    tip(w, at(-2, 0.5, 0));
    w.run(30);
    assert.equal(w.state.players[1].stunTicks, TOPPLE_STUN_TICKS);
    const kos = w.run(60).filter((e) => e.type === 'player_ko');
    assert.deepEqual(kos.map((e) => [e.playerId, e.byId, e.cause]), [[1, paid ? 0 : null, 'ringOut']]);
    assert.equal(w.state.players[0].points, paid ? SCORE.ringOut : 0);
  }
  // Nobody tipped it: an older credit is kept, as after an ownerless blast.
  const w = world([ledge, pillar()], { players: [at(-12, 0, -12), at(1.2, 0, 0.1)] });
  tip(w, at(-2, 0.5, 0), { ownerId: null });
  w.state.aux.ko.credit[1] = { byId: 0, tick: 0 };
  assert.equal(w.run(90).find((e) => e.type === 'player_ko').byId, 0);
});

test('a carrier under the pillar drops the bomb', () => {
  const w = world([FLOOR, pillar()], { players: [at(1.2, 0, 0.1), FAR[0]] });
  const { state } = w;
  state.bombs.push({
    id: state.nextId++, ownerId: 0, tier: 1, variant: 'standard', phase: 'carried', pos: at(1.2, 1.6, 0.1),
    vel: at(0, 0, 0), fuseTicks: BOMB.fuseTicks, blastRadius: 2.25, remote: false, carrierId: 0, hops: 0,
  });
  state.players[0].carryingId = state.bombs[0].id;
  tip(w, at(-2, 0.5, 0));
  w.run(30);
  assert.equal(state.players[0].carryingId, null);
  assert.equal(state.bombs[0].carrierId, null);
});

test('the ring can take a falling pillar over, and its own warnings are never counted here', () => {
  // Gone early, for example because the ring finished it.
  const early = world([FLOOR, pillar()], { players: [at(1.2, 0, 0.1), FAR[0]] });
  tip(early, at(-2, 0.5, 0));
  early.run(12);
  Object.assign(early.solid(), { status: 'gone', stage: 'gone', ticks: 0 });
  assert.deepEqual(early.run(40).filter((e) => e.type === 'solid_changed' || e.type === 'player_stunned'), []);
  assert.equal(early.solid().stage, 'gone');
  assert.deepEqual(early.state.debris, []);
  assert.deepEqual(early.state.aux.cover.topples, []);

  // Restarted as a plain warning.
  const restarted = world([FLOOR, pillar()]);
  tip(restarted, at(-2, 0.5, 0));
  restarted.run(12);
  Object.assign(restarted.solid(), { ticks: 120, toppleDir: null });
  restarted.run(40);
  assert.equal(restarted.solid().ticks, 120);
  assert.equal(restarted.solid().stage, 'warning');

  // Never ours, even with a direction left over from an earlier fall.
  const plain = world([FLOOR, pillar()]);
  Object.assign(plain.solid(), { status: 'warning', stage: 'warning', ticks: 120, toppleDir: '+x' });
  plain.run(40);
  assert.equal(plain.solid().ticks, 120);
  assert.equal(plain.solid().stage, 'warning');
});

test('debris never passes the cap, and the oldest piece goes first', () => {
  const w = world([FLOOR, pillar()]);
  const ids = Array.from({ length: DEBRIS.cap + 3 },
    (_, i) => addDebris(w.ctx, 'crateShard', at(i / 4, 1, 5), at(0, 0, 0)).id);
  assert.equal(w.state.debris.length, DEBRIS.cap);
  assert.deepEqual(w.state.debris.map((d) => d.id), ids.slice(3));
  assert.deepEqual(w.state.debris[0], {
    id: ids[3], kind: 'crateShard', pos: at(0.75, 1, 5), vel: at(0, 0, 0), ttl: DEBRIS.ttlTicks, grounded: false,
  });
  assert.deepEqual(validate('SimState', w.state), []);
});

test('the same fall gives the same state', () => {
  const play = () => {
    const solids = [FLOOR, pillar(), pillar([3, 0, 3], [5, 2, 3.6], 3)];
    const w = world(solids, { players: [at(1.2, 0, 0.1), at(4, 0, 4.4)] });
    tip(w, at(-2, 0.5, 0.2));
    tip(w, at(4.2, 0.5, 1), { id: 3, ownerId: 1 });
    w.run(80, [createInputFrame({ moveX: 1 }), createInputFrame({ moveZ: -1 })]);
    assert.deepEqual([w.solid(2).stage, w.solid(3).stage], ['toppled', 'toppled']);
    return hashState(w.state);
  };
  assert.equal(play(), play());
});
