// FROZEN after CX1 (contracts v2). Imports nothing.
// Same bits on every engine: only + - * /, comparisons, Math.floor and Math.sqrt.
// There is no arctangent on purpose. Compare directions with dot products.
const TAU = 6.283185307179586;

/** Sine of an angle in turns (1 turn = 360 degrees). */
export function sinTurns(turns) {
  let u = turns - Math.floor(turns);
  let sign = 1;
  if (u >= 0.5) { u -= 0.5; sign = -1; }
  if (u > 0.25) u = 0.5 - u;
  const x = u * TAU;
  const q = x * x;
  return sign * x * (1 + q * (-1 / 6 + q * (1 / 120 + q * (-1 / 5040 + q * (1 / 362880
    + q * (-1 / 39916800 + q / 6227020800))))));
}

/** Cosine of an angle in turns. */
export const cosTurns = (turns) => sinTurns(turns + 0.25);

/** Length of a 2D vector. */
export const len2 = (x, z) => Math.sqrt(x * x + z * z);

/** Unit vector, or +x when the input is too short to have a direction. */
export function norm2(x, z) {
  const l = len2(x, z);
  return l < 1e-4 ? { x: 1, z: 0 } : { x: x / l, z: z / l };
}

/** Rotates a dir2 by an angle in turns. A quarter turn takes +x to +z. */
export function rotate2(v, turns) {
  const s = sinTurns(turns);
  const c = cosTurns(turns);
  return { x: v.x * c - v.z * s, z: v.x * s + v.z * c };
}
