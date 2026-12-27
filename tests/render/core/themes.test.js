import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS } from '../../../src/contracts/constants.js';
import {
  MISSING_THEME_IDS, THEMES, THEME_KEYS, getTheme, shadeHex,
} from '../../../src/art/themes.js';

const HEX = /^#[0-9A-Fa-f]{6}$/;

test('every ArenaId has a theme with exactly the same keys', () => {
  assert.deepEqual(MISSING_THEME_IDS, []);
  const reference = [...THEME_KEYS].sort();
  for (const id of ENUMS.ArenaId) {
    const theme = THEMES[id];
    assert.ok(theme, `missing theme for ${id}`);
    assert.deepEqual(Object.keys(theme).sort(), reference, `${id} key set differs`);
    for (const key of THEME_KEYS) {
      assert.match(theme[key], HEX, `${id}.${key} must be a hex colour`);
    }
  }
});

test('themes match the specified palettes and getTheme falls back to graybox', () => {
  const expected = {
    mossgear: ['#4FAF5B', '#449C50', '#C5CEC9', '#4F5A5E', '#FFF2D6', '#8ED4FF', '#3D6E48', '#7EC4F2'],
    tidelock: ['#47B8C8', '#3CA6B5', '#EEF4F7', '#256673', '#FFF8EB', '#9CEEFF', '#2D7D8C', '#73D6E6'],
    cinderkettle: ['#4A3E46', '#3F343C', '#7A6A72', '#241D22', '#FFD4B0', '#5E4670', '#FF5E1A', '#342330'],
    nullspire: ['#2E3347', '#262A3C', '#35E8FF', '#161A26', '#C8DCFF', '#495E99', '#1A1E30', '#191F33'],
    clockloft: ['#A6754B', '#97673F', '#DFB24C', '#4B2E1E', '#FFE4A8', '#D8B88C', '#4A3222', '#6E523E'],
  };
  const order = ['floorA', 'floorB', 'trim', 'fascia', 'keyLight', 'sky', 'ground', 'fog'];
  for (const [id, colors] of Object.entries(expected)) {
    order.forEach((key, i) => assert.equal(THEMES[id][key].toUpperCase(), colors[i], `${id}.${key}`));
  }
  // Wickwell is its own dusk scrapyard and is not a copy of another theme.
  assert.notDeepEqual(THEMES.wickwell, THEMES.mossgear);
  assert.notDeepEqual(THEMES.wickwell, THEMES.clockloft);
  assert.equal(getTheme('not-an-arena'), THEMES.graybox);
  assert.equal(getTheme('mossgear'), THEMES.mossgear);
});

test('shadeHex darkens channels by the requested factor', () => {
  assert.equal(shadeHex('#808080', 0.78), '#646464');
  assert.equal(shadeHex('#FFFFFF', 0.78), '#C7C7C7');
  assert.equal(shadeHex('#000000', 0.78), '#000000');
});
