import test from 'node:test';
import assert from 'node:assert/strict';
import { findConnections } from '../server/connections.js';
import { extractNoteFacts } from '../server/noteFacts.js';
import { reconcile } from '../server/reconcile.js';
import { fixture, fakeLlm, medId, allergyId, allergyFact } from './v2.helpers.mjs';

const sourceNotes = () => new Map(fixture.notes.map((note) => [note.id, note]));
const link = (overrides = {}) => ({ from: medId, to: allergyId, relation: 'adverse_reaction_to', basis: 'stated',
  rationale: 'The note records an allergy.', quote: allergyFact.quote, ...overrides });

test('connections verify cited-note quotes, drop unknown IDs and unverifiable remote links, downgrade adjacent dates', async () => {
  const { facts } = await extractNoteFacts(fixture, fakeLlm());
  facts.push({ id: 'remote', category: 'diagnosis', name: 'remote', date: '2026-01-01', source: { type: 'endpoint' } });
  const llm = fakeLlm({ connections: { links: [link(), link({ from: 'unknown' }),
    link({ to: 'remote', quote: 'invented quote' }),
    link({ relation: 'led_to', quote: 'invented quote' }),
    link({ relation: 'monitors', basis: 'temporal', to: 'remote', quote: '' }),
  ] } });
  const result = await findConnections(facts, [], llm, { notesById: sourceNotes() });
  assert.equal(result.dropped, 3);
  assert.equal(result.links.length, 2);
  assert.equal(result.links[0].basis, 'stated');
  assert.equal(result.links[1].basis, 'temporal');
  assert.equal(result.links[1].quote, '');
});

test('stated quotes must come from a participating fact note; both structured facts allow any note', async () => {
  const { facts } = await extractNoteFacts(fixture, fakeLlm());
  const remote = { id: 'remote', date: '2025-01-01', source: { type: 'endpoint' } };
  const unrelated = new Map([...sourceNotes(), ['note:other', { text: 'unrelated source statement' }]]);
  const llm = fakeLlm({ connections: { links: [link({ to: remote.id, quote: 'unrelated source statement' })] } });
  assert.equal((await findConnections([...facts, remote], [], llm, { notesById: unrelated })).dropped, 1);
  const structured = [{ ...remote, id: medId }, { ...remote, id: allergyId }];
  const validLlm = fakeLlm({ connections: { links: [link({ quote: 'unrelated source statement' })] } });
  assert.equal((await findConnections(structured, [], validLlm, { notesById: unrelated })).links[0].basis, 'stated');
});

test('conflict findings produce deterministic stated links for note allergies, even when the LLM is absent', async () => {
  const extraction = await extractNoteFacts(fixture, fakeLlm());
  const { facts, findings } = reconcile(fixture, extraction.facts);
  const result = await findConnections(facts, findings, null, { notesById: sourceNotes() });
  assert.equal(result.links.length, 1);
  assert.equal(result.links[0].relation, 'contraindicated_by');
  assert.equal(result.links[0].basis, 'stated');
  assert.equal(result.links[0].quote, allergyFact.quote);
  assert.equal(result.links[0].from, medId);
  assert.equal(result.links[0].to, allergyId);
});

test('connection cap reserves deterministic links and rejects overlong rationales', async () => {
  const facts = Array.from({ length: 15 }, (_, i) => ({ id: `fact:${i}`, category: 'medication', date: '2026-12-07', source: { type: 'endpoint' } }));
  const links = facts.slice(1).map((fact) => ({ from: facts[0].id, to: fact.id, relation: 'treats', basis: 'temporal', rationale: 'Possible association.', quote: '' }));
  links.push({ ...links[0], rationale: 'x'.repeat(161) });
  const result = await findConnections(facts, [], fakeLlm({ connections: { links } }));
  assert.equal(result.links.length, 12);
  assert.equal(result.dropped, 3);
});

test('temporal relationships require two dates separated by at most three days', async () => {
  for (const [date, expected] of [['2026-12-10', 1], ['2026-12-11', 0], ['', 0]]) {
    const facts = [{ id: medId, date: '2026-12-07' }, { id: allergyId, date }];
    const result = await findConnections(facts, [], fakeLlm({ connections: { links: [link({ basis: 'temporal', quote: '' })] } }));
    assert.equal(result.links.length, expected);
  }
});

test('inferred links are accepted only for treats/monitors, with the quote forced empty', async () => {
  const facts = [{ id: 'dx', category: 'diagnosis', name: 'Diabetes', date: '2020-01-01', source: { type: 'endpoint' } },
    { id: 'rx', category: 'medication', name: 'Metformin', date: '2026-12-07', source: { type: 'endpoint' } }];
  const inferred = (relation, extra = {}) => ({ from: 'rx', to: 'dx', relation, basis: 'inferred', rationale: 'Standard use.', quote: 'ignored', ...extra });
  const result = await findConnections(facts, [], fakeLlm({ connections: { links: [inferred('treats'), inferred('adverse_reaction_to')] } }));
  assert.equal(result.links.length, 1);
  assert.equal(result.links[0].relation, 'treats');
  assert.equal(result.links[0].basis, 'inferred');
  assert.equal(result.links[0].quote, '');
  assert.equal(result.dropped, 1);
});
