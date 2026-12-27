// Campaign screen: campaign list, stage path and stage-clear/unlock view.
// Every campaign and profile fact arrives through the model, so this file never
// imports campaign or match data.

import { ARENA_NAMES } from '../../contracts/constants.js';
import { createMenu } from '../menu.js';
import { clearChildren, setHidden, setText } from '../dom.js';
import {
  isCleared, isUnlocked, nextStage, starsFor, totals,
} from './progress.js';
import {
  formatTime, humanizeName, objectiveGoal, rewardWords, starShapes, starWords, unlockLine,
} from './format.js';

const MEDAL_LABELS = Object.freeze({
  swift: 'Swift',
  untouched: 'Untouched',
  chain: 'Chain',
  bonk: 'Bonk',
  wrecker: 'Wrecker',
});

/** @param {*} value candidate object */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** @param {*} value candidate array */
function asArray(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * Reads the current model through ctx, tolerating a missing model reader.
 *
 * @param {object} ctx UI context
 * @returns {object} model object
 */
function readModel(ctx) {
  if (ctx && typeof ctx.getModel === 'function') {
    const model = ctx.getModel();
    if (isObject(model)) return model;
  }
  return {};
}

/** @param {object} model safe campaigns array */
function campaignsOf(model) {
  return asArray(model.campaigns).filter(isObject);
}

/** @param {object} model safe profile */
function profileOf(model) {
  return isObject(model.profile) ? model.profile : null;
}

/**
 * Reads the coming-soon stage id set from the model.
 *
 * @param {object} model current UI model
 * @returns {Set<string>} coming-soon stage ids
 */
function comingSoonOf(model) {
  const ids = asArray(model.comingSoon).filter((id) => typeof id === 'string' && id !== '');
  return new Set(ids);
}

/**
 * State word for a campaign row.
 *
 * @param {object} campaign CampaignDef
 * @param {object|null} profile ProfileState
 * @returns {'Locked'|'Complete'|'In progress'|'New'} state word
 */
function campaignStateWord(campaign, profile) {
  if (!isUnlocked(campaign, profile)) return 'Locked';
  const stages = asArray(campaign.stages).filter(isObject);
  if (stages.length === 0) return 'New';
  const cleared = stages.filter((stage) => isCleared(stage, profile)).length;
  if (cleared === 0) return 'New';
  if (cleared === stages.length) return 'Complete';
  return 'In progress';
}

/**
 * Builds the campaign screen.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createCampaignScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-campaign');
  const heading = ctx.el('h1', 'ui-heading', 'Campaign');

  const listView = ctx.el('div', 'ui-campaign__list');
  const comingSoon = ctx.el('p', 'ui-campaign__empty', 'Campaigns are coming soon');
  const listScroll = ctx.el('div', 'ui-campaign__scroll');
  const listMenu = createMenu(ctx);
  listScroll.appendChild(listMenu.root);
  listView.append(comingSoon, listScroll);

  const pathView = ctx.el('div', 'ui-campaign__path');
  const pathHeader = ctx.el('div', 'ui-campaign__path-header');
  const pathName = ctx.el('h2', 'ui-subheading ui-campaign__path-name');
  const pathTagline = ctx.el('p', 'ui-campaign__tagline');
  pathHeader.append(pathName, pathTagline);
  const pathScroll = ctx.el('div', 'ui-campaign__scroll ui-campaign__path-scroll');
  const pathMenu = createMenu(ctx, { className: 'ui-campaign__path-menu' });
  pathScroll.appendChild(pathMenu.root);
  pathView.append(pathHeader, pathScroll);
  setHidden(pathView, true);

  const clearView = ctx.el('div', 'ui-campaign__clear');
  const clearTitle = ctx.el('h2', 'ui-subheading ui-campaign__clear-title');
  const clearStage = ctx.el('div', 'ui-campaign__clear-stage');
  const clearStars = ctx.el('div', 'ui-campaign__stars');
  const clearMedals = ctx.el('div', 'ui-campaign__medals');
  const clearTime = ctx.el('div', 'ui-campaign__time');
  const clearUnlocks = ctx.el('div', 'ui-campaign__unlocks');
  const clearMenu = createMenu(ctx, { className: 'ui-campaign__clear-menu' });
  clearView.append(
    clearTitle, clearStage, clearStars, clearMedals, clearTime, clearUnlocks, clearMenu.root,
  );
  setHidden(clearView, true);

  root.append(heading, listView, pathView, clearView);

  let model = readModel(ctx);
  let view = 'list';
  let selectedCampaignId = null;
  let clearData = null;
  let activeUnlockKeys = [];
  /** @type {Set<string>} unlocks already shown during this screen's session */
  const shownUnlocks = new Set();

  /** Tells the UI shell that the clear view was left so a finished match can be put away. */
  function notifyClearLeft() {
    if (typeof ctx.notifyCampaignClearLeave === 'function') ctx.notifyCampaignClearLeave();
  }

  /**
   * Back from the list always means Mode Select. After a stage the router's history still ends
   * with that stage's lobby, so going one step back would open it again.
   */
  function leaveList() {
    ctx.go('modeSelect');
  }

  /** Finds one campaign by id in the current model. */
  function findCampaign(id) {
    if (typeof id !== 'string') return null;
    return campaignsOf(model).find((campaign) => campaign.id === id) ?? null;
  }

  /** Reloads model facts from ctx when no explicit model is supplied. */
  function syncModel(nextModel) {
    if (isObject(nextModel)) model = nextModel;
    else model = readModel(ctx);
  }

  function renderList(options = {}) {
    const list = campaignsOf(model);
    const profile = profileOf(model);
    setHidden(comingSoon, list.length > 0);
    setHidden(listScroll, false);
    const items = list.map((campaign, index) => {
      const stateWord = campaignStateWord(campaign, profile);
      const locked = stateWord === 'Locked';
      const total = totals(campaign, profile);
      const name = typeof campaign.name === 'string' && campaign.name !== ''
        ? campaign.name
        : 'Campaign';
      const tagline = typeof campaign.tagline === 'string' ? campaign.tagline : '';
      const hint = locked
        ? (tagline ? `${tagline} \u00B7 Finish another campaign first` : 'Finish another campaign first')
        : tagline;
      return {
        id: `campaign:${typeof campaign.id === 'string' ? campaign.id : index}`,
        label: name,
        kind: 'action',
        value: `${total.earned} / ${total.possible} stars \u00B7 ${stateWord}`,
        hint,
        disabled: locked,
        onConfirm: () => openPath(campaign),
      };
    });
    items.push({
      id: 'back',
      label: 'Back',
      kind: 'action',
      onConfirm: leaveList,
    });
    listMenu.setItems(items);
    if (options.resetFocus) {
      listMenu.resetFocus();
      if (typeof options.focusId === 'string') {
        const focusIndex = list.findIndex((campaign) => campaign.id === options.focusId);
        if (focusIndex > 0) listMenu.focus(focusIndex);
      }
    }
  }

  function showList(focusId = null) {
    const wasClear = view === 'clear';
    view = 'list';
    clearData = null;
    activeUnlockKeys = [];
    pathMenu.setItems([]);
    clearMenu.setItems([]);
    setHidden(listView, false);
    setHidden(pathView, true);
    setHidden(clearView, true);
    renderList({ resetFocus: true, focusId });
    if (wasClear) notifyClearLeft();
  }

  /** Picks the readable arena name with a safe fallback. */
  function arenaNameOf(stage) {
    const id = typeof stage.arenaId === 'string' ? stage.arenaId : '';
    if (ARENA_NAMES[id]) return ARENA_NAMES[id];
    const words = humanizeName(id);
    return words || 'Unknown arena';
  }

  /** Formats the rewards a stage still has to earn for the current profile. */
  function rewardsText(stage, profile) {
    const rewards = asArray(stage.rewards).filter((key) => typeof key === 'string' && key !== '');
    if (rewards.length === 0) return 'Rewards: none';
    const unlocked = isObject(profile) && Array.isArray(profile.unlocked)
      ? profile.unlocked
      : [];
    const remaining = rewards.filter((key) => !unlocked.includes(key));
    if (remaining.length === 0) return 'Rewards: all earned';
    return `Rewards: ${remaining.map(rewardWords).filter(Boolean).join(', ')}`;
  }

  /** Emits the three lobby commands for a stage and opens the lobby. */
  function chooseStage(campaign, stageIndex, stage) {
    const leavingClear = view === 'clear';
    const campaignId = typeof campaign.id === 'string' ? campaign.id : '';
    const arenaId = typeof stage.arenaId === 'string' ? stage.arenaId : null;
    ctx.emit({
      type: 'lobby',
      lobby: { type: 'setCampaign', seat: null, value: campaignId },
    });
    ctx.emit({
      type: 'lobby',
      lobby: { type: 'setStage', seat: null, value: stageIndex },
    });
    ctx.emit({
      type: 'lobby',
      lobby: { type: 'setArena', seat: null, value: arenaId },
    });
    ctx.go('lobby');
    if (leavingClear) notifyClearLeft();
  }

  function renderPath(resetFocus = false) {
    const campaign = findCampaign(selectedCampaignId);
    if (!campaign) {
      showList();
      return;
    }
    const profile = profileOf(model);
    const comingSoon = comingSoonOf(model);
    const stages = asArray(campaign.stages);
    const continueIndex = nextStage(campaign, profile);
    const items = [];
    const stagePositions = new Map();

    stages.forEach((stage, stageIndex) => {
      if (!isObject(stage)) return;
      const locked = stageIndex > 0 && !isCleared(stages[stageIndex - 1], profile);
      const soon = typeof stage.id === 'string' && comingSoon.has(stage.id);
      const stars = starsFor(profile, stage);
      const title = typeof stage.title === 'string' && stage.title !== ''
        ? stage.title
        : `Stage ${stageIndex + 1}`;
      const isContinue = stageIndex === continueIndex && continueIndex > 0;
      const label = `${stageIndex + 1}. ${title}${isContinue ? ' \u2014 Continue' : ''}`;
      const goal = objectiveGoal(stage.objective, {
        target: stage.target,
        clockTicks: stage.clockTicks,
        bossId: stage.bossId ?? campaign.bossId,
      });
      const hintParts = [
        arenaNameOf(stage),
        goal,
        `Par ${formatTime(stage.parTicks)}`,
        rewardsText(stage, profile),
      ];
      if (soon) hintParts.push('Coming soon');
      if (locked) hintParts.push('Clear the previous stage first');
      stagePositions.set(stageIndex, items.length);
      items.push({
        id: `stage:${typeof stage.id === 'string' ? stage.id : stageIndex}`,
        label,
        kind: 'action',
        value: `${starShapes(stars)} \u00B7 ${starWords(stars)}`,
        hint: hintParts.join(' \u00B7 '),
        disabled: locked || soon,
        onConfirm: () => chooseStage(campaign, stageIndex, stage),
      });
    });

    items.push({
      id: 'back',
      label: 'Back',
      kind: 'action',
      onConfirm: () => showList(selectedCampaignId),
    });

    const title = typeof campaign.name === 'string' && campaign.name !== ''
      ? campaign.name
      : 'Campaign';
    setText(pathName, title);
    const tagline = typeof campaign.tagline === 'string' ? campaign.tagline : '';
    setText(pathTagline, tagline);
    setHidden(pathTagline, tagline === '');

    pathMenu.setItems(items);
    if (resetFocus) {
      pathMenu.resetFocus();
      const focusStage = continueIndex >= 0 ? continueIndex : 0;
      let focusPosition = stagePositions.get(focusStage) ?? 0;
      if (items[focusPosition] && items[focusPosition].disabled) {
        const firstEnabled = items.findIndex((item) => !item.disabled);
        focusPosition = firstEnabled >= 0 ? firstEnabled : 0;
      }
      if (focusPosition > 0) pathMenu.focus(focusPosition);
    }
  }

  function openPath(campaign, resetFocus = true) {
    if (!isObject(campaign)) return;
    const wasClear = view === 'clear';
    selectedCampaignId = typeof campaign.id === 'string' ? campaign.id : null;
    view = 'path';
    clearData = null;
    activeUnlockKeys = [];
    listMenu.setItems([]);
    clearMenu.setItems([]);
    setHidden(listView, true);
    setHidden(pathView, false);
    setHidden(clearView, true);
    renderPath(resetFocus);
    if (wasClear) notifyClearLeft();
  }

  /** Emits the stage choice for the next or repeated stage, if it still exists. */
  function chooseStageAt(stageIndex) {
    const campaign = findCampaign(selectedCampaignId ?? (clearData && clearData.campaignId));
    if (!campaign) return;
    const stages = asArray(campaign.stages);
    const stage = stages[stageIndex];
    if (!isObject(stage)) return;
    chooseStage(campaign, stageIndex, stage);
  }

  function replayStageAction() {
    if (!isObject(clearData)) return;
    chooseStageAt(clearData.stage);
  }

  function nextStageAction() {
    if (!isObject(clearData)) return;
    chooseStageAt(clearData.stage + 1);
  }

  function stagePathAction() {
    const campaignId = clearData && clearData.campaignId
      ? clearData.campaignId
      : selectedCampaignId;
    const campaign = findCampaign(campaignId);
    if (campaign) openPath(campaign, true);
    else showList();
  }

  function enterClear(payload) {
    const result = payload.result;
    const rawStars = Number(payload.stars);
    const stars = Number.isInteger(rawStars) && rawStars >= 0 && rawStars <= 3 ? rawStars : 0;
    const campaignId = typeof result.campaignId === 'string' ? result.campaignId : null;
    const stageIndex = Number.isInteger(result.stage) && result.stage >= 0 ? result.stage : 0;
    clearData = {
      result,
      stars,
      campaignId,
      stage: stageIndex,
      cleared: result.cleared === true,
    };
    if (typeof campaignId === 'string') selectedCampaignId = campaignId;
    const fresh = [];
    for (const key of asArray(payload.unlocked)) {
      if (typeof key !== 'string' || key === '') continue;
      if (shownUnlocks.has(key)) continue;
      shownUnlocks.add(key);
      fresh.push(key);
    }
    activeUnlockKeys = fresh;
    view = 'clear';
    listMenu.setItems([]);
    pathMenu.setItems([]);
    setHidden(listView, true);
    setHidden(pathView, true);
    setHidden(clearView, false);
    renderClear(true);
  }

  function renderClear(resetFocus = false) {
    if (!isObject(clearData)) {
      showList();
      return;
    }
    const { result, stars, cleared, campaignId, stage: stageIndex } = clearData;
    const comingSoon = comingSoonOf(model);
    const campaign = findCampaign(campaignId) ?? findCampaign(selectedCampaignId);
    const stages = campaign ? asArray(campaign.stages) : [];
    const stage = isObject(stages[stageIndex]) ? stages[stageIndex] : null;

    setText(clearTitle, cleared ? 'Stage clear' : 'So close');
    const stageTitle = stage && typeof stage.title === 'string' && stage.title !== ''
      ? stage.title
      : `Stage ${stageIndex + 1}`;
    setText(clearStage, stageTitle);
    setText(clearStars, `${starShapes(stars)} \u00B7 ${starWords(stars)}`);

    const medals = asArray(result.medals)
      .filter((medal) => typeof medal === 'string' && medal !== '')
      .map((medal) => MEDAL_LABELS[medal] ?? humanizeName(medal) ?? medal);
    setText(clearMedals, medals.length > 0 ? `Medals: ${medals.join(', ')}` : 'Medals: none');

    const rawTicks = Number(result.ticks);
    const ticks = Number.isFinite(rawTicks) && rawTicks >= 0 ? rawTicks : 0;
    const rawPar = stage ? Number(stage.parTicks) : NaN;
    const parText = Number.isFinite(rawPar) && rawPar >= 0
      ? ` \u00B7 Par ${formatTime(rawPar)}`
      : '';
    setText(clearTime, `Time ${formatTime(ticks)}${parText}`);

    clearChildren(clearUnlocks);
    for (const key of activeUnlockKeys) {
      const line = unlockLine(key);
      if (line === '') continue;
      clearUnlocks.appendChild(ctx.el('div', 'ui-campaign__unlock', line));
    }

    const items = [];
    if (cleared) {
      const nextStage = isObject(stages[stageIndex + 1]) ? stages[stageIndex + 1] : null;
      const hasNext = nextStage !== null;
      if (hasNext) {
        const nextSoon = typeof nextStage.id === 'string' && comingSoon.has(nextStage.id);
        items.push({
          id: 'next',
          label: 'Next stage',
          kind: 'action',
          disabled: nextSoon,
          hint: nextSoon ? 'Coming soon' : '',
          onConfirm: () => nextStageAction(),
        });
      } else {
        items.push({
          id: 'complete',
          label: 'Campaign complete',
          kind: 'action',
          onConfirm: () => showList(clearData ? clearData.campaignId : null),
        });
      }
      items.push({
        id: 'again',
        label: 'Play again',
        kind: 'action',
        onConfirm: () => replayStageAction(),
      });
      items.push({
        id: 'path',
        label: 'Stage path',
        kind: 'action',
        onConfirm: () => stagePathAction(),
      });
    } else {
      items.push({
        id: 'retry',
        label: 'Try again',
        kind: 'action',
        onConfirm: () => replayStageAction(),
      });
      items.push({
        id: 'path',
        label: 'Stage path',
        kind: 'action',
        onConfirm: () => stagePathAction(),
      });
    }
    clearMenu.setItems(items);
    if (resetFocus) {
      clearMenu.resetFocus();
      const focused = items[clearMenu.getFocusIndex()];
      if (focused && focused.disabled) {
        const firstEnabled = items.findIndex((item) => !item.disabled);
        if (firstEnabled >= 0) clearMenu.focus(firstEnabled);
      }
    }
  }

  function renderCurrent() {
    if (view === 'clear') {
      renderClear(false);
      return;
    }
    if (view === 'path') {
      renderPath(false);
      return;
    }
    renderList();
  }

  return {
    root,
    enter(data) {
      const currentModel = readModel(ctx);
      if (Object.keys(currentModel).length > 0) model = currentModel;
      const payload = isObject(data) ? data : {};
      if (isObject(payload.result)) {
        enterClear(payload);
        return;
      }
      if (typeof payload.campaignId === 'string') {
        const campaign = findCampaign(payload.campaignId);
        if (campaign) {
          openPath(campaign, true);
          return;
        }
      }
      showList();
    },
    leave() {},
    onIntent(intent, deviceId) {
      if (view === 'clear') {
        if (intent === 'back') {
          stagePathAction();
          return;
        }
        clearMenu.handleIntent(intent, deviceId ?? null);
        return;
      }
      if (view === 'path') {
        if (intent === 'back') {
          showList(selectedCampaignId);
          return;
        }
        pathMenu.handleIntent(intent, deviceId ?? null);
        return;
      }
      if (intent === 'back') {
        leaveList();
        return;
      }
      listMenu.handleIntent(intent, deviceId ?? null);
    },
    refresh(nextModel) {
      syncModel(nextModel);
      renderCurrent();
    },
  };
}

export default createCampaignScreen;
