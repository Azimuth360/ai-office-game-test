import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_NAMES, ENUMS, GRAYBOX_ARENA } from '../../../src/contracts/constants.js';
import { listArenas, getArena } from '../../../src/arenas/index.js';
import * as mossgear from '../../../src/arenas/mossgear.js';
import * as tidelock from '../../../src/arenas/tidelock.js';
import * as cinderkettle from '../../../src/arenas/cinderkettle.js';
import * as nullspire from '../../../src/arenas/nullspire.js';
import * as wickwell from '../../../src/arenas/wickwell.js';
import * as clockloft from '../../../src/arenas/clockloft.js';

// Works from the arena files themselves, so finishing an arena needs no change here.
const FILES = [['mossgear', mossgear], ['tidelock', tidelock], ['cinderkettle', cinderkettle],
  ['nullspire', nullspire], ['wickwell', wickwell], ['clockloft', clockloft]];
const FINISHED = FILES.filter(([, file]) => file.default !== null).map(([id]) => id);
const UNFINISHED = FILES.filter(([, file]) => file.default === null).map(([id]) => id);

test('the first four arenas are finished, and getArena returns every finished one', () => {
  assert.deepEqual(FINISHED.slice(0, 4), ['mossgear', 'tidelock', 'cinderkettle', 'nullspire']);
  assert.equal(getArena('graybox'), GRAYBOX_ARENA);
  for (const id of FINISHED) {
    const arena = getArena(id);
    assert.equal(arena.id, id);
    assert.equal(arena.name, ARENA_NAMES[id]);
    assert.deepEqual(Object.keys(arena).sort(), [
      'boundsMax', 'boundsMin', 'crates', 'hazards', 'id', 'killY', 'name', 'props', 'ramps',
      'ringStartRadius', 'rivalSpawns', 'solids', 'spawns',
    ].sort());
  }
});

test('getArena throws clearly for unknown and unfinished ids', () => {
  assert.throws(() => getArena('castle'), /unknown arena id/);
  assert.throws(() => getArena('not-an-arena'), /unknown arena id/);
  assert.throws(() => getArena(null), /unknown arena id/);
  for (const id of UNFINISHED) assert.throws(() => getArena(id), /not finished/i);
});

test('listArenas gives exactly the finished arenas in ArenaId order', () => {
  assert.deepEqual(ENUMS.ArenaId, ['graybox', ...FILES.map(([id]) => id)]);
  assert.deepEqual(listArenas(), FINISHED);
});

test('getArena and listArenas return frozen results', () => {
  for (const id of FINISHED) {
    const arena = getArena(id);
    assert.ok(Object.isFrozen(arena));
    assert.ok(Object.isFrozen(arena.solids));
    assert.ok(Object.isFrozen(arena.solids[0]));
    assert.ok(Object.isFrozen(arena.solids[0].min));
    assert.ok(Object.isFrozen(arena.ramps[0]));
    assert.ok(Object.isFrozen(arena.crates[0]));
    assert.ok(Object.isFrozen(arena.hazards[0]));
    assert.ok(Object.isFrozen(arena.props[0]));
    assert.ok(Object.isFrozen(arena.spawns[0]));
  }
  assert.ok(Object.isFrozen(getArena('graybox')));
  assert.ok(Object.isFrozen(listArenas()));
  assert.throws(() => listArenas().push('tidelock'), TypeError);
  assert.throws(() => {
    'use strict';
    getArena('mossgear').killY = 0;
  }, TypeError);
});
