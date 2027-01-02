import test from 'node:test';
import assert from 'node:assert/strict';
import { extractNoteFacts, findQuote, NOTE_FACTS_SCHEMA, CATEGORIES, STATUSES } from '../server/noteFacts.js';
import { fixture, fakeLlm, medicationFact, allergyFact, medId } from './v2.helpers.mjs';

test('note facts retain exact original quote offsets, provenance, and fallback dates', async () => {
  const progress = [];
  const llm = fakeLlm();
  const result = await extractNoteFacts(fixture, llm, { onProgress: (event) => progress.push(event) });
  assert.equal(result.batches, 1);
  assert.equal(result.facts.length, 2);
  assert.equal(result.rejected.length, 0);
  const fact = result.facts[0];
  assert.equal(fact.id, medId);
  assert.equal(fact.date, '2026-12-07');
  assert.equal(fact.dateSource, 'note-entry');
  assert.deepEqual(fact.episodeIds, ['1-19556254']);
  assert.equal(fact.noteTitle, 'Clinical Cardiology Procedure Note');
  assert.equal(fact.noteDateTime, fixture.notes[0].dateTime);
  assert.equal(fixture.notes[0].text.slice(fact.source.quoteStart, fact.source.quoteEnd), medicationFact.quote);
  assert.equal(fact.source.noteIen, '46950581');
  assert.equal(progress[0].skipped, 2);
  const input = JSON.parse(llm.requests[0].prompt.split('\n').at(-1));
  assert.deepEqual(input.map((note) => note.noteId), fixture.notes.slice(0, 2).map((note) => note.id));
});

test('quote normalisation maps collapsed whitespace, case and Unicode back to original UTF-16 offsets', async () => {
  const text = '🙂 İntake:\n  We\t GAVE  1000mg\nparacetamol.  ';
  const start = text.indexOf('We');
  const end = text.indexOf('.') + 1;
  assert.deepEqual(findQuote(text, 'we gave 1000mg paracetamol.'), { quoteStart: start, quoteEnd: end });
  const record = { notes: [{ ...fixture.notes[0], text }] };
  const result = await extractNoteFacts(record, fakeLlm({ note_facts: { facts: [
    { ...medicationFact, quote: 'we gave 1000mg paracetamol.' },
  ] } }));
  assert.equal(result.facts[0].source.quote, text.slice(start, end));
  assert.equal(result.facts[0].quoteStart, start);
});

test('rejects paraphrases, invented names and unknown note IDs independently; dedupes verified IDs', async () => {
  const result = await extractNoteFacts(fixture, fakeLlm({ note_facts: { facts: [
    medicationFact, { ...medicationFact }, allergyFact,
    { ...medicationFact, quote: 'Paracetamol 1000 mg was administered.' },
    { ...medicationFact, name: 'ibuprofen' },
    { ...medicationFact, noteId: 'note:invented' },
  ] } }));
  assert.equal(result.facts.length, 2);
  assert.deepEqual(result.rejected.map((entry) => entry.reason), ['quote not found', 'name is not supported by quote', 'noteId is not in batch']);
});

test('short names require the whole name in the quote, negated allergies remain denied', async () => {
  const record = { notes: [{ ...fixture.notes[0], text: 'Na+ 130. No known allergy to penicillin.' }] };
  const result = await extractNoteFacts(record, fakeLlm({ note_facts: { facts: [
    { ...medicationFact, category: 'lab_result', name: 'Na+', quote: 'Na+ 130.' },
    { ...medicationFact, category: 'lab_result', name: 'K+', quote: 'Na+ 130.' },
    { ...medicationFact, category: 'allergy', name: 'penicillin', status: 'denied', quote: 'No known allergy to penicillin.' },
  ] } }));
  assert.equal(result.facts.length, 2);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.facts[1].status, 'denied');
});

test('explicit dates have stated provenance and malformed dates are rejected individually', async () => {
  const result = await extractNoteFacts(fixture, fakeLlm({ note_facts: { facts: [
    { ...allergyFact, date: '2026-12-07' },
    { ...medicationFact, date: '2026-02-30' },
    { ...medicationFact, date: '2026-99-99' },
  ] } }));
  assert.equal(result.facts[0].dateSource, 'stated');
  assert.equal(result.rejected.length, 2);
});

test('strict schema requires every property and the exact contract enums', () => {
  const schema = NOTE_FACTS_SCHEMA.properties.facts.items;
  assert.deepEqual(schema.required.sort(), Object.keys(schema.properties).sort());
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties.category.enum, CATEGORIES);
  assert.deepEqual(schema.properties.status.enum, STATUSES);
});

test('batches nonempty notes below 60k characters and preserves oversized note offsets', async () => {
  const record = { notes: [0, 1, 2].map((i) => ({ ...fixture.notes[0], id: `note:${i}`, noteIen: String(i), text: 'x'.repeat(25000) })) };
  const llm = fakeLlm({ note_facts: { facts: [] } });
  assert.equal((await extractNoteFacts(record, llm)).batches, 2);
  for (const request of llm.requests) {
    const notes = JSON.parse(request.prompt.split('\n').at(-1));
    assert.ok(notes.reduce((sum, note) => sum + note.text.length, 0) <= 60000);
  }
  const quote = medicationFact.quote;
  const text = 'x'.repeat(59990) + quote + 'x'.repeat(4000);
  let batch = 0;
  const splitLlm = fakeLlm({ note_facts: () => ({ facts: ++batch === 2 ? [medicationFact] : [] }) });
  const result = await extractNoteFacts({ notes: [{ ...fixture.notes[0], text }] }, splitLlm);
  assert.equal(result.batches, 2);
  assert.equal(result.facts[0].quoteStart, 59990);
  assert.equal(text.slice(result.facts[0].quoteStart, result.facts[0].quoteEnd), quote);
});

test('keeps prior verified extraction batches when a later batch fails', async () => {
  const notes = [{ ...fixture.notes[0], text: fixture.notes[0].text + ' '.repeat(35000) },
    { ...fixture.notes[1], text: fixture.notes[1].text + ' '.repeat(35000) }];
  let calls = 0;
  const llm = fakeLlm({ note_facts: () => {
    if (++calls === 2) throw new Error('extraction unavailable');
    return { facts: [medicationFact] };
  } });
  await assert.rejects(extractNoteFacts({ notes }, llm), (error) => {
    assert.equal(error.partialResult.facts.length, 1);
    assert.equal(error.partialResult.notesRead, 1);
    return true;
  });
});

test('per-note cache invalidates on text changes and refreshes source metadata without changing verified quotes', async () => {
  const llm = fakeLlm({ note_facts: { facts: [medicationFact] } });
  const record = { notes: [structuredClone(fixture.notes[0])] };
  await extractNoteFacts(record, llm);
  record.notes[0].episodeIds = ['new-episode'];
  record.notes[0].dateTime = '2027-01-02T09:00:00';
  const cached = await extractNoteFacts(record, llm);
  assert.equal(llm.requests.length, 1);
  assert.deepEqual(cached.facts[0].episodeIds, ['new-episode']);
  assert.equal(cached.facts[0].date, '2027-01-02');
  assert.equal(cached.facts[0].source.quote, medicationFact.quote);
  record.notes[0].text = `Updated: ${record.notes[0].text}`;
  const changed = await extractNoteFacts(record, llm);
  assert.equal(llm.requests.length, 2);
  assert.equal(changed.facts[0].quoteStart, cached.facts[0].quoteStart + 9);
  assert.equal(changed.facts[0].source.quote, medicationFact.quote);
  assert.match(llm.requests[0].cacheKey, /note-facts-v2\.3/);
});

test('per-note cache is bounded and does not cache an unfinished oversized note', async () => {
  const llm = fakeLlm({ note_facts: { facts: [] } });
  const notes = Array.from({ length: 501 }, (_, index) => ({ ...fixture.notes[0], id: `bounded:${index}`, text: 'An empty clinical note.' }));
  await extractNoteFacts({ notes }, llm);
  const before = llm.requests.length;
  await extractNoteFacts({ notes: [notes[500]] }, llm);
  assert.equal(llm.requests.length, before);
  await extractNoteFacts({ notes: [notes[0]] }, llm);
  assert.equal(llm.requests.length, before + 1);

  let calls = 0;
  const split = fakeLlm({ note_facts: () => {
    if (++calls === 2) throw new Error('second chunk failed');
    return { facts: [medicationFact] };
  } });
  const record = { notes: [{ ...fixture.notes[0], text: fixture.notes[0].text + ' '.repeat(65000) }] };
  await assert.rejects(extractNoteFacts(record, split), /second chunk/);
  await extractNoteFacts(record, split);
  assert.equal(split.requests.length, 4);
});
