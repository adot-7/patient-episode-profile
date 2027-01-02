import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { episodeBrief, findingIssue, filterFinding, groupFindings, inEpisode, makeFactIndex, medicationFilterKey, partitionMedications, recordView, riskItems, sectionView, sortDiagnoses, orderEpisodes, uniqueConnections } from '../client/src/v2/data.js';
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
  for (const sentence of [profile.narrative.headline, ...profile.narrative.story, ...profile.narrative.risks]) {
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
      assert.ok(scoped.factIds.some((id) => inEpisode(index.get(id), episode.id)));
      assert.ok(scoped.factIds.every((id) => index.has(id)));
      if (scoped.kind !== 'pending-orders') assert.deepEqual(scoped.factIds, finding.factIds);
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

test('findings group by normalised subject, promote severity, and cite each fact once per card', () => {
  const profile = fixture('profile-pat200005');
  const original = structuredClone(profile.findings);
  const { groups, info, orderCount } = groupFindings(profile.findings);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title, 'Paracetamol');
  assert.equal(groups[0].severity, 'high');
  assert.equal(groups[0].issues.length, 3);
  const ids = groups[0].issues.flatMap((issue) => issue.chipIds);
  assert.deepEqual(ids, ['nf:46950582:38:allergy', 'nf:46950581:11:medication']);
  assert.equal(info.length, 1);
  assert.equal(orderCount, 5);
  assert.deepEqual(profile.findings, original);
  const mixed = groupFindings([
    { id: 'one', subject: 'metformin', severity: 'medium', factIds: ['one', 'one'] },
    { id: 'two', subject: 'PARACETAMOL', severity: 'medium' },
    { id: 'three', subject: ' paracetamol ', severity: 'high', factIds: ['one'] },
    { id: 'four', subject: 'orders', severity: 'info', factIds: ['pending', 'pending'] },
  ]);
  assert.deepEqual(mixed.groups.map((group) => group.title), ['Paracetamol', 'Metformin']);
  assert.deepEqual(mixed.groups.map((group) => group.severity), ['high', 'medium']);
  assert.equal(mixed.orderCount, 1);
  assert.deepEqual(groupFindings(), { groups: [], info: [], orderCount: 0 });
});

test('issue text uses the requested wording and preserves unknown finding titles', () => {
  const cases = {
    'allergy-not-on-list': 'Allergy documented in a note but not on the allergy list',
    'allergy-medication-conflict': 'Given despite a documented allergy',
    'medication-not-on-orders': 'Given per a note with no matching medication order',
    'order-status-mismatch': 'Order still active, but a note says it was held or stopped',
    'diagnosis-not-coded': 'Diagnosis in a note but not coded',
  };
  for (const [kind, text] of Object.entries(cases)) assert.equal(findingIssue({ kind }), text);
  assert.equal(findingIssue({ kind: 'new-kind', title: 'Review this finding' }), 'Review this finding');
});

test('episode-scoped finding groups and pending counts do not retain another episode’s facts', () => {
  const profile = fixture('profile-pat200005');
  const index = makeFactIndex(profile.record, profile);
  for (const episodeId of [profile.record.episodes[0].id, profile.record.episodes[1].id, null, profile.record.episodes[1].id]) {
    const scoped = profile.findings.map((finding) => filterFinding(finding, episodeId, index)).filter(Boolean);
    const { groups, orderCount } = groupFindings(scoped);
    assert.equal(groups.length, episodeId === profile.record.episodes[1].id ? 0 : 1);
    assert.equal(orderCount, episodeId === profile.record.episodes[1].id ? 0 : 5);
  }
});

test('risks tolerate older profiles and format both bases, priorities, and deduplicated citations', () => {
  assert.deepEqual(riskItems(), []);
  assert.deepEqual(riskItems({}), []);
  assert.deepEqual(riskItems({ risks: null }), []);
  const risks = [
    { title: 'Low', priority: 'low', basis: 'documented', reasoning: 'Recorded', watch: '', factIds: ['a', 'a'] },
    { title: 'Moderate', priority: 'moderate', basis: 'clinical-reasoning', reasoning: 'Inferred', watch: 'Symptoms', factIds: ['b'] },
    { title: 'High', priority: 'high', basis: 'documented', factIds: ['c'] },
  ];
  const before = structuredClone(risks);
  const formatted = riskItems({ risks });
  assert.deepEqual(formatted.map((risk) => risk.priorityLabel), ['High', 'Moderate', 'Low']);
  assert.equal(formatted[1].basisLabel, 'Clinical reasoning · not stated in record');
  assert.equal(formatted[2].basisLabel, 'Documented in record');
  assert.deepEqual(formatted[2].factIds, ['a']);
  assert.equal(formatted[1].watch, 'Symptoms');
  assert.equal(formatted[1].reasoning, 'Inferred');
  assert.deepEqual(risks, before);
});

test('both profile fixtures follow the risks and finding-subject contracts with existing citations', () => {
  for (const patient of ['200005', '123456']) {
    const profile = fixture(`profile-pat${patient}`);
    const index = makeFactIndex(profile.record, profile);
    assert.equal('attention' in profile.narrative, false);
    assert.ok(profile.narrative.risks.length);
    for (const risk of profile.narrative.risks) {
      assert.ok(risk.title && risk.reasoning && typeof risk.watch === 'string');
      assert.ok(['documented', 'clinical-reasoning'].includes(risk.basis));
      assert.ok(['high', 'moderate', 'low'].includes(risk.priority));
      assert.ok(risk.factIds.length && risk.factIds.every((id) => index.has(id)));
    }
    for (const finding of profile.findings) assert.equal(finding.subject, finding.id.split(':').slice(2).join(':'));
  }
});

test('episode ordering pins current first, then sorts chart-local start time without renumbering', () => {
  const profile = fixture('profile-pat123456');
  const before = structuredClone(profile.record.episodes);
  assert.deepEqual(orderEpisodes(profile.record.episodes).map((episode) => episode.number), [4, 5, 3, 2, 1]);
  assert.deepEqual(profile.record.episodes, before);
  const episodes = [
    { id: 'early', number: 1, startDateTime: '2026-12-20T08:00:00' },
    { id: 'later', number: 2, startDateTime: '2026-12-20T09:00:00' },
    { id: 'unknown', number: 3 },
    { id: 'current', number: 4, startDate: '2026-01-01', isCurrent: true },
  ];
  assert.deepEqual(orderEpisodes(episodes).map((episode) => episode.id), ['current', 'later', 'early', 'unknown']);
  assert.deepEqual(orderEpisodes(), []);
});

test('episode briefs use episode diagnoses, distinct meaningful complaints, and the first matching note line', () => {
  const inE = (item) => ({ episodeIds: ['e'], ...item });
  const fullLine = `Assessment: ${'Clinical progress. '.repeat(12)}`.trim();
  const record = {
    diagnoses: [inE({ name: 'OTHER (I10)' }), inE({ name: 'TYPHOID MENINGITIS (A01.01)', isPrimary: true })],
    complaints: ['test', 'dummy patient', 'n/a', ' N/A ', 'SEVERE HEAD PAIN', 'severe head pain', 'CHEST PAIN', 'COUGH'].map((name) => inE({ name })),
    notes: [{ episodeIds: ['other'], text: 'Plan: wrong episode' }, inE({ text: `Unrelated: ignored\n ${fullLine}\nPlan: later` })],
    medications: [inE({ startDate: '2026-12-14', stopDate: '2026-12-19' })],
  };
  const before = structuredClone(record);
  const brief = episodeBrief(record, 'e');
  assert.equal(brief.primaryDiagnosis, 'Typhoid Meningitis');
  assert.equal(brief.notMarkedPrimary, false);
  assert.equal(brief.presentation, 'Severe Head Pain; Chest Pain');
  assert.equal(brief.courseFull, fullLine);
  assert.ok(brief.course.length <= 110 && brief.course.endsWith('…'));
  assert.deepEqual(record, before);
  assert.deepEqual(episodeBrief(record, 'missing'), {
    primaryDiagnosis: 'None coded', notMarkedPrimary: false, presentation: 'Not recorded', course: 'No course recorded', courseFull: 'No course recorded',
  });
});

test('episode briefs fall back to first diagnosis and medication ranges, including cross-year and single-day orders', () => {
  const profile = fixture('profile-pat200005');
  const brief = episodeBrief(profile.record, profile.record.episodes[0].id);
  assert.equal(brief.primaryDiagnosis, 'Typhoid Meningitis');
  assert.equal(brief.presentation, 'Not recorded');
  assert.equal(brief.course, 'Findings: the patient has developed an allergy to paracetamol medication');
  assert.equal(episodeBrief({ ...profile.record, notes: [] }, profile.record.episodes[0].id).course, 'Orders 14 Dec – 19 Dec 2026');
  const record = { diagnoses: [{ name: 'HYPERTENSION (I10)', episodeIds: ['e'] }], medications: [{ episodeIds: ['e'], date: '2025-12-31', stopDate: '2026-01-02' }] };
  assert.equal(episodeBrief(record, 'e').notMarkedPrimary, true);
  assert.equal(episodeBrief(record, 'e').primaryDiagnosis, 'Hypertension');
  assert.equal(episodeBrief(record, 'e').course, 'Orders 31 Dec 2025 – 2 Jan 2026');
  record.medications[0] = { episodeIds: ['e'], date: '2026-01-02' };
  assert.equal(episodeBrief(record, 'e').course, 'Orders 2 Jan 2026');
  record.medications[0].date = 'invalid';
  assert.equal(episodeBrief(record, 'e').course, 'No course recorded');
  for (const label of ['assessment', 'impression', 'progress', 'course', 'plan', 'discharge', 'findings']) {
    record.notes = [{ episodeIds: ['e'], lines: [`${label.toUpperCase()} : Recorded`] }];
    assert.equal(episodeBrief(record, 'e').course, `${label.toUpperCase()} : Recorded`);
  }
});

test('diagnoses sort primary first then newest, and dedupe names across casing and ICD codes', () => {
  const rows = [
    { id: 'old', name: 'Hypertension (I10)', date: '2026-01-01' },
    { id: 'new', name: 'HYPERTENSION', date: '2026-12-20' },
    { id: 'primary', name: 'Pneumonia (J18.9)', isPrimary: true, date: '2026-01-01' },
    { id: 'duplicate', name: 'pneumonia', date: '2026-12-20' },
    { id: 'undated', name: 'Asthma' },
    { id: 'recent', name: 'Migraine', date: '2026-12-19' },
  ];
  const before = structuredClone(rows);
  assert.deepEqual(sortDiagnoses(rows).map((row) => row.id), ['primary', 'new', 'recent', 'undated']);
  assert.deepEqual(rows, before);
});

test('section views scope before deduplication and retain all result categories and orders', () => {
  const row = (id, episode) => ({ id, name: id, episodeIds: [episode] });
  const sections = {
    diagnoses: [row('same', 'a'), row('same', 'b')],
    results: [row('result', 'a')], plans: [row('plan', 'a')], history: [row('history', 'a')], procedures: [row('procedure', 'a')],
  };
  const record = { vitals: [row('vital', 'a'), row('other', 'b')], labOrders: [row('lab', 'a')], radOrders: [row('imaging', 'a')] };
  const view = sectionView(sections, record, 'a');
  assert.equal(view.diagnoses.length, 1);
  assert.deepEqual(view.results.map((row) => row.id), ['result', 'plan', 'history', 'procedure']);
  assert.equal(view.vitals.length, 1);
  assert.deepEqual(view.orders.map((row) => row.factIds), [['lab'], ['imaging']]);
  assert.ok(Object.values(sectionView({}, null, 'missing')).every((rows) => !rows.length));
});

test('connections dedupe identical displayed relations and fact labels across distinct source IDs', () => {
  const index = new Map([
    ['med-a', { category: 'medication', name: 'PARACETAMOL', status: 'given' }],
    ['med-b', { category: 'medication', name: 'paracetamol', status: 'given' }],
    ['med-dose', { category: 'medication', name: 'paracetamol', status: 'given', detail: '500mg' }],
    ['allergy-a', { category: 'allergy', name: 'PARACETAMOL' }],
    ['allergy-b', { category: 'allergy', name: 'paracetamol' }],
  ]);
  const links = [
    { from: 'med-a', to: 'allergy-a', relation: 'contraindicated_by' },
    { from: 'med-b', to: 'allergy-b', relation: 'contraindicated_by' },
    { from: 'med-b', to: 'allergy-a', relation: 'adverse_reaction_to' },
    { from: 'allergy-b', to: 'med-b', relation: 'contraindicated_by' },
    { from: 'med-dose', to: 'allergy-b', relation: 'contraindicated_by' },
  ];
  const before = structuredClone(links);
  assert.deepEqual(uniqueConnections(links, index), [links[0], links[2], links[3], links[4]]);
  assert.deepEqual(links, before);
});
