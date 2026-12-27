// Controller-lost and rejoin prompts overlay, mounted on every screen.
// The timing lives in PromptTiming, which takes the current time as an argument so it can
// be tested with a fake clock. The overlay only schedules a timer while a line is visible.

import { clearChildren, setHidden } from '../dom.js';
import { deviceName } from './device-name.js';

export const LOST_GRACE_MS = 10000;
export const WELCOME_MS = 2000;

/**
 * Pure-ish watchdog for human seats whose listed device disappeared.
 * Every method receives the current time in milliseconds.
 */
export class PromptTiming {
  /**
   * @param {{lostMs?: number, welcomeMs?: number}} [options] grace and welcome durations
   */
  constructor(options = {}) {
    this.lostMs = Number.isFinite(options.lostMs) ? options.lostMs : LOST_GRACE_MS;
    this.welcomeMs = Number.isFinite(options.welcomeMs) ? options.welcomeMs : WELCOME_MS;
    /** @type {Set<string>} devices listed by the previous refresh */
    this.previousDevices = new Set();
    /** @type {{seat: number, deviceId: string, deadline: number}[]} active lost watches */
    this.watches = [];
    /** @type {{seat: number, deviceId: string, expiresAt: number}[]} fading welcome lines */
    this.welcomes = [];
  }

  /**
   * Reads the current device list, cancels watched seats that changed, expires lost
   * devices, starts new watches, and notes returning devices.
   *
   * @param {number} now current time in ms
   * @param {object|null} lobby LobbyState-shaped object or null
   * @param {string[]|null} devices current device list or null
   * @returns {{type: string, seat: number, value: null}[]} leave actions to emit
   */
  update(now, lobby, devices) {
    const time = Number.isFinite(now) ? now : 0;
    const current = new Set(
      (Array.isArray(devices) ? devices : []).filter((id) => typeof id === 'string' && id.length > 0),
    );
    const seats = lobby && Array.isArray(lobby.seats) ? lobby.seats : [];
    const leaves = [];

    const remaining = [];
    for (const watch of this.watches) {
      const seat = seats[watch.seat];
      if (!seat || seat.kind !== 'human' || seat.deviceId !== watch.deviceId) {
        // The seat was given up or taken by another device: cancel the watch silently.
        continue;
      }
      if (time >= watch.deadline) {
        leaves.push({ type: 'leave', seat: watch.seat, value: null });
        continue;
      }
      if (current.has(watch.deviceId)) {
        this.welcomes.push({
          seat: watch.seat, deviceId: watch.deviceId, expiresAt: time + this.welcomeMs,
        });
        continue;
      }
      remaining.push(watch);
    }
    this.watches = remaining;

    for (let index = 0; index < seats.length; index += 1) {
      const seat = seats[index];
      if (!seat || seat.kind !== 'human') continue;
      const deviceId = seat.deviceId;
      if (typeof deviceId !== 'string' || deviceId.length === 0) continue;
      if (current.has(deviceId)) continue;
      if (!this.previousDevices.has(deviceId)) continue;
      if (this.watches.some((watch) => watch.seat === index && watch.deviceId === deviceId)) continue;
      this.watches.push({
        seat: index, deviceId, deadline: time + this.lostMs,
      });
    }

    this.welcomes = this.welcomes.filter((welcome) => time < welcome.expiresAt);
    this.previousDevices = current;
    return leaves;
  }

  /**
   * Returns the lines to show at the given time. Lost lines come first, by seat.
   *
   * @param {number} now current time in ms
   * @returns {{kind: string, seat: number, deviceId: string, seconds?: number, text: string}[]} lines
   */
  lines(now) {
    const time = Number.isFinite(now) ? now : 0;
    const out = [];
    const watches = [...this.watches].sort((a, b) => a.seat - b.seat);
    for (const watch of watches) {
      const seconds = Math.max(0, Math.ceil((watch.deadline - time) / 1000));
      out.push({
        kind: 'lost',
        seat: watch.seat,
        deviceId: watch.deviceId,
        seconds,
        text: `Seat ${watch.seat + 1}: ${deviceName(watch.deviceId)} lost. `
          + `Reconnect it to keep the seat. ${seconds} s left`,
      });
    }
    const welcomes = [...this.welcomes].filter((welcome) => time < welcome.expiresAt)
      .sort((a, b) => a.seat - b.seat);
    for (const welcome of welcomes) {
      out.push({
        kind: 'welcome',
        seat: welcome.seat,
        deviceId: welcome.deviceId,
        text: `Welcome back! Seat ${welcome.seat + 1}: ${deviceName(welcome.deviceId)} is back.`,
      });
    }
    return out;
  }

  /**
   * Milliseconds until the next needed wake-up, or null when there is nothing to show.
   *
   * @param {number} now current time in ms
   * @returns {number|null} delay in ms
   */
  nextDelay(now) {
    if (this.watches.length === 0 && this.welcomes.length === 0) return null;
    const time = Number.isFinite(now) ? now : 0;
    let next = Infinity;
    for (const watch of this.watches) {
      next = Math.min(next, watch.deadline);
      if (watch.deadline > time) next = Math.min(next, time + 1000);
    }
    for (const welcome of this.welcomes) next = Math.min(next, welcome.expiresAt);
    if (!Number.isFinite(next)) return null;
    return Math.max(0, next - time);
  }
}

/**
 * Builds the controller-lost and welcome-back overlay.
 *
 * @param {object} ctx UI context from router.js (may carry only el)
 * @param {{now?: () => number, setTimer?: Function, clearTimer?: Function}} [options] clock hooks
 * @returns {{root: object, refresh: Function, update: Function, handleEvents: Function}}
 *   overlay factory shape
 */
export function createPromptsOverlay(ctx, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const setTimer = typeof opts.setTimer === 'function'
    ? opts.setTimer
    : (callback, delay) => setTimeout(callback, delay);
  const clearTimer = typeof opts.clearTimer === 'function'
    ? opts.clearTimer
    : (id) => clearTimeout(id);

  const root = ctx.el('div', 'ui-overlay ui-prompts');
  root.hidden = true;

  const timing = new PromptTiming();
  let timer = null;
  let lastLobby = null;
  let lastDevices = null;

  function clearTimerNow() {
    if (timer !== null && timer !== undefined) {
      clearTimer(timer);
      timer = null;
    }
  }

  function emitLeaves(leaves) {
    if (typeof ctx.emit !== 'function') return;
    for (const leave of leaves) {
      ctx.emit({ type: 'lobby', lobby: { type: 'leave', seat: leave.seat, value: null } });
    }
  }

  function renderLines(lines) {
    clearChildren(root);
    if (lines.length === 0) {
      setHidden(root, true);
      return;
    }
    for (const line of lines) {
      root.appendChild(ctx.el(
        'div',
        `ui-prompts__line ui-prompts__line--${line.kind}`,
        line.text,
      ));
    }
    setHidden(root, false);
  }

  /**
   * Advances the timing to `now`, emits any due leaves and re-renders.
   *
   * @param {number} now current time in ms
   * @returns {void}
   */
  function advance(now) {
    const leaves = timing.update(now, lastLobby, lastDevices);
    emitLeaves(leaves);
    const lines = timing.lines(now);
    renderLines(lines);
    clearTimerNow();
    if (lines.length === 0) return;
    const delay = timing.nextDelay(now);
    if (delay === null) return;
    const id = setTimer(() => {
      timer = null;
      advance(nowFn());
    }, delay);
    timer = id;
    if (id && typeof id.unref === 'function') id.unref();
  }

  /**
   * Refreshes from a model snapshot: watches human seats against model.devices.
   *
   * @param {object|null} [model] current UI model
   * @returns {void}
   */
  function refresh(model) {
    const source = model !== undefined
      ? model
      : (typeof ctx.getModel === 'function' ? ctx.getModel() : null);
    const safe = source && typeof source === 'object' ? source : {};
    lastLobby = safe.lobby && typeof safe.lobby === 'object' ? safe.lobby : null;
    lastDevices = safe.devices === undefined ? null : safe.devices;
    advance(nowFn());
  }

  return {
    root,
    refresh,
    update() {},
    handleEvents() {},
  };
}

/** Alias kept for cards that prefer the longer name. */
export const createLobbyPrompts = createPromptsOverlay;

export default createPromptsOverlay;
