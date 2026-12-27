import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import {
  COLORS, COLOR_TOKENS, CONTRAST_PAIRS, TEXT_BACKGROUND_PAIRS, createStyles, styleText,
} from '../../../src/ui/styles.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import { itemByLabel, screenRoot } from '../helpers/fixtures.js';

function channel(value) {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function luminance(hex) {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  assert.ok(match, `expected a 6-digit hex colour, got ${hex}`);
  const number = parseInt(match[1], 16);
  const r = channel((number >> 16) & 255);
  const g = channel((number >> 8) & 255);
  const b = channel(number & 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(fg, bg) {
  const a = luminance(fg);
  const b = luminance(bg);
  const light = Math.max(a, b);
  const dark = Math.min(a, b);
  return (light + 0.05) / (dark + 0.05);
}

test('text and background token pairs reach at least 4.5:1 contrast', () => {
  assert.equal(COLOR_TOKENS, COLORS);
  assert.equal(CONTRAST_PAIRS, TEXT_BACKGROUND_PAIRS);
  assert.ok(TEXT_BACKGROUND_PAIRS.length >= 10);
  for (const [fgKey, bgKey] of TEXT_BACKGROUND_PAIRS) {
    assert.ok(Object.hasOwn(COLORS, fgKey), `missing colour token ${fgKey}`);
    assert.ok(Object.hasOwn(COLORS, bgKey), `missing colour token ${bgKey}`);
    const ratio = contrast(COLORS[fgKey], COLORS[bgKey]);
    assert.ok(
      ratio >= 4.5,
      `${fgKey} (${COLORS[fgKey]}) on ${bgKey} (${COLORS[bgKey]}) is ${ratio.toFixed(2)}:1`,
    );
  }
});

test('the stylesheet is one style element inside root and follows the look rules', () => {
  const { root } = createFakeDom();
  const style = createStyles(root.ownerDocument);
  assert.equal(style.textContent, styleText());
  const ui = createUI({ root });
  const styles = root.querySelectorAll('style.ui-styles');
  assert.equal(styles.length, 1);
  const css = styles[0].textContent;

  // Viewport-based clamp sizes, never camera-driven.
  assert.ok(css.includes('clamp('));
  assert.ok(css.includes('vw'));
  assert.ok(css.includes('vh'));
  // Rounded-pill console style.
  assert.ok(css.includes('border-radius: 999px'));
  // Tap targets are at least 44 px.
  assert.ok(css.includes('min-height: 44px'));
  assert.ok(css.includes('min-width: 44px'));
  assert.match(css, /\.ui-step\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.ui-step\s*\{[^}]*pointer-events:\s*auto/);
  // Overlay ignores the pointer except on menu items.
  assert.match(css, /\.ui-root\s*\{[^}]*pointer-events:\s*none/);
  assert.match(css, /\.ui-screen,\s*\n?\.ui-overlay\s*\{[^}]*pointer-events:\s*none/);
  assert.match(css, /\.ui-item\s*\{[^}]*pointer-events:\s*auto/);
  // Focus uses an outline and a marker, not colour alone.
  assert.ok(css.includes('.ui-item--focused'));
  assert.ok(css.includes('outline:'));
  assert.ok(css.includes('ui-item__marker'));
  // Reduced motion is honoured both by media query and by an option class.
  assert.ok(css.includes('prefers-reduced-motion: reduce'));
  assert.ok(css.includes('animation: none !important'));
  assert.ok(css.includes('transition: none !important'));
  assert.ok(css.includes('.ui-root.ui-reduced-motion'));
  // No remote resources or web fonts.
  assert.equal(/https?:\/\//i.test(css), false);
  assert.equal(css.includes('@import'), false);
  assert.equal(css.includes('url('), false);

  ui.dispose();
  assert.equal(root.querySelectorAll('style').length, 0);
});

test('the focused item has an outline class and a visible marker, and focus moves', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  ui.showScreen('options', { from: 'modeSelect' });
  const optionsRoot = screenRoot(root, 'ui-options');
  const items = optionsRoot.querySelectorAll('.ui-item');
  assert.equal(items.length, 6);
  const marker = (item) => item.querySelector('.ui-item__marker').textContent;

  assert.ok(items[0].classList.contains('ui-item--focused'));
  assert.equal(marker(items[0]), '\u25B6');
  assert.equal(items[1].classList.contains('ui-item--focused'), false);
  assert.equal(marker(items[1]), '');

  ui.handleIntents(['down']);
  assert.equal(items[0].classList.contains('ui-item--focused'), false);
  assert.equal(marker(items[0]), '');
  assert.ok(items[1].classList.contains('ui-item--focused'));
  assert.equal(marker(items[1]), '\u25B6');

  // Clicking a row moves focus there too.
  itemByLabel(optionsRoot, 'Back').click();
  assert.equal(ui.getScreen(), 'modeSelect');
  ui.dispose();
});

test('chain counter font size grows with each multiplier tier', () => {
  const css = styleText();
  const sizes = [];
  for (let tier = 1; tier <= 6; tier += 1) {
    const match = new RegExp(
      `\\.ui-chain--tier-${tier}\\s*\\{[^}]*font-size:\\s*clamp\\(([^)]*)\\)`,
    ).exec(css);
    assert.ok(match, `missing tier ${tier} rule`);
    const parts = match[1].split(',').map((part) => part.trim());
    const size = parseFloat(parts[1]);
    assert.ok(Number.isFinite(size), `tier ${tier} has a numeric viewport size`);
    sizes.push(size);
  }
  for (let i = 1; i < sizes.length; i += 1) {
    assert.ok(sizes[i] > sizes[i - 1], `tier ${i + 1} must be larger than tier ${i}`);
  }
});
