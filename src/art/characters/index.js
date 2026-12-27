// Character registry used by the actors view: id -> { spec, tell }.
import { spec as tuggsSpec, tell as tuggsTell } from './tuggs.js';
import { spec as piplaSpec, tell as piplaTell } from './pipla.js';
import { spec as moxSpec, tell as moxTell } from './mox.js';
import { spec as dobSpec, tell as dobTell } from './dob.js';
import { spec as fennSpec, tell as fennTell } from './fenn.js';
import { spec as gildySpec, tell as gildyTell } from './gildy.js';

/** @type {Record<string, { spec: Function, tell: Function }>} */
export const CHARACTERS = Object.freeze({
  tuggs: Object.freeze({ spec: tuggsSpec, tell: tuggsTell }),
  pipla: Object.freeze({ spec: piplaSpec, tell: piplaTell }),
  mox: Object.freeze({ spec: moxSpec, tell: moxTell }),
  dob: Object.freeze({ spec: dobSpec, tell: dobTell }),
  fenn: Object.freeze({ spec: fennSpec, tell: fennTell }),
  gildy: Object.freeze({ spec: gildySpec, tell: gildyTell }),
});
