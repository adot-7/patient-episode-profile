import test from 'node:test';
import assert from 'node:assert/strict';
import { writeNarrative, verifySentence, mentionsFact } from '../server/narrative.js';
import { extractNoteFacts } from '../server/noteFacts.js';
import { reconcile } from '../server/reconcile.js';
import { fixture, fakeLlm, medId, allergyId } from './v2.helpers.mjs';

test('narrative drops only sentences with uncited numbers, dates, or IDs and keeps verified sentences', async () => {
  const { facts } = reconcile(fixture, (await extractNoteFacts(fixture, fakeLlm())).facts);
  const llm = fakeLlm({ narrative: { headline: { text: 'Paracetamol patient has 999 episodes.', factIds: [medId] },
    story: [
      { text: 'Paracetamol 1000 mg was given on 07 Dec 2026.', factIds: [medId] },
      { text: 'Paracetamol 999 mg was given.', factIds: [medId] },
      { text: 'Paracetamol was given on 08 Dec 2026.', factIds: [medId] },
      { text: 'An allergy to paracetamol was documented.', factIds: [allergyId] },
      { text: 'A new diagnosis was recorded.', factIds: ['invented'] },
      { text: 'An unsupported sentence.', factIds: [] },
    ], attention: [{ text: 'Reconcile the paracetamol allergy.', factIds: [allergyId] }] } });
  // Sansys supplies age as text such as '42 Years'; the fixture stores a bare number.
  const record = { ...fixture, demographics: { ...fixture.demographics, age: '42 Years' } };
  const result = await writeNarrative(record, facts, [], [], llm);
  assert.equal(result.dropped, 5);
  assert.equal(result.story.length, 2);
  assert.equal(result.attention.length, 1);
  assert.equal(result.headline.text, '42-year-old male · 2 episodes · primary diagnosis: TYPHOID MENINGITIS');
  assert.deepEqual(result.headline.factIds[0], 'patient');
  assert.equal(result.headline.factIds.length, 2);
});

test('dates normalise across ISO, short and long month forms, and yearless dates', () => {
  const facts = new Map([['f1', { id: 'f1', date: '2026-12-07', detail: '1000mg' }]]);
  for (const date of ['07 Dec 2026', '7 December', '2026-12-07', 'Dec 7', 'December 7, 2026', '7th December 2026', '07/12/2026']) {
    assert.equal(verifySentence({ text: `Given 1000 mg on ${date}.`, factIds: ['f1'] }, facts), true, date);
  }
  for (const date of ['08 Dec 2026', '7 December 2025', '2026-02-30', 'Dec 8']) {
    assert.equal(verifySentence({ text: `Given on ${date}.`, factIds: ['f1'] }, facts), false, date);
  }
  const textual = new Map([['f1', { date: '07 December 2026' }]]);
  assert.equal(verifySentence({ text: 'Given on 2026-12-07.', factIds: ['f1'] }, textual), true);
  const timestamp = new Map([['f1', { date: '2026-12-07T15:15:00' }]]);
  assert.equal(verifySentence({ text: 'Given on 7 December.', factIds: ['f1'] }, timestamp), true);
});

test('number verification checks only cited facts, including single digits and decimal components', () => {
  const facts = new Map([['f1', { detail: '1 tablet 2.25gm' }], ['f2', { detail: '999mg' }]]);
  assert.equal(verifySentence({ text: 'Prescribed 1 tablet, 2.25gm.', factIds: ['f1'] }, facts), true);
  assert.equal(verifySentence({ text: 'Given 999mg.', factIds: ['f1'] }, facts), false);
  assert.equal(verifySentence({ text: 'Given 999mg.', factIds: ['f1', 'f2'] }, facts), true);
});

test('episode narrative scopes facts, findings, links and citation verification', async () => {
  const facts = [{ id: 'ip', name: 'Inpatient fact', category: 'diagnosis', episodeIds: ['1-19556254'], episodeNumbers: [2] },
    { id: 'op', name: 'Outpatient fact', category: 'diagnosis', episodeIds: ['2-60357231'] }];
  const llm = fakeLlm({ narrative: { headline: { text: 'Inpatient care.', factIds: ['ip'] },
    story: [{ text: 'Outpatient care.', factIds: ['op'] }], attention: [] } });
  const result = await writeNarrative(fixture, facts, [{ id: 'f', factIds: ['ip', 'op'] }],
    [{ from: 'ip', to: 'op' }], llm, { episodeId: '1-19556254' });
  const input = JSON.parse(llm.requests[0].prompt);
  assert.deepEqual(input.facts.map((fact) => fact.id), ['ip']);
  assert.deepEqual(input.facts[0].episodes, [2]);
  assert.equal(input.findings.length, 0);
  assert.equal(input.links.length, 0);
  assert.equal(result.story.length, 0);
  assert.equal(result.dropped, 1);
});

test('mentionsFact rejects a sentence that cites a fact it does not talk about', () => {
  const facts = new Map([[medId, { id: medId, category: 'medication', name: 'paracetamol', generic: 'paracetamol', date: '2026-12-07' }]]);
  assert.equal(mentionsFact('Admitted on 7 Dec 2026', facts.get(medId)), false);
  assert.equal(verifySentence({ text: 'Admitted on 7 Dec 2026', factIds: [medId] }, facts), false);
  assert.equal(verifySentence({ text: 'Paracetamol was given on 7 Dec 2026', factIds: [medId] }, facts), true);
  assert.equal(mentionsFact('Admitted on 7 Dec 2026', { category: 'episode', name: 'Episode 1' }), true);
});

test('narrative prompt omits the patient name', async () => {
  assert.ok(JSON.stringify(fixture.demographics).includes('Vikram') || JSON.stringify(fixture).includes('Vikram'));
  const llm = fakeLlm();
  const { facts } = reconcile(fixture, (await extractNoteFacts(fixture, fakeLlm())).facts);
  await writeNarrative(fixture, facts, [], [], llm);
  const prompt = llm.requests.find((request) => request.name === 'narrative');
  assert.ok(prompt);
  assert.equal(`${prompt.system}\n${prompt.prompt}`.includes('Vikram'), false);
  assert.ok(JSON.parse(prompt.prompt).patient.sex);
});

test('mentionsFact treats the patient fact as mentioned by patient/sex/age words only', () => {
  const patient = { id: 'patient', category: 'patient', name: 'patient', detail: '42 male' };
  for (const text of ['The patient is stable', 'A 42-year-old man', 'A woman', 'Male, 42 years']) assert.equal(mentionsFact(text, patient), true, text);
  assert.equal(mentionsFact('Paracetamol was given', patient), false);
});
