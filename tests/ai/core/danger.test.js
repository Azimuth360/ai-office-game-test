// OPUS PACK (B1). Protected: report a bug here, do not edit.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOMB, BOMB_MINI, CHAIN, PLAYER, PROPS, SUDDEN_DEATH, deepFreeze,
} from '../../../src/contracts/constants.js';
import { blastRadiusFor } from '../../../src/contracts/battle-rules.js';
import { cosTurns, len2, sinTurns } from '../../../src/contracts/dmath.js';
import { hashState, isOccluded } from '../../../src/contracts/types.js';
import {
  DANGER_SOURCES, REMOTE_TICKS, SAFE, bombSize, createDanger, mapsFor,
} from '../../../src/ai/danger.js';
import { createNav } from '../../../src/ai/nav.js';
import {
  addBomb, at, cellOn, flatArena, layeredArena, pillar, seeded, setStage, solid, stateOf,
} from '../helpers/nav-fixtures.js';

const FLAT = deepFreeze(flatArena(12));
const LAYERED = deepFreeze(layeredArena());

/** A danger map for a state, with `on(x, z, y)` to read it. */
function mapOf(arena, state, sources) {
  const nav = createNav(arena);
  const danger = createDanger(nav, sources).update(state);
  const on = (x, z, y = 0) => {
    const cell = cellOn(nav, x, y, z);
    assert.ok(cell >= 0, `no cell at ${x}, ${y}, ${z}`);
    return danger.at(cell);
  };
  return { nav, danger, on };
}

/** Every cell's answer, as one array. */
const readAll = ({ nav, danger }) => Array.from({ length: nav.count }, (_, cell) => danger.at(cell));

/** The sim's hit rule, written only with contract queries. `facing` picks which point of the body cover is tested for. */
function isHit(arena, state, bomb, pos, facing) {
  const away = len2(bomb.pos.x - pos.x, bomb.pos.z - pos.z);
  const y = Math.min(pos.y + PLAYER.height, Math.max(pos.y, bomb.pos.y));
  if (len2(Math.max(0, away - PLAYER.radius), bomb.pos.y - y) > bomb.blastRadius) return false;
  const k = facing ? Math.min(1, PLAYER.radius / (away || 1)) : 0;
  return !isOccluded(arena, state, bomb.pos, { x: pos.x + (bomb.pos.x - pos.x) * k, y, z: pos.z + (bomb.pos.z - pos.z) * k });
}

test('a cell counts down to the blast, and is safe outside its reach', () => {
  const state = stateOf(FLAT);
  const bomb = addBomb(state, at(0, 0.32, 0), { fuseTicks: 50 });
  const { danger, on } = mapOf(FLAT, state);
  assert.equal(on(0, 0), 50);
  assert.equal(on(2.5, 0), 50, 'the body reaches 0.35 m closer than its middle');
  assert.equal(on(3.5, 0), SAFE);
  state.tick += 1;
  bomb.fuseTicks -= 1;
  danger.update(state);
  assert.equal(on(0, 0), 49);
  state.tick += 49;
  state.bombs = [];
  danger.update(state);
  assert.equal(on(0, 0), SAFE, 'a finished blast is harmless');
  addBomb(state, at(0, 0.32, 0), { fuseTicks: 0 });
  danger.update(state);
  assert.equal(on(0, 0), 1, 'waiting for a free blast slot');
});

test('no body the sim would hit stands on a cell called safe', () => {
  const nav = createNav(LAYERED);
  const danger = createDanger(nav);
  let hits = 0;
  let cells = 0;
  let falseAlarms = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const rnd = seeded(seed);
    const state = stateOf(LAYERED);
    if (rnd() < 0.5) setStage(state, 6, 'gone');
    if (rnd() < 0.5) setStage(state, 10, 'toppled', '+x');
    let home;
    do home = Math.floor(rnd() * nav.count); while (!nav.open[home]);
    const tier = 1 + Math.floor(rnd() * 3);
    const bomb = addBomb(state, at(nav.x[home], nav.y[home] + BOMB.radius[tier - 1] + (rnd() < 0.3 ? rnd() * 2 : 0), nav.z[home]), {
      tier, fuseTicks: 50, blastRadius: blastRadiusFor({ variant: 'standard', tier, fireUps: Math.floor(rnd() * 4) }),
    });
    danger.update(state);
    nav.forEachNear(bomb.pos.x, bomb.pos.z, bomb.blastRadius + 2, (cell) => {
      let any = false;
      for (let k = 0; k < 5; k++) {
        const turn = rnd();
        const off = k === 0 ? 0 : rnd() * 0.15;
        const pos = at(nav.x[cell] + cosTurns(turn) * off, 0, nav.z[cell] + sinTurns(turn) * off);
        pos.y = nav.groundAt(pos.x, pos.z, nav.y[cell]);
        if (Math.abs(pos.y - nav.y[cell]) > 0.1) continue; // it stepped onto something else
        const hit = isHit(LAYERED, state, bomb, pos, false) || isHit(LAYERED, state, bomb, pos, true);
        assert.equal(danger.atPos(pos), hit ? 50 : SAFE, 'atPos is exact');
        if (hit) { hits += 1; any = true; assert.equal(danger.at(cell), 50, `seed ${seed}`); }
      }
      cells += 1;
      if (!any && danger.at(cell) !== SAFE) falseAlarms += 1;
    });
  }
  assert.ok(hits > 20000, `${hits} hits`);
  assert.ok(falseAlarms < cells * 0.06, `${falseAlarms} of ${cells} cells are called deadly for nothing`);
});

test('pillars and decks give cover, crates do not, and a gone pillar gives none', () => {
  const arena = flatArena(12, {
    solids: [solid(1, 'floor', [-12, -1, -12], [12, 0, 12]), pillar(2, 2, 0, 0)],
    crates: [{ id: 1, pos: at(-2, 0, 0), loot: null, maxHp: 1 }],
  });
  const state = stateOf(arena);
  addBomb(state, at(0, 0.75, 0), { tier: 3, blastRadius: BOMB.blastRadius[2], fuseTicks: 90 });
  const { danger, on } = mapOf(arena, state);
  assert.equal(on(3.5, 0), SAFE);
  assert.equal(on(-3.5, 0), 90);
  setStage(state, 2, 'gone');
  danger.update(state);
  assert.equal(on(3.5, 0), 90);

  const above = stateOf(LAYERED);
  addBomb(above, at(-12, 0.75, -2), { tier: 3, blastRadius: BOMB.blastRadius[2], fuseTicks: 90 });
  const bridge = mapOf(LAYERED, above);
  assert.equal(bridge.on(-12, -2, 0), 90);
  assert.equal(bridge.on(-12, -2, 3), SAFE, 'the deck shields whoever stands on it');
});

test('chained bombs inherit the earlier time and grow, but not through a wall', () => {
  const arena = flatArena(12, {
    solids: [solid(1, 'floor', [-12, -1, -12], [12, 0, 12]), solid(2, 'wall', [-1.5, 0, -12], [-1.2, 3, 12])],
  });
  const state = stateOf(arena);
  const ids = [[0, 40], [2, 140], [4, 120], [-2, 130]].map(([x, fuseTicks]) => addBomb(state, at(x, 0.32, 0), { fuseTicks }).id);
  const { danger, on } = mapOf(arena, state);
  const byId = new Map(danger.blasts().map((b) => [b.id, b]));
  assert.deepEqual(ids.map((id) => byId.get(id).tick), [40, 45, 50, 130]);
  assert.ok(Math.abs(byId.get(ids[2]).radius - BOMB.blastRadius[0] * (1 + 2 * CHAIN.radiusPerLink)) < 1e-9);
  assert.equal(byId.get(ids[3]).radius, BOMB.blastRadius[0]);
  assert.equal(on(5.5, 1), 50);
  assert.equal(on(-3, 0), 130);
});

test('a bomb lit by a blast that has already gone off counts as part of that chain', () => {
  const state = stateOf(FLAT);
  state.tick = 100;
  const chain = { id: state.nextId++, ownerId: null, count: 5, multiplier: 2.5, ticksLeft: 45 };
  state.chains.push(chain);
  state.blasts.push({
    id: state.nextId++, ownerId: null, tier: 1, variant: 'standard', pos: at(0, 0.32, 0), radius: 2.25, shockwaveRadius: 3.26,
    age: 2, chainId: chain.id,
  });
  addBomb(state, at(1.5, 0.32, 0), { fuseTicks: 3 });
  addBomb(state, at(1.5, 0.32, 1), { fuseTicks: 90 }); // the sim did not light this one
  const { danger } = mapOf(FLAT, state);
  const [lit, own] = danger.blasts();
  assert.equal(lit.radius, 2.25 * CHAIN.maxRadiusScale);
  assert.equal(lit.tick, 103);
  assert.equal(own.tick, 108, 'though the lit bomb will');
});

test('flying and sliding bombs threaten where they will be', () => {
  const state = stateOf(FLAT);
  const thrown = addBomb(state, at(-8, 1.5, 0), { phase: 'airborne', vel: at(9, 5.5, 0), fuseTicks: 100 });
  const { danger, on } = mapOf(FLAT, state);
  assert.equal(on(-2, 0), 100, 'around the landing');
  assert.equal(on(-8, 5), SAFE);
  assert.equal(on(-10.5, 0), SAFE, 'it has left');
  thrown.vel = at(-9, 5.5, 0);
  danger.update(state);
  assert.deepEqual(danger.blasts(), [], 'it falls into the void');

  const arena = flatArena(12, { solids: [...FLAT.solids, solid(2, 'wall', [6, 0, -12], [6.5, 3, 12])] });
  const kicked = stateOf(arena);
  addBomb(kicked, at(0, 0.32, 0), { phase: 'sliding', vel: at(BOMB.kickSpeed, 0, 0), fuseTicks: 100 });
  const slide = mapOf(arena, kicked);
  assert.equal(slide.on(5.5, 0), 100);
  assert.equal(slide.on(7.5, 0), SAFE, 'stopped by the wall');
  const [rolling] = kicked.bombs;
  for (let i = 0; i < 12; i++) { // small moves, which the forecast rounds away
    rolling.pos.x += 0.04;
    slide.danger.update(kicked);
    const fresh = mapOf(arena, kicked);
    for (let slot = 0; slot < slide.nav.to.length; slot++) {
      const to = slide.nav.to[slot];
      if (to >= 0) assert.equal(slide.danger.canStep(slot >> 3, to), fresh.danger.canStep(slot >> 3, to));
    }
  }
});

test('carried bombs are quiet until they overcook, and remote bombs are always urgent', () => {
  const state = stateOf(FLAT);
  const holder = state.players[0];
  holder.pos = at(0, 0, 0);
  const bomb = addBomb(state, at(0, 1.6, 0), { phase: 'carried', carrierId: 0, ownerId: 0, fuseTicks: 80 });
  holder.carryingId = bomb.id;
  const { danger, on } = mapOf(FLAT, state);
  assert.equal(on(0, 0), SAFE);
  holder.pumpTicks = BOMB.pumpTicks[2] + 100;
  assert.equal(danger.update(state) && on(0, 0), 20);
  holder.pumpTicks = 0;
  state.mutators.push({ id: 'hotPotato', ticksLeft: 60 });
  assert.equal(danger.update(state) && on(0, 0), 80);
  state.mutators = [];
  addBomb(state, at(2, 0.32, 0), { fuseTicks: 30 });
  assert.equal(danger.update(state) && on(-1.5, 0), 35, 'a blast still sets it off');

  const remote = stateOf(FLAT);
  addBomb(remote, at(0, 0.32, 0), { remote: true, fuseTicks: 140 });
  const map = mapOf(FLAT, remote);
  assert.equal(map.on(0, 0), REMOTE_TICKS);
  remote.tick += 20;
  map.danger.update(remote);
  assert.equal(map.on(0, 0), REMOTE_TICKS, 'it never counts down');
});

test('the ring turns ground deadly from the outside in, after its grace', () => {
  const state = stateOf(FLAT);
  const { nav, danger, on } = mapOf(FLAT, state);
  const { graceTicks, shrinkTicks, collapseTicks } = SUDDEN_DEATH;
  assert.equal(on(11, 0), SAFE);
  state.ring = { phase: 'warn', step: 1, radius: 10.25, nextRadius: 6.25, ticksLeft: 60 };
  danger.update(state);
  assert.equal(on(6, 0), SAFE);
  assert.equal(on(8, 0), 60 + shrinkTicks / 2 + graceTicks);
  assert.equal(danger.ringAt(cellOn(nav, 8, 0, 0)), 60 + shrinkTicks / 2);
  assert.equal(on(11, 0), graceTicks);
  assert.equal(danger.ringAt(cellOn(nav, 11, 0, 0)), 0);
  assert.equal(danger.ringAt(cellOn(nav, 6, 0, 0)), SAFE);
  state.ring = { phase: 'shrink', step: 1, radius: 10.25, nextRadius: 6.25, ticksLeft: 100 };
  danger.update(state);
  assert.equal(danger.ringAt(cellOn(nav, 8, 0, 0)), 50);
  state.ring = { phase: 'final', step: 6, radius: 2.5, nextRadius: 2.5, ticksLeft: 0 };
  state.roundTicksLeft = 200;
  danger.update(state);
  assert.equal(danger.ringAt(cellOn(nav, 1, 0, 0)), 200 + collapseTicks / 2);
  assert.equal(danger.ringAt(cellOn(nav, 4, 0, 0)), 0);
});

test('bombs outside the ring go off when it starts to move', () => {
  const state = stateOf(FLAT);
  state.ring = { phase: 'warn', step: 1, radius: 8, nextRadius: 6, ticksLeft: 40 };
  addBomb(state, at(9, 0.32, 0), { fuseTicks: 120 });
  addBomb(state, at(0, 0.32, 0), { fuseTicks: 120 });
  assert.deepEqual(mapOf(FLAT, state).danger.blasts().map((b) => b.tick), [40, 120]);
});

test('a resting bomb lets a body out but not in, on its own level only', () => {
  const state = stateOf(LAYERED);
  addBomb(state, at(-12, 0.32, -2));
  const { nav, danger } = mapOf(LAYERED, state);
  const [on, beside, away] = [-12, -11.5, -11].map((x) => cellOn(nav, x, 0, -2));
  assert.equal(danger.canStep(on, beside), true);
  assert.equal(danger.canStep(beside, away), true);
  assert.equal(danger.canStep(away, beside), false);
  assert.equal(danger.canStep(beside, on), false);
  assert.equal(danger.canStep(cellOn(nav, -11.5, 3, -2), cellOn(nav, -12, 3, -2)), true, 'the deck above is free');
});

test('trial shows one more bomb without touching the live map', () => {
  const state = stateOf(FLAT);
  addBomb(state, at(0, 0.32, 0), { fuseTicks: 40 });
  const map = mapOf(FLAT, state);
  const before = readAll(map);
  const { nav, danger } = map;
  const far = danger.trial({ pos: at(6, 0.32, 0), radius: 2.25 });
  assert.equal(far.blastIn, BOMB.fuseTicks);
  assert.equal(far.at(cellOn(nav, 7, 0, 0)), BOMB.fuseTicks);
  assert.equal(far.at(cellOn(nav, 0, 0, 0)), 40);
  assert.equal(far.canStep(cellOn(nav, 5, 0, 0), cellOn(nav, 5.5, 0, 0)), false);
  const lit = danger.trial({ pos: at(2, BOMB_MINI.radius, 0), radius: BOMB_MINI.blastRadius, variant: 'mini' });
  assert.equal(lit.blastIn, 45, 'lit by the bomb next to it');
  assert.equal(lit.at(cellOn(nav, 3, 0, 0)), 45);
  assert.equal(lit.at(cellOn(nav, 7, 0, 0)), SAFE, 'the earlier trial is forgotten');
  assert.deepEqual(readAll(map), before);
  assert.equal(danger.canStep(cellOn(nav, 5, 0, 0), cellOn(nav, 5.5, 0, 0)), true);
});

test('extension point: props and bridges plug in as sources, chains included', () => {
  const propSource = (state, sink) => {
    for (const p of state.props) {
      if (p.status === 'spent') continue;
      const { radius, height, blastRadius, tier, primeTicks } = PROPS[p.kind];
      sink.charge({
        id: p.id, tick: p.status === 'primed' ? state.tick + p.ticks : SAFE, spots: [at(p.pos.x, p.pos.y + height / 2, p.pos.z)],
        radius: blastRadius, tier, variant: 'standard', size: radius, lag: primeTicks,
      });
    }
  };
  const bridgeSource = (state, sink) => {
    for (const s of state.solids) {
      if (s.stage !== 'warning') continue;
      const { min, max } = LAYERED.solids.find((d) => d.id === s.id);
      sink.zone({ tick: state.tick + s.ticks, min: at(min.x, max.y, min.z), max: at(max.x, max.y, max.z) });
    }
  };
  const slam = (state, sink) => sink.zone({ tick: 25, min: at(10, 0, 6), max: at(10, 0, 6), radius: 2 });
  const state = stateOf(LAYERED);
  const { danger, on } = mapOf(LAYERED, state, [...DANGER_SOURCES, propSource, bridgeSource, slam]);
  assert.equal(on(-3, -9), SAFE, 'an armed barrel is quiet');
  addBomb(state, at(-3, 0.32, -8.5), { fuseTicks: 60 });
  const beyond = addBomb(state, at(-3, 0.32, -12.3), { fuseTicks: 140 });
  setStage(state, 6, 'warning');
  state.solids.find((s) => s.id === 6).ticks = 70;
  danger.update(state);
  assert.deepEqual(danger.blasts().map((b) => [b.id, b.tick]), [[1000, 60], [1, 65], [beyond.id, 70]]);
  assert.equal(on(-6, -10), 65);
  assert.equal(on(-12, -2, 3), 70);
  assert.equal(on(-12, -2, 0), SAFE, 'under the warned bridge');
  assert.equal(on(-12, -7, 3), SAFE, 'the bridgehead stays');
  assert.equal(on(10, 7.5), 25);
  assert.equal(on(10, 9), SAFE);

  const late = (s, sink) => sink.charge({
    id: 5, tick: s.tick - 3, spots: [at(0, 0.3, 0)], radius: 2, tier: 1, variant: 'standard', size: 0.3, lag: 5,
  });
  assert.equal(mapOf(FLAT, stateOf(FLAT), [late]).on(0, 0), 1, 'an overdue charge goes off next tick');
});

test('nothing is repainted while no threat changes', () => {
  const state = stateOf(FLAT);
  const bombs = [addBomb(state, at(0, 0.32, 0)), addBomb(state, at(6, 0.32, 6))];
  const nav = createNav(FLAT);
  let scans = 0;
  const { forEachNear } = nav;
  nav.forEachNear = (...args) => { scans += 1; forEachNear(...args); };
  const danger = createDanger(nav).update(state);
  assert.ok(scans > 0);
  scans = 0;
  for (let t = 0; t < 20; t++) {
    state.tick += 1;
    for (const b of bombs) b.fuseTicks -= 1;
    danger.update(state);
  }
  assert.equal(scans, 0);
  assert.equal(danger.at(cellOn(nav, 0, 0, 0)), BOMB.fuseTicks - 20);
});

test('answers depend on the state alone: shared, separate and interleaved maps agree', () => {
  const rnd = seeded(21);
  const states = Array.from({ length: 6 }, (_, k) => {
    const state = stateOf(LAYERED);
    state.tick = k * 7;
    if (k % 2) setStage(state, 6, 'gone');
    for (let i = 0; i < 5; i++) {
      const flying = rnd() < 0.4;
      addBomb(state, at(rnd() * 20 - 10, 3.5, rnd() * 14 - 8), {
        phase: flying ? 'airborne' : 'resting', vel: flying ? at(rnd() * 8 - 4, 4, rnd() * 8 - 4) : at(0, 0, 0),
        fuseTicks: 20 + Math.floor(rnd() * 100),
      });
    }
    return deepFreeze(state);
  });
  const shared = mapsFor(LAYERED);
  assert.equal(mapsFor(LAYERED), shared, 'one map per arena');
  assert.notEqual(mapsFor(FLAT), shared);
  for (const k of [0, 1, 0, 2, 5, 3, 3, 4, 1]) {
    const before = hashState(states[k]);
    shared.danger.update(states[k]);
    assert.deepEqual(readAll(shared), readAll(mapOf(LAYERED, states[k])), `state ${k}`);
    assert.equal(hashState(states[k]), before, 'the state is only read');
  }
});

test('bombSize knows all four sizes', () => {
  assert.deepEqual([1, 2, 3].map((tier) => bombSize({ tier, variant: 'standard' })), BOMB.radius);
  assert.equal(bombSize({ tier: 1, variant: 'mini' }), BOMB_MINI.radius);
});
