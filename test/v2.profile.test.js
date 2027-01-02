import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProfile, buildEpisodeDraft } from '../server/profile.js';
import { fixture, fakeLlm, medId, medicationFact } from './v2.helpers.mjs';

test('fixture preserves raw clinical text, six inpatient medication sigs, and excludes I/O chart vitals', () => {
  assert.equal(fixture.episodes.length, 2);
  assert.equal(fixture.medications.length, 6);
  assert.ok(fixture.medications.every((item) => item.episodeIds.length === 1 && item.episodeIds[0] === '1-19556254'));
  // Expected tooltip remainders from the supplied dumps; tests need only the committed PatientRecord fixture.
  assert.deepEqual(fixture.medications.map((medication) => medication.sig), [
    '2.25gm PO BID(08&20HRS) Take after meals', '120MG PO ONCE(ONE TIME ONLY)',
    '1 TABLET PO BID Take after meals', '1 TAB PO STAT(ONE TIME ONLY)',
    '2.25GM PO BID Take after meals', '4.5GM TOP ROUTINE',
  ]);
  assert.equal(fixture.notes.length, 4);
  assert.equal(fixture.notes.filter((note) => note.text).length, 2);
  assert.equal(fixture.notes[0].text, 'Procedure: we gave 1000mg paracetamol. ');
  assert.equal(fixture.notes[1].text, 'Date of Surgery : 2026-12-07\nFindings : the patient has developed an allergy to paracetamol medication');
  assert.equal(fixture.vitals.length, 0);
  assert.equal(fixture.allergies.items[0].allergen, 'DACARBAZINE');
  assert.equal(fixture.problems[0].name, 'Atrial fibrillation');
  assert.equal(fixture.diagnoses.length, 2);
});

test('llm=null yields records-only sections and findings with explicit AI error and honest coverage', async () => {
  const profile = await buildProfile(fixture, { llm: null });
  assert.equal(profile.ai.mode, 'records-only');
  assert.match(profile.ai.error, /notes were not read/);
  assert.equal(profile.ai.calls, 0);
  assert.equal(profile.facts.length, 13); // 10 structured + 2 episode facts + patient fact
  assert.equal(profile.sections.medications.length, 6);
  assert.equal(profile.findings[0].kind, 'pending-orders');
  assert.equal(profile.coverage.notesRead, 0);
  assert.equal(profile.coverage.notesWithText, 2);
});

test('full pipeline uses five calls, preserves source record, and returns measured coverage', async () => {
  const llm = fakeLlm();
  const before = structuredClone(fixture);
  const progress = [];
  const profile = await buildProfile(fixture, { llm, onProgress: (event) => progress.push(event) });
  assert.equal(profile.ai.mode, 'full');
  assert.equal(profile.ai.calls, 5);
  assert.equal(profile.ai.model, 'fake-gemini');
  const connectionInput = JSON.parse(llm.requests.find((request) => request.name === 'connections').prompt);
  assert.deepEqual(connectionInput.facts.find((fact) => fact.id === medId).episodes, [2]);
  assert.equal(connectionInput.facts.find((fact) => fact.id === 'med:2726').date, '2026-12-14');
  assert.equal(profile.links.length, 1);
  assert.equal(profile.narrative.story.length, 2);
  assert.deepEqual(profile.coverage, { notesRead: 2, notesParsedDeterministically: 0, notesWithText: 2, factsExtracted: 2, factsRejected: 0, sentencesDropped: 0, linksDropped: 0 });
  assert.deepEqual(fixture, before);
  assert.ok(progress.some((event) => event.stage === 'complete'));
});

test('narrative failure preserves all verified facts, deterministic findings, and connections', async () => {
  const profile = await buildProfile(fixture, { llm: fakeLlm({ narrative: new Error('narrative unavailable') }) });
  assert.equal(profile.ai.mode, 'partial');
  assert.match(profile.ai.error, /narrative unavailable/);
  assert.ok(profile.facts.some((fact) => fact.id === medId));
  assert.ok(profile.findings.some((finding) => finding.kind === 'allergy-medication-conflict'));
  assert.equal(profile.links.length, 1);
  assert.equal(profile.coverage.factsExtracted, 2);
  assert.equal(profile.narrative.story.length, 0);
});

test('failed connections preserve deterministic links and still attempt narrative', async () => {
  const llm = fakeLlm({ connections: new Error('connections unavailable') });
  const profile = await buildProfile(fixture, { llm });
  assert.equal(profile.links.length, 1);
  assert.equal(profile.narrative.story.length, 2);
  assert.match(profile.ai.error, /connections unavailable/);
});

test('failed ingredient mapping retains note evidence and uses deterministic drug keys', async () => {
  const profile = await buildProfile(fixture, { llm: fakeLlm({ ingredient_lookup: new Error('lookup unavailable') }) });
  assert.equal(profile.facts.length, 15);
  assert.ok(profile.findings.some((finding) => finding.kind === 'allergy-medication-conflict'));
});

test('failed extraction retains structured data; failure after a batch retains that batch and accurate coverage', async () => {
  const unavailable = await buildProfile(fixture, { llm: fakeLlm({ note_facts: new Error('extraction unavailable'), narrative: new Error('unavailable') }) });
  assert.equal(unavailable.facts.length, 13);
  assert.equal(unavailable.coverage.notesRead, 0);
  const record = structuredClone(fixture);
  record.notes[0].text += ' '.repeat(35000);
  record.notes[1].text += ' '.repeat(35000);
  let calls = 0;
  const llm = fakeLlm({ note_facts: () => {
    if (++calls === 2) throw new Error('batch failed');
    return { facts: [medicationFact] };
  } });
  const partial = await buildProfile(record, { llm });
  assert.equal(partial.coverage.notesRead, 1);
  assert.equal(partial.coverage.factsExtracted, 1);
  assert.ok(partial.facts.some((fact) => fact.id === medId));
});

test('episode draft reuses profile facts and makes only the scoped narrative call', async () => {
  const profile = await buildProfile(fixture, { llm: fakeLlm() });
  const llm = fakeLlm();
  const draft = await buildEpisodeDraft(fixture, profile, '1-19556254', { llm });
  assert.equal(draft.ai.usage.calls, 1);
  assert.equal(draft.coverage.scope, 'profile');
  assert.deepEqual(llm.requests.map((request) => request.name), ['narrative']);
  await assert.rejects(buildEpisodeDraft(fixture, profile, 'missing', { llm }), /Unknown episode/);
});

function splitEpisodeRecord() {
  const record = structuredClone(fixture);
  record.notes[1].episodeIds = [record.episodes.find((episode) => episode.id !== '1-19556254').id];
  return record;
}

const extractionInput = (request) => JSON.parse(request.prompt.split('\n').at(-1));

test('episode without a profile extracts only its notes and reconciles against allergies in other episodes', async () => {
  const record = splitEpisodeRecord();
  record.allergies.items.push({ id: 'other-allergy', allergen: 'paracetamol', episodeIds: record.notes[1].episodeIds,
    source: { type: 'endpoint', endpoint: '/allergies', recordId: 'other-allergy' } });
  const llm = fakeLlm({ note_facts: { facts: [medicationFact] } });
  const progress = [];
  const draft = await buildEpisodeDraft(record, null, '1-19556254', { llm, onProgress: (value) => progress.push(value) });
  assert.deepEqual(extractionInput(llm.requests.find((call) => call.name === 'note_facts')).map((note) => note.noteId), [record.notes[0].id]);
  const conflict = draft.findings.find((finding) => finding.kind === 'allergy-medication-conflict');
  assert.ok(conflict.factIds.includes('other-allergy'));
  assert.ok(conflict.factIds.includes(medId));
  assert.ok(draft.links.some((link) => [link.from, link.to].includes('other-allergy')));
  assert.ok(draft.facts.some((fact) => fact.id === 'other-allergy'));
  assert.equal(draft.coverage.notesWithText, 1);
  assert.ok(draft.facts.filter((fact) => fact.source?.type === 'note').every((fact) => fact.episodeIds.includes('1-19556254')));
  const narrativeInput = JSON.parse(llm.requests.find((call) => call.name === 'narrative').prompt);
  assert.equal(narrativeInput.episodes.length, 1);
  assert.ok(narrativeInput.facts.some((fact) => fact.id === 'other-allergy'));
  assert.ok(progress.some((value) => value.stage === 'extract'));
});

test('per-note cache shares work from an episode to the overview and from the overview to another episode', async () => {
  const record = splitEpisodeRecord();
  for (const note of record.notes.filter((item) => item.text)) note.text += ' '.repeat(35000);
  const llm = fakeLlm({ note_facts: (request) => ({ facts: extractionInput(request).some((note) => note.noteId === medicationFact.noteId) ? [medicationFact] : [] }) });
  await buildEpisodeDraft(record, null, '1-19556254', { llm });
  const afterEpisode = llm.requests.length;
  const overview = await buildProfile(record, { llm });
  const extractedLater = llm.requests.slice(afterEpisode).filter((request) => request.name === 'note_facts');
  assert.equal(extractedLater.length, 1);
  assert.deepEqual(extractionInput(extractedLater[0]).map((note) => note.noteId), [record.notes[1].id]);
  assert.ok(overview.facts.some((fact) => fact.id === medId));
  assert.equal(overview.coverage.notesRead, 2);
  const afterOverview = llm.requests.length;
  // Even without the completed overview object, extraction can reuse its individual notes.
  await buildEpisodeDraft(record, null, record.notes[1].episodeIds[0], { llm });
  assert.equal(llm.requests.slice(afterOverview).filter((request) => request.name === 'note_facts').length, 0);
  const cold = fakeLlm();
  await buildProfile(record, { llm: cold });
  assert.equal(cold.requests.filter((request) => request.name === 'note_facts').length, 2);
  assert.equal(extractedLater.length, 1); // warm overview reads one batch instead of two
  const afterCold = cold.requests.length;
  await buildEpisodeDraft(record, null, '1-19556254', { llm: cold });
  assert.equal(cold.requests.slice(afterCold).filter((request) => request.name === 'note_facts').length, 0);
});
