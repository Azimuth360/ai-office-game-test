import test from 'node:test';
import assert from 'node:assert/strict';
import { deepFreeze } from '../../../src/contracts/constants.js';
import { hashState, validate } from '../../../src/contracts/types.js';
import { createBossBrain, ATTACK_TIMINGS } from '../../../src/ai/boss/index.js';
import { BOSS_STAGES, simFor, neutralInputs } from './helpers.js';

/** Tracks the sim's own attack-end tick from observed phase changes. */
function gapClock() {
  let prevPhase = null;
  let prevStage = null;
  let lastEnd = null;
  return {
    observe(state) {
      const boss = state.boss;
      if (prevStage !== null && boss.stage !== prevStage) lastEnd = state.tick;
      if (prevPhase !== null && boss.phase !== prevPhase && boss.phase === 'hunt'
        && (prevPhase === 'attack' || prevPhase === 'exposed')) lastEnd = state.tick;
      prevPhase = boss.phase;
      prevStage = boss.stage;
    },
    get lastEnd() { return lastEnd; },
  };
}

/** Checks one command against the BossCommand contract and the boss rules. */
function assertCommand(state, command, def, clock, label) {
  assert.deepEqual(validate('BossCommand', command), [], `${label}: valid BossCommand`);
  assert.ok(Number.isFinite(command.moveX) && Number.isFinite(command.moveZ), `${label}: finite stick`);
  assert.ok(command.moveX * command.moveX + command.moveZ * command.moveZ <= 1.0001, `${label}: stick length`);
  if (state.boss.phase !== 'hunt') {
    assert.equal(command.attack, null, `${label}: attack only in hunt`);
    assert.equal(command.moveX, 0, `${label}: neutral stick outside hunt`);
    assert.equal(command.moveZ, 0, `${label}: neutral stick outside hunt`);
    return;
  }
  if (command.attack === null) return;
  const entry = def.attacks.find((candidate) => candidate.kind === command.attack);
  assert.ok(entry, `${label}: known attack ${command.attack}`);
  assert.ok(entry.minStage <= state.boss.stage, `${label}: ${command.attack} unlocked at stage ${state.boss.stage}`);
  assert.ok(clock.lastEnd === null || state.tick + 1 - clock.lastEnd >= def.attackGapTicks,
    `${label}: gap respected`);
  if (command.attack === 'waxSpit') {
    assert.ok(command.targetPos !== null && typeof command.targetPos === 'object', `${label}: wax targetPos`);
    stripGround(command.targetPos);
  } else {
    assert.equal(command.targetPos, null, `${label}: only waxSpit takes targetPos`);
  }
}

function stripGround(pos) {
  assert.ok(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z), 'finite targetPos');
}

test('brains stay valid over three bosses, three stages, 1-4 players, seeds 1-5', () => {
  for (const { bossId, campaignId, stageId } of BOSS_STAGES) {
    for (let stage = 1; stage <= 3; stage++) {
      for (let crew = 1; crew <= 4; crew++) {
        for (let seed = 1; seed <= 5; seed++) {
          const { sim, setup } = simFor({
            campaignId, stageId, crew, kind: 'human', seed,
          });
          const state = sim.getState();
          state.boss.stage = stage;
          state.boss.hp = setup.boss.stageHp[stage - 1];
          const brain = createBossBrain({ seed: seed * 37 + crew, arena: setup.arena, boss: setup.boss });
          const clock = gapClock();
          const frozenTicks = new Set([0, 190, 260, 340, 460]);
          let sawAttack = false;
          for (let t = 0; t < 620; t++) {
            const current = sim.getState();
            clock.observe(current);
            let command;
            if (frozenTicks.has(t) || (t > 180 && t % 83 === 0)) {
              const frozen = deepFreeze(structuredClone(current));
              command = brain.think(frozen);
            } else {
              command = brain.think(current);
            }
            assertCommand(current, command, setup.boss, clock,
              `${bossId} s${stage} crew${crew} seed${seed} tick${current.tick}`);
            if (command.attack !== null) sawAttack = true;
            const beforePhase = current.boss.phase;
            sim.step(neutralInputs(), command);
            if (command.attack !== null) {
              assert.equal(sim.getState().boss.phase, 'telegraph',
                `${bossId} ${command.attack} was accepted at tick ${current.tick}`);
              assert.equal(beforePhase, 'hunt');
            }
          }
          assert.ok(sawAttack, `${bossId} stage ${stage} crew ${crew} seed ${seed} attacked`);
        }
      }
    }
  }
});

test('same seed gives the same boss commands and state hash', () => {
  for (const { campaignId, stageId } of BOSS_STAGES) {
    const run = () => {
      const { sim, setup } = simFor({ campaignId, stageId, crew: 4, kind: 'human', seed: 7 });
      const brain = createBossBrain({ seed: 99, arena: setup.arena, boss: setup.boss });
      const commands = [];
      for (let t = 0; t < 720; t++) {
        const state = sim.getState();
        const command = brain.think(state);
        commands.push(command);
        sim.step(neutralInputs(), command);
      }
      return { commands, hash: hashState(sim.getState()) };
    };
    const a = run();
    const b = run();
    assert.deepEqual(a.commands, b.commands);
    assert.equal(a.hash, b.hash);
  }
});

test('think does not change a deep-frozen live state', () => {
  for (const { campaignId, stageId } of BOSS_STAGES) {
    const { sim, setup } = simFor({ campaignId, stageId, crew: 4, kind: 'human', seed: 4 });
    const brain = createBossBrain({ seed: 12, arena: setup.arena, boss: setup.boss });
    const state = sim.getState();
    for (let t = 0; t < 210; t++) {
      const current = sim.getState();
      const command = brain.think(current);
      sim.step(neutralInputs(), command);
    }
    const frozen = deepFreeze(structuredClone(sim.getState()));
    const before = hashState(frozen);
    const command = brain.think(frozen);
    assert.deepEqual(validate('BossCommand', command), []);
    assert.equal(hashState(frozen), before);
    assert.equal(state.boss.bossId, setup.boss.id);
  }
});

test('real setups: 60 s of stationary players sees every boss attack and Grandwick roam', () => {
  const summary = {};
  for (const { bossId, campaignId, stageId } of BOSS_STAGES) {
    const { sim, setup } = simFor({ campaignId, stageId, crew: 4, kind: 'human', seed: 3 });
    const brain = createBossBrain({ seed: 21, arena: setup.arena, boss: setup.boss });
    const counts = { slam: 0, waxSpit: 0, spin: 0 };
    let slamCount = 0;
    let walked = 0;
    let prev = null;
    for (let t = 0; t < 3600; t++) {
      const state = sim.getState();
      const command = brain.think(state);
      if (command.attack !== null) {
        counts[command.attack] += 1;
        if (command.attack === 'slam') slamCount += 1;
      }
      const beforeX = state.boss.pos.x;
      const beforeZ = state.boss.pos.z;
      const beforePhase = state.boss.phase;
      sim.step(neutralInputs(), command);
      const after = sim.getState().boss.pos;
      if (beforePhase === 'hunt') walked += Math.hypot(after.x - beforeX, after.z - beforeZ);
      prev = { x: after.x, z: after.z };
    }
    const total = counts.slam + counts.waxSpit + counts.spin;
    assert.ok(total >= 5, `${bossId} made ${total} attacks in 60 s`);
    summary[bossId] = { total, counts, walked };
    if (bossId === 'kilnmaw') {
      assert.ok(slamCount >= 4, `Kilnmaw slammed ${slamCount} times in 60 s`);
    }
    if (bossId === 'grandwick') {
      assert.ok(walked >= 20, `Grandwick walked ${walked.toFixed(1)} m`);
    }
    assert.ok(prev !== null);
  }
  assert.equal(summary.overwick.counts.slam > 0, true);
});

test('waxSpit aims 1 m beside where the target stands, over floor, never at the exact spot', () => {
  const { sim, setup } = simFor({
    campaignId: 'grandwicks-clockloft', stageId: 'wick-1', crew: 4, kind: 'human', seed: 2,
  });
  const brain = createBossBrain({ seed: 5, arena: setup.arena, boss: setup.boss });
  let checked = 0;
  for (let t = 0; t < 1600 && checked < 5; t++) {
    const state = sim.getState();
    const command = brain.think(state);
    if (command.attack === 'waxSpit') {
      const boss = state.boss;
      let near = null;
      let best = Infinity;
      for (const player of state.players) {
        if (!player.active || !player.alive || player.hearts <= 0) continue;
        const d = Math.hypot(player.pos.x - command.targetPos.x, player.pos.z - command.targetPos.z);
        if (d < best) { best = d; near = player; }
      }
      assert.ok(near !== null && Math.abs(best - 1) < 1e-6,
        `wax targetPos is 1 m beside the target, got ${best}`);
      assert.notEqual(command.targetPos.x, near.pos.x);
      assert.notEqual(command.targetPos.z, near.pos.z);
      assert.equal(setup.arena.solids.some((s) => {
        const b = { min: s.min, max: s.max };
        return command.targetPos.x >= b.min.x && command.targetPos.x <= b.max.x
          && command.targetPos.z >= b.min.z && command.targetPos.z <= b.max.z
          && Math.abs(command.targetPos.y - b.max.y) < 1e-6;
      }), true, 'aim point is over a floor');
      checked += 1;
    }
    sim.step(neutralInputs(), command);
  }
  assert.ok(checked >= 3, `only ${checked} wax attacks seen`);
  assert.ok(ATTACK_TIMINGS.waxSpit.radius > 0);
});

test('target choice over 40 attacks: nobody three times running and everybody at least four times', () => {
  const { sim, setup } = simFor({
    campaignId: 'grandwicks-clockloft', stageId: 'wick-1', crew: 4, kind: 'human', seed: 9,
  });
  const brain = createBossBrain({ seed: 123, arena: setup.arena, boss: setup.boss });
  const picks = [];
  const counts = {};
  for (let t = 0; t < 40000 && picks.length < 40; t++) {
    const state = sim.getState();
    const command = brain.think(state);
    if (command.attack === 'waxSpit') {
      let best = null;
      let bestD = Infinity;
      for (const player of state.players) {
        if (!player.active || !player.alive || player.hearts <= 0) continue;
        const d = Math.hypot(player.pos.x - command.targetPos.x, player.pos.z - command.targetPos.z);
        if (d < bestD) { bestD = d; best = player.id; }
      }
      assert.ok(best !== null && Math.abs(bestD - 1) < 1e-6);
      picks.push(best);
      counts[best] = (counts[best] ?? 0) + 1;
    }
    sim.step(neutralInputs(), command);
  }
  assert.equal(picks.length, 40);
  for (let i = 2; i < picks.length; i++) {
    assert.ok(!(picks[i] === picks[i - 1] && picks[i - 1] === picks[i - 2]),
      `three in a row at attack ${i}: ${picks.join(',')}`);
  }
  for (let id = 0; id < 4; id++) {
    assert.ok((counts[id] ?? 0) >= 4, `player ${id} picked ${counts[id] ?? 0} times`);
  }
});

test('hearts play no part in the choice: a weaker player is neither preferred nor passed over', () => {
  const picksWith = (hearts) => {
    const { sim, setup } = simFor({
      campaignId: 'grandwicks-clockloft', stageId: 'wick-1', crew: 4, kind: 'human', seed: 9,
    });
    const brain = createBossBrain({ seed: 77, arena: setup.arena, boss: setup.boss });
    const picks = [];
    for (let t = 0; t < 14000 && picks.length < 16; t++) {
      const state = sim.getState();
      hearts.forEach((count, id) => { state.players[id].hearts = count; });
      const command = brain.think(state);
      if (command.attack === 'waxSpit') {
        picks.push(state.players.slice(0, 4).findIndex((player) => (
          Math.abs(Math.hypot(player.pos.x - command.targetPos.x, player.pos.z - command.targetPos.z) - 1) < 1e-6)));
      }
      sim.step(neutralInputs(), command);
    }
    return picks;
  };
  const even = picksWith([3, 3, 3, 3]);
  assert.equal(even.length, 16);
  assert.deepEqual(picksWith([3, 1, 2, 1]), even);
  // The one healthy player of the crew must not be hunted without end either.
  assert.deepEqual(picksWith([1, 1, 3, 1]), even);
});

test('Kilnmaw never makes two attacks in a row that do not open him', () => {
  const { sim, setup } = simFor({
    campaignId: 'demolition-rush', stageId: 'demo-4', crew: 4, kind: 'human', seed: 3,
  });
  const brain = createBossBrain({ seed: 5, arena: setup.arena, boss: setup.boss });
  sim.getState().boss.stage = 3;
  sim.getState().boss.hp = setup.boss.stageHp[2];
  const kinds = [];
  for (let t = 0; t < 12000 && kinds.length < 24; t++) {
    const state = sim.getState();
    // Everybody stays out of his reach, where only the wax gets to them.
    state.players.slice(0, 4).forEach((player, id) => {
      player.hearts = 3;
      player.vel = { x: 0, y: 0, z: 0 };
      player.pos = { x: state.boss.pos.x + [6, 6.5, 7, 7.5][id], y: state.boss.pos.y, z: state.boss.pos.z };
    });
    const command = brain.think(state);
    if (command.attack !== null) kinds.push(command.attack);
    sim.step(neutralInputs(), command);
  }
  assert.equal(kinds.length, 24);
  assert.ok(kinds.some((kind) => kind !== 'slam'), 'he uses his other attacks too');
  kinds.forEach((kind, i) => {
    if (i > 0) assert.ok(kind === 'slam' || kinds[i - 1] === 'slam', `attack ${i}: ${kinds.join(',')}`);
  });
});
