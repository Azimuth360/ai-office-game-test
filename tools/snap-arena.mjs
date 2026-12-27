#!/usr/bin/env node
// Looks at the finished arenas in headless Chromium and reports numbers first: snap-arena.json, a short summary and
// at most 3 PNG files. Run with --help for the options.
//
// Scenes  play:<arena>          every arena from listArenas(): four Hard bots, fixed seed, highest draw calls and
//                               triangles of 30 frames in mid-round. Draw calls are renderer.getStats().drawCalls,
//                               which is WebGLRenderer.info.render.calls for one frame, shadow pass included
//         characters:palette-N  all six characters on the arena with the darkest floor colours, both palettes.
//                               Each is drawn and hidden; the changed pixels are the character. `contrast` compares
//                               their mean luminance with the floor behind them, `share3to1` is the part of them
//                               that reaches 3:1, `height` is the size on screen in pixels
//         belts:<arena>         players on belt spots that no bridge hides and one on plain floor, where an arena has belts.
//                               `share` is the visible ring size against the ring on plain floor; near 0 means
//                               the ring is hidden under the belt
// Limits  Software rendering says nothing about frame rate. There is no agreed limit for character contrast; 3:1 is
//         the WCAG value for graphics and is only a guide.
import { blankPage, runIfMain } from './snap-common.mjs';

const STAGE = '/snap/stage';

async function collect({ page, report, open, scene, screenshot }) {
  const stage = (method, ...args) => page.evaluate(([name, rest]) => window.snapStage[name](...rest), [method, args]);
  await open(STAGE);
  await page.evaluate(async () => {
    const { openStage } = await import(`${location.origin}/tools/snap-page.mjs`);
    window.snapStage = await openStage();
  });
  const info = await stage('info');
  report.graphics = info.graphics;
  for (const id of info.arenas) await scene(`play:${id}`, () => stage('play', id));
  for (const palette of [0, 1]) {
    const shown = await scene(`characters:palette-${palette}`, async () => (
      { arena: info.darkest, ...await stage('characters', info.darkest, palette) }));
    if (shown) await screenshot(`characters-palette-${palette}`);
  }
  for (const [i, id] of info.belts.entries()) {
    const shown = await scene(`belts:${id}`, () => stage('belts', id));
    if (shown && i === 0) await screenshot('belts');
  }
}

export const tool = {
  name: 'snap-arena',
  about: 'Measures draw calls, triangles, character contrast and seat rings on belts, on the finished arenas.',
  pages: { [STAGE]: blankPage() },
  collect,
};

runIfMain(import.meta.url, tool);
