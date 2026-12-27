// Battle camera: fixed 50 degree pitch, no rotation, eased pan and zoom. Presentation only.
//
// Every frame has two steps:
//   1. Comfort. Solve the closest view that shows every subject with room to spare, then ease towards it
//      through a dead band. It pulls back fast and pushes in slowly, so a fight does not pump the zoom.
//   2. Guarantee. If easing lags so far that a living human would leave the screen, move just enough.
//
// The solver works in camera axes: x is right, `up` is screen-up and `depth` runs away from the viewer.
// The four frustum sides and the pitch never change, so the best view has a closed form. A zoom level is the
// distance to the point where the view axis meets the plane y = groundY.
//
// Needs no renderer, DOM or clock: `apply` takes any object shaped like THREE.PerspectiveCamera.
import { BOSS, PLAYER } from '../contracts/constants.js';

/** Interpolation rule for the whole renderer: anything that moves further than this in one tick snaps. */
export const SNAP_DISTANCE = 2;

export const CAMERA = Object.freeze({
  pitchDeg: 50,
  fovDeg: 35, // vertical
  near: 1,
  far: 600,
  minHalfHeight: 6.5, // metres either side of the focus at the closest zoom...
  minHalfWidth: 6, // ...and across, which decides it on tall screens
  includeRange: 8, // rivals and airborne bombs this close to a living human are framed
  fadeRange: 2, // beyond that their pull fades to nothing, so crossing the line never jolts the view
  zoomDeadBand: 0.18, // push in only once the view is this much wider than it needs to be...
  zoomInDelayMs: 1500, // ...and has been for this long without a break
  zoomOutRate: 5, // spring rates, per second
  zoomInRate: 1,
  panRate: 6,
  panBand: 0.35, // share of the spare room the subjects may drift through before the view follows
  panBandMax: 1.5, // metres
  maxShake: 0.2, // metres. The hard margins leave room for this much
  maxStepMs: 100,
});

// Share of the half-screen that may be used on each side.
const SOFT = Object.freeze({ x: 0.92, top: 0.84, bottom: 0.9 }); // the HUD sits at the top
const HARD = Object.freeze({ x: 0.98, top: 0.98, bottom: 0.98 });

// Radii in metres of the ball kept in view around the middle of each subject.
const BODY_MIDDLE = PLAYER.height / 2;
const HUMAN_ROOM = 1.8;
const HUMAN_HARD = 0.9; // the whole body, with a little over for shake
const RIVAL_ROOM = 1.2;
const BOMB_ROOM = 1;
const BOSS_ROOM = BOSS.height / 2 + 0.4;
const HARD_DEPTH = 4; // no human is ever closer to the lens than this

const PITCH = CAMERA.pitchDeg * Math.PI / 180;
const SIN = Math.sin(PITCH);
const COS = Math.cos(PITCH);
const COT = COS / SIN;
const TAN = Math.tan(CAMERA.fovDeg * Math.PI / 360);

const REFERENCE_CORNERS = Object.freeze([-18, 18].flatMap((x) => [-14, 14].map((z) => Object.freeze({ x, y: 0, z }))));
const NO_SHAKE = Object.freeze({ x: 0, y: 0 });

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a + (b - a) * t;
const isPoint = (p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);

/** Slopes of the frustum sides for a zone. `slant` turns a ball's radius into its reach along that axis. */
function lensFor(aspect, zone) {
  const x = TAN * aspect * zone.x;
  const top = TAN * zone.top;
  const bottom = TAN * zone.bottom;
  const slant = (slope) => Math.sqrt(1 + slope * slope);
  return { x, top, bottom, slantX: slant(x), slantTop: slant(top), slantBottom: slant(bottom) };
}

/** Closest zoom for an aspect ratio, measured to the nearest subject. */
const minDistanceFor = (aspect) => Math.max(CAMERA.minHalfHeight, CAMERA.minHalfWidth / aspect) / TAN;

/**
 * The tightest limit each side of the screen puts on the camera, over all balls added so far.
 * Holds six numbers however many subjects there are, so a frame allocates nothing.
 */
class Fit {
  constructor() { this.clear(); }

  clear() {
    this.count = 0;
    this.left = this.bottom = this.nearest = Infinity;
    this.right = this.top = -Infinity;
  }

  /** `y` is measured from groundY. */
  add(lens, x, y, z, radius) {
    const depth = -y * SIN - z * COS;
    const up = y * COS - z * SIN;
    this.count += 1;
    this.right = Math.max(this.right, x - lens.x * depth + radius * lens.slantX);
    this.left = Math.min(this.left, x + lens.x * depth - radius * lens.slantX);
    this.top = Math.max(this.top, up - lens.top * depth + radius * lens.slantTop);
    this.bottom = Math.min(this.bottom, up + lens.bottom * depth - radius * lens.slantBottom);
    this.nearest = Math.min(this.nearest, depth - radius);
  }

  /** Deepest the camera may stand: every ball between the sides, and none nearer than minDepth. */
  depthLimit(lens, minDepth) {
    return Math.min((this.left - this.right) / (2 * lens.x), this.nearest - minDepth);
  }

  /** Shortest distance at which the top and bottom sides can both hold. */
  verticalDistance(lens) {
    return (this.top * (1 + lens.bottom * COT) - this.bottom * (1 - lens.top * COT)) / (lens.top + lens.bottom);
  }

  /** Lowest and highest `up` that hold at a distance. */
  lowUp(lens, distance) { return (this.top - lens.top * distance) / (1 - lens.top * COT); }
  highUp(lens, distance) { return (this.bottom + lens.bottom * distance) / (1 + lens.bottom * COT); }

  /** Shortest distance that shows everything with the subjects centred vertically. */
  distance(lens, minDepth) {
    const a = 1 - lens.top * COT;
    const b = 1 + lens.bottom * COT;
    // The centred `up` is base + slope * distance.
    const base = (this.top / a + this.bottom / b) / 2;
    const slope = (lens.bottom / b - lens.top / a) / 2;
    const across = (COT * base - this.depthLimit(lens, minDepth)) / (1 - COT * slope);
    return Math.max(this.verticalDistance(lens), across);
  }
}

/** Best `up` and `x` for a fit at a distance, with half the spare room on each side of them. */
function centreOf(fit, lens, distance, out) {
  const low = fit.lowUp(lens, distance);
  const high = fit.highUp(lens, distance);
  out.up = (low + high) / 2;
  out.upRoom = Math.max(0, high - low) / 2;
  out.x = (fit.left + fit.right) / 2;
  out.xRoom = Math.max(0, (fit.left - fit.right) / 2 - lens.x * (out.up * COT - distance));
  return out;
}

/** Writes the world position and focus of a view into `pose`. */
function placePose(pose, x, up, distance, groundY) {
  const z = -up / SIN;
  pose.distance = distance;
  pose.focus.x = x; pose.focus.y = groundY; pose.focus.z = z;
  pose.position.x = x;
  pose.position.y = groundY + distance * SIN;
  pose.position.z = z + distance * COS;
  return pose;
}

const createPose = () => ({ position: { x: 0, y: 0, z: 0 }, focus: { x: 0, y: 0, z: 0 }, distance: 0, zoom: 0 });

/**
 * The closest comfortable view of a set of points, with no easing. Used for overviews and tests.
 * @param {{x: number, y: number, z: number}[]} points   at least one, all finite
 * @param {{aspect: number, groundY?: number, room?: number}} options   `room` is metres kept clear round each point
 * @returns {{position: object, focus: object, distance: number}}
 */
export function solveFraming(points, { aspect, groundY = 0, room = HUMAN_ROOM }) {
  if (!(aspect > 0 && Number.isFinite(aspect))) throw new RangeError(`solveFraming: bad aspect ${aspect}`);
  if (!points.length || !points.every(isPoint)) throw new RangeError('solveFraming: needs finite points');
  const lens = lensFor(aspect, SOFT);
  const fit = new Fit();
  for (const p of points) fit.add(lens, p.x, p.y - groundY, p.z, room);
  const distance = fit.distance(lens, minDistanceFor(aspect));
  const centre = centreOf(fit, lens, distance, {});
  const { position, focus } = placePose(createPose(), centre.x, centre.up, distance, groundY);
  return { position, focus, distance };
}

/** One exact step of a critically damped spring, so 30 and 144 fps follow the same path. */
function spring(axis, goal, rate, dt) {
  const offset = axis.value - goal;
  const push = (axis.speed + rate * offset) * dt;
  const decay = Math.exp(-rate * dt);
  axis.value = goal + (offset + push) * decay;
  axis.speed = (axis.speed - rate * push) * decay;
}

const isLiving = (player) => player.active && player.alive;

/** Writes the drawn position of an entity into `out`, using the renderer's snap rule. */
function lerpPosition(before, now, alpha, out) {
  const from = before ? before.pos : now.pos;
  const to = now.pos;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const t = dx * dx + dy * dy + dz * dz > SNAP_DISTANCE * SNAP_DISTANCE ? 1 : alpha;
  out.x = mix(from.x, to.x, t);
  out.y = mix(from.y, to.y, t);
  out.z = mix(from.z, to.z, t);
  return out;
}

/**
 * @typedef {object} CameraPose   live and read-only: the same object every frame
 * @property {{x: number, y: number, z: number}} position
 * @property {{x: number, y: number, z: number}} focus   where the view axis meets y = groundY
 * @property {number} distance   metres from position to focus. Set fog from this, not from constants
 * @property {number} zoom   0 at the closest view, 1 when a whole 36 x 28 m arena is framed
 *
 * @typedef {object} CameraRig
 * @property {(arena?: object|null) => void} reset   call from loadArena. The next update cuts instead of easing
 * @property {(width: number, height: number) => void} resize   CSS pixels. Sizes of 0 are ignored
 * @property {(frame: {prev: object|null, curr: object|null, alpha: number, dtMs: number}) => CameraPose} update
 *   the frame given to Renderer.render, with real `dtMs`, once per drawn frame
 * @property {(camera: object, shake?: {x: number, y: number}) => void} apply   writes a THREE.PerspectiveCamera.
 *   `shake` is metres right and up on screen, held to CAMERA.maxShake. It never feeds back into the easing
 * @property {(pos: {x: number, y: number, z: number}) => number} pixelsPerMetreAt   CSS pixels per metre
 * @property {() => CameraPose} getPose
 */

/** @returns {CameraRig} */
export function createCameraRig() {
  const pose = createPose();
  const x = { value: 0, speed: 0 };
  const up = { value: 0, speed: 0 };
  const distance = { value: 0, speed: 0 };
  const goal = { x: 0, up: 0, distance: 0 };
  const soft = new Fit();
  const hard = new Fit();
  const centre = { x: 0, up: 0, xRoom: 0, upRoom: 0 };
  const humans = Array.from({ length: 8 }, () => ({ x: 0, y: 0, z: 0 }));
  const at = { x: 0, y: 0, z: 0 };

  let aspect = 16 / 9;
  let viewHeight = 720;
  let softLens;
  let hardLens;
  let minDistance;
  let fullDistance; // frames a 36 x 28 m arena
  let homePoints = REFERENCE_CORNERS;
  let groundY = 0;
  let cut = true; // the next update with a subject jumps straight to its view
  let lastTick = -1;
  let spareMs = 0; // how long the view has been wider than needed
  let sparePeak = 0; // widest view needed in that time

  function setLens() {
    softLens = lensFor(aspect, SOFT);
    hardLens = lensFor(aspect, HARD);
    minDistance = minDistanceFor(aspect);
    fullDistance = solveFraming(REFERENCE_CORNERS, { aspect }).distance;
  }

  function publish() {
    placePose(pose, x.value, up.value, distance.value, groundY);
    pose.zoom = clamp((distance.value - minDistance) / (fullDistance - minDistance), 0, 1);
    return pose;
  }

  function jumpTo(nextX, nextUp, nextDistance) {
    x.value = goal.x = nextX;
    up.value = goal.up = nextUp;
    distance.value = goal.distance = nextDistance;
    x.speed = up.speed = distance.speed = 0;
    spareMs = sparePeak = 0;
  }

  /** Overview of the spawns, shown until someone is alive to follow. */
  function goHome() {
    const home = solveFraming(homePoints, { aspect, groundY });
    jumpTo(home.focus.x, -home.focus.z * SIN, home.distance);
    cut = true;
    publish();
  }

  /** Adds a rival or bomb at `at`, pulled in towards the nearest human as it gets out of range. */
  function addNearby(humanCount, middle, room, reach) {
    let nearest = humans[0];
    let best = Infinity;
    for (let i = 0; i < humanCount; i++) {
      const h = humans[i];
      const d = Math.sqrt((h.x - at.x) ** 2 + (h.y - at.y) ** 2 + (h.z - at.z) ** 2);
      if (d < best) { best = d; nearest = h; }
    }
    const weight = clamp(1 - (best - reach - CAMERA.includeRange) / CAMERA.fadeRange, 0, 1);
    if (weight === 0) return;
    soft.add(
      softLens, mix(nearest.x, at.x, weight), mix(nearest.y + BODY_MIDDLE, at.y + middle, weight) - groundY,
      mix(nearest.z, at.z, weight), mix(HUMAN_ROOM, room, weight),
    );
  }

  /** Fills both fits from a frame. Reads the states and never writes to them. */
  function collect(prev, curr, alpha) {
    soft.clear();
    hard.clear();
    const before = (list, entity) => (prev ? prev[list].find((e) => e.id === entity.id) : null);
    let humanCount = 0;
    for (const p of curr.players) {
      if (p.kind !== 'human' || !isLiving(p)) continue;
      const h = lerpPosition(before('players', p), p, alpha, humans[humanCount]);
      if (!isPoint(h)) continue;
      humanCount += 1;
      soft.add(softLens, h.x, h.y + BODY_MIDDLE - groundY, h.z, HUMAN_ROOM);
      hard.add(hardLens, h.x, h.y + BODY_MIDDLE - groundY, h.z, HUMAN_HARD);
    }
    const addOther = (middle, room, reach) => {
      if (!isPoint(at)) return;
      if (humanCount) addNearby(humanCount, middle, room, reach);
      else soft.add(softLens, at.x, at.y + middle - groundY, at.z, room);
    };
    for (const p of curr.players) {
      if (p.kind === 'human' || !isLiving(p)) continue;
      lerpPosition(before('players', p), p, alpha, at);
      addOther(BODY_MIDDLE, RIVAL_ROOM, 0);
    }
    if (curr.boss) {
      lerpPosition(prev && prev.boss, curr.boss, alpha, at);
      addOther(BOSS.height / 2, BOSS_ROOM, BOSS.radius);
    }
    if (!humanCount) return;
    for (const b of curr.bombs) {
      if (b.phase !== 'airborne') continue;
      lerpPosition(before('bombs', b), b, alpha, at);
      addOther(0, BOMB_ROOM, 0);
    }
  }

  /** Pulls back as soon as it must. Pushes in only when there has been room to spare for a while. */
  function chooseDistance(needed, dtMs) {
    if (needed >= goal.distance) {
      goal.distance = needed;
      spareMs = sparePeak = 0;
    } else if (needed >= goal.distance * (1 - CAMERA.zoomDeadBand)) {
      spareMs = sparePeak = 0;
    } else {
      spareMs += dtMs;
      sparePeak = Math.max(sparePeak, needed);
      if (spareMs >= CAMERA.zoomInDelayMs) {
        goal.distance = sparePeak;
        spareMs = sparePeak = 0;
      }
    }
  }

  const follow = (from, middle, room) => {
    const slack = Math.min(room * CAMERA.panBand, CAMERA.panBandMax);
    return clamp(from, middle - slack, middle + slack);
  };

  /** Smallest correction that keeps every living human on screen. Pulling back never undoes the pan. */
  function keepHumansIn() {
    const eased = distance.value;
    distance.value = Math.max(distance.value, hard.verticalDistance(hardLens));
    up.value = clamp(up.value, hard.lowUp(hardLens, distance.value), hard.highUp(hardLens, distance.value));
    distance.value = Math.max(distance.value, up.value * COT - hard.depthLimit(hardLens, HARD_DEPTH));
    const reach = hardLens.x * (up.value * COT - distance.value);
    x.value = clamp(x.value, hard.right + reach, hard.left - reach);
    if (distance.value > eased) distance.speed = Math.max(0, distance.speed);
  }

  function reset(arena = null) {
    const spawns = arena ? [...arena.spawns, ...arena.rivalSpawns] : [];
    homePoints = spawns.length ? spawns : REFERENCE_CORNERS;
    groundY = homePoints.reduce((sum, p) => sum + p.y, 0) / homePoints.length;
    lastTick = -1;
    goHome();
  }

  function resize(width, height) {
    if (!(width > 0 && height > 0 && Number.isFinite(width / height))) return;
    const change = width / height / aspect;
    aspect = width / height;
    viewHeight = height;
    setLens();
    if (cut) goHome();
    else if (change > 1.1 || change < 1 / 1.1) cut = true; // a rotated phone, not a sliding address bar
  }

  function update({ prev, curr, alpha, dtMs }) {
    if (!curr) return pose;
    const newRound = curr.tick < lastTick;
    lastTick = curr.tick;
    if (newRound) cut = true;
    collect(prev && prev.tick <= curr.tick ? prev : null, curr, Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1);

    const stepMs = dtMs > 0 ? Math.min(dtMs, CAMERA.maxStepMs) : 0;
    if (soft.count) {
      const needed = soft.distance(softLens, minDistance);
      if (cut) {
        centreOf(soft, softLens, needed, centre);
        jumpTo(centre.x, centre.up, needed);
        cut = false;
      } else {
        chooseDistance(needed, stepMs);
        centreOf(soft, softLens, goal.distance, centre);
        goal.x = follow(goal.x, centre.x, centre.xRoom);
        goal.up = follow(goal.up, centre.up, centre.upRoom);
      }
    }
    const dt = stepMs / 1000;
    spring(distance, goal.distance, goal.distance > distance.value ? CAMERA.zoomOutRate : CAMERA.zoomInRate, dt);
    spring(x, goal.x, CAMERA.panRate, dt);
    spring(up, goal.up, CAMERA.panRate, dt);
    if (hard.count) keepHumansIn();
    return publish();
  }

  function apply(camera, shake = NO_SHAKE) {
    if (camera.fov !== CAMERA.fovDeg || camera.aspect !== aspect
      || camera.near !== CAMERA.near || camera.far !== CAMERA.far) {
      camera.fov = CAMERA.fovDeg;
      camera.aspect = aspect;
      camera.near = CAMERA.near;
      camera.far = CAMERA.far;
      camera.updateProjectionMatrix();
    }
    const size = Math.sqrt(shake.x * shake.x + shake.y * shake.y);
    const scale = size > CAMERA.maxShake ? CAMERA.maxShake / size : 1;
    const right = shake.x * scale;
    const lift = shake.y * scale;
    camera.position.set(
      pose.position.x + right, pose.position.y + lift * COS, pose.position.z - lift * SIN,
    );
    camera.rotation.set(-PITCH, 0, 0);
    camera.updateMatrixWorld();
  }

  function pixelsPerMetreAt(pos) {
    const depth = (pose.position.y - pos.y) * SIN + (pose.position.z - pos.z) * COS;
    return viewHeight / (2 * TAN * Math.max(depth, CAMERA.near));
  }

  setLens();
  goHome();
  return { reset, resize, update, apply, pixelsPerMetreAt, getPose: () => pose };
}
