import test from 'node:test';
import assert from 'node:assert/strict';
import { extractNoteFacts } from '../server/noteFacts.js';
import { reconcile, drugKey, createIngredientLookup } from '../server/reconcile.js';
import { fixture, fakeLlm, medId, allergyId } from './v2.helpers.mjs';

test('PAT200005 reconciliation adds note medication, allergy and all four expected findings', async () => {
  const { facts: noteFacts } = await extractNoteFacts(fixture, fakeLlm());
  const { facts, sections, findings } = reconcile(fixture, noteFacts);
  assert.equal(facts.length, 15); // patient, 2 episodes, 6 orders, 2 diagnoses, 1 problem, 1 allergy, 2 note facts.
  assert.deepEqual(facts.slice(0, 3).map((fact) => fact.category), ['patient', 'episode', 'episode']);
  assert.equal(facts[0].id, 'patient');
  assert.ok(facts.slice(1, 3).every((fact) => fact.id.startsWith('episode:')));
  assert.equal(new Set(facts.map((fact) => fact.id)).size, facts.length);
  const medication = sections.medications.find((row) => row.id === medId);
  assert.equal(medication.origin, 'note');
  assert.equal(medication.sources[0].type, 'note');
  assert.equal(sections.medications.length, 7);
  assert.equal(sections.allergies.find((row) => row.id === allergyId).origin, 'note');
  assert.equal(sections.diagnoses.length, 3);
  assert.deepEqual(new Set(findings.map((finding) => finding.kind)), new Set([
    'allergy-not-on-list', 'allergy-medication-conflict', 'medication-not-on-orders', 'pending-orders',
  ]));
  for (const finding of findings) assert.ok(finding.factIds.every((id) => facts.some((fact) => fact.id === id)));
  const conflict = findings.find((finding) => finding.kind === 'allergy-medication-conflict');
  assert.equal(conflict.id, 'finding:allergy-medication-conflict:paracetamol');
  assert.equal(conflict.severity, 'high');
  assert.match(conflict.detail, /paracetamol 1000 mg given 7 Dec 2026 \(Clinical Cardiology Procedure Note\) · Allergy to paracetamol documented 7 Dec 2026 \(Clinical Cardiology Procedure Note\)/);
  assert.equal(findings.find((finding) => finding.kind === 'pending-orders').factIds.length, 5);
});

test('drug keys strip strengths, dosage forms and punctuation and share synonyms', () => {
  for (const name of ['PARACETAMOL 500MG TAB', 'acetaminophen', 'PCM', 'Dolo 650 mg', 'Crocin', 'Calpol', '500mg paracetamol tablets', '10% cream paracetamol']) {
    assert.equal(drugKey(name), 'paracetamol', name);
  }
  assert.equal(drugKey('unknown brand 500 mg', 'paracetamol'), 'paracetamol');
});

test('ingredient lookup is batched, cached, labelled model knowledge and null-safe', async () => {
  assert.equal((await createIngredientLookup(null)(['CALAPTIN'])).size, 0);
  const llm = fakeLlm({ ingredient_lookup: { items: [
    { name: 'CALAPTIN 80MG TAB', generic: 'verapamil' }, { name: 'invented', generic: 'bad' },
  ] } });
  const lookup = createIngredientLookup(llm);
  const first = await lookup(['CALAPTIN 80MG TAB', 'JAKAVI']);
  assert.equal(first.get('CALAPTIN 80MG TAB'), 'verapamil');
  first.clear();
  const second = await lookup(['JAKAVI', 'CALAPTIN 80MG TAB', 'JAKAVI']);
  assert.equal(second.size, 1);
  assert.equal(llm.requests.length, 1);
  const { facts } = reconcile(fixture, [], { ingredients: second });
  assert.equal(facts.find((fact) => fact.id === 'med:2724').ingredientSource, 'model-knowledge');
});

test('matching notes attach to orders, preserve both sources and suppress absence findings', async () => {
  const { facts: noteFacts } = await extractNoteFacts(fixture, fakeLlm());
  const record = structuredClone(fixture);
  record.medications.push({ ...record.medications[0], id: 'med:pcm', name: 'Calpol 500mg TAB' });
  record.allergies.items.push({ ...record.allergies.items[0], id: 'allergy:pcm', allergen: 'acetaminophen' });
  const { sections, findings } = reconcile(record, noteFacts);
  const row = sections.medications.find((row) => row.id === 'med:pcm');
  assert.equal(row.origin, 'both');
  assert.deepEqual(row.factIds, ['med:pcm', medId]);
  assert.deepEqual(row.sources.map((source) => source.type), ['endpoint', 'note']);
  assert.equal(sections.allergies.find((row) => row.id === 'allergy:pcm').origin, 'both');
  assert.equal(findings.some((finding) => ['allergy-not-on-list', 'medication-not-on-orders'].includes(finding.kind)), false);
});

test('denied allergies and not-given or denied medications never generate a conflict', async () => {
  const { facts } = await extractNoteFacts(fixture, fakeLlm());
  const denied = reconcile(fixture, facts.map((fact) => fact.category === 'allergy' ? { ...fact, status: 'denied' } : fact));
  assert.equal(denied.sections.allergies.length, 1);
  assert.equal(denied.findings.some((finding) => finding.kind === 'allergy-medication-conflict'), false);
  for (const status of ['not_given', 'denied']) {
    const result = reconcile(fixture, facts.map((fact) => fact.category === 'medication' ? { ...fact, status } : fact));
    assert.equal(result.findings.some((finding) => finding.kind === 'allergy-medication-conflict'), false);
  }
});

test('all structured kinds share the fact ID space; note categories map to their sections', () => {
  const record = structuredClone(fixture);
  const base = { episodeIds: [], source: { type: 'endpoint', endpoint: '/test', recordId: '1' }, name: 'recorded', status: 'PENDING' };
  record.complaints = [{ ...base, id: 'cc:1' }];
  record.labOrders = [{ ...base, id: 'lab:1' }];
  record.radOrders = [{ ...base, id: 'rad:1' }];
  record.vitals = [{ ...base, id: 'vital:1', value: '75', unit: 'bpm', dateTime: '2026-12-07T12:00:00' }];
  const notes = ['procedure', 'lab_result', 'vital', 'plan', 'history', 'diagnosis'].map((category, i) => ({
    id: `nf:${i}`, category, kind: category, name: category === 'diagnosis' ? 'Diabetes mellitus' : 'recorded',
    detail: '', status: 'present', date: '2026-12-07', episodeIds: [], source: { type: 'note', quote: 'recorded' },
  }));
  const result = reconcile(record, notes);
  for (const id of ['cc:1', 'lab:1', 'rad:1', 'vital:1']) assert.ok(result.facts.some((fact) => fact.id === id));
  assert.equal(result.sections.procedures.length, 1);
  assert.equal(result.sections.results.length, 2);
  assert.equal(result.sections.plans.length, 1);
  assert.equal(result.sections.history.length, 1);
  assert.equal(result.findings.find((finding) => finding.kind === 'diagnosis-not-coded').severity, 'medium');
  assert.ok(result.findings.find((finding) => finding.kind === 'pending-orders').factIds.includes('lab:1'));
  const matched = reconcile(record, [{ ...notes.at(-1), name: 'Atrial fibrillation' }]);
  assert.equal(matched.findings.some((finding) => finding.kind === 'diagnosis-not-coded'), false);
});

test('conflict detail orders events by date rather than input order', async () => {
  const { facts } = await extractNoteFacts(fixture, fakeLlm());
  facts[0].date = '2026-12-08';
  const result = reconcile(fixture, facts);
  assert.match(result.findings.find((finding) => finding.kind === 'allergy-medication-conflict').detail, /^Allergy to paracetamol documented 7 Dec 2026/);
});

test('order-status-mismatch is high severity when a note says metformin is held but the order is ACTIVE', () => {
  const record = structuredClone(fixture);
  record.medications.push({ ...record.medications[0], id: 'med:metformin', name: 'Metformin 500mg TAB', status: 'ACTIVE' });
  const note = { id: 'nf:metformin', category: 'medication', kind: 'medication', name: 'metformin', generic: 'metformin',
    detail: '', status: 'held', date: '2026-12-08', episodeIds: [], source: { type: 'note', noteId: 'note:1', quote: 'metformin held' } };
  const { findings, facts } = reconcile(record, [note]);
  const mismatch = findings.find((finding) => finding.kind === 'order-status-mismatch');
  assert.ok(mismatch);
  assert.equal(mismatch.severity, 'high');
  assert.deepEqual([...mismatch.factIds].sort(), ['med:metformin', 'nf:metformin']);
  assert.ok(mismatch.factIds.every((id) => facts.some((fact) => fact.id === id)));
  const stopped = reconcile(record, [{ ...note, status: 'given' }]).findings;
  assert.equal(stopped.some((finding) => finding.kind === 'order-status-mismatch'), false);
  record.medications.at(-1).status = 'DISCONTINUED';
  assert.equal(reconcile(record, [note]).findings.some((finding) => finding.kind === 'order-status-mismatch'), false);
});

test('findings carry the subject used in their id', async () => {
  const { findings } = reconcile(fixture, (await extractNoteFacts(fixture, fakeLlm())).facts);
  assert.ok(findings.length > 0);
  for (const finding of findings) assert.ok(finding.subject && finding.id.endsWith(`:${finding.subject}`), finding.id);
  assert.ok(findings.some((finding) => finding.subject === 'paracetamol'));
});
