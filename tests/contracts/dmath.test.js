import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cosTurns, len2, norm2, rotate2, sinTurns,
} from '../../src/contracts/dmath.js';
import { hashState } from '../../src/contracts/types.js';

test('sinTurns and cosTurns stay within 1e-8 of Math.sin and Math.cos over 10,000 angles', () => {
  const TAU = Math.PI * 2;
  let negatives = 0;
  for (let i = 0; i < 10000; i++) {
    const turns = ((i * 2654435761 % 2000001) / 100000 - 1000) + (i % 7) * 0.1234567;
    if (turns < 0) negatives += 1;
    const sine = sinTurns(turns);
    const cosine = cosTurns(turns);
    assert.ok(
      Math.abs(sine - Math.sin(turns * TAU)) <= 1e-8,
      `sinTurns(${turns}) = ${sine}, expected ${Math.sin(turns * TAU)}`,
    );
    assert.ok(
      Math.abs(cosine - Math.cos(turns * TAU)) <= 1e-8,
      `cosTurns(${turns}) = ${cosine}, expected ${Math.cos(turns * TAU)}`,
    );
  }
  assert.ok(negatives > 0, 'the angle sample includes negative turns');
});

test('norm2 returns +x for a zero vector and rotate2 turns +x to +z in a quarter turn', () => {
  assert.deepEqual(norm2(0, 0), { x: 1, z: 0 });
  assert.deepEqual(norm2(0.00001, 0), { x: 1, z: 0 });
  assert.ok(Math.abs(len2(3, 4) - 5) <= 1e-12);

  const rotated = rotate2({ x: 1, z: 0 }, 0.25);
  assert.ok(Math.abs(rotated.x - 0) <= 1e-8, `rotated.x = ${rotated.x}`);
  assert.ok(Math.abs(rotated.z - 1) <= 1e-8, `rotated.z = ${rotated.z}`);
});

test('the hash of 1,000 deterministic outputs matches the stored value', () => {
  const outputs = Array.from({ length: 1000 }, (_, i) => sinTurns((i - 500) / 997));
  assert.equal(outputs.length, 1000);
  assert.equal(hashState(outputs), '285edbfd');
});
