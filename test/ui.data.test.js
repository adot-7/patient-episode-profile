import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { filterFinding, inEpisode, makeFactIndex, medicationFilterKey, partitionMedications, recordView, uniqueConnections } from '../client/src/v2/data.js';
import { findingTitle, sortMedications, splitQuote } from '../client/src/v2/format.js';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/ui/${name}.json`, import.meta.url)));
test('small patient paints structured sections before the profile and resolves every citation', () => {
  const record = fixture('record-pat200005');
  const profile = fixture('profile-pat200005');
  const initial = recordView(record);
  assert.equal(initial.sections.medications.length, record.medications.length);
  assert.equal(initial.sections.diagnoses.length, record.diagnoses.length + record.problems.length);
  assert.equal(initial.sections.allergies.length, record.allergies.items.length);
  const index = makeFactIndex(profile.record, profile);
  for (const sentence of [profile.narrative.headline, ...profile.narrative.story, ...profile.narrative.attention]) {
    for (const id of sentence.factIds) assert.ok(index.has(id), `Missing citation ${id}`);
  }
  assert.ok(index.has('patient'));
  for (const fact of profile.facts.filter((item) => item.source?.type === 'note')) {
    const note = profile.record.notes.find((item) => item.id === fact.source.noteId);
    const parts = splitQuote(note.text, fact.source.quoteStart, fact.source.quoteEnd);
    assert.ok(parts.mark.length);
    assert.equal(parts.before + parts.mark + parts.after, note.text);
  }
});
test('large fixture supports all rows, patient/episode sources, and episode-scoped pending counts', () => {
  const profile = fixture('profile-pat123456');
  const index = makeFactIndex(profile.record, profile);
  assert.ok(index.size >= 1000);
  const sorted = sortMedications(profile.sections.medications);
  assert.equal(sorted.length, 394);
  assert.equal(sorted[0].status, 'ACTIVE');
  assert.equal(new Set(sorted.map((row) => row.id)).size, sorted.length);
  assert.ok(index.has('patient'));
  for (const episode of profile.record.episodes) assert.ok(index.has(`episode:${episode.id}`));
  for (const episode of profile.record.episodes) {
    for (const finding of profile.findings) {
      const scoped = filterFinding(finding, episode.id, index);
      if (!scoped) continue;
      assert.ok(scoped.factIds.every((id) => inEpisode(index.get(id), episode.id)));
      if (scoped.kind === 'pending-orders') assert.equal(findingTitle(scoped, index), `${scoped.factIds.length} orders not yet released (medications, labs, imaging)`);
    }
  }
  assert.equal(inEpisode({ episodeIds: [] }, profile.record.episodes[0].id), false);
  assert.equal(inEpisode({ episodeIds: [] }, null), true);
});

test('medication segments include ACTIVE/HOLD orders and all note evidence by default', () => {
  const rows = [
    { id: 'active', origin: 'record', status: 'ACTIVE' },
    { id: 'hold', origin: 'record', status: 'HOLD' },
    { id: 'pending', origin: 'record', status: 'PENDING' },
    { id: 'unreleased', origin: 'record', status: 'UNRELEASED' },
    { id: 'expired', origin: 'record', status: 'EXPIRED' },
    { id: 'given', origin: 'note', status: 'given' },
    { id: 'held-note', origin: 'note', status: 'held' },
    { id: 'mixed', origin: 'both', status: 'EXPIRED' },
    { id: 'mixed-pending', origin: 'both', status: 'PENDING' },
    { id: 'unknown', origin: 'record' },
    { id: 'lowercase', origin: 'record', status: 'hold' },
  ];
  const before = structuredClone(rows);
  const groups = partitionMedications(rows);
  assert.deepEqual(groups.current.map((row) => row.id), ['active', 'hold', 'given', 'held-note', 'mixed', 'mixed-pending', 'lowercase']);
  assert.deepEqual(groups.unreleased.map((row) => row.id), ['pending', 'unreleased', 'mixed-pending']);
  assert.deepEqual(groups.all, rows);
  assert.equal(medicationFilterKey(groups), 'current');
  assert.equal(medicationFilterKey(groups, 'unreleased'), 'unreleased');
  assert.equal(medicationFilterKey(groups, 'all'), 'all');
  assert.deepEqual(rows, before);
});

test('an empty default medication segment falls back to all without losing other filters', () => {
  const groups = partitionMedications([{ id: 'pending', status: 'PENDING', origin: 'record' }]);
  assert.equal(medicationFilterKey(groups), 'all');
  assert.equal(medicationFilterKey(groups, 'unreleased'), 'unreleased');
  assert.equal(groups.all.length, 1);
  assert.deepEqual(partitionMedications(), { current: [], unreleased: [], all: [] });
  assert.equal(medicationFilterKey(partitionMedications()), 'all');
});

test('medication segment counts reflect the selected episode', () => {
  const profile = fixture('profile-pat123456');
  const episodeId = profile.record.episodes[1].id;
  const rows = profile.sections.medications.filter((row) => inEpisode(row, episodeId));
  const groups = partitionMedications(rows);
  assert.ok(groups.current.length > 0);
  assert.ok(groups.unreleased.length > 0);
  assert.ok(groups.all.length < profile.sections.medications.length);
  assert.ok(Object.values(groups).flat().every((row) => inEpisode(row, episodeId)));
});

test('connections keep the first link per directed from/to pair', () => {
  const links = [
    { from: 'med', to: 'allergy', relation: 'contraindicated_by', rationale: 'First supported link' },
    { from: 'med', to: 'allergy', relation: 'adverse_reaction_to', rationale: 'Duplicate pair' },
    { from: 'allergy', to: 'med', relation: 'adverse_reaction_to' },
    { from: 'med', to: 'dx', relation: 'treats' },
  ];
  const before = structuredClone(links);
  assert.deepEqual(uniqueConnections(links), [links[0], links[2], links[3]]);
  assert.deepEqual(links, before);
  assert.deepEqual(uniqueConnections(), []);
});
