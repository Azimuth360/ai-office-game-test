import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import { createStepTimer, median } from '../../src/app/stats.js';
import { TITLE } from '../../src/contracts/constants.js';
import { formatError, showError } from '../../src/app/error-box.js';

function occurrences(text, needle) {
  return text.split(needle).length - 1;
}

test('the step timer keeps the newest 120 samples, counts every update and reads fast', () => {
  const durationFor = (index) => 1 + ((index * 131) % 1000);
  let clock = 0;
  let waitingForEnd = false;
  let index = 0;
  let currentDuration = 0;
  const now = () => {
    if (!waitingForEnd) {
      waitingForEnd = true;
      currentDuration = durationFor(index);
      index += 1;
      return clock;
    }
    waitingForEnd = false;
    clock += currentDuration;
    return clock;
  };
  const timer = createStepTimer(now);

  for (let i = 0; i < 200000; i += 1) {
    const result = timer.measure(() => i);
    assert.equal(result, i);
  }

  const firstMeasured = 200000 - 120;
  const newest = Array.from({ length: 120 }, (_, i) => durationFor(firstMeasured + i));
  assert.equal(timer.count(), 200000);
  assert.equal(timer.medianMs(), median(newest));

  const started = performance.now();
  let last = 0;
  for (let i = 0; i < 1000; i += 1) last = timer.medianMs();
  const elapsed = performance.now() - started;
  assert.equal(last, median(newest));
  assert.ok(elapsed < 100, `reading the median 1000 times took ${elapsed.toFixed(2)} ms`);
});

test('an empty step timer reports a zero median and zero count', () => {
  const timer = createStepTimer(() => 0);
  assert.equal(timer.count(), 0);
  assert.equal(timer.medianMs(), 0);
});

test('the error text keeps the message visible for V8 and Firefox stacks', () => {
  const v8Message = 'This browser could not start WebGL';
  const v8 = new Error(v8Message);
  v8.stack = `Error: ${v8Message}\n    at createRenderer (src/render/index.js:82:11)\n    at start`;
  const v8Text = formatError(v8);
  assert.match(v8Text, /^FUSE RIOT could not start: /);
  assert.equal(occurrences(v8Text, v8Message), 1);
  assert.ok(v8Text.includes('at createRenderer'));

  const firefoxMessage = 'WebGL context could not be created';
  const firefox = new Error(firefoxMessage);
  firefox.name = 'Error';
  firefox.stack = 'createRenderer@http://localhost/src/render/index.js:82:11\nstart@http://localhost/src/main.js:31:9';
  const firefoxText = formatError(firefox);
  assert.match(firefoxText, /^FUSE RIOT could not start: /);
  assert.equal(occurrences(firefoxText, firefoxMessage), 1);
  assert.ok(firefoxText.includes('Error: ' + firefoxMessage));
  assert.ok(firefoxText.includes('createRenderer@'));
});

test('the error text includes the cause message', () => {
  const causeMessage = 'WebGL context creation failed';
  const message = 'This browser could not start WebGL';
  const error = new Error(message, { cause: new Error(causeMessage) });
  error.stack = `Error: ${message}\n    at start`;
  const text = formatError(error);
  assert.equal(occurrences(text, message), 1);
  assert.equal(occurrences(text, causeMessage), 1);
  assert.match(text, /Caused by: Error: WebGL context creation failed/);
});

test('the error text handles plain strings and null exactly once', () => {
  const stringText = formatError('renderer failed');
  assert.match(stringText, /^FUSE RIOT could not start: renderer failed$/);
  assert.equal(occurrences(stringText, 'renderer failed'), 1);

  const nullText = formatError(null);
  assert.match(nullText, /^FUSE RIOT could not start: null$/);
  assert.equal(occurrences(nullText, 'null'), 1);
});

test('startup and post-start errors use their own wording', () => {
  const error = new Error('the loop broke');
  const startup = formatError(error);
  const stopped = formatError(error, TITLE, true);
  assert.match(startup, /^FUSE RIOT could not start: /);
  assert.match(stopped, /^FUSE RIOT stopped: /);
  assert.ok(startup.includes('the loop broke'));
  assert.ok(stopped.includes('the loop broke'));

  const box = { textContent: '', hidden: true };
  showError(box, error, TITLE, true);
  assert.equal(box.hidden, false);
  assert.match(box.textContent, /^FUSE RIOT stopped: /);
});
