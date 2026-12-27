#!/usr/bin/env node
// Plays through the menus in headless Chromium at 1280 x 720 and reports numbers first: snap-ui.json, a short summary
// and at most 3 PNG files. Run with --help for the options.
//
// Scenes  title, modeSelect, setup, lobby-teams (four players, teams mode, every seat on its Assist row with the
//         longest hint, longest preset name), hud, pause: the real game, driven by two keyboard halves and two
//         gamepads. The gamepads are stand-ins behind navigator.getGamepads; the keys are real key presses
//         results-8: eight players do not fit into a Battle lobby, so a blank page mounts the real createUI and
//         shows the real results screen with a made-up eight-player team result
// Numbers draw calls (from the ?debug=1 overlay), elements outside the page, clipped and overflowing text, overlapping
//         boxes, smallest text, and WCAG contrast of every text against the pixels really behind it (4.5:1, or 3:1
//         for large text). Text waiting inside a scroll container counts as `scrolledAway`, not as clipped.
//         Every match has a random seed, so the HUD numbers can change a little between runs
// Audio   The game does not play sound yet, so a blank page drives src/audio by itself, before any click, with
//         autoplay blocked. It reports the AudioContext state and every error, then does the same after a real click
import { blankPage, runIfMain } from './snap-common.mjs';

const RESULTS = '/snap/results';
const AUDIO = '/snap/audio';
const WAIT_MS = 20000;
const KEYS = {
  'kb:left': { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', confirm: 'Space', back: 'KeyE', pause: 'Escape' },
  'kb:right': { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', confirm: 'Enter', back: 'Period' },
};
const PAD_BUTTONS = { up: 12, down: 13, left: 14, right: 15, confirm: 0, back: 1 };
const SEATS = ['kb:left', 'kb:right', 'pad:0', 'pad:1'];

/** Runs in the page before the game: two connected gamepads whose buttons the tool can press. */
function installPads() {
  const pads = [0, 1].map((index) => ({
    id: `Snap pad ${index}`, index, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  }));
  navigator.getGamepads = () => pads.map((p) => ({ ...p, axes: [...p.axes], buttons: p.buttons.map((b) => ({ ...b })) }));
  window.snapPad = (index, button, down) => {
    Object.assign(pads[index].buttons[button], { pressed: down, touched: down, value: down ? 1 : 0 });
    pads[index].timestamp += 1;
  };
}

/** The audio page's own script. It must not wait for the tool, because every call from outside counts as a click. */
function audioScript() {
  const errors = [];
  window.addEventListener('error', (e) => errors.push(String(e.message)));
  window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
  let context = null;
  const say = (step) => console.log(`snap-audio ${JSON.stringify({
    step, state: context?.state ?? 'none', errors, pageHadGesture: navigator.userActivation?.hasBeenActive ?? null })}`);
  const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
  (async () => {
    const [{ createAudio }, { makeEvent }, types, { GRAYBOX_ARENA }] = await Promise.all(
      ['audio/index', 'contracts/events', 'contracts/types', 'contracts/constants'].map((p) => import(`/src/${p}.js`)),
    );
    const audio = createAudio({ contextFactory: () => (context = new AudioContext()), storage: null });
    const state = types.createInitialState({
      seed: 1, arena: GRAYBOX_ARENA, slots: types.createSlots(['human', 'bot']), rules: types.createMatchRules(), boss: null });
    const use = async () => {
      try {
        await Promise.race([audio.unlock(), pause(1000)]); // a blocked resume() may never finish
        audio.setMusic('battle');
        audio.handleEvents([makeEvent('match_phase', 0, { phase: 'playing', round: 1 })], state);
        audio.update(state);
        await pause(500);
      } catch (error) { errors.push(String(error)); }
    };
    await use();
    say('blocked');
    window.addEventListener('click', async () => { await use(); say('clicked'); }, { once: true });
  })().catch((error) => { errors.push(String(error)); say('blocked'); });
}

/** The results page's own script: the real UI with the largest result the screen can be given. */
async function resultsScript() {
  const [{ createUI }, types, { ENUMS }] = await Promise.all([
    import('/src/ui/index.js'), import('/src/contracts/types.js'), import('/src/contracts/constants.js'),
  ]);
  const ui = createUI({ root: document.getElementById('ui-root'), onCommand() {}, storage: null });
  const slots = types.createSlots(Array(8).fill('human')).map((slot) => ({ ...slot, assist: 'full' }));
  const result = {
    classicStats: true, winnerTeam: 1, cleared: false, medals: [],
    players: slots.map((_, playerId) => ({
      playerId, charId: ENUMS.CharId[playerId % ENUMS.CharId.length], team: playerId % 2,
      points: 99999, kos: 99, ringOuts: 99, bonkKos: 99, bestChain: 99,
    })),
  };
  const view = {
    teamMode: 'teams', matchWinnerId: null, matchWinnerTeam: 1,
    awards: ENUMS.Award.map((award, playerId) => ({ award, playerId })),
  };
  ui.setModel({ startConfig: { slots } });
  ui.showScreen('results', { result, view });
  window.snapReady = true;
}

async function collect({ page, report, open, scene, screenshot }) {
  const pageModule = (name, ...args) => page.evaluate(async ([fn, rest]) => (
    (await import(`${location.origin}/tools/snap-page.mjs`))[fn](...rest)), [name, args]);
  const frames = () => page.evaluate(() => new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(() => done()));
  }));

  /** Polls the page until `test` gives something truthy. */
  async function waitFor(what, test, arg) {
    const end = Date.now() + WAIT_MS;
    while (Date.now() < end) {
      const value = await page.evaluate(test, arg);
      if (value) return value;
      await frames();
    }
    throw new Error(`waited ${WAIT_MS / 1000} s for ${what}`);
  }
  const screenShown = (name) => waitFor(`the ${name} screen`, (cls) => {
    const node = document.querySelector(`.${cls}`);
    return Boolean(node) && node.getClientRects().length > 0;
  }, name);

  /** Holds one button of one device for two animation frames, so the game sees it once. */
  async function press(device, intent) {
    const set = async (down) => {
      if (KEYS[device]) await (down ? page.keyboard.down(KEYS[device][intent]) : page.keyboard.up(KEYS[device][intent]));
      else await page.evaluate((a) => window.snapPad(...a), [Number(device.slice(4)), PAD_BUTTONS[intent], down]);
      await frames();
    };
    await set(true);
    await set(false);
  }

  /** Moves a device to a menu row and, if `value` is given, changes the row until it shows that value. */
  async function chooseRow(device, menu, label, value = null) {
    for (let i = 0; i < 40; i++) {
      const row = await page.evaluate((selector) => {
        const node = document.querySelector(`${selector} .ui-item--focused`);
        return node && ['label', 'value'].map((part) => node.querySelector(`.ui-item__${part}`).textContent);
      }, menu);
      if (row === null) throw new Error(`no focused row in ${menu}`);
      if (row[0] !== label) await press(device, 'down');
      else if (value !== null && row[1] !== value) await press(device, 'right');
      else return;
    }
    throw new Error(`could not set ${label}${value === null ? '' : ` to ${value}`} in ${menu}`);
  }

  async function measureUi() {
    await frames();
    const boxes = await pageModule('collectBoxes');
    await pageModule('setTextHidden', true);
    const png = await page.screenshot();
    await pageModule('setTextHidden', false);
    const contrasts = await pageModule('measureContrasts', png.toString('base64'), boxes);
    const { summarizeUi } = await import('./snap-page.mjs');
    const drawCalls = await page.evaluate(() => /draw (\d+)/.exec(document.getElementById('debug-overlay')?.textContent ?? '')?.[1]);
    return { ...(drawCalls ? { drawCalls: Number(drawCalls) } : {}), ui: summarizeUi(boxes, contrasts, { w: 1280, h: 720 }) };
  }

  // First of all, in a page nothing has touched: a gesture on an earlier page would already allow sound.
  const heard = {};
  let wake = () => {};
  page.on('console', (message) => {
    const match = /^snap-audio (.*)$/.exec(message.text());
    if (match) { const { step, ...rest } = JSON.parse(match[1]); heard[step] = rest; wake(); }
  });
  const hear = async (step) => {
    const end = Date.now() + WAIT_MS;
    while (!heard[step] && Date.now() < end) await new Promise((done) => { wake = done; setTimeout(done, 250); });
    return heard[step] ?? null;
  };
  await scene('audio', async () => {
    await open(AUDIO, { untouched: true });
    if (!await hear('blocked')) throw new Error('the audio page gave no answer');
    await page.mouse.click(640, 360);
    await hear('clicked');
    report.audio = { blocked: heard.blocked, clicked: heard.clicked ?? null };
    return {};
  });

  const card = (seat) => `.ui-seat-card:nth-child(${seat + 1})`;
  await page.addInitScript(installPads);
  await open('/index.html?debug=1');
  // Every scene continues from the one before. If one fails, the later ones report what they waited for.
  await scene('title', async () => { await screenShown('ui-title'); return measureUi(); });
  await scene('modeSelect', async () => {
    await press('kb:left', 'confirm');
    await screenShown('ui-mode-select');
    return measureUi();
  });
  await scene('setup', async () => {
    await press('kb:left', 'confirm');
    await screenShown('ui-lobby');
    for (const [seat, device] of SEATS.entries()) {
      await press(device, 'confirm');
      await waitFor(`seat ${seat + 1} to join`, (s) => Boolean(document.querySelector(`${s}.ui-seat-card--human`)), card(seat));
    }
    await chooseRow('kb:left', card(0), 'Setup');
    await press('kb:left', 'confirm');
    await screenShown('ui-setup');
    await chooseRow('kb:left', '.ui-setup', 'Team mode', 'Teams');
    await chooseRow('kb:left', '.ui-setup', 'Preset', 'Low Gravity Throws');
    return measureUi();
  });
  if (await scene('lobby-teams', async () => {
    await press('kb:left', 'back');
    await screenShown('ui-lobby');
    for (const [seat, device] of SEATS.entries()) await chooseRow(device, card(seat), 'Assist', 'Full');
    return measureUi();
  })) await screenshot('lobby-teams');
  if (await scene('hud', async () => {
    for (const [seat, device] of SEATS.entries()) {
      await chooseRow(device, card(seat), 'Team', seat % 2 === 0 ? 'Sun' : 'Moon');
      await chooseRow(device, card(seat), 'Ready', 'Ready');
    }
    await chooseRow('kb:left', card(0), 'Start');
    await press('kb:left', 'confirm');
    await screenShown('ui-hud');
    return measureUi();
  })) await screenshot('hud');
  await scene('pause', async () => { await press('kb:left', 'pause'); await screenShown('ui-pause'); return measureUi(); });

  if (await scene('results-8', async () => {
    await open(RESULTS);
    await waitFor('the results page', () => window.snapReady === true);
    return measureUi();
  })) await screenshot('results-8');
}

export const tool = {
  name: 'snap-ui',
  about: 'Measures layout, text size, contrast and draw calls of the menus, HUD and results, and audio with autoplay blocked.',
  pages: {
    [RESULTS]: blankPage(`(${resultsScript})();`),
    [AUDIO]: blankPage(`(${audioScript})();`),
  },
  collect,
};

runIfMain(import.meta.url, tool);
