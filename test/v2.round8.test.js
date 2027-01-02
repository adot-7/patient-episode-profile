import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeLlm } from './v2.helpers.mjs';
import { flattenNoteContent } from '../server/patientRecord.js';
import { noteTextLines, withoutStaffLines } from '../server/noteText.js';
import { nonBcmaFacts, parseNonBcmaDate } from '../server/nonBcma.js';
import { extractNoteFacts, findQuote } from '../server/noteFacts.js';
import { reconcile } from '../server/reconcile.js';
import { buildProfile } from '../server/profile.js';
import { buildClinicalMap } from '../server/clinicalMap.js';
import { sentenceIssue, writeNarrative, fallbackNarrative } from '../server/narrative.js';
import { findConnections } from '../server/connections.js';
import { salientFacts, compactFact } from '../server/salience.js';
import { normalizeLabReport } from '../server/labResults.js';
import { normalizeAdministrationReport } from '../server/medAdministration.js';
import { selectMedicationLanes, timelineDiagnoses } from '../client/src/v2/timeline.js';
import { diagnosisRows } from '../client/src/v2/clinicalMap.js';
import { episodeBrief, sectionView } from '../client/src/v2/data.js';

const endpoint = (path, id) => ({ type: 'endpoint', endpoint: path, recordId: id });
const emptyRecord = () => ({ demographics: {}, episodes: [{ id: 'e', number: 1, startDate: '2026-06-01' }],
  notes: [], diagnoses: [], problems: [], medications: [], allergies: { items: [] } });
const note = (id, date, drug = 'INJ SULBACTAM 3GRAM IN 16 ML NS AT 2ML/HR IV INFUSION') => ({
  id: `note:${id}`, noteIen: id, title: 'Medication Administration Record (Non-BCMA)', dateTime: '2026-06-24T01:12:00', episodeIds: ['e'],
  text: withoutStaffLines(flattenNoteContent([{ questions: [{ question: '', answer: `<table>
    <caption>Medication administration Record(Non BCMA)</caption>
    <tr><th>Sr No</th><th>Drug with Dosage, Route</th><th>Date &amp; Time</th></tr>
    <tr><td>1.</td><td>${drug}</td><td>${date}</td></tr>
    <tr><td></td><td>ADVICED BY DR STAFF PLACEHOLDER B000000</td><td></td></tr>
    <tr><td></td><td>ORDER BY STAFF PLACEHOLDER B000000</td><td></td></tr>
    <tr><td></td><td>ADMINISTERED BY STAFF PLACEHOLDER B000000</td><td></td></tr>
    <tr><td></td><td>CHECKED BY STAFF PLACEHOLDER B000000</td><td></td></tr>
    <tr><td></td><td>COUNTER CHECKED BY STAFF PLACEHOLDER B000000</td><td></td></tr>
    <tr><td>&nbsp;</td><td></td><td></td></tr></table>` }] }])).join('\n'),
});
const allergy = { id: 'allergy:1', allergen: 'Sulbactam', source: endpoint('/allergies/dashboard-list/:dfn', '1') };
const order = (status) => ({ id: `med:${status}`, name: 'SULBACTAM 3G INJ', status, episodeIds: ['e'], source: endpoint('/med/list', status) });

test('HTML notes become clean lines with one table row per line, decoded entities and no empty rows', () => {
  assert.deepEqual(noteTextLines('<p>Alert&nbsp; &amp; oriented</p><table><tr><th>Test</th><th>Value</th></tr><tr><td>Hb</td><td>10.8 &#xB5;g</td></tr><tr><td> </td><td>&nbsp;</td></tr></table><div>No &lt;new&gt; issue<br>Review &#176;C</div><script>ignore()</script>'),
    ['Alert & oriented', 'Test | Value', 'Hb | 10.8 µg', 'No <new> issue', 'Review °C']);
  const lines = flattenNoteContent([{ questions: [{ question: 'Assessment', answer: '<p>Awake</p><p>Monitor &amp; review</p>' }] }]);
  assert.deepEqual(lines, ['Assessment: Awake', 'Monitor & review']);
  assert.ok(findQuote(lines.join('\n'), 'Monitor & review'));
  assert.deepEqual(noteTextLines('<table><tr><td>Finding</td><td>&lt;new&gt; &amp; clear</td></tr></table>'), ['Finding | <new> & clear']);
});

test('Non-BCMA parses all three day-first date formats and keeps exact drug quotes, doses and offsets', () => {
  const notes = [note('1', '23/06/26 AT 8 PM'), note('2', '23/06/2026 &amp; 8AM'), note('3', '11/6/26 AT 2:37 PM')];
  const facts = nonBcmaFacts(notes);
  assert.deepEqual(facts.map((fact) => fact.dateTime), ['2026-06-23T20:00:00', '2026-06-23T08:00:00', '2026-06-11T14:37:00']);
  for (const [index, fact] of facts.entries()) {
    assert.equal(fact.category, 'medication'); assert.equal(fact.status, 'given'); assert.equal(fact.origin, 'note'); assert.equal(fact.nonBcma, true);
    assert.equal(fact.name, 'Sulbactam'); assert.equal(fact.generic, 'sulbactam');
    assert.equal(notes[index].text.slice(fact.source.quoteStart, fact.source.quoteEnd), fact.detail);
    assert.equal(fact.quote, fact.detail);
    assert.deepEqual(findQuote(notes[index].text, fact.quote), { quoteStart: fact.quoteStart, quoteEnd: fact.quoteEnd });
  }
  assert.doesNotMatch(JSON.stringify(notes), /STAFF|B000000|CHECKED BY|ORDER BY|ADVICED BY|ADMINISTERED BY/);
  assert.equal(nonBcmaFacts([note('4', 'invalid')])[0].dateTime, '2026-06-24T01:12:00');
  assert.equal(nonBcmaFacts([note('5', '23/06/26', 'ACETYLCYSTEINE UD 600 MG TAB')])[0].name, 'Acetylcysteine');
  assert.equal(parseNonBcmaDate('31/02/26 AT 8 PM'), '');
  assert.equal(parseNonBcmaDate('23/06/26 AT 12 AM'), '2026-06-23T00:00:00');
});

test('Non-BCMA uses zero extraction calls, appears before AI, and findings disappear with a matching order', async () => {
  const record = { ...emptyRecord(), notes: [note('1', '11/6/26 AT 2:37 PM')] };
  const llm = fakeLlm({ note_facts: { facts: [] } });
  assert.deepEqual((await extractNoteFacts(record, llm)).facts, []);
  assert.equal(llm.requests.length, 0);
  const profile = await buildProfile(record, { aiRequested: false });
  assert.equal(profile.ai.calls, 0); assert.equal(profile.narrative, null);
  assert.equal(profile.sections.medications[0].status, 'given');
  assert.equal(profile.findings[0].kind, 'given-without-order');
  assert.match(profile.findings[0].title, /1 medicine given without an order \(Non-BCMA records\)/);
  const lanes = selectMedicationLanes(profile.sections.medications, profile.clinicalMap, new Map(profile.facts.map((fact) => [fact.id, fact])), null, Date.parse('2026-07-01'));
  assert.equal(lanes[0].segments[0].start, lanes[0].segments[0].end);
  assert.equal(lanes[0].segments[0].singleEvent, true);
  record.medications = [order('ACTIVE')];
  assert.equal(reconcile(record).findings.filter((finding) => ['medication-not-on-orders', 'given-without-order'].includes(finding.kind)).length, 0);
  record.allergies.items.push(allergy);
  assert.equal(reconcile(record).findings.find((finding) => finding.kind === 'allergy-medication-conflict').severity, 'high');
  await buildProfile(record, { llm });
  assert.equal(llm.requests.filter((request) => request.name === 'note_facts').length, 0);
  assert.doesNotMatch(JSON.stringify(llm.requests), /STAFF|B000000/);
});

test('unreleased and pending allergy matches are medium unsigned reviews; active or given facts retain high conflicts', () => {
  const record = { ...emptyRecord(), allergies: { items: [allergy] }, medications: [order('UNRELEASED'), order('PENDING')] };
  let findings = reconcile(record).findings;
  const unsigned = findings.find((finding) => finding.kind === 'allergy-unsigned-order');
  assert.equal(unsigned.severity, 'medium'); assert.match(unsigned.title, /unsigned order.*not released, not given/);
  assert.match(unsigned.detail, /deliberately left unsigned/);
  assert.equal(findings.some((finding) => finding.kind === 'allergy-medication-conflict'), false);
  assert.match(findings.find((finding) => finding.kind === 'pending-orders').detail, /2 orders not signed by a doctor yet/);
  record.notes = [note('1', '23/06/26 AT 8 PM')];
  assert.equal(reconcile(record).findings.find((finding) => finding.kind === 'allergy-medication-conflict').severity, 'high');
  record.notes = []; record.medications.push(order('ACTIVE'));
  assert.equal(reconcile(record).findings.find((finding) => finding.kind === 'allergy-medication-conflict').severity, 'high');
});

const problem = (id, name, status) => ({ id, name, status, isPrimary: true, episodeIds: ['e'], source: endpoint('/problems/dash-list', id) });
test('diagnosis groups prioritize ACTIVE over INACTIVE over REMOVED and retain per-row statuses without findings', async () => {
  const record = { ...emptyRecord(), problems: [problem('p1', "Parkinson's disease (G20)", 'REMOVED'), problem('p2', "Parkinson's disease (G20)", 'INACTIVE'),
    problem('p3', "Parkinson's disease (G20)", 'ACTIVE'), problem('p4', "Crohn's disease", 'REMOVED'), problem('p5', 'Asthma', 'INACTIVE')],
    diagnoses: [problem('d1', 'Diabetes', '')] };
  const reconciled = reconcile(record);
  assert.deepEqual(reconciled.findings, []);
  const { clinicalMap } = await buildClinicalMap(reconciled);
  const groups = diagnosisRows(clinicalMap.diagnoses);
  assert.deepEqual(groups.map((row) => row.status), ['active', 'active', 'inactive', 'removed']);
  const parkinson = groups.find((row) => row.name.includes('Parkinson'));
  assert.deepEqual(parkinson.entries.map((entry) => entry.status), ['REMOVED', 'INACTIVE', 'ACTIVE']);
  assert.equal(groups.find((row) => row.name.includes('Asthma')).primary, false);
  assert.equal(timelineDiagnoses(clinicalMap).length, 2);
  const fallback = sectionView(reconciled.sections, record);
  assert.equal(fallback.diagnoses.find((row) => row.name.includes('Parkinson')).entries.length, 3);
  const past = { ...record, diagnoses: [problem('dx', 'Past asthma', 'INACTIVE')] };
  assert.equal(episodeBrief(past, 'e').primaryDiagnosis, 'None coded');
  assert.doesNotMatch(fallbackNarrative(past).headline.text, /Past asthma/);
  const llm = fakeLlm({ clinical_map: { treatments: [], allergyExposures: [] } });
  record.medications = [order('ACTIVE')];
  await buildClinicalMap(reconcile(record), llm);
  const prompt = JSON.parse(llm.requests[0].prompt);
  assert.equal(prompt.diagnoses.length, 2); assert.ok(prompt.diagnoses.every((row) => row.status === 'active'));
  assert.doesNotMatch(JSON.stringify(prompt), /Crohn|Asthma/);
});

test('narrative and risk checks reject current claims from past problems and any use of removed problems', async () => {
  const record = { ...emptyRecord(), problems: [problem('inactive', 'Asthma', 'INACTIVE'), problem('removed', "Crohn's disease", 'REMOVED')] };
  const { facts } = reconcile(record); const factMap = new Map(facts.map((fact) => [fact.id, fact]));
  assert.match(sentenceIssue({ text: 'Asthma needs attention.', factIds: ['inactive'] }, factMap), /inactive problem as current/);
  assert.equal(sentenceIssue({ text: 'Asthma is recorded as inactive.', factIds: ['inactive'] }, factMap), '');
  assert.match(sentenceIssue({ text: 'Asthma is inactive and needs attention.', factIds: ['inactive'] }, factMap), /inactive problem as current/);
  assert.match(sentenceIssue({ text: "Crohn's disease is historical.", factIds: ['removed'] }, factMap), /removed problem/);
  const llm = fakeLlm({ narrative: { headline: { text: 'Asthma needs attention.', factIds: ['inactive'] }, story: [
    { text: 'Asthma is recorded as inactive.', factIds: ['inactive'] }, { text: "Crohn's disease needs treatment.", factIds: ['removed'] }],
    risks: [{ title: 'Asthma recurrence', reasoning: 'Asthma is recorded as inactive.', watch: 'Review.', priority: 'high', basis: 'clinical-reasoning', factIds: ['inactive'] }] } });
  const narrative = await writeNarrative(record, facts, [], [], llm);
  assert.equal(narrative.risks.length, 0); assert.equal(narrative.story.length, 1); assert.equal(narrative.dropped, 3);
  assert.doesNotMatch(llm.requests[0].prompt, /Crohn/); assert.match(llm.requests[0].prompt, /INACTIVE/);
  assert.match(llm.requests[0].system, /not signed by a doctor and not given/);
  assert.match(llm.requests[0].system, /INACTIVE means no longer active/);
});

test('connections reject inactive/removed diagnoses even with known IDs and valid dates', async () => {
  const record = { ...emptyRecord(), problems: [problem('inactive', 'Asthma', 'INACTIVE'), problem('removed', 'Migraine', 'REMOVED')], medications: [order('ACTIVE')] };
  const reconciled = reconcile(record);
  const llm = fakeLlm({ connections: { links: ['inactive', 'removed'].map((id) => ({ from: 'med:ACTIVE', to: id, relation: 'treats', basis: 'inferred', rationale: 'Treatment', quote: '' })) } });
  const result = await findConnections(reconciled.facts, [], llm);
  assert.equal(result.links.length, 0); assert.equal(result.dropped, 2);
  assert.match(llm.requests[0].prompt, /INACTIVE/); assert.doesNotMatch(llm.requests[0].prompt, /Migraine/);
});

const labHelpers = { parseDate: (value) => String(value).slice(0, 10), dateTime: (value) => value, assign: () => ['e'] };
test('each reported test becomes a sourced lab_result fact; abnormal results reach all analysis inputs', async () => {
  const report = normalizeLabReport({ accession: 'TEST 1', panel_name: 'Blood count', date_time_specimen_taken: '2026-06-15' }, { data: { results: [
    { test_name: 'Hemoglobin', value: '10.8', unit: 'g/dL', range: '13-17' }, { test_name: 'MCH', value: '24', unit: 'pg', range: '27-33' },
    { test_name: 'Platelets', value: '250', unit: '10^9/L', range: '150-450' }, { test_name: 'Unknown range', value: '8 H' },
  ] } }, labHelpers);
  const record = { ...emptyRecord(), labResults: [report] };
  const result = reconcile(record);
  const labs = result.facts.filter((fact) => fact.category === 'lab_result');
  assert.equal(labs.length, 4); assert.deepEqual(labs.map((fact) => fact.flag), ['low', 'low', 'normal', '']);
  assert.ok(labs.every((fact) => fact.source.recordId === 'TEST 1' && fact.reportId === report.id));
  assert.equal(result.sections.results.length, 4); assert.deepEqual(result.findings, []);
  const llm = fakeLlm(); await buildProfile(record, { llm });
  for (const stage of ['narrative', 'connections']) {
    const input = JSON.parse(llm.requests.find((request) => request.name === stage).prompt);
    assert.ok(input.facts.some((fact) => fact.name === 'Hemoglobin' && fact.flag === 'low' && fact.range === '13-17'));
  }
  const crowded = [...Array.from({ length: 250 }, (_, index) => ({ id: `n${index}`, category: 'symptom', name: 'Symptom', source: { type: 'note' } })), ...labs];
  assert.ok(salientFacts(crowded).some((fact) => fact.id === labs[0].id));
});

const administration = (cells = 'G - 09:00<br>R - 21:00<br>R - 22:00<br>H - 23:00<br>H - 23:30') => normalizeAdministrationReport({ data: {
  columns: ['Medication Name', 'Dosage', '15/06/2026', '16/06/2026'], rows: [['SULBACTAM 3G INJ', '3g IV', cells, 'G - 09:00']],
} }, { assign: () => ['e'] });
test('administration facts attach dose history to medicine rows and support stronger allergy and repeated refusal findings', async () => {
  const record = { ...emptyRecord(), medicationAdministrations: administration(), medications: [order('UNRELEASED')], allergies: { items: [allergy] } };
  const result = reconcile(record);
  assert.equal(result.sections.medications.length, 1);
  const history = result.sections.medications[0].administrations[0];
  assert.deepEqual(history.counts, { given: 2, infusing: 0, completed: 0, stopped: 0, refused: 2, held: 2, unknown: 0, administered: 2 });
  assert.equal(history.lastGiven, '2026-06-16T09:00:00');
  assert.equal(history.source.endpoint, '/coversheet/reports/medication-administration');
  const conflict = result.findings.find((finding) => finding.kind === 'allergy-medication-conflict');
  assert.equal(conflict.severity, 'high'); assert.match(conflict.title, /administered/); assert.ok(conflict.factIds.includes(history.id));
  assert.equal(result.findings.find((finding) => finding.kind === 'repeated-refusals-holds').severity, 'medium');
  const fact = compactFact(history); assert.equal(fact.counts.given, 2); assert.equal(fact.lastGiven, history.lastGiven);
  const llm = fakeLlm(); await buildProfile(record, { llm });
  assert.match(llm.requests.find((request) => request.name === 'narrative').prompt, /2026-06-16T09:00:00/);
  record.medicationAdministrations = normalizeAdministrationReport({ data: { columns: ['Medication Name', 'Dosage', '15/06/2026'], rows: [['SULBACTAM', '', 'R - 09:00<br>R - 21:00']] } }, { assign: () => ['e'] });
  record.medications = [];
  assert.equal(reconcile(record).findings.some((finding) => finding.kind === 'allergy-medication-conflict'), false);
});


test('report and Non-BCMA brand names reuse existing order ingredient mappings for matching', () => {
  const record = { ...emptyRecord(), medications: [{ ...order('ACTIVE'), name: 'CALAPTIN 120MG TAB' }],
    notes: [note('brand', '16/06/26 AT 9 AM', 'TAB CALAPTIN 120MG')],
    medicationAdministrations: normalizeAdministrationReport({ data: { columns: ['Medication Name', 'Dosage', '16/06/2026'], rows: [['CALAPTIN 120MG TAB', '', 'G - 09:00']] } }, { assign: () => ['e'] }) };
  const result = reconcile(record, [], { ingredients: new Map([['CALAPTIN 120MG TAB', 'verapamil']]) });
  assert.equal(result.sections.medications.length, 1);
  assert.equal(result.sections.medications[0].factIds.length, 3);
  assert.equal(result.findings.some((finding) => finding.kind === 'medication-not-on-orders'), false);
});

test('staff names and employee IDs are removed from note text, clinical words are kept', async () => {
  const { redactStaffNames, noteTextLines } = await import('../server/noteText.js');
  assert.equal(redactStaffNames('INJ KETAMINE 100 MG IV STAT GIVEN AS PER DR ANITA ORDER'), 'INJ KETAMINE 100 MG IV STAT GIVEN AS PER DR [name] ORDER');
  assert.equal(redactStaffNames('Consultant:DR ANITA SHARMA'), 'Consultant:DR [name]');
  assert.equal(redactStaffNames('ADMITTED UNDER DR ANITA AND DR RAVI KUMAR'), 'ADMITTED UNDER DR [name] AND DR [name]');
  assert.equal(redactStaffNames('CHECKED BY S/N RIYA B012345'), 'CHECKED BY S/N [name] [staff ID]');
  assert.equal(redactStaffNames('DR INFORMED ABOUT BP'), 'DR INFORMED ABOUT BP');
  assert.equal(redactStaffNames('Hb 10.8 dropped'), 'Hb 10.8 dropped');
  assert.deepEqual(noteTextLines('<table><tr><td>INJ KCL</td><td>AS PER DR RIYA ORDER</td></tr></table>'), ['INJ KCL | AS PER DR [name] ORDER']);
});

test('Non-BCMA doses without an order form one grouped finding, not one card per drug', async () => {
  const { reconcile } = await import('../server/reconcile.js');
  const note = (id, drug) => ({ id: `note:${id}`, noteIen: id, title: 'Medication Administration Record (Non-BCMA)', date: '2026-06-11', dateTime: '2026-06-11T14:37:00',
    episodeIds: ['1-1'], source: { type: 'endpoint', endpoint: '/clinical-notes/list', recordId: id },
    lines: [`1 | ${drug} | 11/6/26 AT 2:37 PM`], text: `1 | ${drug} | 11/6/26 AT 2:37 PM` });
  const record = { dfn: 'X', episodes: [{ id: '1-1', visitType: 'inpatient', startDate: '2026-06-10', number: 1 }],
    allergies: { assessment: 'nka', items: [] }, diagnoses: [], problems: [], complaints: [], medications: [], labOrders: [], radOrders: [], vitals: [],
    notes: [note('1', 'INJ SULBACTAM 3GRAM IV INFUSION'), note('2', 'INJ POLYBAXIN 15 LAKH IV INFUSION')] };
  const findings = reconcile(record).findings.filter((finding) => ['given-without-order', 'medication-not-on-orders'].includes(finding.kind));
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, 'given-without-order');
  assert.equal(findings[0].factIds.length, 2);
  assert.match(findings[0].title, /^2 medicines given without an order \(Non-BCMA records\)/);
});
