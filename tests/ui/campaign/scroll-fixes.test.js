import test from 'node:test';
import assert from 'node:assert/strict';

import { campaignStyleText } from '../../../src/ui/campaign/styles.js';
import { styleText } from '../../../src/ui/styles.js';

/**
 * Splits a flat CSS string into top-level selector/body pairs.
 *
 * @param {string} css CSS text
 * @returns {{ selector: string, body: string }[]} top-level rules
 */
function topLevelRules(css) {
  const rules = [];
  let depth = 0;
  let selector = '';
  let bodyStart = 0;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') {
      if (depth === 0) {
        selector = css.slice(bodyStart, i).trim();
        bodyStart = i + 1;
      }
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      assert.ok(depth >= 0, 'unexpected closing brace');
      if (depth === 0) {
        rules.push({ selector, body: css.slice(bodyStart, i) });
        bodyStart = i + 1;
      }
    }
  }
  assert.equal(depth, 0, 'braces are balanced');
  return rules;
}

/**
 * Finds top-level rules whose selector list contains the exact selector.
 *
 * @param {{ selector: string, body: string }[]} rules parsed rules
 * @param {string} target exact selector to match
 * @returns {{ selector: string, body: string }[]} matching rules
 */
function rulesFor(rules, target) {
  return rules.filter((rule) =>
    rule.selector
      .split(',')
      .map((part) => part.trim().replace(/\s+/g, ' '))
      .includes(target),
  );
}

/**
 * Reads a single declaration value from a rule body.
 *
 * @param {string} body CSS declarations
 * @param {string} property CSS property name
 * @returns {string | null} trimmed value, or null when absent
 */
function declaration(body, property) {
  const match = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+);`).exec(body);
  return match ? match[1].trim() : null;
}

/**
 * Asserts colour declarations use the shared --fr- tokens or non-colour keywords.
 *
 * @param {string} css CSS text
 * @returns {void}
 */
function assertTokenColoursOnly(css) {
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false, 'literal hex colour found');
  assert.equal(/\b(?:rgba?|hsla?)\(/i.test(css), false, 'literal functional colour found');

  const colourProps = new Set([
    'color',
    'background',
    'background-color',
    'border',
    'border-color',
    'border-top',
    'border-right',
    'border-bottom',
    'border-left',
    'border-top-color',
    'border-right-color',
    'border-bottom-color',
    'border-left-color',
    'outline',
    'outline-color',
    'box-shadow',
    'text-shadow',
    'scrollbar-color',
    'fill',
    'stroke',
    'accent-color',
    'caret-color',
  ]);

  for (const match of css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/gi)) {
    const property = match[1].toLowerCase();
    if (!colourProps.has(property)) continue;
    const remainder = match[2]
      .replace(/var\(--fr-[a-z0-9-]+\)/gi, ' ')
      .replace(/-?\d*\.?\d+(?:px|rem|em|vh|vw|%)?/gi, ' ')
      .replace(
        /\b(?:transparent|none|solid|dashed|dotted|inherit|initial|unset|currentcolor|inset)\b/gi,
        ' ',
      )
      .trim();
    assert.equal(remainder, '', `colour outside --fr- variables in ${property}: ${match[2]}`);
  }
}

test('campaign scroll padding clears the sticky Back row', () => {
  const css = campaignStyleText();
  const rules = topLevelRules(css);
  const scrollRules = rulesFor(rules, '.ui-campaign__scroll');
  assert.equal(scrollRules.length, 1);

  const padding = declaration(scrollRules[0].body, 'scroll-padding-block');
  assert.ok(padding, 'scroll-padding-block is set');
  const parts = padding.split(/\s+/);
  const bottom = parts.length > 1 ? parts[1] : parts[0];
  const match = /^(-?\d*\.?\d+)rem$/.exec(bottom);
  assert.ok(match, `expected rem scroll padding bottom, got ${bottom}`);
  assert.ok(parseFloat(match[1]) >= 4, `bottom scroll padding below 4rem: ${bottom}`);
});

test('campaign scroll boxes use the token scrollbar colours', () => {
  const rules = topLevelRules(campaignStyleText());
  for (const selector of [
    '.ui-campaign__scroll',
    '.ui-campaign__clear',
    '.ui-campaign__unlocks',
  ]) {
    const styled = rulesFor(rules, selector).filter(
      (rule) => declaration(rule.body, 'scrollbar-width') !== null,
    );
    assert.equal(styled.length, 1, `${selector} has one scrollbar rule`);
    assert.equal(declaration(styled[0].body, 'scrollbar-width'), 'thin');
    assert.equal(
      declaration(styled[0].body, 'scrollbar-color'),
      'var(--fr-border) transparent',
      `${selector} scrollbar colours`,
    );
  }
});

test('campaign styles keep balanced braces and only token colours', () => {
  const css = campaignStyleText();
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
  assertTokenColoursOnly(css);
});

test('result lines keep their 34px height when the list has more than four players', () => {
  const css = styleText();
  const rules = topLevelRules(css);
  const selector = '.ui-result-line, .ui-award-line, .ui-results__empty';
  const resultRules = rules.filter(
    (rule) => rule.selector.replace(/\s+/g, ' ').trim() === selector,
  );
  assert.equal(resultRules.length, 1);
  const body = resultRules[0].body;
  assert.match(body, /flex:\s*0 0 34px\s*;/);
  assert.ok(body.indexOf('flex: 0 0 34px') < body.indexOf('height: 34px'));
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
});
