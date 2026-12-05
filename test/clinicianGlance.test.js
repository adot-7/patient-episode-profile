import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoEpisodePatient } from '../server/demoPatient.js';
import { mergeTimelineEvidence } from '../client/src/timelineData.js';
import { clinicianGlance } from '../client/src/glanceData.js';

test('quick view distinguishes note-derived presentation from endpoint facts and keeps latest dated results', () => {
  const ids = ['demo-ip-001', 'demo-ip-002', 'demo-op-003'];
  const lightweight = ids.map((id) => ({ patient: demoEpisodePatient(id, { includeNoteDetails: false }) }));
  const notes = ids.map((id) => demoEpisodePatient(id, { noteDetailLimit: 'all' }));
  const before = clinicianGlance(lightweight);
  assert.ok(!before.presentations.some((item) => item.name === 'Chest tightness'));
  const merged = mergeTimelineEvidence(lightweight, notes.map((patient) => ({ episodeId: patient.episodeId, complaints: patient.complaints, diagnoses: patient.diagnoses })));
  const after = clinicianGlance(merged);
  const noteOnly = after.presentations.find((item) => item.name === 'Chest tightness');
  assert.equal(noteOnly.episodeId, 'demo-ip-002');
  assert.equal(noteOnly.provenance[0].sourceType, 'clinical-note');
  assert.equal(after.latest.episodeId, 'demo-op-003');
  assert.equal(after.recentLabs[0].displayValue, '7.2');
  assert.equal(after.latestOxygen.value, 97);
  assert.ok(after.reviewOrders.some((item) => item.status === 'PENDING'));
});
