import test from 'node:test';
import assert from 'node:assert/strict';
import { factLabel, findingTitle, formatDate, formatDateTime, sortMedications, splitQuote, titleCase, truncateLabel, withoutCodes } from '../client/src/v2/format.js';

const facts = new Map([
  ['med', { id: 'med', category: 'medication', name: 'paracetamol', status: 'given', source: { type: 'note' } }],
  ['allergy', { id: 'allergy', category: 'allergy', name: 'paracetamol' }],
  ['dx', { id: 'dx', category: 'diagnosis', name: 'TYPHOID MENINGITIS (A01.01)' }],
  ['order', { id: 'order', category: 'medication', name: 'METFORMIN', status: 'ACTIVE', source: { type: 'endpoint' } }],
  ['held', { id: 'held', category: 'medication', name: 'metformin', status: 'held', source: { type: 'note' } }],
]);
test('finding titles humanise each supported kind from cited facts', () => {
  const title = (kind, factIds) => findingTitle({ kind, factIds }, facts);
  assert.equal(title('allergy-not-on-list', ['allergy']), 'Paracetamol allergy is documented in a note but not on the allergy list');
  assert.equal(title('allergy-medication-conflict', ['med', 'allergy']), 'Paracetamol was given and a paracetamol allergy is documented');
  assert.equal(title('medication-not-on-orders', ['med']), 'Paracetamol given per a note has no matching medication order');
  assert.equal(title('order-status-mismatch', ['order', 'held']), 'Metformin order is active but a note says it was held');
  assert.equal(title('diagnosis-not-coded', ['dx']), 'Typhoid meningitis appears in a note but is not a coded diagnosis');
  assert.equal(title('pending-orders', ['order', 'med']), '2 orders not signed by a doctor yet (not released)');
});

test('fact labels distinguish medication details and note actions from order status', () => {
  const note = { category: 'medication', name: 'paracetamol', detail: '1000mg', status: 'GIVEN', source: { type: 'note' } };
  assert.equal(factLabel(note), 'Paracetamol 1000mg · given');
  assert.equal(factLabel({ ...note, status: 'HELD' }), 'Paracetamol 1000mg · held');
  assert.equal(factLabel({ ...note, detail: '500mg' }), 'Paracetamol 500mg · given');
  assert.equal(factLabel({ ...note, status: 'ACTIVE', source: { type: 'endpoint' } }), 'Paracetamol 1000mg · ACTIVE');
  assert.equal(factLabel({ ...note, status: 'UNRELEASED', source: { type: 'endpoint' } }), 'Paracetamol 1000mg · Not released · not signed by a doctor');
  assert.equal(factLabel({ kind: 'medication', name: 'PARACETAMOL', sig: '500mg PO', status: 'given', origin: 'note' }), 'Paracetamol 500mg PO · given');
  assert.equal(factLabel({ ...note, status: '', detail: '' }), 'Paracetamol');
});

test('fact labels use category-specific context and remove ICD codes', () => {
  const cases = [
    [{ category: 'allergy', name: 'paracetamol' }, 'Allergy · Paracetamol'],
    [{ kind: 'allergy', allergen: 'PENICILLIN' }, 'Allergy · Penicillin'],
    [{ category: 'diagnosis', name: 'TYPHOID MENINGITIS (A01.01)' }, 'Dx · Typhoid meningitis'],
    [{ category: 'diagnosis', name: 'YAWS (102.4)' }, 'Dx · Yaws'],
    [{ category: 'diagnosis', name: 'ESSENTIAL (PRIMARY) HYPERTENSION (I10.)' }, 'Dx · Essential (primary) hypertension'],
    [{ category: 'symptom', name: 'HEAD PAIN', detail: 'three days' }, 'Head pain'],
    [{ category: 'assessment', name: 'Fall risk', detail: 'high' }, 'Fall risk · high'],
    [{ category: 'assessment', name: 'Fall risk' }, 'Fall risk'],
    [{ category: 'vital', name: 'BLOOD PRESSURE', detail: '120/80' }, 'Blood pressure 120/80'],
    [{ category: 'vital', name: 'TEMPERATURE', value: '37', unit: '°C' }, 'Temperature 37 °C'],
    [{ category: 'vital', name: 'Pain score', value: 0 }, 'Pain score 0'],
    [{ category: 'episode', number: 2, visitType: 'inpatient' }, 'Episode 2 · Inpatient'],
    [{ category: 'episode', episodeNumbers: [3], name: 'Outpatient visit (Hospital_1)' }, 'Episode 3 · Outpatient'],
    [{ category: 'episode', detail: 'Episode 1 · current', name: 'Inpatient admission (WARD)' }, 'Episode 1 · Inpatient'],
    [{ category: 'patient', name: 'ARPIT MISHRA' }, 'Patient'],
    [undefined, 'EHR record'],
  ];
  for (const [fact, expected] of cases) assert.equal(factLabel(fact), expected);
});

test('long fact labels truncate near 48 characters while the formatter retains full text', () => {
  const fact = { category: 'medication', name: 'Paracetamol', detail: '1000mg PO every six hours for pain as needed', status: 'given', origin: 'note' };
  const full = factLabel(fact);
  assert.equal(full, 'Paracetamol 1000mg PO every six hours for pain as needed · given');
  assert.equal(truncateLabel(full), 'Paracetamol 1000mg PO every six hours for pain…');
  assert.ok(truncateLabel(full).length <= 48);
  assert.equal(truncateLabel('Patient'), 'Patient');
  assert.equal(truncateLabel('x'.repeat(48)), 'x'.repeat(48));
});

test('patient names title-case each word across source casing, punctuation, and Unicode', () => {
  for (const name of ['ARPIT MISHRA', 'Arpit mishra', 'arpit mishra']) assert.equal(titleCase(name), 'Arpit Mishra');
  assert.equal(titleCase("ANNE-MARIE O'NEILL"), "Anne-Marie O'Neill");
  assert.equal(titleCase('ÉLODIE DÜPONT'), 'Élodie Düpont');
  assert.equal(titleCase('ARPIT  MISHRA'), 'Arpit  Mishra');
  assert.equal(titleCase(null), '');
  assert.equal(titleCase(), '');
});
test('order conflicts do not claim an active order was administered', () => {
  assert.equal(findingTitle({ kind: 'allergy-medication-conflict', factIds: ['order', 'allergy'] }, facts), 'Metformin has a medication order and a paracetamol allergy is documented');
  assert.equal(findingTitle({ kind: 'unknown', title: 'A new finding' }), 'A new finding');
});
test('quote split uses exact offsets, preserving Unicode, whitespace and repeated text', () => {
  const text = 'α\nwe gave paracetamol.\nwe gave paracetamol.';
  const start = text.lastIndexOf('we gave');
  const split = splitQuote(text, start, text.length);
  assert.deepEqual(split, { before: text.slice(0, start), mark: 'we gave paracetamol.', after: '' });
  assert.equal(split.before + split.mark + split.after, text);
  assert.deepEqual(splitQuote('before QUOTE after', 7, 12), { before: 'before ', mark: 'QUOTE', after: ' after' });
});
test('invalid quote offsets never fabricate a highlight', () => {
  for (const [start, end] of [[-1, 4], [2, 100], [4, 2], [0, 0], [undefined, undefined], ['0', 3], [1.5, 4]]) {
    assert.deepEqual(splitQuote('chart text', start, end), { before: 'chart text', mark: '', after: '' });
  }
});
test('medications sort ACTIVE, note-only, then remaining orders newest first without mutation', () => {
  const rows = [
    { id: 'pending-new', status: 'PENDING', date: '2026-12-20', origin: 'record' },
    { id: 'undated', status: 'UNRELEASED', origin: 'record' },
    { id: 'note-old', status: 'held', date: '2026-01-01', origin: 'note' },
    { id: 'active-old', status: 'ACTIVE', date: '2026-02-01', origin: 'record' },
    { id: 'note-new', status: 'given', date: '2026-12-07', origin: 'note' },
    { id: 'active-new', status: 'ACTIVE', startDate: '2026-12-14', origin: 'both' },
    { id: 'expired', status: 'EXPIRED', date: '2026-03-01', origin: 'record' },
  ];
  const before = structuredClone(rows);
  assert.deepEqual(sortMedications(rows).map((row) => row.id), ['active-new', 'active-old', 'note-new', 'note-old', 'pending-new', 'expired', 'undated']);
  assert.deepEqual(rows, before);
});
test('dates use clear chart-local day month year formatting', () => {
  assert.equal(formatDate('2026-12-07'), '7 Dec 2026');
  assert.equal(formatDateTime('2026-12-07T15:15:00'), '7 Dec 2026, 15:15');
  assert.equal(formatDateTime('2026-12-07'), '7 Dec 2026');
  assert.equal(formatDate('2024-02-29'), '29 Feb 2024');
  for (const value of ['', null, 'not a date', '2026-02-29', '2026-13-01', '2026-12-32']) assert.equal(formatDate(value), 'Date not recorded');
  assert.equal(formatDateTime('2026-12-07T25:00:00'), 'Date not recorded');
  assert.equal(withoutCodes('Typhoid meningitis (A01.01)'), 'Typhoid meningitis');
});

test('AI IDs are readable names in footers, usage and cooldowns', async () => {
  const { prettifyModelId, statusLabel, uiText } = await import('../client/src/v2/format.js');
  assert.equal(prettifyModelId('gemini-3.5-flash-lite'), 'Gemini 3.5 Flash Lite');
  assert.equal(prettifyModelId('models/gemini-2.5-flash'), 'Gemini 2.5 Flash');
  assert.equal(prettifyModelId('Gemini 3.5 Flash Lite'), 'Gemini 3.5 Flash Lite');
  assert.equal(prettifyModelId(), 'Not available');
  assert.equal(statusLabel('PENDING', 'note'), 'Not released · not signed by a doctor');
  assert.equal(uiText('model knowledge; chart evidence; outpatient visit'), 'AI drug knowledge; record evidence; outpatient Episode');
});

test('presentation orders newest first, retains same-day order and puts undated entries last without mutating', async () => {
  const { presentationRows } = await import('../client/src/v2/format.js');
  const rows = [{ id: 'undated' }, { id: 'old', date: '2025-01-01' }, { id: 'new', dateTime: '2026-01-01T10:00' }, { id: 'same', startDate: '2026-01-01T10:00' }, { id: 'bad', date: 'invalid' }];
  const before = structuredClone(rows);
  assert.deepEqual(presentationRows(rows).map((row) => row.id), ['new', 'same', 'old', 'undated', 'bad']);
  assert.deepEqual(rows, before);
  assert.deepEqual(presentationRows(), []);
});
