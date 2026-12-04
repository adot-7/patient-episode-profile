import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildNoteCorpus, noteSelectionSchema, prepareClinicalNotes, searchNoteCorpus, validateNoteSelection } from '../server/notePipeline.js';

const patient = (notes, id = 'ip') => ({ episode: { id }, notes, noteCoverage: { indexComplete: true, retrievalComplete: true } });

test('small corpora include every fetched body and complete text, independent of header position or note length', async () => {
  const notes = Array.from({ length: 219 }, (_, index) => ({ noteIen: `source-${index}`, title: 'Nursing note', content: [] }));
  for (const index of [0, 21, 66, 133, 199, 218]) notes[index].content = [`Recorded observation ${index}.`];
  notes[21].content = ['x'.repeat(6000), 'Medication NOT ADMINISTERED because approval was not given.'];
  const result = await prepareClinicalNotes([patient(notes)], { select: () => { throw new Error('Small source corpus must not require extraction.'); } });
  assert.equal(result.evidence.length, 6);
  assert.equal(result.evidence.find((note) => note.noteIen === 'source-21').content, notes[21].content.join('\n'));
  assert.equal(result.coverage.includedUniqueBodyChars, result.coverage.availableUniqueBodyChars);
  assert.equal(result.coverage.retrievalComplete, true);
  assert.equal(result.coverage.mode, 'full-text');
});

test('long-note segmentation covers every original character and retrieves a caveat at the tail', () => {
  const content = `${'Assessment: Recorded observation.\n'.repeat(300)}Medication NOT ADMINISTERED because approval was not given.`;
  const corpus = buildNoteCorpus([patient([{ noteIen: 'long', content: [content] }])]);
  const covered = new Uint8Array(content.length);
  for (const passage of corpus.passages) {
    assert.equal(passage.text, content.slice(passage.start, passage.end));
    covered.fill(1, passage.start, passage.end);
  }
  assert.ok(covered.every(Boolean));
  assert.ok(corpus.passages.at(-1).text.endsWith('approval was not given.'));
  const hits = searchNoteCorpus(corpus, 'NOT ADMINISTERED approval');
  assert.match(hits[0].passage.text, /Medication NOT ADMINISTERED/);
  assert.equal(hits[0].noteIen, 'long');
});

test('only identical source-note versions are deduplicated, retaining visit associations', () => {
  const note = { noteIen: 'shared', title: 'Progress', dateOfEntry: '2026-06-22', content: ['Recorded uncertainty.'] };
  const corpus = buildNoteCorpus([
    patient([note, { ...note, noteIen: 'different-id' }, { ...note, content: ['Changed source text.'] }]),
    patient([structuredClone(note), { title: 'Unidentified', content: ['Repeated template.'] }], 'op'),
    patient([{ title: 'Unidentified', content: ['Repeated template.'] }], 'other'),
  ]);
  assert.equal(corpus.fetchedBodyInstances, 6);
  assert.equal(corpus.notes.length, 5);
  assert.deepEqual(corpus.notes[0].sourceEpisodeIds, ['ip', 'op']);
});

test('large-corpus extraction submits all passages and preserves an important non-sampled note with source references', async () => {
  const notes = Array.from({ length: 80 }, (_, index) => ({ noteIen: `note-${index}`, title: 'Progress', content: [index === 21 ? 'Medication NOT ADMINISTERED because approval was not given.' : `Routine observation ${index}. ${'Recorded source text. '.repeat(100)}`] }));
  const submitted = new Set();
  const result = await prepareClinicalNotes([patient(notes)], {
    directLimit: 10000,
    select: async ({ prompt, validate }) => {
      const { passages } = JSON.parse(prompt.split('\n\n').at(-1));
      passages.forEach((passage) => submitted.add(passage.id));
      return validate(JSON.stringify({ reviewedIds: passages.map((passage) => passage.id), selectedIds: passages.filter((passage) => passage.text.includes('NOT ADMINISTERED')).map((passage) => passage.id) }));
    },
  });
  const corpus = buildNoteCorpus([patient(notes)]);
  assert.equal(submitted.size, corpus.passages.length);
  assert.equal(result.coverage.passagesSubmitted, corpus.passages.length);
  assert.equal(result.coverage.extractionComplete, true);
  assert.equal(result.evidence.length, 1);
  assert.equal(result.evidence[0].noteIen, 'note-21');
  assert.equal(result.evidence[0].passages[0].text, notes[21].content[0]);
});

test('extraction rejects invented evidence and skipped passage accounting; failures retain incomplete coverage', async () => {
  const passages = [{ id: 'one' }, { id: 'two' }];
  assert.throws(() => validateNoteSelection('{"selectedIds":["invented"]}', passages, 2), /unsupported/);
  assert.throws(() => validateNoteSelection('{"selectedIds":["one","one"]}', passages, 2), /duplicate/);
  assert.equal(noteSelectionSchema(['one', 'two'], 2).properties.selectedIds.items.enum, undefined);
  await assert.rejects(prepareClinicalNotes([patient([{ noteIen: 'large', content: ['x'.repeat(50000)] }])], {
    directLimit: 1000, select: async () => { throw new Error('Provider quota exceeded'); },
  }), (error) => error.noteCoverage.extractionComplete === false && error.noteCoverage.passagesSubmitted === 0 && error.noteCoverage.totalPassages > 1);
});

test('hierarchical reduction keeps validated source text and records each reduction round', async () => {
  const notes = Array.from({ length: 12 }, (_, index) => ({ noteIen: `${index}`, content: [`Event ${index}: ${'source observation '.repeat(100)}`] }));
  const result = await prepareClinicalNotes([patient(notes)], {
    directLimit: 5000, batchLimit: 12000,
    select: async ({ prompt, schema, validate }) => {
      const { passages } = JSON.parse(prompt.split('\n\n').at(-1));
      return validate(JSON.stringify({ reviewedIds: passages.map((passage) => passage.id), selectedIds: passages.slice(0, schema.properties.selectedIds.maxItems).map((passage) => passage.id) }));
    },
  });
  assert.ok(result.coverage.reductionRounds > 0);
  assert.ok(JSON.stringify(result.evidence).length <= 5000);
  assert.equal(result.coverage.extractionComplete, true);
});

test('a real-sized 219-note corpus stays in one full-text synthesis packet', async () => {
  const notes = Array.from({ length: 219 }, (_, index) => ({ noteIen: `N-${index}`, title: 'Recorded clinical note', content: ['A documented observation and plan. '.repeat(50)] }));
  const result = await prepareClinicalNotes([patient(notes)], { select: () => { throw new Error('This corpus must not trigger extraction.'); } });
  assert.equal(result.coverage.mode, 'full-text');
  assert.equal(result.coverage.uniqueFetchedBodies, 219);
  assert.equal(result.coverage.includedUniqueBodyChars, result.coverage.availableUniqueBodyChars);
  assert.equal(result.coverage.extractionBatchesTotal, 0);
});
