import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena } from '../../src/arenas/index.js';
import { ENUMS } from '../../src/contracts/constants.js';
import {
  createInputFrame, hashState, validate,
} from '../../src/contracts/types.js';
import { createMatch } from '../../src/modes/index.js';
import { V2_MANIFEST, createAssetCache } from '../../src/render/assets/index.js';
import { createRenderer } from '../../src/render/index.js';
import { createSim } from '../../src/sim/index.js';
import { loadRealAssets } from '../render/assets/helpers.js';
import { createFakeGlFactory } from '../render/helpers/fake-gl.js';
import {
  CASES, V1_DIGEST, digestOf, mergeSoakLines, parseSoakArgs, planSoak, playSoakMatch,
  requireV2Art,
} from './art-soak.mjs';

const FIRST_EIGHT_SEEDS = [
  4024384143, 2383852608, 743321073, 3397756834,
  1757225299, 116693764, 2771129525, 1130597990,
];

const EXPECTED_LINES = new Map([
  [2, '2 tidelock 2383852608 2162 55be1417'],
  [8, '8 mossgear 1130597990 2072 9b1df82c'],
]);

const MATCH_DEPS = { createSim, createBot, createBossBrain, getArena };

/** Identity assertion that cannot print a renderer, scene, mesh or cache. */
function assertSame(actual, expected, message) {
  assert.ok(actual === expected, message);
}

/** Checks the three tracker counts without passing any object to assert. */
function assertTrackerZero(renderer, label) {
  const counts = renderer.tracker.counts();
  assert.equal(counts.geometries, 0, `${label}: geometries`);
  assert.equal(counts.materials, 0, `${label}: materials`);
  assert.equal(counts.textures, 0, `${label}: textures`);
}

test('plan has 100 valid fresh entries with balanced cases and the first eight seeds', () => {
  const plan = planSoak();
  const again = planSoak();
  assert.equal(plan.length, 100);
  assert.equal(CASES.length, 7);
  assert.equal(CASES[6], 'demo-4');

  const counts = new Map(CASES.map((caseId) => [caseId, 0]));
  for (const job of plan) {
    assert.ok(CASES.includes(job.case), `known case: ${job.case}`);
    counts.set(job.case, counts.get(job.case) + 1);
  }
  for (const caseId of CASES) {
    const count = counts.get(caseId);
    assert.ok(count === 15 || count === 14, `${caseId}: ${count} matches`);
  }

  for (let index = 0; index < plan.length; index++) {
    const job = plan[index];
    assert.equal(job.matchNumber, index + 1);
    assert.equal(job.case, CASES[index % CASES.length]);
    assert.equal(job.seed, job.config.seed);
    const errors = validate('MatchConfig', job.config);
    assert.equal(errors.length, 0, `match ${job.matchNumber}: ${errors.join('; ')}`);
  }
  assert.deepEqual(plan.slice(0, 8).map((job) => job.seed), FIRST_EIGHT_SEEDS);

  assert.ok(!Object.is(plan, again), 'plan calls return separate arrays');
  for (let index = 0; index < 8; index++) {
    const first = plan[index];
    const second = again[index];
    assert.ok(Object.isFrozen(first) || !Object.is(first, second),
      `match ${index + 1}: entry is frozen or fresh`);
    assert.ok(Object.isFrozen(first.config) || !Object.is(first.config, second.config),
      `match ${index + 1}: config is frozen or fresh`);
  }

  const arenaJob = plan[0];
  assert.equal(arenaJob.case, 'mossgear');
  assert.equal(arenaJob.config.mode, 'battle');
  assert.equal(arenaJob.config.teamMode, 'ffa');
  assert.equal(arenaJob.config.arenaId, 'mossgear');
  assert.equal(arenaJob.config.campaignId, null);
  assert.equal(arenaJob.config.stage, 0);
  assert.equal(arenaJob.config.roundsToWin, 1);
  assert.equal(arenaJob.config.rules.chaos, 0);
  assert.equal(arenaJob.config.slots[0].difficulty, 'easy');
  assert.equal(arenaJob.config.slots[0].charId, ENUMS.CharId[0]);
  assert.equal(arenaJob.config.slots[1].charId, ENUMS.CharId[1]);

  const demoJob = plan[6];
  assert.equal(demoJob.case, 'demo-4');
  assert.equal(demoJob.config.mode, 'campaign');
  assert.equal(demoJob.config.teamMode, 'coop');
  assert.equal(demoJob.config.arenaId, 'cinderkettle');
  assert.equal(demoJob.config.campaignId, 'demolition-rush');
  assert.equal(demoJob.config.stage, 3);
  assert.equal(demoJob.config.roundsToWin, 1);
  assert.equal(demoJob.config.rules.chaos, 2);
});

test('digestOf hashes lines each ended by a newline and V1_DIGEST is 64 hex characters', () => {
  const lines = ['made-up line one', 'made-up line two'];
  const expected = createHash('sha256')
    .update('made-up line one\nmade-up line two\n')
    .digest('hex');
  assert.equal(digestOf(lines), expected);
  assert.equal(V1_DIGEST.length, 64);
  assert.ok(/^[0-9a-f]{64}$/.test(V1_DIGEST), 'V1_DIGEST is lowercase hex');
});

test('parseSoakArgs accepts good arguments and refuses each bad kind', () => {
  const defaults = parseSoakArgs([]);
  assert.equal(defaults.renderer, 'v2');
  assert.equal(defaults.shard, null);
  assert.equal(defaults.check, null);
  assert.equal(defaults.help, false);

  assert.equal(parseSoakArgs(['--renderer', 'v1']).renderer, 'v1');
  assert.equal(parseSoakArgs(['--renderer', 'none']).renderer, 'none');
  const shard = parseSoakArgs(['--shard', '2/6']);
  assert.equal(shard.shard.index, 2);
  assert.equal(shard.shard.count, 6);
  const check = parseSoakArgs(['--check', 'part-a.txt', 'part-b.txt']);
  assert.equal(check.check.length, 2);
  assert.equal(check.check[0], 'part-a.txt');
  assert.equal(check.check[1], 'part-b.txt');
  assert.equal(parseSoakArgs(['--help']).help, true);
  assert.equal(parseSoakArgs(['-h']).help, true);

  assert.throws(() => parseSoakArgs(['--bogus']), /unknown option/);
  assert.throws(() => parseSoakArgs(['--renderer']), /needs a value/);
  assert.throws(() => parseSoakArgs(['--renderer', 'v3']), /must be v2, v1 or none/);
  assert.throws(() => parseSoakArgs(['--shard']), /needs a value/);
  assert.throws(() => parseSoakArgs(['--shard', '0/6']), /needs i\/n/);
  assert.throws(() => parseSoakArgs(['--shard', '7/6']), /must not exceed count/);
  assert.throws(() => parseSoakArgs(['--check']), /at least one saved part/);
  assert.throws(() => parseSoakArgs(['--shard', '1/2', '--check', 'part.txt']),
    /cannot be used together/);
});

test('mergeSoakLines sorts parts and refuses missing, double and foreign numbers', () => {
  const lines = planSoak().map((job) => (
    `${job.matchNumber} ${job.case} ${job.seed} ${60 + (job.matchNumber % 50)} ${
      (0x10000000 + job.matchNumber).toString(16)}`
  ));
  const reversed = lines.slice().reverse();
  const parts = [
    `${reversed.filter((_, index) => index % 2 === 0).join('\n')}\n`,
    reversed.filter((_, index) => index % 2 === 1).join('\n'),
  ];
  const merged = mergeSoakLines(parts);
  assert.equal(merged.length, 100);
  assert.equal(merged[0], lines[0]);
  assert.equal(merged[99], lines[99]);

  assert.throws(() => mergeSoakLines([lines.slice(0, 99).join('\n')]),
    /missing match number 100/);
  assert.throws(() => mergeSoakLines([[...lines, lines[0]].join('\n')]),
    /duplicate match number 1/);
  assert.throws(() => mergeSoakLines([[...lines, '101 mossgear 1 60 abcdef01'].join('\n')]),
    /foreign match number 101/);
  assert.throws(() => mergeSoakLines([
    lines.slice(0, 50).join('\n'), lines.slice(49).join('\n'),
  ]), /duplicate match number 50/);
});

test('real matches 2 and 8 with the V2 renderer equal the V1 lines and draw V2 arenas', async () => {
  const plan = planSoak();
  const assets = await loadRealAssets();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets,
  });
  renderer.resize(1280, 720, 1);
  try {
    for (const number of [2, 8]) {
      const line = playSoakMatch(plan[number - 1], { renderer });
      assert.equal(line, EXPECTED_LINES.get(number));
      assert.ok(renderer.arenaRoot !== null && renderer.arenaRoot !== undefined,
        `match ${number}: arena root exists`);
      const art = renderer.arenaRoot.userData.arenaArt;
      assert.ok(art !== null && art !== undefined,
        `match ${number}: V2 arena art is present`);
      requireV2Art(renderer);
    }
  } finally {
    renderer.dispose();
  }
  assertTrackerZero(renderer, 'real V2 renderer');
});

test('a V2 run that silently fell back to V1 art is refused', async () => {
  const failed = createAssetCache({
    manifest: V2_MANIFEST,
    loadBytes: () => { throw new Error('missing file'); },
    parse: () => null,
    warn: () => {},
  });
  await failed.preload();
  for (const [assets, reason] of [[failed, /0 of 27 loaded/], [null, /0 of 0 loaded/]]) {
    const renderer = createRenderer({ glFactory: createFakeGlFactory().factory, assets });
    renderer.loadArena(getArena('tidelock'));
    assert.throws(() => requireV2Art(renderer), reason);
    renderer.dispose();
  }
});

test('300 updates of match 7 keep the same hash every 50 updates without, with V1 and V2', async () => {
  const job = planSoak()[6];
  const idle = Array.from({ length: 8 }, () => createInputFrame());
  const observe = (renderer) => {
    const match = createMatch(job.config, MATCH_DEPS);
    const hashes = [];
    let prev = null;
    let loadedArena = null;
    try {
      for (let update = 1; update <= 300; update++) {
        const events = match.update(idle);
        if (renderer !== null) {
          const curr = match.snapshot();
          const arena = match.getArena();
          if (arena !== loadedArena) {
            renderer.loadArena(arena);
            loadedArena = arena;
            prev = curr;
          }
          renderer.render({ prev, curr, alpha: 1, events, dtMs: 1000 / 60 });
          prev = curr;
        }
        if (update % 50 === 0) hashes.push(hashState(match.getState()));
      }
    } finally {
      match.dispose();
    }
    return hashes;
  };

  const baseline = observe(null);
  assert.equal(baseline.length, 6);

  const v1 = createRenderer({ glFactory: createFakeGlFactory().factory });
  v1.resize(1280, 720, 1);
  let v1Hashes;
  try {
    v1Hashes = observe(v1);
  } finally {
    v1.dispose();
  }
  assertTrackerZero(v1, 'observer V1 renderer');

  const assets = await loadRealAssets();
  const v2 = createRenderer({ glFactory: createFakeGlFactory().factory, assets });
  v2.resize(1280, 720, 1);
  let v2Hashes;
  try {
    v2Hashes = observe(v2);
  } finally {
    v2.dispose();
  }
  assertTrackerZero(v2, 'observer V2 renderer');

  for (let index = 0; index < baseline.length; index++) {
    assert.equal(v1Hashes[index], baseline[index],
      `V1 hash at update ${50 * (index + 1)}`);
    assert.equal(v2Hashes[index], baseline[index],
      `V2 hash at update ${50 * (index + 1)}`);
  }
  assertSame(job.case, 'demo-4', 'observer match 7 is demo-4');
});
