import assert from 'node:assert/strict';
import { test } from 'node:test';
import { episodeBrief, latestEpisodeId, timelineContext, mergeTimelineEvidence } from '../client/src/timelineData.js';
import { prepareVitalSeries, envelopeSample, nearestPointIndex } from '../client/src/chartData.js';
import { buildPatientProfile } from '../client/src/profileData.js';

test('latest episode selection uses recorded chronology and never promotes unmarked diagnoses to primary', () => {
  assert.equal(latestEpisodeId([{ id: 'old', startDate: '2026-01-01' }, { id: 'latest', startDate: '2026-03-01' }]), 'latest');
  assert.equal(episodeBrief({ diagnoses: [{ diagnosis: 'Unmarked diagnosis' }] }).primary, 'Not marked in source');
  assert.equal(episodeBrief({ diagnoses: [{ diagnosis: 'Primary source diagnosis', isPrimary: true }] }).primary, 'Primary source diagnosis');
});

test('interactive timeline retains medication starts/stops without asserting diagnosis causality or pulling another episode', () => {
  const records = [{ patient: { episodeId: 'old', episode: { startDate: '2026-01-01', dateTo: '2026-01-31' }, diagnoses: [{ diagnosis: 'Recorded diagnosis', dateEntered: '2026-01-10' }], medications: [
    { medication: 'Temporally nearby', startDate: '2026-01-11', stopDate: '2026-01-20', status: 'DISCONTINUED' },
    { medication: 'Explicit link', indication: 'Recorded diagnosis', startDate: '2026-01-01', status: 'ACTIVE' },
    { medication: 'Undated order', status: 'PENDING' },
  ] } }, { patient: { episodeId: 'new', episode: { startDate: '2026-02-01' }, medications: [{ medication: 'Other episode', startDate: '2026-02-01' }] } }];
  const context = timelineContext('2026-01-10: Recorded diagnosis entered.', records);
  assert.equal(context.diagnoses[0].label, 'Recorded diagnosis');
  assert.equal(context.medications.length, 2);
  assert.match(context.medications.find((item) => item.medication === 'Temporally nearby').relationship, /indication not established/);
  assert.equal(context.medications.find((item) => item.medication === 'Temporally nearby').stopDate, '2026-01-20');
  assert.equal(context.medications.find((item) => item.medication === 'Explicit link').relationship, 'Explicit recorded indication');
  assert.equal(timelineContext('2027-01-01: Unmatched date.', records.filter((_, index) => index === 0)).medications.length, 0);
  assert.equal(timelineContext('2026-01-10: Inpatient episode started.', records, 0).diagnoses.length, 1);
  assert.ok(timelineContext('2026-01-11: Review event.', records, 0).medications.some((item) => item.medication === 'Temporally nearby'));
});

test('dense chart sampling bounds DOM points while preserving zero and extreme source readings', () => {
  const points = Array.from({ length: 6000 }, (_, index) => ({ name: 'Pulse', value: index === 900 ? 0 : index === 4500 ? 240 : 80 + index % 5, dateTime: new Date(Date.UTC(2026, 0, 1) + index * 60000).toISOString(), unit: '/min', episodeId: 'one' }));
  const prepared = prepareVitalSeries(points, 'Pulse');
  const sampled = envelopeSample(prepared, 200);
  assert.ok(sampled.length <= 200);
  assert.ok(sampled.some((point) => point.value === 0));
  assert.ok(sampled.some((point) => point.value === 240));
  assert.equal(sampled[0], prepared[0]);
  assert.equal(sampled.at(-1), prepared.at(-1));
  assert.equal(nearestPointIndex(prepared, prepared[3000].time + 1000), 3000);
});

test('duplicate records from overlapping visits do not multiply vital chart readings; different units stay separate', () => {
  const vital = { dateTime: '2026-01-01 10:00', measurements: [{ name: 'PULSE', value: '80', unit: '/min' }] };
  const profile = buildPatientProfile([{ patient: { episodeId: 'one', vitals: [vital] } }, { patient: { episodeId: 'two', vitals: [vital] } }]);
  assert.equal(profile.vitalReadings.length, 1);
  assert.equal(prepareVitalSeries([{ name: 'Temperature', value: 37, unit: 'C', dateTime: '2026-01-01' }, { name: 'Temperature', value: 98.6, unit: 'F', dateTime: '2026-01-01' }], 'Temperature').length, 2);
});

test('sampled note-derived timeline evidence enriches drill-down without another model call', () => {
  const base = [{ patient: { episodeId: 'one', episode: { startDate: '2026-01-01', dateTo: '2026-02-01' }, diagnoses: [], medications: [] } }];
  const enriched = mergeTimelineEvidence(base, [{ episodeId: 'one', diagnoses: [{ diagnosis: 'Note diagnosis', dateEntered: '2026-01-10' }], medications: [{ medication: 'Note medicine', startDate: '2026-01-10', indication: 'Note diagnosis', status: 'PENDING' }] }]);
  const context = timelineContext('2026-01-10: Note diagnosis.', enriched);
  assert.equal(context.diagnoses[0].label, 'Note diagnosis');
  assert.equal(context.medications[0].relationship, 'Explicit recorded indication');
  assert.equal(base[0].patient.diagnoses.length, 0);
});
