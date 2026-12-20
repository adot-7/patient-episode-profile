import assert from 'node:assert/strict';
import { test } from 'node:test';
import { envelopeSample } from '../client/src/v2/vitalSampling.js';

test('dense vital sampling retains original observations, endpoints, zero and extremes', () => {
  const points = Array.from({ length: 2000 }, (_, index) => ({ time: index * 60_000, value: 70 }));
  points[501].value = 0;
  points[1201].value = 240;
  const sampled = envelopeSample(points, 200);
  assert.ok(sampled.length <= 200);
  assert.equal(sampled[0], points[0]);
  assert.equal(sampled.at(-1), points.at(-1));
  assert.ok(sampled.includes(points[501]));
  assert.ok(sampled.includes(points[1201]));
  assert.ok(sampled.every((point, index) => points.includes(point)
    && (!index || sampled[index - 1].time < point.time)));
});
