import test from 'node:test';
import assert from 'node:assert/strict';

import { createProfile } from '../../../src/contracts/types.js';
import {
  PALETTE_LABELS, PALETTE_OPTIONS, availablePalettes, cyclePalette,
} from '../../../src/ui/lobby/seat-card.js';
import { itemByLabel, itemValue, makeLobby, visibleText } from '../helpers/fixtures.js';
import { createLobbyApp } from './app.js';

/**
 * Builds a one-human lobby seated on pad:0.
 * @param {number} [palette] starting palette
 * @returns {object} LobbyState
 */
function oneSeatLobby(palette = 0) {
  return makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette, team: 0,
      assist: 'off', ready: false,
    },
  }, { botFill: false });
}

test('the palette list is frozen, keeps the first two labels and names the three rewards', () => {
  assert.ok(Object.isFrozen(PALETTE_OPTIONS));
  assert.equal(PALETTE_OPTIONS.length, 5);
  for (const option of PALETTE_OPTIONS) assert.ok(Object.isFrozen(option));
  assert.deepEqual(PALETTE_OPTIONS.map((option) => option.label), PALETTE_LABELS);
  assert.deepEqual(PALETTE_LABELS, [
    'Colour 1', 'Colour 2', 'Cinderkettle', 'Wickwell', 'Clockloft',
  ]);
  assert.deepEqual(PALETTE_OPTIONS.map((option) => option.unlock), [
    null, null, 'palette:cinderkettle', 'palette:wickwell', 'palette:clockloft',
  ]);
});

test('availablePalettes and cyclePalette only offer what the profile owns and wrap', () => {
  const fresh = { profile: createProfile({ unlocked: [] }) };
  assert.deepEqual(availablePalettes(fresh), [0, 1]);
  assert.deepEqual(availablePalettes(null), [0, 1]);
  assert.deepEqual(availablePalettes({ profile: { unlocked: 'not-a-list' } }), [0, 1]);
  assert.equal(cyclePalette(0, 1, fresh), 1);
  assert.equal(cyclePalette(1, 1, fresh), 0);
  assert.equal(cyclePalette(0, -1, fresh), 1);
  assert.equal(cyclePalette(0, 0, fresh), 0);

  const clockloft = {
    profile: createProfile({ unlocked: ['palette:clockloft'] }),
  };
  assert.deepEqual(availablePalettes(clockloft), [0, 1, 4]);
  assert.equal(cyclePalette(1, 1, clockloft), 4);
  assert.equal(cyclePalette(4, 1, clockloft), 0);
  assert.equal(cyclePalette(0, -1, clockloft), 4);
  assert.equal(cyclePalette(4, -1, clockloft), 1);
});

test('the colour row has two steps for a new profile and three once Clockloft is unlocked', () => {
  const app = createLobbyApp({
    lobby: oneSeatLobby(0),
    profile: createProfile({ unlocked: [] }),
    devices: ['pad:0'],
  });
  app.focusCardRow('pad:0', 0, 'Colour');
  const colour = () => itemByLabel(app.card(0), 'Colour');
  const value = () => itemValue(colour());
  const palette = () => app.getLobby().seats[0].palette;

  assert.equal(value(), 'Colour 1');
  app.press('right', 'pad:0');
  assert.equal(value(), 'Colour 2');
  assert.equal(palette(), 1);
  app.press('right', 'pad:0');
  assert.equal(value(), 'Colour 1');
  assert.equal(palette(), 0);
  app.press('left', 'pad:0');
  assert.equal(value(), 'Colour 2');
  assert.equal(palette(), 1);
  app.press('right', 'pad:0');
  assert.equal(value(), 'Colour 1');

  app.setProfile(createProfile({ unlocked: ['palette:clockloft'] }));
  app.focusCardRow('pad:0', 0, 'Colour');
  assert.equal(value(), 'Colour 1');
  app.press('right', 'pad:0');
  assert.equal(value(), 'Colour 2');
  app.press('right', 'pad:0');
  assert.equal(value(), 'Clockloft');
  assert.equal(palette(), 4);
  assert.deepEqual(app.commands.at(-1).lobby, { type: 'setPalette', seat: 0, value: 4 });
  app.press('right', 'pad:0');
  assert.equal(value(), 'Colour 1');
  assert.equal(palette(), 0);
  app.press('left', 'pad:0');
  assert.equal(value(), 'Clockloft');
  assert.equal(palette(), 4);
  app.press('left', 'pad:0');
  assert.equal(value(), 'Colour 2');
  assert.equal(palette(), 1);
  app.close();
});

test('a card shows the colour a seat really has even when this profile has not unlocked it', () => {
  const lobby = makeLobby({
    0: {
      kind: 'human', deviceId: 'remote', charId: 'tuggs', palette: 4, team: 0,
      assist: 'off', ready: false,
    },
    1: { kind: 'bot', charId: 'pipla', palette: 2, team: 1 },
  }, { botFill: false });
  const app = createLobbyApp({
    lobby,
    profile: createProfile({ unlocked: [] }),
    devices: ['pad:0'],
  });
  const other = itemByLabel(app.card(0), 'Colour');
  assert.ok(other, 'remote human card has a colour row');
  assert.equal(itemValue(other), 'Clockloft');
  assert.ok(visibleText(other).includes('Clockloft'));
  assert.equal(/locked|unlock/i.test(visibleText(other)), false,
    'the colour row carries no locked hint');
  assert.ok(visibleText(app.card(1)).includes('Colour: Cinderkettle'),
    'a bot card shows its real colour label');
  app.close();
});
