import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { V2_MANIFEST, validateManifest, MAX_GLB_BYTES } from '../../../src/render/assets/manifest.js';
import { inspectGlb } from '../../../src/render/assets/glb.js';
import { makeEntry, makeManifest } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Returns a valid entry object that each test mutates in one field. */
function validEntry() {
  return makeEntry({
    id: 'bomb.tier1',
    file: 'bombs/tier1.glb',
    bytes: 44,
    sha256: 'a'.repeat(64),
    group: 'core',
  });
}

/** Lists every .glb file under a directory as forward-slash relative paths. */
function listGlbs(dir) {
  const found = [];
  const visit = (current) => {
    for (const name of readdirSync(current)) {
      const full = path.join(current, name);
      if (statSync(full).isDirectory()) visit(full);
      else if (name.endsWith('.glb')) {
        found.push(path.relative(dir, full).split(path.sep).join('/'));
      }
    }
  };
  visit(dir);
  return found.sort();
}

test('the shipped manifest has 27 entries and is deeply frozen', () => {
  assert.equal(validateManifest(V2_MANIFEST).length, 0);
  assert.equal(V2_MANIFEST.version, 1);
  assert.equal(V2_MANIFEST.assets.length, 27);
  assert.deepEqual(
    V2_MANIFEST.assets.map((entry) => entry.id),
    [
      'bomb.tier1', 'bomb.tier2', 'bomb.tier3', 'crate', 'tuggs',
      'mossgear.floor', 'mossgear.wall', 'mossgear.pillar',
      'pipla', 'mox', 'dob', 'fenn', 'gildy', 'overwick', 'grandwick',
      'tidelock.kit', 'tidelock.backdrop',
      'cinderkettle.kit', 'cinderkettle.backdrop',
      'nullspire.kit', 'nullspire.backdrop',
      'wickwell.kit', 'wickwell.backdrop',
      'clockloft.kit', 'clockloft.backdrop',
      'kilnmaw', 'props',
    ],
  );
  assert.ok(Object.isFrozen(V2_MANIFEST));
  assert.ok(Object.isFrozen(V2_MANIFEST.assets));
  for (const entry of V2_MANIFEST.assets) assert.ok(Object.isFrozen(entry));
  assert.notEqual(validateManifest(V2_MANIFEST), validateManifest(V2_MANIFEST));
});

test('a valid manifest accepts core, ArenaId groups and the size bounds', () => {
  const assets = [
    validEntry(),
    makeEntry({
      id: 'arena.mossgear.hero', file: 'arena/mossgear/hero.glb',
      bytes: 1, sha256: '0'.repeat(64), group: 'mossgear',
    }),
    makeEntry({
      id: 'big.bin', file: 'big/binary-asset_1.glb',
      bytes: MAX_GLB_BYTES, sha256: 'f'.repeat(64), group: 'clockloft',
    }),
  ];
  assert.deepEqual(validateManifest(makeManifest(assets)), []);
});

test('one bad entry per manifest rule is reported', () => {
  const cases = [
    ['id uppercase', (entry) => { entry.id = 'Bomb.Tier1'; }],
    ['id space', (entry) => { entry.id = 'bomb tier1'; }],
    ['id empty', (entry) => { entry.id = ''; }],
    ['file wrong suffix', (entry) => { entry.file = 'bombs/tier1.bin'; }],
    ['file space', (entry) => { entry.file = 'bombs/tier 1.glb'; }],
    ['file dotdot', (entry) => { entry.file = 'bombs/../tier1.glb'; }],
    ['file leading slash', (entry) => { entry.file = '/bombs/tier1.glb'; }],
    ['file colon', (entry) => { entry.file = 'bombs:1/tier1.glb'; }],
    ['file question', (entry) => { entry.file = 'bombs/tier1.glb?x=1'; }],
    ['bytes zero', (entry) => { entry.bytes = 0; }],
    ['bytes fraction', (entry) => { entry.bytes = 1.5; }],
    ['bytes too large', (entry) => { entry.bytes = MAX_GLB_BYTES + 1; }],
    ['bytes string', (entry) => { entry.bytes = '44'; }],
    ['sha256 short', (entry) => { entry.sha256 = 'a'.repeat(63); }],
    ['sha256 upper', (entry) => { entry.sha256 = 'A'.repeat(64); }],
    ['sha256 non-hex', (entry) => { entry.sha256 = `${'a'.repeat(63)}z`; }],
    ['group unknown', (entry) => { entry.group = 'boss'; }],
    ['missing id', (entry) => { delete entry.id; }],
    ['missing file', (entry) => { delete entry.file; }],
    ['missing bytes', (entry) => { delete entry.bytes; }],
    ['missing sha256', (entry) => { delete entry.sha256; }],
    ['missing group', (entry) => { delete entry.group; }],
    ['unknown key', (entry) => { entry.extra = true; }],
  ];
  for (const [label, mutate] of cases) {
    const entry = validEntry();
    mutate(entry);
    const problems = validateManifest(makeManifest([entry]));
    assert.ok(problems.length > 0, `${label}: expected at least one problem`);
  }
});

test('duplicate ids and files, bad roots and a bad version are reported', () => {
  const first = validEntry();
  const sameId = makeEntry({ ...first, file: 'bombs/other.glb' });
  assert.ok(validateManifest(makeManifest([first, sameId])).some((p) => /duplicate id/.test(p)));

  const sameFile = makeEntry({ ...first, id: 'bomb.tier2' });
  assert.ok(validateManifest(makeManifest([first, sameFile])).some((p) => /duplicate file/.test(p)));

  assert.ok(validateManifest(null).length > 0);
  assert.ok(validateManifest({ version: 1, assets: [], extra: true }).length > 0);
  assert.ok(validateManifest({ version: 2, assets: [] }).length > 0);
  assert.ok(validateManifest({ version: 1, assets: 'nope' }).length > 0);
  assert.ok(validateManifest(makeManifest([null])).length > 0);
});

test('assets/v2 files and manifest agree when the folder exists', () => {
  const dir = path.join(ROOT, 'assets', 'v2');
  if (!existsSync(dir)) return;
  const problems = validateManifest(V2_MANIFEST);
  assert.deepEqual(problems, []);
  const files = listGlbs(dir);
  const entries = new Map(V2_MANIFEST.assets.map((entry) => [entry.file, entry]));
  assert.deepEqual([...entries.keys()].sort(), files, 'manifest and folder match both ways');
  for (const [file, entry] of entries) {
    const full = path.join(dir, ...file.split('/'));
    assert.ok(existsSync(full), `${file} is missing from assets/v2`);
    const data = readFileSync(full);
    assert.equal(data.byteLength, entry.bytes, `${file} byte length`);
    const digest = createHash('sha256').update(data).digest('hex');
    assert.equal(digest, entry.sha256, `${file} sha256`);
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    const inspected = inspectGlb(buffer);
    assert.deepEqual(inspected.problems, [], `${file} inspection`);
  }
});
