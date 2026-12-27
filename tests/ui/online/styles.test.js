import test from 'node:test';
import assert from 'node:assert/strict';

import { onlineStyleText } from '../../../src/ui/online/styles.js';
import { styleText } from '../../../src/ui/styles.js';

function ruleOf(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(match, `missing stylesheet rule for ${selector}`);
  return match[1];
}

function minFontRem(value) {
  const match = /^clamp\(([^,]+),/.exec(value.trim());
  assert.ok(match, `expected clamp font size, got ${value}`);
  const token = match[1].trim();
  if (token.endsWith('rem')) return parseFloat(token);
  if (token.endsWith('px')) return parseFloat(token) / 16;
  assert.fail(`unexpected font size lower bound ${token}`);
}

test('onlineStyleText is hooked into the main stylesheet and follows the look rules', () => {
  const css = onlineStyleText();
  assert.ok(styleText().includes(css));
  assert.ok(css.includes('clamp('));
  assert.ok(css.includes('var(--fr-'));
  assert.equal(/https?:\/\//i.test(css), false);
  assert.equal(css.includes('@import'), false);
  assert.equal(css.includes('url('), false);

  // Every font size is a clamp with at least 12 px, and code letters are at least 40 px.
  for (const match of css.matchAll(/font-size:\s*([^;]+);/g)) {
    const value = match[1];
    const rem = minFontRem(value);
    assert.ok(rem >= 0.75, `font size lower bound too small: ${value}`);
  }
  for (const selector of [
    '.ui-online__cell', '.ui-online__code-letter', '.ui-online__code-input',
  ]) {
    assert.ok(minFontRem(/font-size:\s*([^;]+);/.exec(ruleOf(css, selector))[1]) >= 2.5,
      `${selector} code letters are at least 40 px`);
  }

  // Rows and cells are at least 44 px.
  for (const selector of [
    '.ui-online .ui-item', '.ui-online__relay', '.ui-online__cell',
    '.ui-online__code-letter', '.ui-online__seat',
  ]) {
    const rule = ruleOf(css, selector);
    assert.match(rule, /min-height:\s*44px/, `${selector} min-height`);
    assert.match(rule, /min-width:\s*44px/, `${selector} min-width`);
  }

  // The screen never scrolls sideways and has visible focus outlines.
  assert.match(ruleOf(css, '.ui-online'), /overflow-x:\s*hidden/);
  assert.match(css, /\.ui-online__cell--active\s*\{[^}]*outline:\s*3px solid var\(--fr-focus\)/);
  assert.match(css, /\.ui-online__code-input:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--fr-focus\)/);
  assert.match(css, /\.ui-online \.ui-item--focused\s*\{[^}]*outline:\s*3px solid var\(--fr-focus\)/);
  assert.match(css, /\.ui-online__relay:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--fr-focus\)/);

  // Hidden nodes are hidden with an explicit rule, and the toggled overlay lines set no display.
  assert.ok(css.includes('.ui-online [hidden]'));
  assert.ok(css.includes('.ui-online-overlay [hidden]'));
  assert.equal(/display\s*:/.test(ruleOf(css, '.ui-online-overlay__room')), false);
  assert.equal(/display\s*:/.test(ruleOf(css, '.ui-online__notice')), false);
  assert.equal(/display\s*:/.test(ruleOf(css, '.ui-online__confirm-note')), false);
  assert.equal(/display\s*:/.test(ruleOf(css, '.ui-online-overlay__stall')), false);
});
