import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const INDEX = path.join(ROOT, 'index.html');
const SRC = path.join(ROOT, 'src');
const PACKAGE = path.join(ROOT, 'package.json');

/** Lists every file under `dir`; returns [] when the directory is missing. */
function listFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out.sort();
}

test('index.html puts the import map before the first module script', () => {
  const html = readFileSync(INDEX, 'utf8');
  const importMapMatch = /<script\b[^>]*\btype\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  assert.ok(importMapMatch, 'index.html must contain an import map');
  const moduleMatch = /<script\b[^>]*\btype\s*=\s*["']module["'][^>]*>/i.exec(html);
  assert.ok(moduleMatch, 'index.html must contain a module script');
  assert.ok(importMapMatch.index < moduleMatch.index, 'import map must precede the module script');

  const map = JSON.parse(importMapMatch[1]);
  assert.equal(map.imports.three, './vendor/three/three.module.min.js');

  // The module entry point is main.js and it exists.
  assert.match(moduleMatch[0], /\bsrc\s*=\s*["']\.\/src\/main\.js["']/);
  assert.ok(existsSync(path.join(ROOT, 'src', 'main.js')));

  // The graybox page has a full-window canvas, a controls hint and a visible error box.
  assert.match(html, /<canvas\b[^>]*\bid\s*=\s*["']game-canvas["']/);
  assert.match(html, /id\s*=\s*["']controls-hint["']/);
  assert.match(html, /id\s*=\s*["']error-box["']/);
  assert.match(html, /hidden\s*=\s*false|\.hidden\s*=\s*false/);
});

test('index.html and src contain no remote URLs', () => {
  const files = [INDEX, ...listFiles(SRC)];
  const offenders = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    if (/https?:\/\//i.test(text)) offenders.push(path.relative(ROOT, file));
  }
  assert.deepEqual(offenders, []);
});

test('package.json is the minimal private ES module package with no dependencies', () => {
  const pkg = JSON.parse(readFileSync(PACKAGE, 'utf8'));
  assert.equal(pkg.name, 'fuse-riot');
  assert.equal(pkg.private, true);
  assert.equal(pkg.type, 'module');
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const value = pkg[field];
    assert.ok(value === undefined || Object.keys(value).length === 0, `${field} must be empty`);
  }
});

test("import('three') resolves through the vendored loader with REVISION 170", async () => {
  const THREE = await import('three');
  assert.equal(THREE.REVISION, '170');
});
