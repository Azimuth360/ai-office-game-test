// Offline tests for the browser snapshot tools, the bot soak and the contract digest.
// They start no browser, open no network connection and write nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  blankPage, formatSummary, helpText, loadPlaywright, parseSnapArgs, resolveDirs, safePath,
} from '../../tools/snap-common.mjs';
import {
  blend, compareImages, contrastRatio, findMisfits, findOverlaps, intersection, isLargeText, overshoot, parseColor,
  relativeLuminance, requiredContrast, summarizeUi,
} from '../../tools/snap-page.mjs';
import { tool as arenaTool } from '../../tools/snap-arena.mjs';
import { tool as uiTool } from '../../tools/snap-ui.mjs';
import {
  DEFAULT_MATCHES, createPushTracker, formatSoak, isUnderControl, parseSoakArgs, planMatches, playMatch, summarizeSoak,
} from '../../tools/soak-bots.mjs';
import { listArenas } from '../../src/arenas/index.js';
import { ENUMS, GRAYBOX_ARENA } from '../../src/contracts/constants.js';
import { makeEvent } from '../../src/contracts/events.js';
import { createInitialState, createInputFrame, createMatchRules, createSlots } from '../../src/contracts/types.js';

const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];
const PAGE = { w: 1280, h: 720 };
const R = (x, y, w, h) => ({ x, y, w, h });

/** One element as the page collector reports it. */
const box = (name, rect, over = {}) => ({
  name, rect, parent: -1, holder: -1, paints: true, text: '', textRect: null, hiddenPx: 0, clip: null, scrolls: false,
  fontPx: 16, weight: 400, ...over,
});

test('importing the tools starts nothing', () => {
  assert.equal(arenaTool.name, 'snap-arena');
  assert.equal(uiTool.name, 'snap-ui');
  assert.ok(Object.values(uiTool.pages).every((html) => html.includes('id="ui-root"')));
});

test('contrast follows the known WCAG values', () => {
  assert.equal(relativeLuminance(BLACK), 0);
  near(relativeLuminance(WHITE), 1, 1e-9);
  near(contrastRatio(BLACK, WHITE), 21, 1e-9);
  assert.equal(contrastRatio(WHITE, WHITE), 1);
  near(contrastRatio([0x77, 0x77, 0x77], WHITE), 4.48, 0.005); // the well-known grey that just fails
  near(contrastRatio([0x76, 0x76, 0x76], WHITE), 4.54, 0.005); // and the one that just passes
  assert.equal(contrastRatio([255, 0, 0], WHITE), contrastRatio(WHITE, [255, 0, 0]));
});

test('large text starts at 24 px, or 18.66 px in bold', () => {
  assert.equal(isLargeText(24, 400), true);
  assert.equal(isLargeText(23.9, 400), false);
  assert.equal(isLargeText(18.66, 700), true);
  assert.equal(isLargeText(18.66, 600), false);
  assert.equal(requiredContrast(30, 400), 3);
  assert.equal(requiredContrast(16, 700), 4.5);
});

test('colours are parsed and blended', () => {
  assert.deepEqual(parseColor('rgb(1, 2, 3)'), { rgb: [1, 2, 3], alpha: 1 });
  assert.deepEqual(parseColor('rgba(10, 20, 30, 0.5)'), { rgb: [10, 20, 30], alpha: 0.5 });
  assert.equal(parseColor('color(srgb 1 0 0)'), null);
  assert.deepEqual(blend(WHITE, 0.5, BLACK), [127.5, 127.5, 127.5]);
});

test('rectangles: intersection and overshoot', () => {
  assert.deepEqual(intersection(R(0, 0, 10, 10), R(6, 7, 10, 10)), R(6, 7, 4, 3));
  assert.equal(intersection(R(0, 0, 10, 10), R(10, 0, 5, 5)), null);
  assert.equal(overshoot(R(10, 10, 5, 5), R(0, 0, 20, 20)), 0);
  assert.equal(overshoot(R(-3, 10, 30, 5), R(0, 0, 20, 20)), 7);
});

test('a button below the page is reported with its distance', () => {
  const { outside } = findMisfits([box('Start', R(400, 717, 480, 44)), box('Title', R(400, 100, 480, 44))], PAGE);
  assert.deepEqual(outside, [{ name: 'Start', px: 41 }]);
});

test('cut text, text leaving its panel and text in a scroll list are told apart', () => {
  const panel = box('panel', R(100, 100, 200, 50));
  const text = (name, textRect, over = {}) => box(name, textRect, { parent: 0, holder: 0, paints: false, text: name, textRect, ...over });
  const result = findMisfits([
    panel,
    text('fits', R(110, 110, 100, 16)),
    text('leaves', R(110, 110, 230, 16)),
    text('ellipsis', R(110, 110, 100, 16), { hiddenPx: 1 }),
    text('cut by parent', R(110, 140, 100, 16), { clip: R(100, 100, 200, 50) }),
    text('scrolled', R(110, 190, 100, 16), { clip: R(100, 100, 200, 50), scrolls: true }),
  ], PAGE);
  assert.deepEqual(result.overflowing, [{ name: 'leaves', panel: 'panel', px: 40 }]);
  assert.deepEqual(result.clipped, [{ name: 'ellipsis', px: 1 }, { name: 'cut by parent', px: 6 }]);
  assert.equal(result.scrolledAway, 1);
  assert.deepEqual(result.outside, []);
});

test('overlaps: siblings count, parents, neighbours, backdrops and hidden parts do not', () => {
  const names = (boxes) => findOverlaps(boxes, PAGE).map((o) => `${o.a}+${o.b}`);
  const a = box('a', R(0, 0, 100, 40));
  assert.deepEqual(names([a, box('b', R(90, 30, 100, 40))]), ['a+b']);
  assert.deepEqual(names([a, box('child', R(10, 10, 20, 20), { parent: 0 })]), []);
  assert.deepEqual(names([a, box('next', R(100, 0, 100, 40))]), []);
  assert.deepEqual(names([box('scrim', R(0, 0, 1280, 720)), a]), []);
  assert.deepEqual(names([a, box('b', R(0, 30, 100, 40), { clip: R(0, 40, 100, 100) })]), []);
  // Only the outer pair is named, not every pair of their children.
  assert.deepEqual(names([a, box('a1', R(80, 20, 20, 20), { parent: 0 }), box('b', R(70, 10, 50, 50)),
    box('b1', R(75, 15, 30, 30), { parent: 2 })]), ['a+b']);
});

test('the UI summary finds the smallest text and the weakest contrast', () => {
  const text = (name, fontPx, weight) => box(name, R(10, 10, 50, 20), { text: name, textRect: R(10, 10, 50, 20), fontPx, weight });
  const s = summarizeUi([text('small', 12, 400), text('big', 30, 400), text('unknown', 14, 400)], [4.4, 3.1, null], PAGE);
  assert.equal(s.smallestText.name, 'small');
  assert.equal(s.lowestContrast.name, 'big');
  assert.deepEqual(s.lowContrast.map((t) => t.name), ['small']);
  assert.equal(s.contrastNotMeasured, 1);
});

test('the image comparison measures only the changed pixels', () => {
  const pixels = (...colors) => Uint8Array.from(colors.flatMap((c) => [...c, 255]));
  const hidden = pixels(BLACK, BLACK, BLACK, BLACK, BLACK, BLACK);
  const result = compareImages(pixels(WHITE, BLACK, WHITE, BLACK, BLACK, BLACK), hidden, 2);
  assert.equal(result.pixels, 2);
  assert.equal(result.height, 2);
  near(result.contrast, 21, 1e-9);
  assert.equal(result.share3to1, 1);
  assert.deepEqual(compareImages(hidden, hidden, 2), { pixels: 0, height: 0, contrast: null, share3to1: null });
});

test('snap arguments are checked', () => {
  assert.deepEqual(parseSnapArgs([]), { help: false, out: null, timeout: 300 });
  assert.deepEqual(parseSnapArgs(['--out', 'x', '--timeout', '9']), { help: false, out: 'x', timeout: 9 });
  assert.equal(parseSnapArgs(['--help']).help, true);
  for (const bad of [['--nope'], ['--out'], ['--out', '--help'], ['--timeout', '0'], ['--timeout', 'soon']]) {
    assert.throws(() => parseSnapArgs(bad), Error, bad.join(' '));
  }
  assert.match(helpText('snap-ui', 'About.'), /--out DIR/);
});

test('output never goes to /tmp, neither by default nor by request', () => {
  const dirs = (out, env = {}) => resolveDirs({ out, env, name: 'snap-ui' });
  assert.throws(() => dirs(null), /TMPDIR/);
  for (const bad of ['/tmp', '/tmp/', '/tmp/a/b', '/var/../tmp/x']) {
    assert.throws(() => dirs(bad), /must not be used/, bad);
    assert.throws(() => dirs(null, { TMPDIR: bad }), /must not be used/, bad);
    assert.throws(() => dirs('/data/out', { TMPDIR: bad }), /must not be used/, bad);
  }
  assert.deepEqual(dirs(null, { TMPDIR: '/data/t' }), { out: '/data/t/snap-ui', work: '/data/t' });
  assert.deepEqual(dirs('/data/out', { TMPDIR: '/data/t' }), { out: '/data/out', work: '/data/t' });
  assert.deepEqual(dirs('/data/out'), { out: '/data/out', work: '/data/out' });
  assert.equal(dirs('/tmpfiles/x').out, '/tmpfiles/x');
});

test('the local server stays inside its folder', () => {
  assert.equal(safePath('/data/repo', '/'), '/data/repo/index.html');
  assert.equal(safePath('/data/repo', '/src/main.js?v=1'), '/data/repo/src/main.js');
  for (const bad of ['/../secret', '/%2e%2e/secret', '/src/..%2f..%2fsecret', '/.git/config', '/%00', '/%zz']) {
    assert.equal(safePath('/data/repo', bad), null, bad);
  }
  assert.match(blankPage('x()'), /<script type="module">x\(\)<\/script>/);
});

test('Playwright: both module shapes load, and a missing one gives a clear message', () => {
  const chromium = {};
  const env = { PLAYWRIGHT_MODULE_PATH: '/data/pw/index.js' };
  assert.equal(loadPlaywright(env, () => ({ chromium })).chromium, chromium);
  assert.equal(loadPlaywright(env, () => ({ default: { chromium } })).chromium, chromium);
  const asked = [];
  const fail = (place) => { asked.push(place); throw new Error(`Cannot find module '${place}'\nRequire stack:`); };
  assert.throws(() => loadPlaywright(env, fail), (error) => (
    /Set PLAYWRIGHT_MODULE_PATH/.test(error.message) && !/Require stack/.test(error.message)));
  assert.equal(asked[0], env.PLAYWRIGHT_MODULE_PATH);
  assert.equal(asked.at(-1), 'playwright');
});

test('the snap summary starts with the numbers', () => {
  const report = {
    tool: 'snap-ui', ok: true, error: null, seconds: 1, audio: null, consoleErrors: [], pageErrors: [{ scene: 'x', text: 'boom\nat y' }],
    blockedRequests: [], notReached: [{ id: 'hud', reason: 'no start' }],
    scenes: [{ id: 'title', drawCalls: 12, ui: summarizeUi([box('Start', R(0, 717, 50, 44))], [null], PAGE) }],
  };
  const lines = formatSummary(report).split('\n');
  assert.match(lines[0], /^COLLECTED: snap-ui, 1 scenes, 1 not reached, console errors 0, page errors 1/);
  assert.match(lines[1], /^title: draw calls 12, outside 1, clipped 0/);
  assert.ok(lines.includes('  outside: Start by 41 px'));
  assert.ok(lines.includes('not reached: hud: no start'));
  assert.ok(lines.includes('error in x: boom'));
});

test('soak plan: fixed seeds, seats swapped equally, even split with a remainder rule', () => {
  const plan = planMatches(listArenas(), DEFAULT_MATCHES);
  assert.equal(plan.length, 192);
  assert.equal(plan.filter((j) => j.hardSeat === 0).length, 96);
  assert.equal(new Set(plan.map((j) => `${j.arenaId}:${j.seed}`)).size, 192);
  for (const id of listArenas()) assert.equal(plan.filter((j) => j.arenaId === id && j.hardSeat === 1).length * 2, plan.filter((j) => j.arenaId === id).length);
  const count = (arenas, total) => arenas.map((id) => planMatches(arenas, total).filter((j) => j.arenaId === id).length);
  assert.deepEqual(count(['mossgear', 'tidelock', 'nullspire'], 10), [4, 4, 2]);
  // Finishing another arena leaves the seeds of the others alone.
  assert.equal(planMatches(['nullspire'], 2)[0].seed, ENUMS.ArenaId.indexOf('nullspire') * 1000 + 1);
  assert.throws(() => planMatches([], 192), /empty/);
});

test('soak arguments are checked', () => {
  assert.equal(parseSoakArgs([]).matches, 192);
  assert.deepEqual(parseSoakArgs(['--matches', '8', '--jobs', '2', '--json', 'x']), { help: false, matches: 8, jobs: 2, json: 'x' });
  for (const bad of [['--matches', '7'], ['--matches', '0'], ['--jobs'], ['--fast']]) assert.throws(() => parseSoakArgs(bad), Error, bad.join(' '));
});

test('soak bar: 125 of 192 and no walk-off', () => {
  const report = (winner, walkOffs = []) => ({ arenaId: 'mossgear', seed: 1, hardSeat: 0, winner, updates: 5, deaths: {}, falls: {}, walkOffs });
  const run = (hard, other = 'easy') => Array.from({ length: 192 }, (_, i) => report(i < hard ? 'hard' : other));
  assert.equal(summarizeSoak(run(125)).pass, true);
  assert.equal(summarizeSoak(run(124)).pass, false);
  assert.equal(summarizeSoak(run(124, 'timeout')).pass, false);
  assert.equal(summarizeSoak([]).pass, false);
  const fall = { arenaId: 'mossgear', seed: 1, round: 1, tick: 9, cause: 'ringOut', bot: 'easy', pos: { x: 0, y: -4, z: 0 } };
  const bad = summarizeSoak([...run(191), report('hard', [fall])]);
  assert.equal(bad.pass, false);
  assert.match(formatSoak(bad), /^FAIL: .*Walk-offs: 1, needs 0/);
  assert.match(formatSoak(bad), /walk-off: easy on mossgear, seed 1, round 1, tick 9/);
});

test('a push is remembered until the body is under control again', () => {
  const state = createInitialState({ seed: 1, arena: GRAYBOX_ARENA, slots: createSlots(['bot', 'bot']), rules: createMatchRules({ chaos: 0 }), boss: null });
  const body = state.players[0];
  const right = [createInputFrame({ moveX: 1 })];
  const tracker = createPushTracker(GRAYBOX_ARENA);
  const step = (over, events = []) => { Object.assign(body, over); tracker.update(state, events, right); return tracker.pushOf(0); };
  assert.equal(step({ grounded: true, vel: { x: 4, y: 0, z: 0 } }), null);
  const knock = makeEvent('player_knocked', 1, { playerId: 0, blastId: 1, byId: null, vel: { x: 0, y: 3, z: 8 } });
  assert.equal(step({ grounded: false, vel: { x: 0, y: 3, z: 8 } }, [knock]), 'blast');
  assert.equal(step({ grounded: false }), 'blast');
  assert.equal(step({ grounded: true, vel: { x: 0, y: 0, z: 5 } }), 'blast', 'still sliding sideways');
  assert.equal(step({ vel: { x: 4, y: 0, z: 0 }, stunTicks: 3 }), 'blast', 'still stunned');
  assert.equal(step({ stunTicks: 0 }), null);
  assert.equal(step({ grounded: false }), null, 'stepping off the edge is not a push');
});

test('under control means standing still or moving where the stick points', () => {
  const p = (x, z, over = {}) => ({ grounded: true, stunTicks: 0, vel: { x, y: 0, z }, ...over });
  const stick = createInputFrame({ moveX: 1 });
  assert.equal(isUnderControl(p(0, 0), createInputFrame()), true);
  assert.equal(isUnderControl(p(4, 0), stick), true);
  assert.equal(isUnderControl(p(-4, 0), stick), false);
  assert.equal(isUnderControl(p(4, 0), createInputFrame()), false);
  assert.equal(isUnderControl(p(4, 0, { grounded: false }), stick), false);
});

test('the same soak job always gives the same report', () => {
  const job = planMatches(listArenas(), 2)[0];
  const first = playMatch(job, 1200);
  assert.equal(first.updates, 1200);
  assert.equal(first.winner, 'timeout');
  assert.deepEqual(playMatch(job, 1200), first);
});

test('the contract digest is there, short enough for a prompt, and names every arena and character', () => {
  const text = readFileSync(new URL('../../docs/CONTRACT-DIGEST.md', import.meta.url), 'utf8');
  assert.ok(text.length >= 12000 && text.length <= 16000, `${text.length} characters`);
  for (const id of [...ENUMS.ArenaId, ...ENUMS.CharId]) assert.ok(text.includes(id), id);
});
