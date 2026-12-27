// Browser side of snap-arena.mjs and snap-ui.mjs: the measuring maths, the DOM collector and the 3D stage.
// The page loads this file from the local server. The maths has no imports, so Node tests can use it too.
// Rectangles are { x, y, w, h } in CSS pixels. Colours are [r, g, b] with 0 to 255.

const TOLERANCE = 1; // pixels. Rounding and borders stay below this
const BACKDROP_SHARE = 0.9; // a box covering this much of the page is a backdrop, not a neighbour

/** WCAG 2 relative luminance, 0 to 1. */
export function relativeLuminance([r, g, b]) {
  const [R, G, B] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** WCAG 2 contrast ratio, 1 to 21. */
export const contrastRatio = (a, b) => ratio(relativeLuminance(a), relativeLuminance(b));

/** WCAG large text: at least 24 px, or at least 18.66 px and bold. */
export const isLargeText = (fontPx, weight) => fontPx >= 24 || (fontPx >= 18.66 && weight >= 700);

/** 3:1 for large text, 4.5:1 for the rest. */
export const requiredContrast = (fontPx, weight) => (isLargeText(fontPx, weight) ? 3 : 4.5);

/** Reads the computed style forms "rgb(r, g, b)" and "rgba(r, g, b, a)". Anything else gives null. */
export function parseColor(text) {
  if (!/^rgba?\(/.test(text)) return null;
  const n = text.match(/[\d.]+/g).map(Number);
  return { rgb: n.slice(0, 3), alpha: n[3] ?? 1 };
}

/** Draws a colour with this alpha over a background. */
export const blend = (rgb, alpha, under) => rgb.map((v, i) => v * alpha + under[i] * (1 - alpha));

/** The shared part of two rectangles, or null if they only touch or miss. */
export function intersection(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** How far `rect` sticks out of `frame` on its worst side, in pixels. 0 when it fits. */
export function overshoot(rect, frame) {
  return Math.max(0, frame.x - rect.x, frame.y - rect.y,
    rect.x + rect.w - frame.x - frame.w, rect.y + rect.h - frame.y - frame.h);
}

/**
 * @typedef {object} UiBox  one visible element, in document order
 * @property {number} parent     index of the parent box, or -1
 * @property {number} holder     index of the box it is placed in: the parent, or the containing block if it is absolute
 * @property {string} name
 * @property {object} rect       the element
 * @property {boolean} paints    has its own background or border
 * @property {string} text       its own text, without its children's
 * @property {object|null} textRect  the glyphs of that text
 * @property {number} hiddenPx   text pixels cut off by the element's own overflow rule
 * @property {object|null} clip  what its clipping ancestors leave visible
 * @property {boolean} scrolls   one of those ancestors can be scrolled
 * @property {number} fontPx
 * @property {number} weight
 */

const shapeOf = (box) => box.textRect ?? box.rect;

/** The part of a rectangle of this box that is really drawn, or null. */
const drawn = (box, area) => (box.clip && area ? intersection(area, box.clip) : area);

/** The glyphs that are really drawn, without what the element cuts off itself. */
const drawnText = (box) => drawn(box, box.hiddenPx > 0 ? intersection(box.textRect, box.rect) : box.textRect);

function hasAncestor(boxes, index, ancestor) {
  for (let i = index; i !== -1; i = boxes[i].parent) if (i === ancestor) return true;
  return false;
}

/** The box itself or the nearest box holding it that paints something, or null. */
function painterOf(boxes, index) {
  for (let i = index; i !== -1; i = boxes[i].holder) if (boxes[i].paints) return boxes[i];
  return null;
}

/** Pairs of boxes that cover each other although neither contains the other. Only the outermost pair is reported. */
export function findOverlaps(boxes, viewport) {
  const shown = [];
  boxes.forEach((box, index) => {
    if (!box.paints && !box.textRect) return;
    const visible = box.paints ? drawn(box, box.rect) : drawnText(box);
    if (visible && visible.w * visible.h < BACKDROP_SHARE * viewport.w * viewport.h) shown.push({ index, visible });
  });
  const found = [];
  shown.forEach((a, i) => {
    for (const b of shown.slice(i + 1)) {
      const shared = intersection(a.visible, b.visible);
      if (!shared || shared.w <= TOLERANCE || shared.h <= TOLERANCE) continue;
      if (hasAncestor(boxes, b.index, a.index)) continue;
      if (found.some((f) => hasAncestor(boxes, a.index, f.a) && hasAncestor(boxes, b.index, f.b))) continue;
      found.push({ a: a.index, b: b.index, w: shared.w, h: shared.h });
    }
  });
  return found.map((f) => ({ a: boxes[f.a].name, b: boxes[f.b].name, w: f.w, h: f.h }));
}

/**
 * Boxes that leave the page, and text that is cut off or runs out of its panel. Content waiting inside a
 * scroll container is counted apart, because the player can reach it.
 */
export function findMisfits(boxes, viewport) {
  const page = { x: 0, y: 0, ...viewport };
  const outside = [];
  const clipped = [];
  const overflowing = [];
  let scrolledAway = 0;
  boxes.forEach((box, index) => {
    if (!box.paints && !box.textRect) return;
    const shape = shapeOf(box);
    const cut = box.clip ? overshoot(shape, box.clip) : 0;
    if (cut > TOLERANCE && box.scrolls) { scrolledAway += 1; return; }
    const out = overshoot(box.paints ? box.rect : shape, page);
    if (out > TOLERANCE) outside.push({ name: box.name, px: out });
    if (!box.textRect) return;
    const hidden = Math.max(cut, box.hiddenPx);
    if (cut > TOLERANCE || box.hiddenPx > 0) { clipped.push({ name: box.name, px: hidden }); return; }
    const panel = painterOf(boxes, index);
    const over = panel ? overshoot(shape, panel.rect) : 0;
    if (over > TOLERANCE) overflowing.push({ name: box.name, panel: panel.name, px: over });
  });
  return { outside, clipped, overflowing, scrolledAway };
}

/** Every number for one screen. `contrasts[i]` belongs to `boxes[i]`; null means not measured. */
export function summarizeUi(boxes, contrasts, viewport) {
  const texts = boxes.flatMap((box, i) => (box.textRect
    ? [{ name: box.name, fontPx: box.fontPx, contrast: contrasts[i] ?? null, needs: requiredContrast(box.fontPx, box.weight) }]
    : []));
  const measured = texts.filter((t) => t.contrast !== null);
  const smallest = (list, key) => list.reduce((min, t) => (min === null || t[key] < min[key] ? t : min), null);
  return {
    boxes: boxes.length,
    texts: texts.length,
    ...findMisfits(boxes, viewport),
    overlaps: findOverlaps(boxes, viewport),
    smallestText: smallest(texts, 'fontPx'),
    lowestContrast: smallest(measured, 'contrast'),
    lowContrast: measured.filter((t) => t.contrast < t.needs),
    contrastNotMeasured: texts.length - measured.length,
  };
}

/**
 * Compares two RGBA images that differ only in one object. The changed pixels are that object.
 * @returns {{pixels: number, height: number, contrast: number|null, share3to1: number|null}} contrast of the object's
 *   mean luminance against what is behind it, and the share of its pixels that reach 3:1 against that background
 */
export function compareImages(shown, hidden, width) {
  const inside = [];
  let behind = 0;
  let top = Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < shown.length; i += 4) {
    if (Math.abs(shown[i] - hidden[i]) + Math.abs(shown[i + 1] - hidden[i + 1]) + Math.abs(shown[i + 2] - hidden[i + 2]) < 12) continue;
    inside.push(relativeLuminance([shown[i], shown[i + 1], shown[i + 2]]));
    behind += relativeLuminance([hidden[i], hidden[i + 1], hidden[i + 2]]);
    const row = Math.floor(i / 4 / width);
    top = Math.min(top, row);
    bottom = Math.max(bottom, row);
  }
  const pixels = inside.length;
  if (pixels === 0) return { pixels: 0, height: 0, contrast: null, share3to1: null };
  behind /= pixels;
  return {
    pixels,
    height: bottom - top + 1,
    contrast: ratio(inside.reduce((sum, l) => sum + l, 0) / pixels, behind),
    share3to1: inside.filter((l) => ratio(l, behind) >= 3).length / pixels,
  };
}

// ---- From here on: browser only -------------------------------------------------------------------------------

const plain = (r) => ({ x: r.x, y: r.y, w: r.width, h: r.height });

/** The glyph area of an element's own text. Line boxes are cut to the font size, so tight line heights do not count. */
function ownTextRect(node, fontPx) {
  let rect = null;
  for (const child of node.childNodes) {
    if (child.nodeType !== Node.TEXT_NODE || child.data.trim() === '') continue;
    const range = document.createRange();
    range.selectNodeContents(child);
    for (const line of range.getClientRects()) {
      const h = Math.min(line.height, fontPx);
      const y = line.y + (line.height - h) / 2;
      if (rect === null) { rect = { x: line.x, y, w: line.width, h }; continue; }
      const x = Math.min(rect.x, line.x);
      const top = Math.min(rect.y, y);
      rect = { x, y: top, w: Math.max(rect.x + rect.w, line.right) - x, h: Math.max(rect.y + rect.h, y + h) - top };
    }
  }
  return rect;
}

/** Reads every visible element of the game's UI. #debug-overlay is left out, because players never see it. */
export function collectBoxes() {
  const boxes = [];
  const indexOf = new Map([[null, -1]]);
  const visit = (node, parent, clip, scrolls, opacity) => {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return;
    if (node.tagName === 'STYLE' || node.tagName === 'CANVAS') return;
    const rect = plain(node.getBoundingClientRect());
    const fontPx = parseFloat(style.fontSize);
    const text = [...node.childNodes].filter((c) => c.nodeType === Node.TEXT_NODE).map((c) => c.data).join(' ').trim();
    const textRect = text === '' ? null : ownTextRect(node, fontPx);
    const background = parseColor(style.backgroundColor);
    const border = parseFloat(style.borderTopWidth) > 0 && (parseColor(style.borderTopColor)?.alpha ?? 1) > 0;
    const cutsX = style.overflowX !== 'visible';
    const cutsY = style.overflowY !== 'visible';
    const id = node.id ? `#${node.id}` : `.${[...node.classList].join('.') || node.tagName.toLowerCase()}`;
    boxes.push({
      parent, holder: style.position === 'absolute' ? indexOf.get(node.offsetParent) ?? -1 : parent, rect, text, clip, scrolls, fontPx, textRect,
      name: text === '' ? id : `${id} "${text.slice(0, 60)}"`,
      paints: rect.w > 0 && rect.h > 0 && (border || (background?.alpha ?? 1) > 0 || style.backgroundImage !== 'none'),
      hiddenPx: textRect !== null && cutsX ? Math.max(0, node.scrollWidth - node.clientWidth) : 0,
      weight: Number(style.fontWeight),
      color: style.color,
      opacity: opacity * Number(style.opacity),
    });
    const self = boxes.length - 1;
    indexOf.set(node, self);
    let inner = clip;
    if (cutsX || cutsY) {
      const own = {
        x: cutsX ? rect.x : -1e6, y: cutsY ? rect.y : -1e6, w: cutsX ? rect.w : 2e6, h: cutsY ? rect.h : 2e6,
      };
      inner = (clip ? intersection(clip, own) : own) ?? { x: rect.x, y: rect.y, w: 0, h: 0 };
    }
    const canScroll = (rule, full, seen) => (rule === 'auto' || rule === 'scroll') && full > seen;
    const inScroller = scrolls || canScroll(style.overflowY, node.scrollHeight, node.clientHeight)
      || canScroll(style.overflowX, node.scrollWidth, node.clientWidth);
    for (const child of node.children) visit(child, self, inner, inScroller, opacity * Number(style.opacity));
  };
  for (const id of ['ui-root', 'controls-hint', 'error-box']) {
    const node = document.getElementById(id);
    if (node) visit(node, -1, null, false, 1);
  }
  return boxes;
}

/** Hides or shows all glyphs and the debug overlay, so that a screenshot holds only what is behind the text. */
export function setTextHidden(hidden) {
  const id = 'snap-hide-text';
  const style = document.getElementById(id) ?? document.head.appendChild(Object.assign(document.createElement('style'), { id }));
  style.textContent = hidden
    ? '* { -webkit-text-fill-color: transparent !important; text-shadow: none !important; transition: none !important; } #debug-overlay { visibility: hidden; }' : '';
}

/**
 * Contrast of every text against the real pixels behind it. The result is the contrast that 90% of those pixels
 * reach, so a border crossing the text does not decide it.
 * @param {string} pngBase64  a screenshot taken with the text hidden
 */
export async function measureContrasts(pngBase64, boxes) {
  const bytes = Uint8Array.from(atob(pngBase64), (c) => c.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const context = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
    .getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const page = { x: 0, y: 0, w: image.width, h: image.height };
  return boxes.map((box) => {
    const color = parseColor(box.color);
    const text = box.textRect && drawnText(box);
    const visible = text && intersection(text, page);
    if (!visible || !color) return null;
    const { data } = context.getImageData(Math.floor(visible.x), Math.floor(visible.y), Math.ceil(visible.w), Math.ceil(visible.h));
    const values = [];
    for (let i = 0; i < data.length; i += 4) {
      const under = [data[i], data[i + 1], data[i + 2]];
      values.push(contrastRatio(blend(color.rgb, color.alpha * box.opacity, under), under));
    }
    return values.sort((a, b) => a - b)[Math.floor(values.length / 10)];
  });
}

const CAMERA_SLOPE = 1.19; // tan(50 degrees), the fixed camera pitch
const SPOT_SPACING = 1.8;

/** Puts the real renderer on #game-canvas and returns the arena measurements. Used by snap-arena.mjs. */
export async function openStage() {
  const load = (path) => import(new URL(`../src/${path}`, import.meta.url).href);
  const [render, sim, modes, ai, arenas, types, constants, themes] = await Promise.all([
    load('render/index.js'), load('sim/index.js'), load('modes/index.js'), load('ai/index.js'),
    load('arenas/index.js'), load('contracts/types.js'), load('contracts/constants.js'), load('art/themes.js'),
  ]);
  const { CharId } = constants.ENUMS;
  const canvas = document.getElementById('game-canvas');
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const renderer = render.createRenderer({ canvas });
  renderer.resize(width, height, 1);

  const stats = () => ({ ...renderer.getStats(), triangles: renderer.gl.info.render.triangles });

  /** Lets the camera settle on a still state. Most frames are tiny, because software rendering is slow. */
  function settle(state, scale = 1) {
    const draw = (n) => { for (let i = 0; i < n; i++) renderer.render({ prev: state, curr: state, alpha: 0, events: [], dtMs: 50 }); };
    renderer.resize(64, 36, 1);
    draw(60);
    renderer.resize(width * scale, height * scale, 1);
    draw(4);
  }

  function pixels() {
    const gl = renderer.gl.getContext();
    renderer.gl.render(renderer.scene, renderer.camera);
    const data = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return data;
  }

  /** Compares the picture with and without some objects. The shadow map stays as it is. */
  function measure(objects) {
    renderer.gl.shadowMap.autoUpdate = false;
    const shown = pixels();
    const was = objects.map((o) => o.visible);
    objects.forEach((o) => { o.visible = false; });
    const hidden = pixels();
    objects.forEach((o, i) => { o.visible = was[i]; });
    renderer.gl.shadowMap.autoUpdate = true;
    return compareImages(shown, hidden, width);
  }

  const boxNear = (b, x, z, reach) => x > b.min.x - reach && x < b.max.x + reach && z > b.min.z - reach && z < b.max.z + reach;

  /** Tells whether something stands on a ground-floor point or hides it from the camera. */
  function coverTest(arena, reach) {
    const things = [
      ...arena.solids.filter((s) => s.max.y > 0.1), ...arena.ramps,
      ...[...arena.crates, ...arena.props].map(({ pos: p }) => (
        { min: { x: p.x - 0.6, y: p.y, z: p.z - 0.6 }, max: { x: p.x + 0.6, y: p.y + 1.2, z: p.z + 0.6 } })),
    ];
    // The line of sight leaves the point towards +z and climbs with the camera's slope.
    return ({ x, z }) => things.some((t) => {
      const from = Math.max(0, t.min.z - reach - z) * CAMERA_SLOPE;
      const to = (t.max.z + reach - z) * CAMERA_SLOPE;
      return x > t.min.x - reach && x < t.max.x + reach && to > 0 && from < t.max.y && to > t.min.y;
    });
  }

  /** Free, visible points on the plain ground floor, on a 1 m grid. */
  function clearSpots(arena) {
    const covered = coverTest(arena, 0.8);
    const spots = [];
    for (let x = arena.boundsMin.x + 1; x < arena.boundsMax.x; x++) {
      for (let z = arena.boundsMin.z + 1; z < arena.boundsMax.z; z++) {
        const onFloor = arena.solids.some((s) => s.kind === 'floor' && s.max.y === 0
          && x > s.min.x + 0.8 && x < s.max.x - 0.8 && z > s.min.z + 0.8 && z < s.max.z - 0.8);
        if (onFloor && !covered({ x, z }) && !arena.hazards.some((h) => boxNear(h, x, z, 0.8))) spots.push({ x, y: 0, z });
      }
    }
    return spots;
  }

  /** Visible points on the belts, at least 1 m apart. */
  function beltSpots(arena) {
    const covered = coverTest(arena, 0.45);
    const spots = [];
    for (const { min, max } of arena.hazards.filter((h) => h.kind === 'conveyor')) {
      for (let x = min.x + 0.5; x <= max.x - 0.5; x += 0.25) {
        for (let z = min.z + 0.5; z <= max.z - 0.5; z += 0.25) {
          if (!covered({ x, z }) && spots.every((s) => distance(s, { x, z }) >= 1)) spots.push({ x, y: min.y, z });
        }
      }
    }
    return spots;
  }
  const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

  /** The tightest group of `count` clear spots. */
  function groupOf(arena, count) {
    const spots = clearSpots(arena);
    let best = null;
    for (const anchor of spots) {
      const group = [];
      for (const spot of [...spots].sort((a, b) => distance(a, anchor) - distance(b, anchor))) {
        if (group.every((g) => distance(g, spot) >= SPOT_SPACING)) group.push(spot);
        if (group.length === count) break;
      }
      const reach = distance(group.at(-1), anchor);
      if (group.length === count && (best === null || reach < best.reach)) best = { group, reach };
    }
    if (best === null) throw new Error(`${arena.id} has no ${count} clear floor spots`);
    return best.group;
  }

  /** A still state with one player per position. */
  function pose(arena, positions, charOf, palette) {
    const slots = types.createSlots(positions.map(() => 'human'));
    const state = types.createInitialState({ seed: 1, arena, slots, rules: types.createMatchRules({ chaos: 0 }), boss: null });
    state.tick = 90;
    positions.forEach((pos, i) => Object.assign(state.players[i], {
      charId: charOf(i), palette, pos: { ...pos }, facing: { x: 0, z: 1 }, grounded: true,
    }));
    renderer.loadArena(arena);
    settle(state);
  }
  const actorPart = (id, wanted) => renderer.scene.getObjectByName(`actor:${id}`).children
    .filter((c) => (c.name === `seatRingGroup:${id}`) === wanted);

  return {
    /** What the page can use: finished arenas, the darkest one by floor colour, and the graphics driver. */
    info() {
      const ids = arenas.listArenas();
      const floor = (id) => ['floorA', 'floorB'].reduce((sum, key) => {
        const hex = themes.getTheme(id)[key];
        return sum + relativeLuminance([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))) / 2;
      }, 0);
      const gl = renderer.gl.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        arenas: ids,
        darkest: [...ids].sort((a, b) => floor(a) - floor(b))[0],
        belts: ids.filter((id) => arenas.getArena(id).hazards.some((h) => h.kind === 'conveyor')),
        graphics: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
      };
    },

    /** Four Hard bots with a fixed seed: 30 frames, one every 10 ticks, starting 600 ticks into the round. */
    play(id) {
      const match = modes.createMatch({
        mode: 'battle', teamMode: 'ffa', arenaId: id, seed: 1, slots: types.createSlots(['bot', 'bot', 'bot', 'bot'], 'hard'),
        roundsToWin: 3, campaignId: null, stage: 0, rules: types.createMatchRules({ chaos: 0 }),
      }, { createSim: sim.createSim, createBot: ai.createBot, getArena: arenas.getArena });
      const step = () => match.update(Array.from({ length: constants.MAX_SLOTS }, () => types.createInputFrame()));
      while (match.getView().phase !== 'playing') step();
      renderer.loadArena(match.getArena());
      for (let i = 0; i < 600; i++) step();
      settle(structuredClone(match.getState()), 0.25); // the picture size changes neither draw calls nor triangles
      const worst = { drawCalls: 0, triangles: 0 };
      let bombs = 0;
      let prev = structuredClone(match.getState());
      for (let frame = 0; frame < 30; frame++) {
        const events = [];
        for (let i = 0; i < 10; i++) events.push(...step());
        const curr = structuredClone(match.getState());
        renderer.render({ prev, curr, alpha: 1, events, dtMs: 1000 / 6 });
        const now = stats();
        worst.drawCalls = Math.max(worst.drawCalls, now.drawCalls);
        worst.triangles = Math.max(worst.triangles, now.triangles);
        bombs = Math.max(bombs, curr.bombs.length);
        prev = curr;
      }
      match.dispose();
      const { geometries, textures } = stats();
      return { ...worst, geometries, textures, mostBombs: bombs };
    },

    /** All six characters side by side: how well does each stand out from the floor behind it? */
    characters(id, palette) {
      const arena = arenas.getArena(id);
      pose(arena, groupOf(arena, CharId.length), (i) => CharId[i], palette);
      const characters = CharId.map((charId, i) => ({ charId, ...measure(actorPart(i, false)) }));
      renderer.gl.render(renderer.scene, renderer.camera);
      return { palette, characters, ...stats() };
    },

    /** Players on visible belt spots and one on plain floor. A ring under a belt changes far fewer pixels. */
    belts(id) {
      const arena = arenas.getArena(id);
      const seats = beltSpots(arena).slice(0, constants.MAX_SLOTS - 1);
      if (seats.length === 0) throw new Error(`no belt spot on ${id} can be seen`);
      const plainSpot = clearSpots(arena).sort((a, b) => distance(a, seats[0]) - distance(b, seats[0]))[0];
      if (!plainSpot) throw new Error(`${id} has no clear floor spot to compare with`);
      pose(arena, [...seats, plainSpot], (i) => CharId[i % CharId.length], 0);
      const bodies = [...seats, plainSpot].flatMap((_, i) => actorPart(i, false));
      bodies.forEach((b) => { b.visible = false; });
      const rings = [...seats, plainSpot].map((_, i) => measure(actorPart(i, true)).pixels);
      bodies.forEach((b) => { b.visible = true; });
      renderer.gl.render(renderer.scene, renderer.camera);
      const floorPixels = rings.pop();
      return { floorPixels, seats: rings.map((n, i) => ({ seat: i + 1, pixels: n, share: n / Math.max(1, floorPixels) })), ...stats() };
    },
  };
}
