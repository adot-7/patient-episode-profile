import test from 'node:test';
import assert from 'node:assert/strict';
import { extractNoteFacts } from '../server/noteFacts.js';
import { reconcile } from '../server/reconcile.js';
import { buildClinicalMap, finishClinicalMap } from '../server/clinicalMap.js';
import { fixture, fakeLlm } from './v2.helpers.mjs';

const empty = { treatments: [], allergyExposures: [] };
const mapLlm = (response) => ({ requests: [], async json(request) { this.requests.push(request); return structuredClone(response); } });
async function reconciled() {
  const { facts } = await extractNoteFacts(fixture, fakeLlm());
  return reconcile(fixture, facts);
}
const dx = (map, name) => map.clinicalMap.diagnoses.find((item) => item.name === name);

test('aliases resolve to groups; unknown aliases and empty reasons are dropped and counted', async () => {
  const llm = mapLlm({ treatments: [
    { diagnosis: 'D1', medication: 'M2', reason: 'x' },
    { diagnosis: 'D9', medication: 'M2', reason: 'bad diagnosis' },
    { diagnosis: 'D1', medication: 'M99', reason: 'bad medication' },
    { diagnosis: 'D2', medication: 'M2', reason: '   ' },
  ], allergyExposures: [] });
  const { clinicalMap } = await buildClinicalMap(await reconciled(), llm);
  const typhoid = dx({ clinicalMap }, 'TYPHOID MENINGITIS');
  assert.equal(typhoid.treatments.length, 1);
  assert.equal(typhoid.treatments[0].name, 'BICALPRO TAB');
  assert.equal(typhoid.treatments[0].basis, 'typical-use');
  assert.equal(typhoid.treatments[0].reason, 'x');
  assert.equal(clinicalMap.dropped, 3);
  assert.equal(dx({ clinicalMap }, 'ESSENTIAL (PRIMARY) HYPERTENSION').treatments.length, 0);
});

test('model prompt carries only aliases and names, no fact ids or patient identity', async () => {
  const llm = mapLlm(empty);
  await buildClinicalMap(await reconciled(), llm);
  assert.equal(llm.requests.length, 1);
  assert.equal(llm.requests[0].name, 'clinical_map');
  const text = `${llm.requests[0].system}\n${llm.requests[0].prompt}`;
  assert.doesNotMatch(text, /med:|nf:|dx:|allergy:|problem:|episode:/);
  const patient = fixture.patient || {};
  for (const value of [patient.name, patient.patientName, patient.mrn, patient.uhid, patient.dob, patient.birthDate, patient.id]) {
    if (typeof value === 'string' && value.length > 2) assert.ok(!text.includes(value), value);
  }
  assert.doesNotMatch(text, /PAT200005/);
  const input = JSON.parse(llm.requests[0].prompt);
  assert.ok(input.diagnoses.every((item) => /^D\d+$/.test(item.id)));
  assert.ok(input.allergies.every((item) => /^A\d+$/.test(item.id)));
  assert.ok(input.medications.every((item) => /^M\d+$/.test(item.id)));
});

test('same-drug exposure by ingredient key needs no LLM (note allergy and note medication)', async () => {
  const { clinicalMap, findings } = await buildClinicalMap(await reconciled(), null);
  const allergy = clinicalMap.allergies.find((item) => item.id === 'alg:paracetamol');
  assert.equal(allergy.exposures.length, 1);
  assert.equal(allergy.exposures[0].relation, 'same-drug');
  assert.equal(allergy.exposures[0].basis, 'ingredient-match');
  assert.equal(clinicalMap.allergies.find((item) => item.id === 'alg:dacarbazine').exposures.length, 0);
  assert.equal(findings.length, 0);
});

test('cross-reactive exposure with an active medication yields one finding; discontinued yields none', async () => {
  const crossReactive = { treatments: [], allergyExposures: [{ allergy: 'A1', medication: 'M2', relation: 'cross-reactive', drugClass: 'alkylating agents' }] };
  const base = await reconciled();
  const active = structuredClone(base);
  const bicalpro = active.sections.medications.find((row) => /BICALPRO/.test(row.name));
  for (const id of bicalpro.factIds || [bicalpro.id]) active.facts.find((fact) => fact.id === id).status = 'ACTIVE';
  const { findings, clinicalMap } = await buildClinicalMap(active, mapLlm(crossReactive));
  assert.equal(findings.length, 1);
  const [finding] = findings;
  assert.equal(finding.kind, 'allergy-cross-reactivity');
  assert.equal(finding.severity, 'medium');
  assert.equal(finding.subject, 'dacarbazine');
  const allergy = active.sections.allergies.find((row) => /DACARBAZINE/i.test(row.name));
  for (const id of [...(allergy.factIds || [allergy.id]), ...(bicalpro.factIds || [bicalpro.id])]) assert.ok(finding.factIds.includes(id), id);
  assert.equal(clinicalMap.allergies.find((item) => item.id === 'alg:dacarbazine').exposures[0].relation, 'cross-reactive');

  const stopped = structuredClone(base);
  for (const id of bicalpro.factIds || [bicalpro.id]) stopped.facts.find((fact) => fact.id === id).status = 'DISCONTINUED';
  const result = await buildClinicalMap(stopped, mapLlm(crossReactive));
  assert.equal(result.findings.length, 0);
  assert.equal(result.clinicalMap.allergies.find((item) => item.id === 'alg:dacarbazine').exposures.length, 1);
});

const synthetic = () => {
  const facts = [
    { id: 'dx:1', category: 'diagnosis', name: 'Essential (primary) hypertension', source: { type: 'record' }, episodeIds: ['e1'] },
    { id: 'med:1', category: 'medication', name: 'AMLODIPINE 5MG TAB', status: 'ACTIVE', source: { type: 'record' }, episodeIds: ['e1'] },
    { id: 'med:2', category: 'medication', name: 'ATENOLOL 50MG TAB', status: 'ACTIVE', source: { type: 'record' }, episodeIds: ['e1'] },
  ];
  const sections = {
    diagnoses: [{ id: 'dx:1', name: 'Essential (primary) hypertension', origin: 'record', factIds: ['dx:1'] }],
    medications: [{ id: 'med:1', name: 'AMLODIPINE 5MG TAB', origin: 'record', factIds: ['med:1'] },
      { id: 'med:2', name: 'ATENOLOL 50MG TAB', origin: 'record', factIds: ['med:2'] }],
    allergies: [],
  };
  return { facts, sections, findings: [] };
};

test('finishClinicalMap upgrades or adds stated treats links and attaches non-pending findings', async () => {
  const input = synthetic();
  const llm = mapLlm({ treatments: [{ diagnosis: 'D1', medication: 'M1', reason: 'calcium channel blocker for BP' }], allergyExposures: [] });
  const { clinicalMap } = await buildClinicalMap(input, llm);
  const group = clinicalMap.diagnoses[0];
  assert.equal(group.treatments.length, 1);
  const firstMed = input.facts.find((fact) => fact.id === group.treatments[0].factIds[0]);
  const otherMed = input.facts.find((fact) => fact.category === 'medication' && fact.id !== firstMed.id);
  const findings = [
    { id: 'f:conflict', kind: 'medication-not-on-orders', factIds: ['dx:1'] },
    { id: 'f:pending', kind: 'pending-orders', factIds: ['dx:1', 'med:1'] },
    { id: 'f:other', kind: 'x', factIds: ['med:1'] },
  ];
  finishClinicalMap(clinicalMap, { facts: input.facts, findings, links: [
    { from: firstMed.id, to: 'dx:1', relation: 'treats', basis: 'stated' },
    { from: 'dx:1', to: otherMed.id, relation: 'treats', basis: 'stated' },
    { from: 'dx:1', to: 'med:1', relation: 'treats', basis: 'inferred' },
  ] });
  assert.equal(group.treatments.length, 2);
  assert.equal(group.treatments.find((item) => item.factIds.includes(firstMed.id)).basis, 'stated');
  assert.equal(group.treatments.find((item) => item.factIds.includes(otherMed.id)).basis, 'stated');
  assert.deepEqual(group.findingIds, ['f:conflict']);
});

test('diagnosis note mentions match significant tokens only, not generic words', async () => {
  const input = synthetic();
  const note = (id, quote) => ({ id, category: 'finding', name: 'finding', detail: '', quote, source: { type: 'note' }, episodeIds: ['e1'] });
  input.facts.push(note('nf:1', 'Known hypertension, BP well controlled'), note('nf:2', 'Primary survey essential checks completed'));
  const { clinicalMap } = await buildClinicalMap(input, null);
  assert.deepEqual(clinicalMap.diagnoses[0].noteFactIds, ['nf:1']);
});
