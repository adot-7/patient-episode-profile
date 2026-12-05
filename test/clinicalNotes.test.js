import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractBackgroundHistory, factsFromNotes, mergeFacts } from '../server/sansys.js';

test('explicit note labels and structured note objects retain provenance without promoting an assessment into a diagnosis', () => {
  const note = {
    noteIen: 'SOURCE-1', title: 'Consult note', dateOfEntry: '2026-03-12 10:15', episodeId: 'visit-2',
    content: ['Chief complaint: Chest tightness', 'Assessment: Possible bronchospasm; needs review.', 'Diagnosis: Bronchospasm.', 'Smoking history: Former smoker.'],
    patientObjects: { diagnoses: [{ diagnosis: 'Bronchospasm', dateEntered: '2026-03-12 10:15' }] },
  };
  const facts = factsFromNotes([note]);
  assert.deepEqual(facts.complaints.map((item) => item.name), ['Chest tightness']);
  assert.deepEqual(facts.diagnoses.map((item) => item.diagnosis), ['Bronchospasm']);
  assert.equal(facts.complaints[0].provenance[0].path, 'data.content[0]');
  assert.equal(facts.diagnoses[0].provenance[0].path, 'data.patient_objects.diagnoses[0]');
  assert.equal(mergeFacts([], facts.complaints, 'complaints')[0].needsVerification, true);
  const endpoint = { diagnosis: 'Bronchospasm', provenance: [{ sourceType: 'sansys-endpoint', endpoint: '/diagnosis/dash/list' }] };
  const merged = mergeFacts([endpoint], facts.diagnoses, 'diagnoses');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].needsVerification, false);
  assert.equal(merged[0].provenance.length, 2);
  const history = extractBackgroundHistory([note]);
  assert.equal(history[0].provenance[0].path, 'data.content[3]');
});
