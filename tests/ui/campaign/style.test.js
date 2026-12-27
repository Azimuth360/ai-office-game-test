import test from 'node:test';
import assert from 'node:assert/strict';

import { campaignStyleText } from '../../../src/ui/campaign/styles.js';
import { styleText } from '../../../src/ui/styles.js';

test('campaignStyleText is hooked into the main stylesheet and follows the look rules', () => {
  const css = campaignStyleText();
  assert.ok(styleText().includes(css));
  assert.ok(css.includes('clamp('));
  assert.ok(css.includes('var(--fr-'));
  assert.equal(/https?:\/\//i.test(css), false);
  assert.equal(css.includes('@import'), false);
  assert.equal(css.includes('url('), false);

  // Campaign rows are at least 44 px and scroll containers never scroll sideways.
  assert.match(css, /\.ui-campaign \.ui-item\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.ui-campaign \.ui-item\s*\{[^}]*min-width:\s*44px/);
  assert.match(css, /\.ui-campaign__scroll\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(css, /\.ui-campaign__scroll\s*\{[^}]*overflow-x:\s*hidden/);
  assert.match(css, /\.ui-campaign__path\s*\{[^}]*min-height:\s*0/);
  assert.match(css, /\.ui-campaign__path-scroll[^{]*\{[^}]*position:\s*sticky/);
  assert.match(css, /\.ui-campaign__path-scroll[^{]*\{[^}]*bottom:\s*0/);

  // Every font size in the fragment is a clamp with a minimum of at least 12 px (0.75rem).
  for (const match of css.matchAll(/font-size:\s*([^;]+);/g)) {
    const value = match[1].trim();
    const clamp = /^clamp\(([^,]+),/.exec(value);
    assert.ok(clamp, `expected clamp font size, got ${value}`);
    const min = parseFloat(clamp[1]);
    assert.ok(min >= 0.75, `font size min too small: ${value}`);
  }

  // The objective panel has hurry, boss, exposed and attack styles.
  for (const token of [
    '.ui-objective__pill--hurry',
    '.ui-objective__boss-notch--filled',
    '.ui-objective__boss-hp-fill',
    '.ui-objective__boss-exposed',
    '.ui-objective__boss-attack',
  ]) {
    assert.ok(css.includes(token), `missing ${token}`);
  }
});
