import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceClaimIssues, sourceAvailability } from '../server/sourceChecks.js';

const patient = {
  episode: { id: '2-new', startDate: '2026-11-02', visitType: 'outpatient', dateTo: '2026-11-04' },
  diagnoses: [], notes: [],
  problems: [{ problem: 'Essential', status: 'ACTIVE', dateOnset: '28 SEP 2026' }, { problem: 'Essential (primary) hypertension (I10)', status: 'INACTIVE', dateOnset: '13 JUL 2026' }],
  medications: [{ medication: 'AMARYL 1MG TAB', status: 'PENDING', startDate: '03 NOV 2026 16:12' }],
  vitals: [{ dateTime: '03 JUL 2026', measurements: [{ name: 'BLOOD PRESSURE', value: '90/60', unit: 'mmHg' }] }, { dateTime: '16 JUL 2026', measurements: [{ name: 'BLOOD PRESSURE', value: '220/90', unit: 'mmHg' }] }],
};
const issues = (title, item) => sourceClaimIssues([{ title, items: [item] }], [patient]);

test('source checks distinguish an ambiguous active label from inactive hypertension', () => {
  assert.ok(issues('Overall clinical story', 'Active conditions include essential hypertension.').length > 0);
  assert.deepEqual(issues('Diagnoses and Problems', 'Essential hypertension (INACTIVE); Essential (ACTIVE).'), []);
});

test('source checks reject onset/status confusion, wrong drug dates, and wrong order statuses', () => {
  assert.ok(issues('Monitoring considerations', 'Coronary artery disease active since 2026-09-28.').length > 0);
  assert.ok(issues('Medication course', '2026-11-02: AMARYL PENDING order.').length > 0);
  assert.ok(issues('Key Medications', '2026-11-03: AMARYL ACTIVE.').length > 0);
  assert.deepEqual(issues('Key Medications', '2026-11-03 16:12: AMARYL 1MG TAB, PENDING order.'), []);
  assert.deepEqual(issues('Key Medications', 'AMARYL 1MG TAB: start 03 NOV 2026 16:12, PENDING.'), []);
  assert.ok(issues('Key Medications', 'AMARYL 1MG TAB: start 02 NOV 2026 16:12, PENDING.').length > 0);
});

test('monitoring permits qualified possible risks but rejects certain future outcomes', () => {
  assert.deepEqual(issues('Monitoring considerations', 'Recorded 2026-07-03 blood pressure 90/60 may warrant review for possible hypotension; the current state is unknown.'), []);
  assert.ok(issues('Monitoring considerations', 'The patient will deteriorate.').some((issue) => /future outcomes/.test(issue)));
  assert.ok(issues('Monitoring considerations', 'Asthma may require ongoing monitoring.').some((issue) => /source event date/.test(issue)));
  assert.ok(issues('Monitoring considerations', 'Asthma could worsen based on a 2030-01-01 assessment.').some((issue) => /actual recorded event/.test(issue)));
  assert.ok(issues('Monitoring considerations', '2026-11-02: Possible complications could occur.').some((issue) => /specific possible concern/.test(issue)));
  const source = { ...patient, allergies: { items: [{ allergy: 'Sulfonamide antibiotics', date: '2024-05-01' }] } };
  assert.ok(sourceClaimIssues([{ title: 'Monitoring considerations', items: ['Sulfoncamide antibiotic allergy on 2024-05-01 could affect future prescribing.'] }], [source]).some((issue) => /exact recorded allergen/.test(issue)));
  assert.deepEqual(sourceClaimIssues([{ title: 'Monitoring considerations', items: ['Sulfonamide antibiotics allergy recorded on 2024-05-01 could affect future prescribing.'] }], [source]), []);
});

test('a surgery date and absent medication orders do not prove procedures, postoperative risk or non-prescribing', () => {
  const sparse = { episode: { id: 'sparse', startDate: '2026-12-07' }, notes: [{ dateOfEntry: '2026-12-07', title: 'Procedure note', content: ['Date of Surgery : 2026-12-07'] }], medications: [] };
  const claims = [{ title: 'Overall clinical story', items: ['The patient underwent a cardiology procedure on 2026-12-07.'] }, { title: 'Monitoring considerations', items: ['Postoperative surgical site complications could occur on 2026-12-07.'] }];
  assert.ok(sourceClaimIssues(claims, [sparse]).some((issue) => /does not establish a performed procedure/.test(issue)));
  assert.ok(sourceClaimIssues([{ title: 'Medication course', items: ['No medication orders were prescribed on 2026-12-07.'] }], [{ ...sparse, notes: [] }]).some((issue) => /No orders were returned/.test(issue)));
  assert.ok(sourceClaimIssues([{ title: 'Monitoring considerations', items: ['No Allergy Assessment on 2026-12-07 may require follow-up.'] }], [sparse]).some((issue) => /undated source status/.test(issue)));
});

test('sodium laboratory mentions do not borrow sodium chloride medication dates', () => {
  const source = { ...patient, medications: [{ medication: 'SODIUM CHLORIDE UD 0.9% 100ML', startDate: '2026-11-05', status: 'ACTIVE' }],
    labOrders: [{ name: 'Serum sodium', orderDateTime: '2026-11-02', results: [{ name: 'Sodium', value: '138', unit: 'mmol/L', dateTime: '2026-11-02' }] }] };
  assert.deepEqual(sourceClaimIssues([{ title: 'Condition and investigation trends', items: ['2026-11-02: Sodium result 138 mmol/L.'] }], [source]), []);
  assert.ok(sourceClaimIssues([{ title: 'Medication course', items: ['2026-11-02: SODIUM CHLORIDE UD 0.9% 100ML order ACTIVE.'] }], [source]).length > 0);
});

test('generic medication words in a clinical-trend paragraph do not trigger medication-date validation', () => {
  const source = { ...patient, notes: [{ content: ['Recorded source note.'] }], medications: [{ medication: 'DEXTROSE SALINE INJECTION', status: 'PENDING', startDate: '2026-11-05' }] };
  const issue = sourceClaimIssues([{ title: 'Condition and investigation trends', items: ['2026-11-02: Dextrose solution was listed alongside a laboratory trend.'] }], [source]);
  assert.deepEqual(issue, []);
  assert.ok(sourceClaimIssues([{ title: 'Medication course', items: ['2026-11-02: DEXTROSE SALINE INJECTION order PENDING.'] }], [source]).some((item) => /actual recorded order date/.test(item)));
  const combination = { ...source, medications: [
    { medication: 'DOCETAXEL 20MG UD VIAL INJ + DEXTROSE UD 10% 500ML PLASTIC BTL INJ,SOLN', status: 'ACTIVE', startDate: '07 SEP 2026 16:55', stopDate: '08 SEP 2026 16:55' },
    { medication: 'DEXTROSE UD 5% 500ML POLY BAG SOLN', status: 'PENDING', startDate: '01 SEP 2026 12:48' },
  ] };
  assert.deepEqual(sourceClaimIssues([{ title: 'Medication course', items: ['2026-09-07: DOCETAXEL 20MG UD VIAL INJ + DEXTROSE UD 10% 500ML PLASTIC BTL INJ,SOLN ordered ACTIVE.'] }], [combination]), []);
});

test('an episode ID containing a generic fixture word is not mistaken for a medication reference', () => {
  const fixture = { episode: { id: 'FIXTURE-2', startDate: '2026-07-03' }, medications: [{ medication: 'Fixture medicine', startDate: '2026-07-01', status: 'PENDING' }] };
  assert.deepEqual(sourceClaimIssues([{ title: 'Diagnoses by episode', items: ['2026-07-03 · episode FIXTURE-2: outpatient episode recorded.'] }], [fixture]), []);
});

test('source checks reject invented primary diagnoses, lab values, BP values and scope-boundary events', () => {
  assert.ok(issues('Diagnoses and Problems', 'Primary diagnosis: hypertension.').length > 0);
  assert.ok(issues('Investigations', 'Platelets: 120000 /uL.').length > 0);
  assert.ok(issues('Condition and investigation trends', 'Blood pressure 110/80 mmHg.').length > 0);
  assert.ok(issues('Diagnoses by episode', '2026-11-04: Episode ended.').length > 0);
  assert.deepEqual(issues('Diagnoses by episode', '2026-11-02: Outpatient episode recorded.'), []);
});

test('availability metadata provides computed BP limits and keeps primary-diagnosis absence explicit', () => {
  const metadata = sourceAvailability([patient]);
  assert.deepEqual(metadata.episodes[0].primaryDiagnoses, []);
  assert.equal(metadata.observedNumericVitalRanges.find((item) => item.name === 'Systolic blood pressure').minimum, 90);
  assert.equal(metadata.observedNumericVitalRanges.find((item) => item.name === 'Systolic blood pressure').maximum, 220);
});

test('complaint remarks and vital date ranges cannot be borrowed from unrelated events', () => {
  const source = { ...patient, complaints: [{ name: 'Abdominal pain', date: '2026-07-09', remark: 'Patient looks pale and dehydrated.' }] };
  const bad = [{ title: 'Presentation', items: ['2026-03-25: Fever; patient looks pale and dehydrated.'] }, { title: 'Hospital Course', items: ['Vitals recorded between 2026-07-03 and 2026-10-29.'] }];
  assert.equal(sourceClaimIssues(bad, [source]).length, 2);
  assert.deepEqual(sourceClaimIssues([{ title: 'Presentation', items: ['2026-07-09: Abdominal pain; patient looks pale and dehydrated.'] }], [source]), []);
  assert.deepEqual(sourceClaimIssues([{ title: 'Vital parameters', items: ['2026-11-02: No vitals recorded.'] }], [source]), []);
  assert.ok(sourceClaimIssues([{ title: 'Monitoring considerations', items: ['Essential: active problem status noted on 2026-09-28.'] }], [source]).length > 0);
});
