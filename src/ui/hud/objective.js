// Objective pills and boss bar panel, mounted inside the HUD.
// Every node is created once here; update() only changes displayed values.

import { setClass, setHidden, setText } from '../dom.js';
import {
  attackName, bossName, formatTime, objectiveGoal,
} from '../campaign/format.js';

/** @param {*} value candidate object */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** @param {*} value non-negative finite number */
function nonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

/** @param {*} value non-negative whole number */
function wholeNumber(value) {
  return Math.floor(nonNegative(value));
}

/** @param {*} value candidate string */
function textValue(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * Builds the objective/boss-bar panel.
 *
 * @param {object} ctx UI context from router.js
 * @returns {{root: object, refresh: Function, update: Function, handleEvents: Function}}
 *   panel factory shape
 */
export function createObjectivePanel(ctx) {
  const root = ctx.el('div', 'ui-objective');
  root.hidden = true;

  const pill = ctx.el('div', 'ui-objective__pill');
  pill.hidden = true;
  const goalNode = ctx.el('span', 'ui-objective__goal');
  const progressNode = ctx.el('span', 'ui-objective__progress');
  progressNode.hidden = true;
  const timerNode = ctx.el('span', 'ui-objective__timer');
  timerNode.hidden = true;
  const hurryNode = ctx.el('span', 'ui-objective__hurry', 'Hurry');
  hurryNode.hidden = true;
  pill.append(goalNode, progressNode, timerNode, hurryNode);

  const bossRow = ctx.el('div', 'ui-objective__boss');
  bossRow.hidden = true;
  const bossHeader = ctx.el('div', 'ui-objective__boss-header');
  const bossNameNode = ctx.el('span', 'ui-objective__boss-name');
  const stageNodes = ctx.el('span', 'ui-objective__boss-stages');
  const notches = [];
  for (let index = 0; index < 3; index += 1) {
    const notch = ctx.el('span', 'ui-objective__boss-notch', '\u25C7');
    notch.setAttribute('aria-hidden', 'true');
    notches.push(notch);
    stageNodes.appendChild(notch);
  }
  bossHeader.append(bossNameNode, stageNodes);

  const hpBar = ctx.el('div', 'ui-objective__boss-hp-bar ui-objective__boss-bar');
  const hpFill = ctx.el('span', 'ui-objective__boss-hp-fill ui-objective__boss-fill');
  hpFill.style.width = '0%';
  hpBar.appendChild(hpFill);
  const hpText = ctx.el('span', 'ui-objective__boss-hp-text');
  const exposedNode = ctx.el('span', 'ui-objective__boss-exposed', 'Exposed');
  exposedNode.hidden = true;
  const attackNode = ctx.el('span', 'ui-objective__boss-attack');
  attackNode.hidden = true;
  bossRow.append(bossHeader, hpBar, hpText, exposedNode, attackNode);

  root.append(pill, bossRow);

  let lastModel = {};

  /** Finds the boss id for a boss objective from the boss state or the campaign stage. */
  function resolveBossId(stateObj, viewObj) {
    const boss = isObject(stateObj) ? stateObj.boss : null;
    if (isObject(boss) && typeof boss.bossId === 'string' && boss.bossId !== '') {
      return boss.bossId;
    }
    const campaigns = isObject(lastModel) && Array.isArray(lastModel.campaigns)
      ? lastModel.campaigns
      : [];
    const campaignId = isObject(viewObj) ? viewObj.campaignId : null;
    const stageIndex = isObject(viewObj) ? viewObj.stage : 0;
    if (typeof campaignId !== 'string') return null;
    const campaign = campaigns.find((entry) => isObject(entry) && entry.id === campaignId);
    if (!campaign) return null;
    const stages = Array.isArray(campaign.stages) ? campaign.stages : [];
    const stage = Number.isInteger(stageIndex) ? stages[stageIndex] : null;
    if (isObject(stage) && typeof stage.bossId === 'string') return stage.bossId;
    return typeof campaign.bossId === 'string' ? campaign.bossId : null;
  }

  function updateObjective(objective, resolvedBossId) {
    const hasObjective = isObject(objective);
    setHidden(pill, !hasObjective);
    if (!hasObjective) {
      setText(goalNode, '');
      setText(progressNode, '');
      setHidden(progressNode, true);
      setText(timerNode, '');
      setHidden(timerNode, true);
      setText(hurryNode, '');
      setHidden(hurryNode, true);
      setClass(pill, 'ui-objective__pill--hurry', false);
      setClass(root, 'ui-objective--hurry', false);
      return;
    }

    const kind = typeof objective.kind === 'string' ? objective.kind : '';
    const targetValue = wholeNumber(objective.target);
    const progressValue = wholeNumber(objective.progress);
    setText(goalNode, objectiveGoal(kind, {
      target: targetValue,
      bossId: objective.bossId ?? resolvedBossId,
    }));
    const isDemolish = kind === 'demolish';
    setText(progressNode, isDemolish ? `${progressValue} / ${targetValue}` : '');
    setHidden(progressNode, !isDemolish);

    const rawTicksLeft = objective.ticksLeft;
    const hasTicks = rawTicksLeft !== null
      && rawTicksLeft !== undefined
      && Number.isFinite(Number(rawTicksLeft));
    const ticksLeft = hasTicks ? Math.max(0, Number(rawTicksLeft)) : 0;
    setText(timerNode, hasTicks ? formatTime(ticksLeft) : '');
    setHidden(timerNode, !hasTicks);
    const hurry = hasTicks && ticksLeft <= 600;
    setText(hurryNode, hurry ? 'Hurry' : '');
    setHidden(hurryNode, !hurry);
    setClass(pill, 'ui-objective__pill--hurry', hurry);
    setClass(root, 'ui-objective--hurry', hurry);
  }

  function updateBoss(boss) {
    const hasBoss = isObject(boss);
    setHidden(bossRow, !hasBoss);
    if (!hasBoss) {
      setText(bossNameNode, '');
      setText(hpText, '');
      setText(exposedNode, '');
      setHidden(exposedNode, true);
      setText(attackNode, '');
      setHidden(attackNode, true);
      setClass(bossRow, 'ui-objective__boss--exposed', false);
      setClass(bossRow, 'ui-objective__boss--telegraph', false);
      for (let index = 0; index < notches.length; index += 1) {
        setClass(notches[index], 'ui-objective__boss-notch--filled', false);
        setClass(notches[index], 'ui-objective__boss-notch--current', false);
        setText(notches[index], '\u25C7');
      }
      if (hpFill.style.width !== '0%') hpFill.style.width = '0%';
      return;
    }

    const bossId = textValue(boss.bossId);
    setText(bossNameNode, bossName(bossId) || 'Boss');
    const hp = wholeNumber(boss.hp);
    const maxHp = wholeNumber(boss.maxHp);
    setText(hpText, `${hp} / ${maxHp}`);
    const percent = maxHp > 0 ? Math.max(0, Math.min(100, (hp / maxHp) * 100)) : 0;
    const widthText = `${Math.round(percent * 100) / 100}%`;
    if (hpFill.style.width !== widthText) hpFill.style.width = widthText;

    const rawStage = wholeNumber(boss.stage);
    const currentStage = Math.min(2, rawStage);
    for (let index = 0; index < notches.length; index += 1) {
      const filled = index <= currentStage;
      setText(notches[index], filled ? '\u25C6' : '\u25C7');
      setClass(notches[index], 'ui-objective__boss-notch--filled', filled);
      setClass(notches[index], 'ui-objective__boss-notch--current', index === currentStage);
    }

    const exposed = boss.phase === 'exposed';
    setText(exposedNode, exposed ? 'Exposed' : '');
    setHidden(exposedNode, !exposed);
    setClass(bossRow, 'ui-objective__boss--exposed', exposed);

    const telegraph = boss.phase === 'telegraph';
    const name = attackName(boss.attack);
    const warning = telegraph && name ? `Warning: ${name}` : '';
    setText(attackNode, warning);
    setHidden(attackNode, warning === '');
    setClass(bossRow, 'ui-objective__boss--telegraph', telegraph);
  }

  /**
   * Refreshes model facts used to resolve boss names.
   *
   * @param {object|null} model current UI model
   * @returns {void}
   */
  function refresh(model) {
    lastModel = isObject(model) ? model : {};
  }

  /**
   * Updates the panel from the current simulation state and match view.
   *
   * @param {object|null} state SimState-shaped object
   * @param {object|null} view MatchView-shaped object
   * @returns {void}
   */
  function update(state, view) {
    const stateObj = isObject(state) ? state : {};
    const viewObj = isObject(view) ? view : {};
    const objective = isObject(viewObj.objective) ? viewObj.objective : null;
    const boss = isObject(stateObj.boss) ? stateObj.boss : null;

    const hasObjective = objective !== null;
    const resolvedBossId = objective && objective.kind === 'boss' && objective.bossId === undefined
      ? resolveBossId(stateObj, viewObj)
      : null;
    updateObjective(objective, resolvedBossId);
    updateBoss(boss);
    setHidden(root, !hasObjective && !boss);
  }

  /**
   * Accepts contract events for the HUD interface. Display is derived from state/view.
   *
   * @param {object[]} events validated contract events
   * @returns {void}
   */
  function handleEvents(events) {
    if (!Array.isArray(events)) return;
  }

  return {
    root,
    refresh,
    update,
    handleEvents,
  };
}

export default createObjectivePanel;
