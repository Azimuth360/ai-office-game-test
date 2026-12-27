// Campaign registry in menu order, with unfinished campaign stubs filtered out.
import { deepFreeze } from '../contracts/constants.js';
import fuseGauntlet from './fuse-gauntlet.js';
import demolitionRush from './demolition-rush.js';
import grandwicksClockloft from './grandwicks-clockloft.js';

/** Every finished campaign, frozen and ordered for the campaign menu. */
export const campaignRegistry = deepFreeze(
  [fuseGauntlet, demolitionRush, grandwicksClockloft].filter(
    (campaign) => campaign !== null && campaign !== undefined,
  ),
);
