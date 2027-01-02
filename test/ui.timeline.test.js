import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DAY, activeMedicationsAt, episodeSpan, nearestReadings, numericVital, outsideTypical, recordRange, selectMedicationLanes, timelineDiagnoses, timelineItems, timelineRange, timelineTime, timeScale, typicalRange, vitalPlotPoints } from '../client/src/v2/timeline.js';
import { allergyExposure, citedBadges, diagnosisRows } from '../client/src/v2/clinicalMap.js';
import { compactNumber, cooldownSeconds, dailyUsage, profileUsage } from '../client/src/v2/usage.js';
import { findingIssue, makeFactIndex } from '../client/src/v2/data.js';

const time = timelineTime;
const fixture = (patient) => JSON.parse(fs.readFileSync(new URL(`./fixtures/ui/profile-pat${patient}.json`, import.meta.url)));

test('timeline range covers all dated evidence and stop dates without using retrieval time or today', () => {
  const items = [{ date: '2026-01-02' }, { startDate: '2026-01-10', stopDate: '2026-02-05' }, { dateTime: '2026-01-12T13:30:00' }, { date: '' }];
  assert.deepEqual(recordRange(items), { start: time('2026-01-02'), end: time('2026-02-05') });
  assert.deepEqual(timelineRange(items, null, true), { start: time('2026-01-22'), end: time('2026-02-05') });
  assert.equal(recordRange([]), null);
  assert.equal(recordRange([{ date: 'invalid' }]), null);
  assert.equal(timelineRange([], { id: 'missing' }), null);
  assert.deepEqual(recordRange([{ date: '2026-01-02' }]), { start: time('2026-01-02'), end: time('2026-01-03') });
  assert.equal(time('2026-01-02T12:30:00'), time('2026-01-02T12:30:00Z'));
  assert.equal(time('2026-01-02 12:30:00'), time('2026-01-02T12:30:00Z'));
});

test('episode range adds one day on each side of its span, excluding other episodes and unassigned data', () => {
  const episode = { id: 'e4', startDate: '2026-07-23' };
  const items = [{ date: '2026-09-29', episodeIds: ['e4'] }, { date: '2026-11-02', episodeIds: ['e5'] }, { date: '2027-01-01' }];
  assert.deepEqual(episodeSpan(episode, items), { start: time('2026-07-23'), end: time('2026-09-29') });
  assert.deepEqual(timelineRange(items, episode), { start: time('2026-07-22'), end: time('2026-09-30') });
  assert.deepEqual(episodeSpan({ ...episode, endDate: '2026-09-30' }, items), { start: time('2026-07-23'), end: time('2026-09-30') });
  assert.deepEqual(timelineRange([], { id: 'visit', startDate: '2026-02-02' }), { start: time('2026-02-01'), end: time('2026-02-03') });
});

test('one linear timeline scale and inverse align every lane, including degenerate ranges', () => {
  const range = { start: time('2026-01-01'), end: time('2026-01-11') };
  const scale = timeScale(range, 150, 950);
  assert.equal(scale(range.start), 150);
  assert.equal(scale(range.end), 950);
  assert.equal(scale(range.start + 5 * DAY), 550);
  assert.equal(scale.invert(550), range.start + 5 * DAY);
  assert.equal(timeScale({ start: 0, end: 0 })(0), 0);
});

test('medication lane selection includes linked drugs, exposures, notes and ACTIVE/HOLD, groups facts and keeps undated pending evidence', () => {
  const rows = [
    { id: 'active', name: 'Ongoing', status: 'ACTIVE', startDate: '2026-01-01', episodeIds: ['e1'] },
    { id: 'hold', name: 'Held', status: 'HOLD', startDate: '2026-01-02', episodeIds: ['e1'] },
    { id: 'stopped', name: 'Linked', status: 'DISCONTINUED', startDate: '2026-01-02', stopDate: '2026-01-05', episodeIds: ['e1'] },
    { id: 'pending', name: 'Linked pending', status: 'UNRELEASED', episodeIds: ['e2'] },
    { id: 'exposure', name: 'Exposure', status: 'EXPIRED', date: '2026-01-04', episodeIds: ['e1'] },
    { id: 'note', name: 'Given', status: 'given', origin: 'note', date: '2026-01-03', episodeIds: ['e1'] },
    { id: 'omit', name: 'Unrelated expired', status: 'EXPIRED', date: '2026-01-03' },
    { id: 'omit-pending', name: 'Unrelated pending', status: 'PENDING' },
  ];
  const map = { diagnoses: [{ name: 'Problem A', treatments: [{ medKey: 'linked', name: 'Linked drug', factIds: ['stopped', 'pending'] }] }, { name: 'Problem B', treatments: [{ medKey: 'linked', name: 'Linked drug', factIds: ['stopped'] }] }], allergies: [{ exposures: [{ medKey: 'exposure', name: 'Exposure', factIds: ['exposure'] }] }] };
  const before = structuredClone(rows);
  const lanes = selectMedicationLanes(rows, map, new Map(rows.map((row) => [row.id, row])), null, time('2026-01-10'));
  assert.equal(lanes.length, 5);
  assert.deepEqual(lanes[0].diagnoses, ['Problem A', 'Problem B']);
  assert.equal(lanes[0].segments.length, 2);
  assert.ok(lanes[0].segments.some((segment) => !Number.isFinite(segment.start) && segment.status === 'UNRELEASED'));
  const ongoing = lanes.find((lane) => lane.name === 'Ongoing');
  assert.equal(ongoing.segments[0].end, time('2026-01-10'));
  const given = lanes.find((lane) => lane.name === 'Given').segments[0];
  assert.equal(given.start, given.end);
  assert.equal(given.note, true);
  assert.deepEqual(activeMedicationsAt(lanes, time('2026-01-03')).map((lane) => lane.name).sort(), ['Linked drug', 'Ongoing']);
  const scoped = selectMedicationLanes(rows, map, new Map(rows.map((row) => [row.id, row])), 'e2', time('2026-01-10'));
  assert.equal(scoped.length, 1);
  assert.equal(scoped[0].segments.length, 1);
  assert.equal(scoped[0].segments[0].id, 'pending');
  assert.deepEqual(rows, before);
  assert.deepEqual(selectMedicationLanes(), []);
});

test('medication selection without a clinical map retains notes and groups repeated order names without dropping their dates', () => {
  const rows = [{ id: 'one', name: 'Medicine', status: 'ACTIVE', date: '2026-01-01' }, { id: 'two', name: 'Medicine', status: 'ACTIVE', date: '2026-01-02' }, { id: 'note', name: 'Note medicine', status: 'started', origin: 'note', date: '2026-01-03' }];
  const lanes = selectMedicationLanes(rows, undefined, undefined, undefined, time('2026-01-10'));
  assert.equal(lanes.length, 2);
  assert.equal(lanes.find((lane) => lane.name === 'Medicine').segments.length, 2);
  assert.equal(activeMedicationsAt(lanes, time('2026-01-04')).length, 2);
});

test('adult typical ranges classify boundaries, both BP components, zero, and Fahrenheit with or without its unit', () => {
  const cases = [['pulse', '/min', 60, false], ['pulse', '/min', 101, true], ['respiration', '/min', 12, false], ['respiration', '', 21, true], ['temperature', '°C', 37.8, false], ['temperature', 'C', 38, true], ['temperature', '°F', 100, false], ['temperature', 'F', 101, true], ['temperature', '', 98.6, false], ['temperature', '', 103, true], ['pulse oximetry', '%', 94, true], ['pulse oximetry', '%', 100, false], ['pain', '', 0, false], ['pain', '', 4, true], ['weight', 'kg', 120, false]];
  for (const [name, unit, value, expected] of cases) assert.equal(outsideTypical(name, unit, value), expected, `${name} ${value} ${unit}`);
  assert.deepEqual(typicalRange('blood pressure', 'mmHg', 120, 0), [90, 139]);
  assert.deepEqual(typicalRange('blood pressure', 'mmHg', 80, 1), [60, 89]);
  assert.equal(outsideTypical('blood pressure', 'mmHg', 90, 1), true);
  assert.equal(outsideTypical('blood pressure', 'mmHg', 0), true);
  assert.equal(typicalRange('weight', 'kg', 80), null);
  assert.deepEqual(numericVital('120/80', 'Blood pressure'), [120, 80]);
  assert.deepEqual(numericVital('0', 'Pain'), [0]);
  assert.deepEqual(numericVital('unable to assess', 'Pain'), []);
});

test('mixed temperature units use the latest reading unit for a consistent trend scale', () => {
  const group = { key: 'temperature', rows: [{ id: 'c', value: '37', unit: '°C', dateTime: '2026-01-01' }, { id: 'f', value: '100.4', unit: '°F', dateTime: '2026-01-02' }] };
  const plot = vitalPlotPoints(group);
  assert.equal(plot.unit, '°F');
  assert.ok(Math.abs(plot.points[0].values[0] - 98.6) < .001);
  assert.equal(plot.points[1].values[0], 100.4);
  assert.equal(outsideTypical(group.key, plot.unit, plot.points[1].values[0]), true);
});

test('diagnosis rows order primary, then treatments or note mentions, then recent date, and retain all timeline diagnoses for disclosure', () => {
  const rows = [{ id: 'recent', lastDate: '2026-12-20', episodeIds: ['e1'] }, { id: 'notes', lastDate: '2026-12-01', noteFactIds: ['n1'], episodeIds: ['e1'] }, { id: 'treatment', treatments: [{ medKey: 'm' }], lastDate: '2026-12-10', episodeIds: ['e2'] }, { id: 'primary', primary: true, lastDate: '2026-01-01', episodeIds: ['e1'] }];
  const before = structuredClone(rows);
  assert.deepEqual(diagnosisRows(rows).map((row) => row.id), ['primary', 'treatment', 'notes', 'recent']);
  assert.deepEqual(diagnosisRows(rows, 'e1').map((row) => row.id), ['primary', 'notes', 'recent']);
  assert.equal(timelineDiagnoses({ diagnoses: Array.from({ length: 20 }, (_, index) => ({ id: index, episodeIds: ['e'] })) }, [], 'e').length, 20);
  assert.deepEqual(timelineDiagnoses(undefined, [{ id: 'fallback', isPrimary: true, date: '2026-12-01', episodeIds: ['e'] }], 'e')[0].factIds, ['fallback']);
  assert.deepEqual(rows, before);
});

test('allergy exposure wording distinguishes ingredient matches from model cross-reactivity and includes status and dates', () => {
  assert.equal(allergyExposure({ relation: 'same-drug', firstDate: '2026-12-07', lastDate: '2026-12-07', statuses: ['given'] }), 'Same drug — given/ordered 7 Dec 2026 · given');
  assert.match(allergyExposure({ relation: 'same-drug', firstDate: '2026-01-01', lastDate: '2026-01-03', statuses: ['UNRELEASED'] }), /1 Jan 2026–3 Jan 2026 · Not released/);
  assert.equal(allergyExposure({ relation: 'cross-reactive', drugClass: 'Carbapenem antibiotic' }), 'Carbapenem antibiotic — possible cross-reactivity · AI drug knowledge');
  assert.equal(findingIssue({ kind: 'allergy-cross-reactivity' }), 'Related drug given or ordered — possible cross-reactivity');
  assert.match(allergyExposure({}), /Date not recorded · status not recorded/);
});

test('clinical map badges include explicit finding IDs and risks citing a diagnosis fact', () => {
  const explicit = { id: 'finding-a', factIds: ['other'] }; const cited = { title: 'Risk', factIds: ['dx'] };
  assert.deepEqual(citedBadges({ factIds: ['dx'], findingIds: ['finding-a'] }, [explicit], [cited, { factIds: ['unrelated'] }]), [explicit, cited]);
});

test('usage formatting tolerates optional fields, compacts tokens and shows daily model limits only when present', () => {
  assert.equal(compactNumber(4200), '4.2k'); assert.equal(compactNumber(2000000), '2m'); assert.equal(compactNumber(), '0');
  assert.equal(profileUsage({ calls: 5, inputTokens: 4200, outputTokens: 850 }), '5 AI calls · 4.2k input / 850 output tokens');
  assert.equal(profileUsage(), '');
  assert.equal(profileUsage({}), 'Reused cached AI results (no new AI calls)');
  assert.equal(profileUsage({ calls: 1, inputTokens: 10, outputTokens: 5 }), '1 AI call · 10 input / 5 output tokens');
  const usage = { models: [{ model: 'lite', today: { requests: 42 }, limits: { rpd: 1000 } }, { model: 'flash', today: { requests: 3 }, limits: null }] };
  assert.equal(dailyUsage(usage, 'lite'), 'Today: Lite 42/1000, Flash 3 requests');
  assert.equal(dailyUsage({ models: [{ model: 'lite', today: { requests: 0 } }, { model: 'flash', today: { requests: 0 } }] }, 'flash'), 'Today: Flash 0 requests');
  assert.equal(dailyUsage({}), '');
  assert.equal(cooldownSeconds('2026-12-20T12:00:04Z', time('2026-12-20T12:00:00.5Z')), 4);
  assert.equal(cooldownSeconds('invalid', 0), 0);
  assert.equal(cooldownSeconds(1000, 2000), 0);
});

test('hover helpers select the nearest original reading with its date and active medication spans', () => {
  const groups = [{ key: 'pulse', rows: [{ value: 60, dateTime: '2026-01-01' }, { value: 90, dateTime: '2026-01-03' }] }];
  assert.equal(nearestReadings(groups, time('2026-01-02T20:00'))[0].nearest.value, 90);
  assert.deepEqual(nearestReadings([{ key: 'pulse', rows: [{ value: 60, dateTime: 'invalid' }] }], 0), []);
});

test('new fixture clinical-map links only reference existing facts and include requested treatment, exposure and usage examples', () => {
  for (const patient of ['200005', '123456']) {
    const profile = fixture(patient); const index = makeFactIndex(profile.record, profile);
    for (const row of [...profile.clinicalMap.diagnoses, ...profile.clinicalMap.allergies]) {
      for (const id of [...row.factIds, ...(row.noteFactIds || []), ...(row.treatments || []).flatMap((med) => med.factIds), ...(row.exposures || []).flatMap((exposure) => exposure.factIds)]) assert.ok(index.has(id), `Missing fact ${id}`);
      for (const id of row.findingIds) assert.ok(profile.findings.some((finding) => finding.id === id));
    }
    assert.equal(profile.ai.usage.calls, Object.values(profile.ai.usage.byStage).reduce((sum, stage) => sum + stage.calls, 0));
    assert.ok(recordRange(timelineItems(profile.record, profile)));
  }
  const profile = fixture('200005');
  assert.equal(profile.clinicalMap.diagnoses.find((dx) => /atrial/i.test(dx.name)).treatments[0].medKey, 'verapamil');
  assert.equal(profile.clinicalMap.allergies.find((allergy) => /paracetamol/i.test(allergy.name)).exposures[0].relation, 'same-drug');
});

test('long records default to the latest admission onward; latest vital status reflects the typical range', async () => {
  const { recentRange, defaultSelection, latestStatus, DAY } = await import('../client/src/v2/timeline.js');
  const episodes = [
    { id: 'a', number: 1, visitType: 'inpatient', startDate: '2024-05-25', endDate: '2024-07-23' },
    { id: 'b', number: 2, visitType: 'inpatient', startDate: '2026-07-23', endDate: '2026-12-16' },
    { id: 'c', number: 3, visitType: 'outpatient', startDate: '2026-12-18' },
  ];
  const range = { start: Date.parse('2024-05-19'), end: Date.parse('2026-12-18') };
  const recent = recentRange(range, episodes, []);
  assert.equal(recent.episode.id, 'b');
  assert.equal(recent.start, Date.parse('2026-07-23') - 7 * DAY);
  assert.equal(defaultSelection(range, null, recent), 'recent');
  assert.equal(defaultSelection(range, 'c', recent), 'c');
  assert.equal(recentRange({ start: 0, end: 30 * DAY }, episodes, []), null);
  assert.equal(latestStatus('temperature', 'F', 78), 'outside');
  assert.equal(latestStatus('pulse', '/min', 72), 'inside');
  assert.equal(latestStatus('weight', 'kg', 45.6), null);
});

test('diagnosis treatment rows rank primary, linked treatments, then date and retain shared medicines', async () => {
  const { diagnosisTreatmentRows } = await import('../client/src/v2/timeline.js');
  const diagnoses = [
    { id: 'recent', name: 'Recent', lastDate: '2026-12-20' },
    { id: 'old', name: 'Old', firstDate: '2020-01-01' },
    { id: 'treated', name: 'Treated', lastDate: '2025-01-01' },
    { id: 'primary', name: 'Primary', primary: true, lastDate: '2020-01-01' },
  ];
  const medicine = { key: 'm', diagnoses: ['Treated', 'Primary'], segments: [] };
  const before = structuredClone(diagnoses);
  const rows = diagnosisTreatmentRows(diagnoses, [medicine]);
  assert.deepEqual(rows.map((row) => row.id), ['primary', 'treated', 'recent', 'old']);
  assert.equal(rows[0].medications[0], medicine);
  assert.equal(rows[1].medications[0], medicine);
  assert.deepEqual(rows[2].medications, []);
  assert.deepEqual(diagnoses, before);
  assert.deepEqual(diagnosisTreatmentRows(), []);
});

test('treatment stacking reuses non-overlapping sub-tracks, caps at three, clips the range and retains every source', async () => {
  const { stackTreatmentSegments } = await import('../client/src/v2/timeline.js');
  const medication = { key: 'm', segments: [
    { id: 'first', start: 1, end: 5 }, { id: 'second', start: 2, end: 7 },
    { id: 'third', start: 3, end: 6 }, { id: 'fourth', start: 4, end: 8 },
    { id: 'reused', start: 9, end: 12 }, { id: 'single', start: 13, end: 13 },
    { id: 'out', start: 20, end: 22 }, { id: 'undated', start: NaN, end: NaN },
  ] };
  const rows = stackTreatmentSegments([medication], { start: 0, end: 14 });
  assert.deepEqual(rows.map(({ segment, track }) => [segment.id, track]), [['first', 0], ['second', 1], ['third', 2], ['fourth', 0], ['reused', 0], ['single', 0]]);
  assert.equal(rows[3].crowded, true);
  assert.equal(rows[4].crowded, false);
  assert.ok(rows.every((row) => row.med === medication && medication.segments.includes(row.segment)));
  assert.equal(stackTreatmentSegments([medication], undefined, 1).every((row) => row.track === 0), true);
  assert.deepEqual(stackTreatmentSegments(), []);
});

test('other medicines include only unlinked active, held and note-derived medicines', async () => {
  const { otherMedicationLanes } = await import('../client/src/v2/timeline.js');
  const medicines = [
    { key: 'active', diagnoses: [], segments: [{ active: true }] },
    { key: 'held', diagnoses: [], segments: [{ status: 'HELD' }] },
    { key: 'hold', diagnoses: [], segments: [{ status: 'HOLD' }] },
    { key: 'note', diagnoses: [], segments: [{ note: true, status: 'given' }] },
    { key: 'linked', diagnoses: ['Problem'], segments: [{ active: true }] },
    { key: 'expired', diagnoses: [], segments: [{ status: 'EXPIRED' }] },
  ];
  assert.deepEqual(otherMedicationLanes(medicines).map((med) => med.key), ['active', 'held', 'hold', 'note']);
  assert.deepEqual(otherMedicationLanes(), []);
});

test('one readings inspector groups all original readings once, preserving core order and combining other measurements', async () => {
  const { readingsInspectorGroups } = await import('../client/src/v2/timeline.js');
  const { groupVitals } = await import('../client/src/v2/vitalSampling.js');
  const profile = fixture('123456');
  const options = readingsInspectorGroups(groupVitals(profile.record.vitals));
  assert.equal(options[0].key, 'blood pressure');
  assert.equal(options.at(-1).key, 'other');
  assert.equal(options.at(-1).label, 'Other measurements');
  assert.equal(options.at(-1).rows.length, 3);
  assert.equal(options.flatMap((option) => option.rows).length, profile.record.vitals.length);
  assert.equal(new Set(options.flatMap((option) => option.rows.map((row) => row.id))).size, profile.record.vitals.length);
  assert.deepEqual(readingsInspectorGroups(), []);
});

test('compact layout reserves space for expanded diagnosis and other medicine rows', async () => {
  const { timelineLayout } = await import('../client/src/v2/timeline.js');
  const collapsed = timelineLayout(8, 8, { more: true, otherCount: 14 });
  assert.equal(collapsed.height, 784);
  const expanded = timelineLayout(28, 8, { more: true, otherCount: 14, expandedOther: true });
  assert.equal(expanded.height - collapsed.height, (20 + 14) * 22);
  assert.equal(expanded.eventTop - collapsed.eventTop, (20 + 14) * 22);
  assert.equal(expanded.vitalTop - collapsed.vitalTop, (20 + 14) * 22);
});

test('crosshair includes held and not released medicines, linked diagnoses and single note actions at the cursor', async () => {
  const { medicationReadingsAt } = await import('../client/src/v2/timeline.js');
  const meds = [
    { key: 'a', name: 'Held', diagnoses: ['Problem'], segments: [{ start: 0, end: DAY, status: 'HOLD' }] },
    { key: 'b', name: 'Order', diagnoses: [], segments: [{ start: 0, end: DAY, status: 'PENDING' }] },
    { key: 'c', name: 'Note medicine', diagnoses: [], segments: [{ start: 0, end: 0, status: 'given', note: true }] },
    { key: 'd', name: 'Future', diagnoses: [], segments: [{ start: 2 * DAY, end: 3 * DAY, status: 'ACTIVE' }] },
  ];
  const result = medicationReadingsAt(meds, DAY / 2);
  assert.deepEqual(result.map((med) => med.key), ['a', 'b', 'c']);
  assert.deepEqual(result[0].diagnoses, ['Problem']);
  assert.deepEqual(result[1].statuses, ['Not released · not signed by a doctor']);
  assert.deepEqual(result[2].statuses, ['given · Note only']);
  assert.deepEqual(medicationReadingsAt(meds, DAY + 1), []);
});
