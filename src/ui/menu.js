// Reusable vertical menu for every overlay screen.
// up/down moves focus and wraps, left/right adjusts a value row, confirm activates,
// and a click or tap does the same as confirm. All devices may drive a menu.

import { setAttribute, setClass, setHidden, setText } from './dom.js';

/**
 * @typedef {object} MenuItem
 * @property {string} id stable row id (used to update rows in place)
 * @property {string} label text shown to the player
 * @property {'action'|'value'} [kind] value rows change with left/right and confirm
 * @property {string|number} [value] current value text for a value row
 * @property {boolean} [disabled] disabled rows are visible and focusable but do nothing
 * @property {string} [hint] explanation shown under a disabled row (or an enabled hint)
 * @property {(deviceId: string|null, item: MenuItem) => void} [onConfirm] action row activation
 * @property {(step: number, deviceId: string|null, item: MenuItem) => void} [onAdjust] value row change
 */

/**
 * Builds a vertical menu. The caller appends `menu.root` to its screen.
 *
 * @param {{el: (tag: string, className?: string, text?: string) => object}} ctx UI context
 * @param {{className?: string, items?: MenuItem[], marker?: string,
 *   onConfirm?: (deviceId: string|null, item: MenuItem) => void,
 *   onAdjust?: (step: number, deviceId: string|null, item: MenuItem) => void}} [options]
 * @returns {object} menu controller
 */
export function createMenu(ctx, options = {}) {
  const { className = '', marker = '\u25B6', onConfirm = null, onAdjust = null } = options;
  const root = ctx.el('nav', className ? `ui-menu ${className}` : 'ui-menu');
  setAttribute(root, 'role', 'menu');

  /** @type {{node: object, markerNode: object, labelNode: object, valueNode: object,
   * hintNode: object, item: MenuItem}[]} */
  let entries = [];
  let focusIndex = 0;

  function makeEntry(item, index) {
    const node = ctx.el('div', 'ui-item');
    setAttribute(node, 'role', 'menuitem');
    setAttribute(node, 'tabindex', '-1');
    const markerNode = ctx.el('span', 'ui-item__marker', '');
    setAttribute(markerNode, 'aria-hidden', 'true');
    const labelNode = ctx.el('span', 'ui-item__label');
    const valueNode = ctx.el('span', 'ui-item__value');
    const minusNode = ctx.el('button', 'ui-step ui-step--minus', '\u2212');
    const plusNode = ctx.el('button', 'ui-step ui-step--plus', '+');
    setAttribute(minusNode, 'type', 'button');
    setAttribute(plusNode, 'type', 'button');
    setAttribute(minusNode, 'aria-label', 'Decrease');
    setAttribute(plusNode, 'aria-label', 'Increase');
    const stepFromButton = (step) => (event) => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
      adjust(index, step, null);
    };
    minusNode.addEventListener('click', stepFromButton(-1));
    plusNode.addEventListener('click', stepFromButton(1));
    const hintNode = ctx.el('span', 'ui-item__hint');
    node.append(markerNode, labelNode, valueNode, minusNode, plusNode, hintNode);
    node.addEventListener('click', (event) => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      focus(index);
      activate(index, null);
    });
    return { node, markerNode, labelNode, valueNode, minusNode, plusNode, hintNode, item };
  }

  function updateEntry(entry, index) {
    const item = entry.item;
    const disabled = Boolean(item.disabled);
    const focused = index === focusIndex;
    const isValue = item.kind === 'value';
    setClass(entry.node, 'ui-item--focused', focused);
    setClass(entry.node, 'ui-item--disabled', disabled);
    setClass(entry.node, 'ui-item--value', isValue);
    setAttribute(entry.node, 'aria-disabled', disabled ? 'true' : 'false');
    setText(entry.markerNode, focused ? marker : '');
    setText(entry.labelNode, item.label ?? '');
    const valueText = item.value === undefined || item.value === null ? '' : String(item.value);
    setText(entry.valueNode, valueText);
    setHidden(entry.valueNode, valueText === '');
    setHidden(entry.minusNode, !isValue);
    setHidden(entry.plusNode, !isValue);
    setAttribute(entry.minusNode, 'aria-disabled', disabled ? 'true' : 'false');
    setAttribute(entry.plusNode, 'aria-disabled', disabled ? 'true' : 'false');
    const hint = disabled ? (item.hint ?? 'Unavailable') : (item.hint ?? '');
    setText(entry.hintNode, hint);
    setHidden(entry.hintNode, hint === '');
  }

  function updateAll() {
    entries.forEach((entry, index) => updateEntry(entry, index));
  }

  function clampFocus() {
    if (entries.length === 0) focusIndex = 0;
    else focusIndex = Math.min(Math.max(0, focusIndex), entries.length - 1);
  }

  /** Scrolls the focused row into view when the node supports it. */
  function scrollFocusedIntoView() {
    const entry = entries[focusIndex];
    if (!entry) return;
    if (typeof entry.node.scrollIntoView === 'function') {
      entry.node.scrollIntoView({ block: 'nearest' });
    }
  }

  /**
   * Replaces or updates the rows. Rows with the same ids and count are updated in place,
   * so a refreshing screen does not churn DOM nodes.
   *
   * @param {MenuItem[]} items next rows
   * @returns {void}
   */
  function setItems(items) {
    const next = Array.isArray(items) ? items : [];
    const sameShape = next.length === entries.length
      && next.every((item, index) => (item.id ?? String(index)) ===
        (entries[index].item.id ?? String(index)));
    if (!sameShape) {
      while (root.firstChild) root.removeChild(root.firstChild);
      entries = next.map((item, index) => makeEntry(item, index));
      for (const entry of entries) root.appendChild(entry.node);
    } else {
      entries.forEach((entry, index) => { entry.item = next[index]; });
    }
    clampFocus();
    updateAll();
  }

  function focus(index) {
    if (entries.length === 0) { focusIndex = 0; return; }
    const next = Math.min(Math.max(0, index), entries.length - 1);
    if (next === focusIndex) return;
    focusIndex = next;
    updateAll();
    scrollFocusedIntoView();
  }

  function resetFocus() {
    focusIndex = 0;
    updateAll();
  }

  function moveFocus(delta) {
    if (entries.length === 0) return;
    const previous = focusIndex;
    focusIndex = (focusIndex + delta + entries.length) % entries.length;
    updateAll();
    if (focusIndex !== previous) scrollFocusedIntoView();
  }

  function adjust(index, step, deviceId) {
    const entry = entries[index];
    if (!entry) return false;
    const item = entry.item;
    if (item.disabled || item.kind !== 'value') return false;
    const handler = item.onAdjust ?? onAdjust;
    if (typeof handler !== 'function') return false;
    handler(step, deviceId ?? null, item);
    return true;
  }

  function activate(index, deviceId) {
    const entry = entries[index];
    if (!entry) return false;
    const item = entry.item;
    if (item.disabled) return false;
    if (item.kind === 'value') return adjust(index, 1, deviceId);
    const handler = item.onConfirm ?? onConfirm;
    if (typeof handler !== 'function') return false;
    handler(deviceId ?? null, item);
    return true;
  }

  /**
   * Handles one menu intent. Returns true when the menu consumed it.
   *
   * @param {string} intent MenuIntent value
   * @param {string|null} [deviceId] originating device, or null for generic/pointer input
   * @returns {boolean} true when consumed
   */
  function handleIntent(intent, deviceId = null) {
    if (intent === 'up') { moveFocus(-1); return true; }
    if (intent === 'down') { moveFocus(1); return true; }
    if (intent === 'left') { adjust(focusIndex, -1, deviceId); return true; }
    if (intent === 'right') { adjust(focusIndex, 1, deviceId); return true; }
    if (intent === 'confirm') { activate(focusIndex, deviceId); return true; }
    return false;
  }

  /** Runs an item click/tap through the same activation path. */
  function clickAt(index) {
    focus(index);
    return activate(index, null);
  }

  setItems(options.items ?? []);

  return {
    root,
    setItems,
    refresh: () => updateAll(),
    resetFocus,
    focus,
    getFocusIndex: () => focusIndex,
    getFocusedItem: () => entries[focusIndex]?.item ?? null,
    handleIntent,
    adjust,
    activate,
    clickAt,
  };
}
