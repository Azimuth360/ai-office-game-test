import test from 'node:test';
import assert from 'node:assert/strict';
import { ENUMS, GRAYBOX_ARENA } from '../../../src/contracts/constants.js';
import { listArenas, getArena } from '../../../src/arenas/index.js';
import * as tidelock from '../../../src/arenas/tidelock.js';
import * as cinderkettle from '../../../src/arenas/cinderkettle.js';
import * as nullspire from '../../../src/arenas/nullspire.js';
import * as wickwell from '../../../src/arenas/wickwell.js';
import * as clockloft from '../../../src/arenas/clockloft.js';

test('getArena returns graybox, mossgear, tidelock, cinderkettle and nullspire', () => {
  assert.equal(getArena('graybox'), GRAYBOX_ARENA);
  for (const [id, name] of [
    ['mossgear', 'Mossgear Terrace'],
    ['tidelock', 'Tidelock Baths'],
    ['cinderkettle', 'Cinderkettle Foundry'],
    ['nullspire', 'Nullspire Citadel'],
  ]) {
    const arena = getArena(id);
    assert.equal(arena.id, id);
    assert.equal(arena.name, name);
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
  assert.throws(() => getArena('wickwell'), /not finished/i);
  assert.throws(() => getArena('clockloft'), /not finished/i);
});

test('finished arena files export data, unfinished files are null stubs and listArenas skips them', () => {
  assert.equal(tidelock.default.id, 'tidelock');
  assert.equal(cinderkettle.default.id, 'cinderkettle');
  assert.equal(nullspire.default.id, 'nullspire');
  for (const mod of [wickwell, clockloft]) {
    assert.equal(mod.default, null);
  }
  assert.deepEqual(listArenas(), ['mossgear', 'tidelock', 'cinderkettle', 'nullspire']);
  assert.ok(!listArenas().includes('graybox'));
  assert.ok(listArenas().every((id) => ENUMS.ArenaId.includes(id)));
  assert.deepEqual(
    listArenas(),
    ENUMS.ArenaId.filter((id) => ['mossgear', 'tidelock', 'cinderkettle', 'nullspire'].includes(id)),
  );
});

test('getArena and listArenas return frozen results', () => {
  for (const id of ['mossgear', 'tidelock', 'cinderkettle', 'nullspire']) {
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
