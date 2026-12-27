// FUSE RIOT's music engine: the scheduler owns time, this module owns the band.
// It builds one voice pool, one bus per section with six stem gains and two lowpass filters,
// schedules the original patterns on each 16th step, and follows the playing state through the layers.
import { ENUMS } from '../../contracts/constants.js';
import { createVoices, glide } from '../voices.js';
import { START_LEAD_SEC, STATE_DEFAULTS, createScheduler } from './scheduler.js';
import {
  STINGS, STING_THEME, THEMES, arenaThemeKey, arpLowpassOf, leadLowpassOf,
} from './themes.js';
import { motifFor } from './motifs.js';
import { MAX_NOTE_SECONDS, PRIORITY_BY_STEM, playNote } from './instruments.js';
import {
  EXPOSED_ACCENT_GAIN, EXPOSED_ARP_SEMITONES, EXPOSED_LEAD_LOWPASS, GLIDE_DOWN, GLIDE_UP, HOLDS,
  LAYERS, STEM_NAMES, layerGains, resolveLayer,
} from './layers.js';
import { bossStageTheme, bossThemeFor } from '../bosses.js';

/** The music keeps its own voices below the pool's 24, so there is always room to breathe. */
export const MAX_MUSIC_VOICES = 20;

/** The old section bus fades to this level, then is disconnected on a later update. */
const BUS_FADE_S = 0.03;
const BUS_SILENCE = 1e-4;
const BAR_STEPS = 16;
/** Level of the sting melody. The victory pad is written relative to it. */
const STING_GAIN = 0.28;

const clampStage = (value) => (Number.isFinite(value) ? Math.max(1, Math.min(3, Math.floor(value))) : 1);

/**
 * Resolves a boss id to one that has a theme, defaulting to the first boss.
 * @param {string} bossId requested boss id
 * @returns {string} a known BossId
 */
function knownBossId(bossId) {
  return bossThemeFor(bossId) ? bossId : 'overwick';
}

/**
 * Creates the music backend.
 * Every public method is safe to call with any input, with no context, after dispose, or at any time;
 * music never throws into the game.
 *
 * @param {{ ctx?: BaseAudioContext|null, output?: AudioNode|null }} [options]
 *   ctx: audio clock and node factory. output: the music bus to connect each section to.
 * @returns {{
 *   setState: (state: string) => void,
 *   setScene: (scene: { arenaId?: string, bossId?: string, bossStage?: number, exposed?: boolean }) => void,
 *   handleEvents: (events: object[]) => void,
 *   update: () => void,
 *   getStats: () => { state: string, playing: boolean, voices: number, errors: number },
 *   dispose: () => void,
 * }}
 */
export function createMusic({ ctx = null, output = null } = {}) {
  /** @type {string} last accepted state asked for */
  let wantedState = 'silent';
  const scene = { arenaId: 'mossgear', bossId: 'overwick', bossStage: 1, exposed: false };
  /** Battle event hold deadlines, in audio-clock seconds. */
  const holds = { combatUntil: 0, chainUntil: 0 };
  /** @type {object|null} */
  let section = null;
  /** @type {Array<{ section: object, until: number }>} */
  let retired = [];
  let disposed = false;
  let errors = 0;

  const nowSeconds = () => (ctx && Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0);

  /** @type {ReturnType<typeof createVoices>|null} */
  let pool = null;
  if (ctx && output && typeof ctx.createGain === 'function') {
    try {
      pool = createVoices({ ctx, output });
    } catch {
      pool = null;
      errors += 1;
    }
  }

  // -------------------------------------------------------------------------
  // Theme and request resolution
  // -------------------------------------------------------------------------

  /**
   * Allocates a fresh section bus: a gain at 1, six stem gains and two lowpasses.
   * @param {{ state: string, theme: string|null, bpm: number, semitones: number }} tune
   * @param {string} layerName
   * @returns {object} section record
   */
  function createSection(tune, layerName) {
    const themeData = themeDataFor(tune.state, tune.theme);
    const layer = LAYERS[layerName] ?? LAYERS.menu;
    const exposed = exposedActive(tune.state);
    const gains = layerGains(layerName, exposed);
    const baseLead = leadLowpassOf(themeData);
    const baseArp = arpLowpassOf(themeData);
    const leadHz = Math.max(40, baseLead + layer.lowpass + (exposed ? EXPOSED_LEAD_LOWPASS : 0));
    const arpHz = Math.max(40, baseArp + layer.lowpass);

    const bus = ctx.createGain();
    const stems = {};
    const made = [];
    try {
      bus.gain.value = 1;
      bus.connect(output);
      made.push(bus);
      for (let i = 0; i < STEM_NAMES.length; i++) {
        const name = STEM_NAMES[i];
        const gain = ctx.createGain();
        gain.gain.value = gains[i];
        stems[name] = gain;
        made.push(gain);
      }
      const leadFilter = ctx.createBiquadFilter();
      leadFilter.type = 'lowpass';
      leadFilter.frequency.value = leadHz;
      leadFilter.Q.value = 0.7;
      made.push(leadFilter);
      const arpFilter = ctx.createBiquadFilter();
      arpFilter.type = 'lowpass';
      arpFilter.frequency.value = arpHz;
      arpFilter.Q.value = 0.7;
      made.push(arpFilter);

      stems.lead.connect(leadFilter);
      leadFilter.connect(bus);
      stems.chordArp.connect(arpFilter);
      arpFilter.connect(bus);
      for (const name of STEM_NAMES) {
        if (name === 'lead' || name === 'chordArp') continue;
        stems[name].connect(bus);
      }
      return {
        bus,
        stems,
        filters: { lead: leadFilter, chordArp: arpFilter },
        layer: layerName,
        exposed,
        state: tune.state,
        theme: tune.theme,
        bpm: tune.bpm,
        semitones: tune.semitones,
        baseLeadCutoff: baseLead,
        baseArpCutoff: baseArp,
        stemTargets: gains.slice(),
        leadTarget: leadHz,
        arpTarget: arpHz,
      };
    } catch (error) {
      for (const node of made) {
        try { node.disconnect(); } catch { /* keep cleaning */ }
      }
      throw error;
    }
  }

  /** Disconnects every node of a section. Safe to call twice. */
  function disconnectSection(old) {
    if (!old) return;
    for (const name of STEM_NAMES) {
      try { old.stems[name]?.disconnect(); } catch { /* ignore */ }
    }
    try { old.filters.lead.disconnect(); } catch { /* ignore */ }
    try { old.filters.chordArp.disconnect(); } catch { /* ignore */ }
    try { old.bus.disconnect(); } catch { /* ignore */ }
  }

  /**
   * Fades an old section bus to silence and remembers it for update() to disconnect.
   * @param {object|null} old section to retire
   * @param {number} changeTime time of the scheduler change
   */
  function retireSection(old, changeTime) {
    if (!old) return;
    const now = nowSeconds();
    const t = Math.max(now, (Number.isFinite(changeTime) ? changeTime : now) - START_LEAD_SEC);
    try {
      old.bus.gain.setValueAtTime(1, t);
      old.bus.gain.exponentialRampToValueAtTime(BUS_SILENCE, t + BUS_FADE_S);
      retired.push({ section: old, until: t + BUS_FADE_S });
    } catch {
      errors += 1;
      retired.push({ section: old, until: now });
    }
  }

  /**
   * Picks the theme descriptor for a playing state and theme name.
   * @param {string} state MusicState
   * @param {string|null} themeName scheduler theme
   * @returns {object} theme descriptor
   */
  function themeDataFor(state, themeName) {
    if (state === 'menu') return THEMES.menu;
    if (state === 'victory' || state === 'defeat') return STING_THEME;
    if (state === 'boss') {
      const text = typeof themeName === 'string' ? themeName : '';
      const cut = text.indexOf(':');
      const bossId = knownBossId(cut >= 0 ? text.slice(0, cut) : scene.bossId);
      const stage = cut >= 0 ? Number(text.slice(cut + 1)) : scene.bossStage;
      return bossStageTheme(bossId, clampStage(stage)) ?? bossStageTheme('overwick', 1);
    }
    // battle and suddenDeath
    if (typeof themeName === 'string' && Object.prototype.hasOwnProperty.call(THEMES, themeName)
      && themeName !== 'menu') return THEMES[themeName];
    return THEMES[arenaThemeKey(themeName ?? scene.arenaId)];
  }

  /** Exposed only makes sense while fighting, never over the menu or a sting. */
  function exposedActive(state) {
    return Boolean(scene.exposed) && (state === 'boss' || state === 'battle' || state === 'suddenDeath');
  }

  /**
   * Extracts the stage from a boss theme name like "overwick:2".
   * @param {string|null} themeName scheduler theme
   * @returns {number} 1 to 3
   */
  function stageFromTheme(themeName) {
    if (typeof themeName !== 'string') return scene.bossStage;
    const cut = themeName.indexOf(':');
    if (cut < 0) return scene.bossStage;
    return clampStage(Number(themeName.slice(cut + 1)));
  }

  /**
   * Layer for a section about to start or currently playing, using that section's own boss stage.
   * @param {string} state playing MusicState
   * @param {string|null} themeName section theme
   * @param {number} now audio clock time
   * @returns {string} layer key
   */
  function layerForSection(state, themeName, now) {
    if (state === 'boss') {
      return resolveLayer('boss', { bossStage: stageFromTheme(themeName) }, holds, now);
    }
    return resolveLayer(state, scene, holds, now);
  }

  /**
   * The request options for a wanted state, using the playing layer for tempo/key.
   * @param {string} state MusicState other than silent
   * @returns {{ theme: string, bpm: number, semitones: number }}
   */
  function requestOptions(state) {
    const now = nowSeconds();
    if (state === 'menu') {
      return { theme: 'menu', bpm: THEMES.menu.bpm, semitones: 0 };
    }
    if (state === 'victory') {
      return { theme: 'victory', bpm: STATE_DEFAULTS.victory.bpm, semitones: 0 };
    }
    if (state === 'defeat') {
      return { theme: 'defeat', bpm: STATE_DEFAULTS.defeat.bpm, semitones: 0 };
    }
    const arena = arenaThemeKey(scene.arenaId);
    if (state === 'battle') {
      const layerName = resolveLayer('battle', scene, holds, now);
      const layer = LAYERS[layerName] ?? LAYERS.exploration;
      const theme = THEMES[arena] ?? THEMES.mossgear;
      return { theme: arena, bpm: theme.bpm * layer.bpmScale, semitones: layer.semitones };
    }
    if (state === 'suddenDeath') {
      return {
        theme: arena,
        bpm: STATE_DEFAULTS.suddenDeath.bpm,
        semitones: STATE_DEFAULTS.suddenDeath.semitones,
      };
    }
    // boss
    const bossId = knownBossId(scene.bossId);
    const stage = clampStage(scene.bossStage);
    const stageTheme = bossStageTheme(bossId, stage) ?? bossStageTheme('overwick', 1);
    return { theme: `${bossId}:${stage}`, bpm: stageTheme.bpm, semitones: stageTheme.semitones };
  }

  /** Asks the scheduler for the wanted state with the current theme/scene/layer options. */
  function requestCurrent() {
    if (disposed) return;
    if (wantedState === 'silent') {
      scheduler.request('silent');
      return;
    }
    if (!ENUMS.MusicState.includes(wantedState)) return;
    scheduler.request(wantedState, requestOptions(wantedState));
  }

  // -------------------------------------------------------------------------
  // Section mix: initial values and glides
  // -------------------------------------------------------------------------

  /**
   * Moves all stems and both filters to a layer's values with glide().
   * @param {object} target section to change
   * @param {string} layerName layer key
   * @param {boolean} exposed exposed boost active
   * @param {number} when audio clock time of the change
   */
  function applyMix(target, layerName, exposed, when) {
    const layer = LAYERS[layerName] ?? LAYERS.menu;
    const gains = layerGains(layerName, exposed);
    for (let i = 0; i < STEM_NAMES.length; i++) {
      const name = STEM_NAMES[i];
      const next = gains[i];
      const previous = target.stemTargets[i];
      const constant = next >= previous ? GLIDE_UP : GLIDE_DOWN;
      glide(target.stems[name].gain, next, when, constant);
      target.stemTargets[i] = next;
    }
    const leadNext = Math.max(40, target.baseLeadCutoff + layer.lowpass + (exposed ? EXPOSED_LEAD_LOWPASS : 0));
    const arpNext = Math.max(40, target.baseArpCutoff + layer.lowpass);
    const leadConstant = leadNext >= target.leadTarget ? GLIDE_UP : GLIDE_DOWN;
    const arpConstant = arpNext >= target.arpTarget ? GLIDE_UP : GLIDE_DOWN;
    glide(target.filters.lead.frequency, leadNext, when, leadConstant);
    glide(target.filters.chordArp.frequency, arpNext, when, arpConstant);
    target.leadTarget = leadNext;
    target.arpTarget = arpNext;
    target.exposed = exposed;
  }

  /**
   * Re-checks the playing state's layer and exposed flag. Handles hold expiry and chain start/end.
   * @param {number} now audio clock time
   */
  function refreshLayer(now) {
    if (!section) return;
    const playing = scheduler.getStats().state;
    if (playing === 'silent') return;
    const layerName = layerForSection(playing, section.theme, now);
    const exposed = exposedActive(playing);
    const layerChanged = layerName !== section.layer;
    const exposedChanged = exposed !== section.exposed;
    if (!layerChanged && !exposedChanged) return;
    section.layer = layerName;
    applyMix(section, layerName, exposed, now);
    if (layerChanged && playing === 'battle' && wantedState === 'battle') {
      requestCurrent();
    }
  }

  // -------------------------------------------------------------------------
  // Scheduler callbacks
  // -------------------------------------------------------------------------

  /**
   * Called by the scheduler before the first step of a new section.
   * A new state or theme starts a fresh bus; a tempo/key-only change keeps it.
   * @param {{ from: object, to: object, time: number }} change
   */
  function applyChange(change) {
    if (disposed || !ctx || !output || !pool) return;
    const from = change.from;
    const to = change.to;
    if (to.state === 'silent') {
      retireSection(section, change.time);
      section = null;
      holds.combatUntil = 0;
      holds.chainUntil = 0;
      return;
    }
    const newTune = !section || from.state !== to.state || from.theme !== to.theme;
    if (!newTune) {
      if (section) {
        section.state = to.state;
        section.theme = to.theme;
        section.bpm = to.bpm;
        section.semitones = to.semitones;
      }
      return;
    }
    // A battle starts in exploration. A theme change inside a battle keeps the current hold.
    if (!(from.state === 'battle' && to.state === 'battle')) {
      holds.combatUntil = 0;
      holds.chainUntil = 0;
    }
    retireSection(section, change.time);
    const layerName = layerForSection(to.state, to.theme, nowSeconds());
    section = createSection(to, layerName);
  }

  /**
   * Schedules every voice of one 16th step.
   * @param {import('./scheduler.js').Step} step
   */
  function scheduleStep(step) {
    if (disposed || !ctx || !pool || !section) return;
    if (step.state === 'defeat' && step.bar >= 2) {
      // stop() would replace a waiting state for good, when a slow frame skipped the bar line it waits for.
      if (wantedState === 'defeat') scheduler.stop();
      return;
    }
    const state = step.state;
    if (state === 'victory' || state === 'defeat') {
      scheduleSting(step, state, section);
      return;
    }
    const themeData = themeDataFor(state, step.theme);
    if (state === 'menu') {
      scheduleMenu(step, themeData, section);
      return;
    }
    scheduleBattle(step, themeData, section);
  }

  // -------------------------------------------------------------------------
  // Voice helpers and patterns
  // -------------------------------------------------------------------------

  /**
   * Plays one instrument voice on the pool, respecting the 20-voice ceiling and stem priorities.
   * @param {object} step scheduler step
   * @param {string} stemName a key of STEM_NAMES
   * @param {{ name: string, midi?: number, hz?: number, midis?: number[], seconds: number,
   *   gain?: number, extra?: object, allowLong?: boolean }} note
   * @returns {object|null}
   */
  function playVoice(step, stemName, note) {
    if (disposed || !ctx || !pool || !section) return null;
    const stem = section.stems[stemName];
    if (!stem) return null;
    try {
      if (pool.stats().voices >= MAX_MUSIC_VOICES) return null;
      const seconds = note.allowLong
        ? Math.max(0.005, note.seconds)
        : Math.min(MAX_NOTE_SECONDS, Math.max(0.005, note.seconds));
      return playNote(pool, ctx, step, stem, {
        name: note.name,
        midi: note.midi,
        hz: note.hz,
        midis: note.midis,
        seconds,
        gain: Number.isFinite(note.gain) ? note.gain : 0.25,
        priority: PRIORITY_BY_STEM[stemName] ?? 3,
        extra: note.extra,
      });
    } catch {
      errors += 1;
      return null;
    }
  }

  /**
   * Picks the motif cell for the current bar.
   * @param {object} themeData theme descriptor
   * @param {object} step scheduler step
   * @param {number} [barsOverride] 4 for sudden death, otherwise the theme's own loop
   * @returns {number|null}
   */
  function motifValue(themeData, step, barsOverride) {
    const key = themeData.motif ?? themeData.id ?? step.theme;
    const bars = barsOverride ?? themeData.bars ?? 8;
    const line = motifFor(key, step.bar, bars);
    if (!line) return null;
    const value = line[step.step >> 1];
    return Number.isFinite(value) ? value : null;
  }

  /**
   * Plays the lead melody on every eighth note.
   * @param {object} step
   * @param {object} themeData
   * @param {string} instrument
   * @param {{ gain?: number, secondsScale?: number, bars?: number, extra?: object }} [options]
   */
  function playLead(step, themeData, instrument, options = {}) {
    if (step.step % 2 !== 0) return;
    const value = motifValue(themeData, step, options.bars);
    if (value === null) return;
    const midi = themeData.root + value + step.semitones;
    const seconds = Math.min(MAX_NOTE_SECONDS, step.seconds * (options.secondsScale ?? 1.8));
    playVoice(step, 'lead', {
      name: instrument,
      midi,
      seconds,
      gain: options.gain ?? 0.24,
      extra: options.extra,
    });
  }

  /**
   * Plays a bass note.
   * @param {object} step
   * @param {string} instrument
   * @param {number} midi absolute MIDI before step.semitones
   * @param {{ gain?: number, secondsScale?: number }} [options]
   */
  function playBass(step, instrument, midi, options = {}) {
    const seconds = Math.min(MAX_NOTE_SECONDS, step.seconds * (options.secondsScale ?? 1.8));
    playVoice(step, 'bass', {
      name: instrument,
      midi: midi + step.semitones,
      seconds,
      gain: options.gain ?? 0.32,
    });
  }

  /** Menu: toybox sparkle, bouncy bass and the celesta melody. */
  function scheduleMenu(step, themeData) {
    const s = step.step;
    playLead(step, themeData, 'celesta', { gain: 0.24, secondsScale: 1.9 });
    if (s % 2 === 0) {
      const bassOff = [0, 0, 7, 0, 12, 7, 4, 0][s >> 1];
      playBass(step, 'bouncyBass', themeData.root - 24 + bassOff, { gain: 0.34, secondsScale: 1.55 });
    }
    if (s === 2 || s === 6 || s === 10 || s === 14) {
      const toy = [0, 4, 5, 7, 9, 7, 5, 4];
      let offset = toy[(step.bar * 4 + (s >> 2)) % 8];
      // Bar four of the menu lifts its fourth: 6 replaces 5.
      if (step.bar % 8 === 4 && offset === 5) offset = 6;
      playVoice(step, 'chordArp', {
        name: 'toyboxArp',
        midi: themeData.root + 12 + offset + step.semitones,
        seconds: Math.min(0.4, step.seconds * 0.9),
        gain: 0.2,
      });
    }
  }

  /** Victory and defeat stings, with bass in bars 0-1 and the calm victory pad from bar 2. */
  function scheduleSting(step, state, activeSection) {
    const cfg = STINGS[state];
    if (!cfg) return;
    if (step.bar === 0) {
      for (const note of cfg.notes) {
        if (note.step !== step.step) continue;
        playVoice(step, 'lead', {
          name: 'sting',
          midi: note.midi + step.semitones,
          seconds: note.length * step.seconds,
          gain: STING_GAIN,
          allowLong: true,
        });
      }
    }
    if (cfg.bassBars.includes(step.bar) && step.step % 4 === 0) {
      const index = step.step / 4;
      const midi = cfg.bassNotes[index % cfg.bassNotes.length] + step.semitones;
      playVoice(step, 'bass', {
        name: 'bass',
        midi,
        seconds: Math.min(0.4, step.seconds * 2.1),
        gain: 0.34,
      });
    }
    if (cfg.pad && step.bar >= cfg.pad.fromBar && step.step === 0) {
      const midis = cfg.pad.midis.map((midi) => midi + step.semitones);
      playVoice(step, 'chordArp', {
        name: 'pad',
        midis,
        seconds: step.seconds * BAR_STEPS,
        gain: STING_GAIN * cfg.pad.gain,
        allowLong: true,
      });
    }
    void activeSection;
  }

  /**
   * Battle, sudden death and boss steps. The arena/boss id chooses the arrangement.
   * @param {object} step
   * @param {object} themeData
   * @param {object} activeSection
   */
  function scheduleBattle(step, themeData, activeSection) {
    const sudden = step.state === 'suddenDeath';
    const world = themeData.motif ?? themeData.id ?? step.theme;
    const bars = sudden ? 4 : (themeData.bars ?? 8);

    // Sudden Death adds a hat on every 16th.
    if (sudden) {
      playVoice(step, 'drums', {
        name: 'hat', hz: 7600, seconds: Math.min(0.06, step.seconds * 0.55), gain: 0.11,
      });
    }
    // Exposed boss: a 16th arpeggio an octave up on the accent stem.
    if (activeSection.exposed) {
      const scale = themeData.scale ?? [0];
      const offset = scale[step.step % scale.length] ?? 0;
      playVoice(step, 'accentPerc', {
        name: 'squareArp',
        midi: themeData.root + EXPOSED_ARP_SEMITONES + offset + step.semitones,
        seconds: Math.min(0.4, step.seconds * 0.9),
        gain: 0.11,
      });
    }
    // A quiet drone on bar lines, only when the current layer gives the drone stem a gain.
    if (step.step === 0 && (LAYERS[activeSection.layer]?.gains[5] ?? 0) > 0) {
      playVoice(step, 'tensionDrone', {
        name: 'drone',
        midi: themeData.root - 24 + step.semitones,
        seconds: step.seconds * BAR_STEPS,
        gain: 0.11,
        allowLong: true,
      });
    }

    switch (world) {
      case 'tidelock': scheduleTidelock(step, themeData, bars); break;
      case 'cinderkettle': scheduleCinderkettle(step, themeData, bars); break;
      case 'nullspire': scheduleNullspire(step, themeData, bars); break;
      case 'wickwell': scheduleWickwell(step, themeData, bars); break;
      case 'clockloft': scheduleClockloft(step, themeData, bars); break;
      case 'overwick': scheduleOverwick(step, themeData, bars); break;
      case 'kilnmaw': scheduleKilnmaw(step, themeData, bars); break;
      case 'grandwick': scheduleGrandwick(step, themeData, bars); break;
      case 'mossgear':
      default: scheduleMossgear(step, themeData, bars); break;
    }
  }

  /** Mossgear: pulse lead, marimba arp, kick/snare and off-beat woodblock. */
  function scheduleMossgear(step, themeData, bars) {
    const s = step.step;
    playLead(step, themeData, 'pulse', { gain: 0.22, secondsScale: 1.7, bars });
    if (s % 2 === 0) {
      const bassOff = [0, 0, 7, 0, 4, 0, 7, 2][s >> 1];
      playBass(step, 'bass', themeData.root - 24 + bassOff, { gain: 0.32 });
    }
    const arpOff = [0, 4, 7, 12, 7, 4, 0, 2][s % 8];
    playVoice(step, 'chordArp', {
      name: 'marimba',
      midi: themeData.root + arpOff + step.semitones,
      seconds: Math.min(0.4, step.seconds * 1.35),
      gain: 0.18,
    });
    if (s % 4 === 0) {
      playVoice(step, 'drums', {
        name: 'kick', hz: 125, extra: { to: 45 }, seconds: 0.22, gain: 0.56,
      });
    }
    if (s === 4 || s === 12) {
      playVoice(step, 'drums', { name: 'snare', hz: 1800, seconds: 0.12, gain: 0.31 });
    }
    if (s === 2 || s === 6 || s === 10 || s === 14) {
      const hz = s === 2 || s === 10 ? 920 : 1180;
      playVoice(step, 'accentPerc', { name: 'woodblock', hz, seconds: 0.07, gain: 0.16 });
    }
  }

  /** Tidelock: bell lead, octave bass, 16th triads, tom and droplet. */
  function scheduleTidelock(step, themeData, bars) {
    const s = step.step;
    playLead(step, themeData, 'bell', { gain: 0.24, secondsScale: 2.0, bars });
    if (s % 2 === 0) {
      const bassOff = [0, 12, 0, 12, 0, 12, 0, 12][s >> 1];
      playBass(step, 'octaveBass', themeData.root - 24 + bassOff, { gain: 0.32, secondsScale: 1.65 });
    }
    const triad = [[0, 4, 7], [4, 7, 11], [7, 11, 14], [11, 14, 18]][step.bar % 4];
    playVoice(step, 'chordArp', {
      name: 'triad',
      midis: triad.map((offset) => themeData.root + offset + step.semitones),
      seconds: Math.min(0.4, step.seconds * 1.25),
      gain: 0.14,
    });
    if (s % 4 === 0) {
      playVoice(step, 'drums', {
        name: 'tom', hz: 180, extra: { to: 95 }, seconds: 0.2, gain: 0.32,
      });
    }
    if (s === 2 || s === 6 || s === 10 || s === 14) {
      playVoice(step, 'accentPerc', {
        name: 'droplet', extra: { from: 680, to: 1360 }, seconds: 0.12, gain: 0.15,
      });
    }
  }

  /** Cinderkettle: saw lead, written 8th bass, fifths, kick and anvil on beats 2 and 4. */
  function scheduleCinderkettle(step, themeData, bars) {
    const s = step.step;
    playLead(step, themeData, 'sawLead', { gain: 0.2, secondsScale: 1.6, bars });
    if (s % 2 === 0) {
      const notes = themeData.sound.bass.notes;
      playBass(step, 'bass', notes[(s >> 1) % notes.length], { gain: 0.32, secondsScale: 1.7 });
    }
    if (s === 0 || s === 8) {
      const fifths = themeData.sound.fifths;
      const pair = fifths[(step.bar + (s >= 8 ? 1 : 0)) % fifths.length];
      playVoice(step, 'chordArp', {
        name: 'fifth',
        midis: pair.map((midi) => midi + step.semitones),
        seconds: Math.min(0.4, step.seconds * 2.2),
        gain: 0.15,
      });
    }
    if (s % 4 === 0) {
      playVoice(step, 'drums', {
        name: 'kick', hz: 110, extra: { to: 38 }, seconds: 0.22, gain: 0.56,
      });
    }
    if (s === 4 || s === 12) {
      playVoice(step, 'accentPerc', {
        name: 'anvil', hz: 740, extra: { ratios: [1, 1.41, 2.13] }, seconds: 0.24, gain: 0.16,
      });
    }
  }

  /** Nullspire: saw brass, pedal bass, 16th square arp, snare roll and timpani. */
  function scheduleNullspire(step, themeData, bars) {
    const s = step.step;
    playLead(step, themeData, 'sawBrass', { gain: 0.2, secondsScale: 1.8, bars });
    if (s % 2 === 0) {
      const pedal = themeData.sound.bass.notes[step.bar % themeData.sound.bass.notes.length];
      playBass(step, 'pedalBass', pedal, { gain: 0.34, secondsScale: 1.7 });
    }
    const offsets = themeData.sound.arp.offsets;
    playVoice(step, 'chordArp', {
      name: 'squareArp',
      midi: themeData.root + offsets[s % offsets.length] + step.semitones,
      seconds: Math.min(0.4, step.seconds * 1.1),
      gain: themeData.sound.arp.gain,
    });
    if (s % 4 === 0) {
      const hz = s === 0 || s === 8 ? 146.8 : 110;
      playVoice(step, 'drums', { name: 'timpani', hz, seconds: 0.3, gain: 0.36 });
    }
    const rolling = bars === 4 ? step.bar % 4 === 3 : (step.bar % 8 === 3 || step.bar % 8 === 7);
    if (rolling && s >= 12) {
      playVoice(step, 'drums', {
        name: 'snare', hz: 1800, seconds: 0.07, gain: 0.14 + (s - 12) * 0.06,
      });
    }
  }

  /** Wickwell: plucked rope lead and arps over a barrel drum. */
  function scheduleWickwell(step, themeData, bars) {
    const s = step.step;
    playLead(step, themeData, 'pluck', { gain: 0.24, secondsScale: 1.7, bars });
    if (s % 2 === 0) {
      const bassOff = [0, 0, 7, 0, 3, 0, 7, 5][s >> 1];
      playBass(step, 'bass', themeData.root - 24 + bassOff, { gain: 0.32 });
    }
    const arpOff = [0, 3, 7, 10, 12, 10, 7, 3][s % 8];
    playVoice(step, 'chordArp', {
      name: 'pluckArp',
      midi: themeData.root + arpOff + step.semitones,
      seconds: Math.min(0.4, step.seconds * 1.1),
      gain: 0.14,
    });
    if (s % 4 === 0) {
      playVoice(step, 'drums', {
        name: 'barrelDrum', extra: { from: 185, to: 55 }, seconds: 0.24, gain: 0.42,
      });
    }
  }

  /** Clockloft: tower bells and ticking gears. */
  function scheduleClockloft(step, themeData, bars) {
    const s = step.step;
    playLead(step, themeData, 'bell', { gain: 0.22, secondsScale: 1.9, bars });
    if (s % 2 === 0) {
      const bassOff = [0, 0, 7, 0, 3, 0, 7, 8][s >> 1];
      playBass(step, 'bass', themeData.root - 24 + bassOff, { gain: 0.3, secondsScale: 1.35 });
    }
    const arpOff = [0, 3, 7, 8, 11, 8, 7, 3][s % 8];
    playVoice(step, 'chordArp', {
      name: 'towerBell',
      midi: themeData.root + arpOff + step.semitones,
      seconds: Math.min(0.4, step.seconds * 0.95),
      gain: 0.1,
    });
    if (s % 2 === 0) {
      const hz = s % 4 === 0 ? 1800 : 2400;
      playVoice(step, 'accentPerc', { name: 'tick', hz, seconds: 0.035, gain: 0.09 });
    }
    if (s === 0 || s === 8) {
      playVoice(step, 'drums', { name: 'kick', hz: 120, extra: { to: 45 }, seconds: 0.2, gain: 0.36 });
    }
  }

  /** Overwick: slow march, low brass and timpani 73.4/110. */
  function scheduleOverwick(step, themeData, bars) {
    const s = step.step;
    playLead(step, themeData, 'lowBrass', { gain: 0.22, secondsScale: 2.35, bars });
    if (s % 2 === 0) {
      const bassOff = [0, 0, 7, 0, 3, 0, 7, 5][s >> 1];
      playBass(step, 'lowBrass', themeData.root - 24 + bassOff, { gain: 0.28, secondsScale: 2.1 });
    }
    if (s === 0 || s === 8) {
      playVoice(step, 'chordArp', {
        name: 'fifth',
        midis: [themeData.root - 12 + step.semitones, themeData.root - 5 + step.semitones],
        seconds: Math.min(0.4, step.seconds * 3),
        gain: 0.13,
      });
    }
    if (s % 4 === 0) {
      const hz = s === 0 || s === 8 ? 73.4 : 110;
      playVoice(step, 'drums', { name: 'timpani', hz, seconds: 0.36, gain: 0.42 });
    }
  }

  /** Kilnmaw: stomps, saw lead and anvil on beats 2 and 4. */
  function scheduleKilnmaw(step, themeData, bars) {
    const s = step.step;
    playLead(step, themeData, 'sawLead', { gain: 0.21, secondsScale: 1.7, bars });
    if (s % 2 === 0) {
      const bassOff = [0, 1, 0, 3, 5, 3, 1, 0][s >> 1];
      playBass(step, 'bass', themeData.root - 24 + bassOff, { gain: 0.32 });
    }
    if (s === 0 || s === 8) {
      playVoice(step, 'chordArp', {
        name: 'fifth',
        midis: [themeData.root - 12 + step.semitones, themeData.root - 5 + step.semitones],
        seconds: Math.min(0.4, step.seconds * 2.5),
        gain: 0.14,
      });
    }
    if (s === 0 || s === 8) {
      playVoice(step, 'drums', {
        name: 'stomp', hz: 96, extra: { to: 34 }, seconds: 0.28, gain: 0.5,
      });
    }
    if (s === 4 || s === 12) {
      playVoice(step, 'drums', {
        name: 'kick', hz: 110, extra: { to: 38 }, seconds: 0.22, gain: 0.45,
      });
      playVoice(step, 'accentPerc', {
        name: 'anvil', hz: 740, extra: { ratios: [1, 1.41, 2.13] }, seconds: 0.24, gain: 0.16,
      });
    }
  }

  /** Grandwick: racing clock, bells and ticking gears. */
  function scheduleGrandwick(step, themeData, bars) {
    const s = step.step;
    playLead(step, themeData, 'bell', { gain: 0.22, secondsScale: 1.8, bars });
    if (s % 2 === 0) {
      const bassOff = [0, 0, 7, 0, 3, 0, 7, 8][s >> 1];
      playBass(step, 'bass', themeData.root - 24 + bassOff, { gain: 0.31, secondsScale: 1.35 });
    }
    const arpOff = [0, 3, 7, 8, 11, 8, 7, 3][s % 8];
    playVoice(step, 'chordArp', {
      name: 'towerBell',
      midi: themeData.root + arpOff + step.semitones,
      seconds: Math.min(0.4, step.seconds * 0.9),
      gain: 0.09,
    });
    if (s % 2 === 0) {
      const hz = s % 4 === 0 ? 1800 : 2400;
      playVoice(step, 'accentPerc', { name: 'tick', hz, seconds: 0.035, gain: 0.1 });
    }
    if (s % 4 === 0) {
      playVoice(step, 'drums', {
        name: 'kick', hz: 120, extra: { to: 45 }, seconds: 0.2, gain: 0.38,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Scheduler and pool plumbing
  // -------------------------------------------------------------------------

  const scheduler = createScheduler({
    ctx,
    onStep: (step) => {
      try {
        scheduleStep(step);
      } catch {
        errors += 1;
      }
    },
    onChange: (change) => {
      try {
        applyChange(change);
      } catch {
        errors += 1;
      }
    },
  });

  /**
   * Sets the music state. Unknown states and a repeat of the current request are ignored,
   * so a finished defeat never replays just because the game keeps asking for defeat.
   * @param {string} next a MusicState
   */
  function setState(next) {
    if (disposed || typeof next !== 'string' || !ENUMS.MusicState.includes(next)) return;
    if (next === wantedState) return;
    wantedState = next;
    holds.combatUntil = 0;
    holds.chainUntil = 0;
    requestCurrent();
  }

  /**
   * Changes only the scene fields that are present in `patch`.
   * In battle, sudden death and boss a new scene asks the scheduler for the new tune.
   * @param {{ arenaId?: string, bossId?: string, bossStage?: number, exposed?: boolean }|null} patch
   */
  function setScene(patch) {
    if (disposed || !patch || typeof patch !== 'object') return;
    let changed = false;
    let exposedChanged = false;
    if (patch.arenaId !== undefined && typeof patch.arenaId === 'string') {
      if (scene.arenaId !== patch.arenaId) {
        scene.arenaId = patch.arenaId;
        changed = true;
      }
    }
    if (patch.bossId !== undefined && typeof patch.bossId === 'string') {
      const id = knownBossId(patch.bossId);
      if (scene.bossId !== id) {
        scene.bossId = id;
        changed = true;
      }
    }
    if (patch.bossStage !== undefined) {
      const stage = clampStage(Number(patch.bossStage));
      if (scene.bossStage !== stage) {
        scene.bossStage = stage;
        changed = true;
      }
    }
    if (patch.exposed !== undefined) {
      const exposed = Boolean(patch.exposed);
      if (scene.exposed !== exposed) {
        scene.exposed = exposed;
        exposedChanged = true;
        changed = true;
      }
    }
    if (!changed) return;
    if (exposedChanged && section && (section.state === 'boss' || section.state === 'battle'
      || section.state === 'suddenDeath')) {
      const playing = scheduler.getStats().state;
      if (playing !== 'silent') {
        applyMix(section, section.layer, exposedActive(playing), nowSeconds());
      }
    }
    if (wantedState === 'battle' || wantedState === 'suddenDeath' || wantedState === 'boss') {
      requestCurrent();
    }
  }

  /**
   * Feeds game events to the layer holds. Only events heard while a battle actually plays count.
   * @param {object[]|null} events event list
   */
  function handleEvents(events) {
    if (disposed || !Array.isArray(events) || events.length === 0) return;
    try {
      const playing = scheduler.getStats().state;
      if (playing !== 'battle') return;
      const now = nowSeconds();
      let touched = false;
      for (const event of events) {
        if (!event || typeof event !== 'object') continue;
        const type = event.type;
        const combat = type === 'blast' || type === 'player_hurt' || type === 'crate_broken'
          || (type === 'bomb_pumped' && Number.isFinite(event.tier) && event.tier >= 2);
        if (combat) {
          holds.combatUntil = now + HOLDS.combat;
          touched = true;
        }
        const chain = (type === 'blast' && Number.isFinite(event.chainIndex) && event.chainIndex >= 3)
          || (type === 'chain_ended' && Number.isFinite(event.count) && event.count >= 3)
          || type === 'overcharged';
        if (chain) {
          holds.chainUntil = now + HOLDS.chain;
          touched = true;
        }
      }
      if (touched) refreshLayer(now);
    } catch {
      errors += 1;
    }
  }

  /** Runs the scheduler, cleans up faded buses and expired voices. Call every frame. */
  function update() {
    if (disposed) return;
    try {
      if (ctx) scheduler.update();
      const now = nowSeconds();
      for (let i = retired.length - 1; i >= 0; i--) {
        if (now >= retired[i].until) {
          disconnectSection(retired[i].section);
          retired.splice(i, 1);
        }
      }
      if (ctx) refreshLayer(now);
      if (pool) pool.update();
    } catch {
      errors += 1;
    }
  }

  /**
   * @returns {{ state: string, playing: boolean, voices: number, errors: number }}
   *   state and playing are the section that is actually sounding, not one still waiting for a bar line
   */
  function getStats() {
    try {
      const stats = scheduler.getStats();
      let voices = 0;
      if (pool && !disposed) voices = pool.stats().voices;
      return {
        state: stats.state,
        playing: stats.playing,
        voices,
        errors: stats.errors + errors,
      };
    } catch {
      errors += 1;
      return { state: 'silent', playing: false, voices: 0, errors };
    }
  }

  /** Stops everything now, without waiting for a bar line. Leaves no music node behind. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    try { scheduler.dispose(); } catch { /* ignore */ }
    disconnectSection(section);
    section = null;
    for (const item of retired) disconnectSection(item.section);
    retired = [];
    holds.combatUntil = 0;
    holds.chainUntil = 0;
    try { pool?.dispose(); } catch { /* ignore */ }
    pool = null;
  }

  return { setState, setScene, handleEvents, update, getStats, dispose };
}

export default createMusic;
