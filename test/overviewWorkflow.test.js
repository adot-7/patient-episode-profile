import assert from 'node:assert/strict';
import { test } from 'node:test';
import { episodeBrief, episodeNumbers, latestEpisodeId, latestEpisodeIds, compareEpisodes, episodeStartDateTime, timelineContext, mergeTimelineEvidence } from '../client/src/timelineData.js';
import { prepareVitalSeries, envelopeSample, nearestPointIndex } from '../client/src/chartData.js';
import { buildPatientProfile } from '../client/src/profileData.js';

test('latest episode selection uses recorded chronology and never promotes unmarked diagnoses to primary', () => {
  assert.equal(latestEpisodeId([{ id: 'old', startDate: '2026-01-01' }, { id: 'latest', startDate: '2026-03-01' }]), 'latest');
  assert.equal(episodeBrief({ diagnoses: [{ diagnosis: 'Unmarked diagnosis' }] }).primary, 'Not marked in source');
  assert.equal(episodeBrief({ diagnoses: [{ diagnosis: 'Primary source diagnosis', isPrimary: true }] }).primary, 'Primary source diagnosis');
});

test('friendly episode numbers are stable chronological ordinals and do not display source visit IDs', () => {
  const visits = [{ id: 'source-undated' }, { id: 'source-latest', startDate: '2026-03-01' }, { id: 'source-old', startDate: '2025-01-01' }, { id: 'source-middle', startDate: '2026-01-01' }];
  const numbers = episodeNumbers(visits);
  assert.equal(numbers.get('source-old'), 1);
  assert.equal(numbers.get('source-middle'), 2);
  assert.equal(numbers.get('source-latest'), 3);
  assert.equal(numbers.get('source-undated'), 4, 'Unknown chronology sorts after dated visits rather than being called earliest');
  assert.equal(numbers.size, 4);
});

test('large-patient visit ordering and friendly episode numbers use time, expose ties, and never rank by numeric ID', () => {
  const visits = [
    { id: '1-19469839', startDate: '2026-06-22', label: '22 JUN, 2026 14:37 - GROUND FLOOR' },
    { id: '2-19969839', startDate: '2026-06-22', label: '22 JUN, 2026 14:37' },
    { id: '1-19470351', startDate: '2026-06-22', label: '22 JUN, 2026 15:25 - ICU' },
    { id: '2-19970352', startDate: '2026-06-22', label: '22 JUN, 2026 15:25' },
    { id: '2-19970351', startDate: '2026-06-22', label: '22 JUN, 2026 15:25' },
  ];
  assert.equal(episodeStartDateTime(visits[0]), '2026-06-22T14:37');
  assert.ok(compareEpisodes(visits[0], visits[2]) < 0);
  assert.deepEqual(latestEpisodeIds(visits).sort(), ['1-19470351', '2-19970351', '2-19970352']);
  assert.equal(latestEpisodeId(visits, '1-19469839'), '1-19470351');
  assert.equal(latestEpisodeId(visits, '2-19970352'), '2-19970352');
  assert.equal(latestEpisodeIds(visits).includes('2-19969839'), false);
  const numbers = episodeNumbers(visits);
  assert.equal(numbers.get('1-19469839'), 1);
  assert.equal(numbers.get('1-19470351'), 3);
  assert.equal(numbers.get('2-19970352'), 5);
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

test('event-date filtering distinguishes no nearby orders from available visit medication history', () => {
  const records = [{ patient: { episodeId: 'ip', episode: { startDate: '2026-06-22' }, medications: [{ medication: 'Recorded November medicine', startDate: '2026-11-04', status: 'PENDING' }] } }, { patient: { episodeId: 'op', episode: { startDate: '2026-06-22' }, medications: [] } }];
  const context = timelineContext('2026-06-22: Inpatient visit recorded.', records);
  assert.equal(context.medications.length, 0);
  assert.equal(context.allMedications.length, 1);
  assert.equal(context.allMedications[0].startDate, '2026-11-04');
  assert.equal(timelineContext('2026-06-22: Visit recorded.', records, 3, 'op').allMedications.length, 0);
  assert.equal(timelineContext('2026-06-22: episode op: Outpatient visit.', records, 3, 'ip').allMedications.length, 1, 'An explicitly selected other visit can be inspected without changing the medication dates');
});

test('undated visit diagnoses remain discoverable without falsely assigning the event date; imaging is included', () => {
  const records = [{ patient: { episodeId: 'one', episode: { startDate: '2026-06-22' }, diagnoses: [{ diagnosis: 'Source primary diagnosis', isPrimary: true, dateEntered: '' }], radOrders: [{ procedure: 'CT HEAD', dateTime: '2026-06-22 10:00', status: 'ORDERED' }] } }];
  const context = timelineContext('2026-06-22: Inpatient episode recorded.', records);
  assert.equal(context.diagnoses.length, 0);
  assert.equal(context.allDiagnoses.length, 1);
  assert.equal(context.allDiagnoses[0].date, '');
  assert.equal(context.investigations[0].name, 'CT HEAD');
  assert.equal(context.investigations[0].kind, 'Imaging');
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
