// Options screen: music/SFX volume, mute, reduced motion and night mode.
// Every change emits one option command; the UI shell updates the model and storage.

import { ENUMS } from '../../contracts/constants.js';
import { createMenu } from '../menu.js';
import { BOOLEAN_OPTION_KEYS, VOLUME_KEYS, normalizeOptions } from '../options-store.js';

const OPTION_LABELS = Object.freeze({
  musicVolume: 'Music volume',
  sfxVolume: 'SFX volume',
  muted: 'Muted',
  reducedMotion: 'Reduced motion',
  nightMode: 'Night mode',
});

const BOOLEAN_LABELS = Object.freeze({
  muted: 'Muted',
  reducedMotion: 'Reduced motion',
  nightMode: 'Night mode',
});

/**
 * Formats an option value for its row.
 *
 * @param {string} key option key
 * @param {number} value normalised value
 * @returns {string} display text
 */
export function optionValueText(key, value) {
  if (VOLUME_KEYS.includes(key)) return `${Math.round(value * 100)}%`;
  return value === 1 ? 'On' : 'Off';
}

/**
 * Builds the options screen.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createOptionsScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-options');
  const heading = ctx.el('h1', 'ui-heading', 'Options');
  let returnTo = null;

  function leaveOptions() {
    if (returnTo && ENUMS.Screen.includes(returnTo) && returnTo !== 'options') {
      ctx.go(returnTo);
      return;
    }
    ctx.back();
  }

  function adjust(key, step) {
    const current = normalizeOptions(ctx.getModel().options);
    let next;
    if (VOLUME_KEYS.includes(key)) {
      const currentTenths = Math.round(current[key] * 10);
      const delta = step > 0 ? 1 : step < 0 ? -1 : 0;
      const nextTenths = Math.min(10, Math.max(0, currentTenths + delta));
      if (nextTenths === currentTenths) return;
      next = nextTenths / 10;
    } else if (BOOLEAN_OPTION_KEYS.includes(key)) {
      next = current[key] === 1 ? 0 : 1;
    } else {
      return;
    }
    ctx.emit({ type: 'option', key, value: next });
    refresh(ctx.getModel());
  }

  function buildItems(model) {
    const options = normalizeOptions(model && model.options);
    const items = [];
    for (const key of ENUMS.OptionKey) {
      items.push({
        id: key,
        label: OPTION_LABELS[key] ?? BOOLEAN_LABELS[key] ?? key,
        kind: 'value',
        value: optionValueText(key, options[key]),
        onAdjust: (step) => adjust(key, step),
      });
    }
    items.push({
      id: 'back',
      label: 'Back',
      kind: 'action',
      onConfirm: leaveOptions,
    });
    return items;
  }

  const menu = createMenu(ctx, { items: buildItems(ctx.getModel()) });
  root.append(heading, menu.root);

  function refresh(model) {
    menu.setItems(buildItems(model ?? ctx.getModel()));
  }

  return {
    root,
    enter(data) {
      const from = data && typeof data === 'object' ? (data.from ?? data.returnTo) : null;
      returnTo = typeof from === 'string' ? from : null;
      menu.resetFocus();
    },
    leave() {},
    onIntent(intent, deviceId) {
      if (intent === 'back') {
        leaveOptions();
        return;
      }
      menu.handleIntent(intent, deviceId ?? null);
    },
    refresh,
  };
}

export default createOptionsScreen;
