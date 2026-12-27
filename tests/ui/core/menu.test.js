import test from 'node:test';
import assert from 'node:assert/strict';

import { el } from '../../../src/ui/dom.js';
import { createMenu } from '../../../src/ui/menu.js';
import { createFakeDom } from '../helpers/fake-dom.js';

function makeCtx(doc) {
  return { el: (tag, className, text) => el(doc, tag, className, text) };
}

test('menu rows are div menuitems with nested step buttons and aria-disabled guards', () => {
  const { document: doc } = createFakeDom();
  const actions = [];
  const adjustments = [];
  const menu = createMenu(makeCtx(doc), {
    items: [
      {
        id: 'action',
        label: 'Action',
        kind: 'action',
        onConfirm: (deviceId, item) => actions.push([deviceId, item.id]),
      },
      {
        id: 'value',
        label: 'Value',
        kind: 'value',
        value: '3',
        onAdjust: (step, deviceId, item) => adjustments.push([step, deviceId, item.id]),
      },
      {
        id: 'off',
        label: 'Off',
        kind: 'action',
        disabled: true,
        onConfirm: () => actions.push(['off']),
      },
    ],
  });
  const rows = menu.root.querySelectorAll('.ui-item');
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal(row.tagName, 'DIV');
    assert.equal(row.getAttribute('role'), 'menuitem');
    assert.equal(row.getAttribute('tabindex'), '-1');
    assert.equal(row.getAttribute('type'), null);
    assert.equal(row.disabled, false);
  }

  const valueRow = rows[1];
  const minus = valueRow.querySelector('.ui-step--minus');
  const plus = valueRow.querySelector('.ui-step--plus');
  assert.equal(minus.tagName, 'BUTTON');
  assert.equal(plus.tagName, 'BUTTON');
  assert.equal(minus.parentNode, valueRow);
  assert.equal(plus.parentNode, valueRow);
  plus.click();
  assert.deepEqual(adjustments, [[1, null, 'value']]);
  assert.equal(actions.length, 0, 'step clicks do not activate the row');

  rows[0].click();
  assert.deepEqual(actions.at(-1), [null, 'action']);

  const offRow = rows[2];
  assert.equal(offRow.getAttribute('aria-disabled'), 'true');
  assert.equal(rows[0].getAttribute('aria-disabled'), 'false');
  offRow.click();
  assert.equal(actions.length, 1, 'disabled action rows do nothing');

  const disabledMenu = createMenu(makeCtx(doc), {
    items: [{
      id: 'disabledValue',
      label: 'Disabled value',
      kind: 'value',
      value: '1',
      disabled: true,
      onAdjust: () => adjustments.push(['disabled']),
    }],
  });
  const disabledRow = disabledMenu.root.querySelector('.ui-item');
  const disabledMinus = disabledRow.querySelector('.ui-step--minus');
  const disabledPlus = disabledRow.querySelector('.ui-step--plus');
  assert.equal(disabledMinus.getAttribute('aria-disabled'), 'true');
  assert.equal(disabledPlus.getAttribute('aria-disabled'), 'true');
  disabledPlus.click();
  disabledRow.click();
  assert.equal(adjustments.length, 1, 'disabled value rows and steps do nothing');
});

test('menu focus movement scrolls the focused row into view but a refresh does not', () => {
  const { document: doc } = createFakeDom();
  const menu = createMenu(makeCtx(doc), {
    items: [
      { id: 'a', label: 'A', kind: 'action' },
      { id: 'b', label: 'B', kind: 'action' },
      { id: 'c', label: 'C', kind: 'action' },
    ],
  });
  const rows = menu.root.querySelectorAll('.ui-item');
  const calls = [];
  rows.forEach((row, index) => {
    row.scrollIntoView = (options) => calls.push([index, options]);
  });

  menu.refresh();
  assert.deepEqual(calls, [], 'a plain refresh does not scroll');

  menu.handleIntent('down');
  assert.deepEqual(calls, [[1, { block: 'nearest' }]]);
  menu.handleIntent('up');
  assert.deepEqual(calls[1], [0, { block: 'nearest' }]);
  menu.handleIntent('down');
  menu.handleIntent('down');
  assert.deepEqual(calls.at(-1), [2, { block: 'nearest' }]);
  menu.handleIntent('down');
  assert.deepEqual(calls.at(-1), [0, { block: 'nearest' }]);

  const beforeRefresh = calls.length;
  menu.refresh();
  assert.equal(calls.length, beforeRefresh, 'refresh does not scroll again');

  // Rows without scrollIntoView still move focus without throwing.
  delete rows[0].scrollIntoView;
  delete rows[1].scrollIntoView;
  delete rows[2].scrollIntoView;
  assert.doesNotThrow(() => menu.handleIntent('down'));
});
