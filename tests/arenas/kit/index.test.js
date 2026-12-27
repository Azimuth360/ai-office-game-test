import test from 'node:test';
import assert from 'node:assert/strict';
import { ENUMS, GRAYBOX_ARENA } from '../../../src/contracts/constants.js';
import { listArenas, getArena } from '../../../src/arenas/index.js';
import * as tidelock from '../../../src/arenas/tidelock.js';
import * as cinderkettle from '../../../src/arenas/cinderkettle.js';
import * as nullspire from '../../../src/arenas/nullspire.js';
import * as wickwell from '../../../src/arenas/wickwell.js';
import * as clockloft from '../../../src/arenas/clockloft.js';

test('getArena returns graybox and mossgear', () => {
  assert.equal(getArena('graybox'), GRAYBOX_ARENA);
  const arena = getArena('mossgear');
  assert.equal(arena.id, 'mossgear');
  assert.equal(arena.name, 'Mossgear Terrace');
  assert.deepEqual(Object.keys(arena).sort(), [
    'boundsMax', 'boundsMin', 'crates', 'hazards', 'id', 'killY', 'name', 'props', 'ramps',
    'ringStartRadius', 'rivalSpawns', 'solids', 'spawns',
  ].sort());
});

test('getArena throws clearly for unknown and unfinished ids', () => {
  assert.throws(() => getArena('castle'), /unknown arena id/);
  assert.throws(() => getArena('not-an-arena'), /unknown arena id/);
  assert.throws(() => getArena(null), /unknown arena id/);
  assert.throws(() => getArena('tidelock'), /not finished/i);
  assert.throws(() => getArena('cinderkettle'), /not finished/i);
  assert.throws(() => getArena('nullspire'), /not finished/i);
  assert.throws(() => getArena('wickwell'), /not finished/i);
  assert.throws(() => getArena('clockloft'), /not finished/i);
});

test('unfinished arena files are null stubs that listArenas skips', () => {
  for (const mod of [tidelock, cinderkettle, nullspire, wickwell, clockloft]) {
    assert.equal(mod.default, null);
  }
  assert.deepEqual(listArenas(), ['mossgear']);
  assert.ok(!listArenas().includes('graybox'));
  assert.ok(listArenas().every((id) => ENUMS.ArenaId.includes(id)));
  assert.deepEqual(listArenas(), ENUMS.ArenaId.filter((id) => id === 'mossgear'));
});

test('getArena and listArenas return frozen results', () => {
  const arena = getArena('mossgear');
  assert.ok(Object.isFrozen(arena));
  assert.ok(Object.isFrozen(arena.solids));
  assert.ok(Object.isFrozen(arena.solids[0]));
  assert.ok(Object.isFrozen(arena.solids[0].min));
  assert.ok(Object.isFrozen(arena.ramps[0]));
  assert.ok(Object.isFrozen(arena.crates[0]));
  assert.ok(Object.isFrozen(arena.hazards[0]));
  assert.ok(Object.isFrozen(arena.props[0]));
  assert.ok(Object.isFrozen(arena.spawns[0]));
  assert.ok(Object.isFrozen(getArena('graybox')));
  assert.ok(Object.isFrozen(listArenas()));
  assert.throws(() => listArenas().push('tidelock'), TypeError);
  assert.throws(() => {
    'use strict';
    arena.killY = 0;
  }, TypeError);
});
