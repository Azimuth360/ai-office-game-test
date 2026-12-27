// Node side shared by snap-arena.mjs and snap-ui.mjs: options, output folder, local server, Playwright, report.
// Importing this file starts nothing.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const VIEWPORT = Object.freeze({ width: 1280, height: 720 });
export const MAX_SCREENSHOTS = 3;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CREW_PLAYWRIGHT = '/wx/programs/crew/playwright-tools/node_modules/playwright/index.js';
// Chromium makes this socket in its temporary folder, and Linux allows 107 characters for the whole path.
const SOCKET_TAIL = '/org.chromium.Chromium.XXXXXX/SingletonSocket';
const MAX_SOCKET_PATH = 107;
const BROWSER_ARGS = Object.freeze([
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage',
  '--no-sandbox', // only safe because every request that is not for our own server is blocked below
  '--autoplay-policy=document-user-activation-required', // what players get: no sound before the first click or key
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
]);

export const helpText = (name, about) => `Usage: node tools/${name}.mjs [options]

${about}

  --out DIR       folder for ${name}.json and at most ${MAX_SCREENSHOTS} PNG files (default: $TMPDIR/${name})
  --timeout SEC   give up after this many seconds (default 300)
  --help          show this text

Environment:
  TMPDIR                    the browser profile goes here. Without it, --out is required and the profile goes there
  PLAYWRIGHT_MODULE_PATH    Playwright's index.js (default: the crew copy, then a local "playwright")
  PLAYWRIGHT_BROWSERS_PATH  Playwright's browser folder, if it is not in the usual place

Nothing is written to /tmp and nothing is ever deleted. Files of the same name are replaced, and old browser
profiles stay in snap-* folders. Keep TMPDIR shorter than about 50 characters: Chromium puts a socket below it.
Exit code: 0 the numbers were collected (read them, findings do not change the code), 2 tool failure.`;

/** @returns {{help: boolean, out: string|null, timeout: number}} */
export function parseSnapArgs(argv) {
  const options = { help: false, out: null, timeout: 300 };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    if (name === '--help' || name === '-h') { options.help = true; continue; }
    if (name !== '--out' && name !== '--timeout') throw new Error(`unknown option "${name}"`);
    const value = argv[++i];
    if (value === undefined || value === '' || value.startsWith('--')) throw new Error(`${name} needs a value`);
    if (name === '--out') { options.out = value; continue; }
    if (!/^[1-9]\d{0,4}$/.test(value)) throw new Error(`--timeout needs whole seconds above 0, got "${value}"`);
    options.timeout = Number(value);
  }
  return options;
}

/** The path with symbolic links followed, also when its last parts do not exist yet. */
function realPath(path) {
  const full = resolve(path);
  if (existsSync(full) || dirname(full) === full) return realpathSync(full);
  return join(realPath(dirname(full)), full.slice(dirname(full).length).replace(sep, ''));
}

function refuseTmp(path, label) {
  for (const p of [resolve(path), realPath(path)]) {
    if (p === '/tmp' || p.startsWith('/tmp/')) throw new Error(`${label} is ${path}, but /tmp must not be used`);
  }
  return resolve(path);
}

/** Where reports and the browser profile go. Creates nothing. */
export function resolveDirs({ out, env, name }) {
  if (!env.TMPDIR && !out) throw new Error('set TMPDIR or pass --out DIR (there is no default in /tmp)');
  const outDir = refuseTmp(out ?? join(env.TMPDIR, name), out ? '--out' : 'TMPDIR');
  return { out: outDir, work: env.TMPDIR ? refuseTmp(env.TMPDIR, 'TMPDIR') : outDir };
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };

/** The file a request may read, or null. Only files inside `root` and outside hidden folders are served. */
export function safePath(root, url) {
  let path;
  try { path = decodeURIComponent(url.split(/[?#]/)[0]); } catch { return null; }
  if (path.includes('\0') || path.split(/[\\/]/).some((part) => part.startsWith('.'))) return null;
  const full = resolve(root, `.${path === '/' ? '/index.html' : path}`);
  return full.startsWith(root + sep) ? full : null;
}

/** Serves the repository on 127.0.0.1, any free port. `pages` maps extra addresses to HTML text. */
export async function startServer(pages = {}) {
  const server = createServer((request, response) => {
    const send = (status, type, body) => { response.writeHead(status, { 'content-type': type }); response.end(body); };
    const extra = pages[request.url.split('?')[0]];
    if (extra !== undefined) return send(200, 'text/html', extra);
    if (request.url === '/favicon.ico') return send(204, 'image/x-icon', ''); // the browser asks by itself
    const file = safePath(REPO, request.url);
    try { return send(200, TYPES[extname(file)] ?? 'application/octet-stream', readFileSync(file)); } catch {
      return send(404, 'text/plain', 'not found');
    }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/** An empty page with the game's import map, a full-size canvas and a UI root. */
export const blankPage = (script = '') => `<!doctype html><html><head><meta charset="utf-8"><title>snap</title>
<style>html,body{margin:0;overflow:hidden;background:#11151c;font-family:system-ui,sans-serif}canvas{display:block;width:100vw;height:100vh}</style>
<script type="importmap">{ "imports": { "three": "/vendor/three/three.module.min.js" } }</script></head>
<body><canvas id="game-canvas"></canvas><div id="ui-root"></div><script type="module">${script}</script></body></html>`;

/** Loads Playwright from the first place that has it. Throws an error that says what was tried. */
export function loadPlaywright(env = process.env, require = createRequire(import.meta.url)) {
  const places = [env.PLAYWRIGHT_MODULE_PATH, CREW_PLAYWRIGHT, 'playwright'].filter(Boolean);
  const tried = [];
  for (const place of places) {
    try {
      const module = require(place);
      const chromium = module.chromium ?? module.default?.chromium;
      if (chromium) return { chromium, place };
      tried.push(`${place}: loaded, but it has no chromium`);
    } catch (error) {
      tried.push(`${place}: ${String(error.message).split('\n')[0]}`);
    }
  }
  throw new Error(`Playwright could not be loaded. Set PLAYWRIGHT_MODULE_PATH to its index.js. Tried:\n  ${tried.join('\n  ')}`);
}

/** Opens Chromium with a new profile under `work`. The full build is the second try if the headless shell is missing. */
async function launch(chromium, work) {
  const profile = mkdtempSync(join(work, 'snap-'));
  const env = { ...process.env, TMPDIR: profile, HOME: profile, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: profile };
  const failures = [];
  for (const channel of [{}, { channel: 'chromium' }]) {
    try {
      return await chromium.launchPersistentContext(join(profile, 'user-data'), {
        headless: true, viewport: { ...VIEWPORT }, deviceScaleFactor: 1, serviceWorkers: 'block', args: [...BROWSER_ARGS], env, ...channel,
      });
    } catch (error) { failures.push(String(error.message).split('\n').slice(0, 4).join(' ')); }
  }
  const tooLong = profile.length + SOCKET_TAIL.length > MAX_SOCKET_PATH
    ? ` The profile path has ${profile.length} characters; use a TMPDIR below ${MAX_SOCKET_PATH - SOCKET_TAIL.length - 12}.` : '';
  throw new Error(`Chromium did not start: ${failures.join(' | ')}${tooLong}`);
}

/**
 * Runs one inspection and writes its report.
 * @param {{name: string, about: string, pages?: object, collect: (kit: object) => Promise<void>}} tool
 *   collect fills kit.report.scenes through kit.scene()
 * @returns {Promise<number>} the exit code
 */
export async function runSnap({ name, about, pages, collect }, argv = process.argv.slice(2)) {
  const options = parseSnapArgs(argv);
  if (options.help) { console.log(helpText(name, about)); return 0; }
  const dirs = resolveDirs({ out: options.out, env: process.env, name });
  mkdirSync(dirs.out, { recursive: true });
  mkdirSync(dirs.work, { recursive: true });
  process.env.TMPDIR = dirs.work; // Playwright puts its own files into os.tmpdir()
  const { chromium, place } = loadPlaywright();

  const started = performance.now();
  const report = {
    tool: name, ok: false, error: null, seconds: 0, playwright: place, viewport: null, graphics: null,
    scenes: [], notReached: [], audio: null, consoleErrors: [], pageErrors: [], blockedRequests: [], screenshots: [],
  };
  let context = null;
  let server = null;
  let timer = null;
  const work = async () => {
    server = await startServer(pages);
    const { origin } = server;
    const isLocal = (url) => { try { return new URL(url).origin === origin; } catch { return false; } };
    context = await launch(chromium, dirs.work);
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (isLocal(url)) return route.continue();
      report.blockedRequests.push(url);
      return route.abort();
    });
    const page = context.pages()[0] ?? await context.newPage();
    let current = 'start';
    page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push({ scene: current, text: m.text() }); });
    page.on('pageerror', (e) => report.pageErrors.push({ scene: current, text: String(e.stack ?? e) }));
    await collect({
      page,
      report,
      /** Opens an address of the local server. Anything else is refused. `untouched` runs nothing in the page. */
      async open(path, { untouched = false } = {}) {
        const url = new URL(path, origin).href;
        if (!isLocal(url)) throw new Error(`refusing to open ${url}`);
        await page.goto(url);
        if (!isLocal(page.url())) throw new Error(`the page moved to ${page.url()}`);
        if (untouched) return;
        report.viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio }));
      },
      /** Runs one scene. A scene that cannot be reached is recorded and the run goes on. */
      async scene(id, measureScene) {
        current = id;
        try { report.scenes.push({ id, ...await measureScene() }); return true; } catch (error) {
          report.notReached.push({ id, reason: String(error.message).split('\n')[0] });
          return false;
        }
      },
      async screenshot(id) {
        if (report.screenshots.length >= MAX_SCREENSHOTS) throw new Error(`more than ${MAX_SCREENSHOTS} screenshots`);
        const path = join(dirs.out, `${name}-${id}.png`);
        report.screenshots.push(path);
        await page.screenshot({ path });
      },
    });
    if (report.scenes.length === 0) throw new Error('no scene could be measured');
  };
  try {
    await Promise.race([work(), new Promise((_, fail) => {
      timer = setTimeout(() => fail(new Error(`no result after ${options.timeout} s`)), options.timeout * 1000);
    })]);
    report.ok = true;
  } catch (error) { report.error = String(error.message); }
  clearTimeout(timer);
  report.seconds = Math.round((performance.now() - started) / 100) / 10;
  const json = JSON.stringify(report, (_, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 2);
  writeFileSync(join(dirs.out, `${name}.json`), `${json}\n`);
  console.log(`${formatSummary(report)}\n\n${json}`);
  await Promise.race([context?.close().catch(() => {}), new Promise((done) => { setTimeout(done, 5000); })]);
  server?.close();
  return report.ok ? 0 : 2;
}

const num = (v, digits = 2) => (typeof v === 'number' ? String(Number(v.toFixed(digits))) : 'unknown');

/** One line per scene, numbers only, then the worst findings. This is what a reader sees first. */
export function formatSummary(r) {
  const lines = [
    `${r.ok ? 'COLLECTED' : 'TOOL FAILURE'}: ${r.tool}, ${r.scenes.length} scenes, ${r.notReached.length} not reached, `
      + `console errors ${r.consoleErrors.length}, page errors ${r.pageErrors.length}, blocked requests ${r.blockedRequests.length}, ${r.seconds} s`,
  ];
  if (r.error) lines.push(`error: ${r.error}`);
  for (const s of r.scenes) {
    const parts = [];
    if (s.drawCalls !== undefined) parts.push(`draw calls ${num(s.drawCalls)}`);
    if (s.triangles !== undefined) parts.push(`triangles ${num(s.triangles)}`);
    if (s.ui) {
      parts.push(`outside ${s.ui.outside.length}`, `clipped ${s.ui.clipped.length}`, `overflowing ${s.ui.overflowing.length}`,
        `overlaps ${s.ui.overlaps.length}`, `smallest text ${num(s.ui.smallestText?.fontPx)} px`,
        `lowest contrast ${num(s.ui.lowestContrast?.contrast)}`, `low contrast ${s.ui.lowContrast.length}`);
    }
    if (s.characters) parts.push(`contrast to floor ${s.characters.map((c) => `${c.charId} ${num(c.contrast)}`).join(', ')}`);
    if (s.seats) parts.push(`ring on belt against ring on floor ${s.seats.map((c) => `${num(100 * c.share, 0)}%`).join(', ')}`);
    if (parts.length > 0) lines.push(`${s.id}: ${parts.join(', ')}`);
    if (!s.ui) continue;
    const list = (label, items, text) => { for (const item of items.slice(0, 5)) lines.push(`  ${label}: ${text(item)}`); };
    list('outside', s.ui.outside, (f) => `${f.name} by ${num(f.px, 0)} px`);
    list('clipped', s.ui.clipped, (f) => `${f.name} by ${num(f.px, 0)} px`);
    list('overflowing', s.ui.overflowing, (f) => `${f.name} leaves ${f.panel} by ${num(f.px, 0)} px`);
    list('overlap', s.ui.overlaps, (f) => `${f.a} and ${f.b}, ${num(f.w, 0)} x ${num(f.h, 0)} px`);
    list('low contrast', s.ui.lowContrast, (f) => `${f.name} ${num(f.contrast)}, needs ${f.needs}`);
  }
  if (r.audio) lines.push(`audio with autoplay blocked: ${r.audio.blocked.state}, errors ${r.audio.blocked.errors.length}; after a click: ${r.audio.clicked?.state ?? 'not measured'}`);
  for (const s of r.notReached) lines.push(`not reached: ${s.id}: ${s.reason}`);
  for (const e of [...r.consoleErrors, ...r.pageErrors].slice(0, 5)) lines.push(`error in ${e.scene}: ${e.text.split('\n')[0]}`);
  return lines.join('\n');
}

/** Runs `tool` only when its file was started directly, never on import. */
export function runIfMain(moduleUrl, tool) {
  if (!process.argv[1] || moduleUrl !== pathToFileURL(realpathSync(process.argv[1])).href) return;
  runSnap(tool).then((code) => process.exit(code), (error) => {
    console.error(`${tool.name}: ${error.message}`);
    process.exit(2);
  });
}
