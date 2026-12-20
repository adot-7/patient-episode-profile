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

test('vitals group by name across unit spellings; core vitals first, one-off measurements to a table', async () => {
  const { groupVitals } = await import('../client/src/v2/vitalSampling.js');
  const rows = [
    { name: 'PULSE', unit: '', value: '72', dateTime: '2026-09-03T14:02' }, { name: 'PULSE', unit: 'bpm', value: '78', dateTime: '2026-08-26T14:00' },
    { name: 'PULSE', unit: '/min', value: '56', dateTime: '2026-07-20T10:38' }, { name: 'HEIGHT', unit: 'in', value: '60', dateTime: '2026-08-26T10:00' },
    { name: 'BLOOD PRESSURE', unit: 'mmHg', value: '120/80', dateTime: '2026-09-28T06:37' },
  ];
  const { charts, other } = groupVitals(rows);
  assert.deepEqual(charts.map((group) => group.key), ['blood pressure', 'pulse']);
  assert.equal(charts[1].rows.length, 3);
  assert.ok(charts[1].rows.every((row) => row.unit));
  assert.deepEqual(other.map((group) => group.key), ['height']);
});
