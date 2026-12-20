import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { makeFactIndex, sectionView } from '../client/src/v2/data.js';

// Compile JSX using Vite's existing esbuild dependency, without a browser or network listener.
const bundle = buildSync({
  stdin: {
    contents: `
      export { default as ClinicalCourse } from './Handover.jsx';
      export { default as Findings } from './Findings.jsx';
      export { default as Connections } from './Connections.jsx';
      export { default as PredictiveAnalysis } from './PredictiveAnalysis.jsx';
      export { default as EpisodeRail } from './EpisodeRail.jsx';
      export { default as Sections } from './Sections.jsx';
      export { default as Timeline } from './Timeline.jsx';
      export { DiagnosisMap, AllergyMap } from './ClinicalMap.jsx';
      export { getUsage } from './api.js';
      export { default as Header } from './Header.jsx';
    `,
    resolveDir: fileURLToPath(new URL('../client/src/v2/', import.meta.url)), loader: 'jsx',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'],
  define: { 'import.meta.env.BASE_URL': '"/"' },
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { ClinicalCourse, Findings, Connections, PredictiveAnalysis, EpisodeRail, Sections, Header, Timeline, DiagnosisMap, AllergyMap, getUsage } = compiled.exports;
const fixture = (patient) => JSON.parse(fs.readFileSync(new URL(`./fixtures/ui/profile-pat${patient}.json`, import.meta.url)));
const noop = () => {};
const render = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));
const common = (profile) => ({ factsById: makeFactIndex(profile.record, profile), onSource: noop });

test('clinical course starts with the eyebrow, has cited prose and no title or bullet list', () => {
  const profile = fixture('200005');
  const markup = render(ClinicalCourse, { narrative: profile.narrative, coverage: profile.coverage, ai: profile.ai, episodeCount: 2, ...common(profile) });
  assert.match(markup, /Clinical course · across 2 episodes · AI-drafted, every sentence cited/);
  assert.match(markup, /class="course-story"/);
  assert.match(markup, /class="citation"/);
  assert.match(markup, /unsupported sentences removed/);
  assert.doesNotMatch(markup, /handover|<h2|<ul|<li/i);
  const episode = render(ClinicalCourse, { episode: { number: 4 }, onDraft: noop, ...common(profile) });
  assert.match(episode, /Clinical course · Episode 4 · AI-drafted, every sentence cited/);
  assert.match(episode, />Draft episode course<\/button>/);
  assert.doesNotMatch(episode, /handover/i);
});

test('finding cards render once per subject with unique chips and collapsed order information', () => {
  const profile = fixture('200005');
  const markup = render(Findings, { findings: profile.findings, ready: true, ...common(profile) });
  assert.match(markup, /Needs attention \(1\)/);
  assert.equal((markup.match(/<h3>Paracetamol<\/h3>/g) || []).length, 1);
  assert.equal((markup.match(/class="fact-chip"/g) || []).length, 2);
  assert.match(markup, /Priority review/);
  assert.match(markup, /Given despite a documented allergy/);
  assert.match(markup, /5 orders not yet released \(medications, labs, imaging\)/);
  assert.match(markup, /aria-expanded="false"/);
  assert.doesNotMatch(markup, /ALOE VERA/);
});

test('predictive analysis renders priorities, reasoning, watch lines, basis labels, and cited sources', () => {
  const profile = fixture('200005');
  const markup = render(PredictiveAnalysis, { narrative: { risks: [
    ...profile.narrative.risks,
    { title: 'Low priority review', priority: 'low', basis: 'clinical-reasoning', reasoning: 'Reasoning with no watch text', watch: ' ', factIds: [] },
  ] }, ...common(profile) });
  assert.match(markup, /AI clinical reasoning, not a validated risk score/);
  for (const priority of ['High', 'Moderate', 'Low']) assert.match(markup, new RegExp(`>${priority}<`));
  assert.match(markup, /Documented in record/);
  assert.match(markup, /Clinical reasoning · not stated in record/);
  assert.match(markup, /A note documents paracetamol administration/);
  assert.equal((markup.match(/<strong>Watch:<\/strong>/g) || []).length, 2);
  assert.equal((markup.match(/class="fact-chip"/g) || []).length, 3);
  assert.match(render(PredictiveAnalysis, common(profile)), /No supported risks were returned\./);
});

test('connections render one article for repeated displayed fact labels from different notes', () => {
  const factsById = new Map([
    ['a', { id: 'a', category: 'medication', name: 'paracetamol', status: 'given' }],
    ['b', { id: 'b', category: 'allergy', name: 'paracetamol' }],
    ['c', { id: 'c', category: 'medication', name: 'PARACETAMOL', status: 'given' }],
    ['d', { id: 'd', category: 'allergy', name: 'PARACETAMOL' }],
  ]);
  const markup = render(Connections, { ready: true, factsById, onSource: noop, links: [
    { from: 'a', to: 'b', relation: 'contraindicated_by', basis: 'stated' },
    { from: 'c', to: 'd', relation: 'contraindicated_by', basis: 'stated' },
    { from: 'a', to: 'b', relation: 'contraindicated_by', basis: 'stated' },
  ] });
  assert.equal((markup.match(/<article class="connection"/g) || []).length, 1);
  assert.match(markup, /1 connection</);
});

test('record cards render in order without tabs, with compact limits and the complete allergy table', () => {
  const item = (id) => ({ id, name: id, factIds: [id], date: '2026-12-20' });
  const rows = (prefix, count) => Array.from({ length: count }, (_, index) => item(`${prefix} ${index + 1}`));
  const sections = { diagnoses: rows('Diagnosis', 14), presentation: rows('Complaint', 12), results: rows('Result', 13), allergies: rows('Allergen', 16) };
  const view = sectionView(sections);
  const markup = render(Sections, { view, factsById: new Map(), onSource: noop });
  assert.deepEqual([...markup.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((match) => match[1]), [
    'Medications', 'Diagnoses', 'Allergies', 'Predictive analysis', 'Timeline', 'Presentation &amp; complaints', 'Results &amp; history',
  ]);
  assert.doesNotMatch(markup, /role="tab|tablist/);
  for (const count of [14, 12, 13]) assert.match(markup, new RegExp(`Show all ${count}`));
  assert.match(markup, /<strong>Diagnosis 12<\/strong>/);
  assert.doesNotMatch(markup, /<strong>Diagnosis 13<\/strong>/);
  assert.match(markup, /<strong>Complaint 10<\/strong>/);
  assert.doesNotMatch(markup, /<strong>Complaint 11<\/strong>/);
  assert.match(markup, /<strong>Result 10<\/strong>/);
  assert.doesNotMatch(markup, /<strong>Result 11<\/strong>/);
  assert.equal((markup.match(/<tr(?:\s|>)/g) || []).length, 17);
  for (const label of ['Allergen', 'Reaction', 'Source', 'Date', 'Status / note-only']) assert.match(markup, new RegExp(`>${label}<`));
  const empty = render(Sections, { view: sectionView(), factsById: new Map(), onSource: noop });
  assert.equal((empty.match(/<h2/g) || []).length, 7);
  assert.match(empty, /No vital readings returned/);
  assert.match(empty, /No medication entries returned/);
  assert.doesNotMatch(empty, /Filter medications/);
});

test('episode rail renders current first with definition-list briefs and fallback diagnosis labels', () => {
  const profile = fixture('123456');
  const markup = render(EpisodeRail, { record: profile.record, episodes: profile.record.episodes, onSelect: noop });
  assert.deepEqual([...markup.matchAll(/<strong>Episode (\d)<\/strong>/g)].map((match) => Number(match[1])), [4, 5, 3, 2, 1]);
  assert.equal((markup.match(/<dl class="episode-brief">/g) || []).length, 5);
  for (const label of ['Primary diagnosis', 'Presentation', 'Course']) assert.equal((markup.match(new RegExp(`<dt>${label}</dt>`, 'g')) || []).length, 5);
  const fallback = render(EpisodeRail, { record: { diagnoses: [{ episodeIds: ['e'], name: 'HYPERTENSION (I10)' }] }, episodes: [{ id: 'e', number: 1 }], onSelect: noop });
  assert.match(fallback, /Hypertension/);
  assert.match(fallback, /\(not marked primary\)/);
  assert.doesNotMatch(fallback, /\(I10\)/);
});

test('header uses a square SVG cross alongside the title', () => {
  const markup = render(Header, { dfn: '', onOpen: noop });
  assert.match(markup, /<svg class="brand-symbol"/);
  assert.match(markup, /viewBox="0 0 22 22"/);
  assert.match(markup, /<span>Patient Profile<\/span>/);
});

test('clinical map diagnoses render compact problem disclosures, traceable treatments, basis labels and episode scope', () => {
  const profile = fixture('200005');
  const props = { rows: profile.clinicalMap.diagnoses, episodes: profile.record.episodes, findings: profile.findings, risks: profile.narrative.risks, ...common(profile) };
  const markup = render(DiagnosisMap, props);
  assert.match(markup, /class="problem-row"/);
  assert.match(markup, /Atrial fibrillation/);
  assert.match(markup, /Calaptin \(verapamil\)/);
  assert.match(markup, /Typical use · not stated in record/);
  assert.match(markup, /No linked medication found in the record\./);
  assert.match(markup, /1 medication · 0 note mentions/);
  assert.match(markup, />E1</);
  assert.doesNotMatch(markup, /I48\.91|I10\.|A01\.01/);
  assert.doesNotMatch(markup, /<details[^>]* open/);
  const episode = render(DiagnosisMap, { ...props, episodeId: profile.record.episodes[1].id });
  assert.doesNotMatch(episode, /Atrial fibrillation/);
  const mentioned = render(DiagnosisMap, { rows: [{ id: 'dx', name: 'Note diagnosis (I10)', noteOnly: true, noteFactIds: ['nf:46950582:38:allergy', 'nf:46950581:11:medication'], treatments: [{ medKey: 'm', name: 'Treatment', sameEpisode: false, basis: 'stated' }] }], ...common(profile) });
  assert.match(mentioned, />Note only</);
  assert.match(mentioned, /2 note mentions/);
  assert.match(mentioned, /Stated in note/);
  assert.match(mentioned, /\(other episode\)/);
  assert.equal((mentioned.match(/class="fact-chip"/g) || []).length, 2);
});

test('allergy map displays same-drug exposure, severe reactions, related-drug knowledge and findings with sources', () => {
  const small = fixture('200005');
  const markup = render(AllergyMap, { rows: small.clinicalMap.allergies, findings: small.findings, ...common(small) });
  assert.match(markup, /Exposure in this record/);
  assert.match(markup, /Same drug — given\/ordered 7 Dec 2026 · given/);
  assert.match(markup, /No exposure to this drug or related drugs found in medication orders or notes\./);
  assert.match(markup, />Allergy list</);
  assert.match(markup, />Note only</);
  assert.match(markup, /First documented 7 Dec 2026/);
  const large = fixture('123456');
  const related = render(AllergyMap, { rows: large.clinicalMap.allergies, findings: large.findings, ...common(large) });
  assert.match(related, /Severe reaction recorded/);
  assert.match(related, /Carbapenem antibiotic — possible cross-reactivity · model knowledge/);
  assert.match(related, /Related drug given or ordered — possible cross-reactivity/);
  assert.match(related, /class="fact-chip"/);
});

test('shared timeline renders all clinical lanes, per-lane text alternatives, range controls and source inspection', () => {
  const profile = fixture('123456');
  const view = sectionView(profile.sections, profile.record);
  const markup = render(Timeline, { record: profile.record, profile, view, ...common(profile) });
  assert.equal((markup.match(/class="timeline-svg"/g) || []).length, 1);
  for (const label of ['Episodes', 'Diagnoses', 'Medications', 'Events from notes', 'Blood pressure', 'Pulse', 'Respiration', 'Temperature', 'Pulse oximetry', 'Pain', 'Weight']) assert.ok(markup.includes(label), label);
  assert.match(markup, /typical adult range, not patient-specific/);
  assert.match(markup, /class="out-of-range"/);
  assert.match(markup, /timeline-secondary/);
  assert.match(markup, /Other measurements/);
  assert.match(markup, /Inspect readings · Blood pressure/);
  assert.match(markup, /timeline text alternative/);
  assert.match(markup, /aria-label="Timeline range"/);
  assert.match(markup, /Last 14 days of data/);
  assert.match(markup, /type="range"/);
  assert.match(markup, /Select E4 range/);
  assert.match(markup, /typical-band/);
  assert.match(markup, /View source/);
  assert.doesNotMatch(markup, /NaN|Infinity/);
  const episode = render(Timeline, { record: profile.record, profile, view: sectionView(profile.sections, profile.record, '1-9013'), episodeId: '1-9013', ...common(profile) });
  assert.match(episode, /Episode span ±1 day/);
  assert.match(episode, /aria-pressed="true">E4/);
});

test('record-only and partially extended profiles retain fallbacks and never introduce ambiguous UI vocabulary', () => {
  const profile = fixture('200005');
  const legacy = { ...profile }; delete legacy.clinicalMap;
  const markup = render(Sections, { record: legacy.record, profile: legacy, view: sectionView(legacy.sections, legacy.record), ...common(legacy) });
  assert.match(markup, /allergy-table/);
  assert.match(markup, /id="timeline"/);
  assert.doesNotMatch(markup, /class="problem-row"/);
  const text = markup.replace(/<[^>]*>/g, ' ');
  assert.doesNotMatch(text, /\bchart\b/i);
  const extended = render(Sections, { record: profile.record, profile: { ...profile, clinicalMap: { basisNote: 'Mapping unavailable' } }, view: sectionView(profile.sections, profile.record), ...common(profile) });
  assert.match(extended, /Mapping unavailable/);
  assert.match(extended, /allergy-table/);
});

test('coverage footer shows profile token usage and today model requests; cooldown notices ignore expired models', () => {
  const profile = fixture('200005');
  const markup = render(ClinicalCourse, { ai: { ...profile.ai, cooldowns: [{ model: 'future-model', until: Date.now() + 25000 }, { model: 'expired-model', until: Date.now() - 10000 }] }, usage: { models: [{ model: profile.ai.model, today: { requests: 12 }, limits: { rpd: 1000 } }] }, ...common(profile) });
  assert.match(markup, /5 AI calls · 12\.4k input \/ 2\.4k output tokens/);
  assert.match(markup, /Today: 12 requests on gemini-3\.5-flash-lite of 1000/);
  assert.match(markup, /Gemini future-model is cooling down — available again in ~\d+ s/);
  assert.doesNotMatch(markup, /expired-model/);
  assert.doesNotMatch(render(ClinicalCourse, common(profile)), /AI calls|Today:|cooling down/);
});

test('getUsage performs one GET to the local usage API and returns the optional contract', async (t) => {
  const response = { models: [{ model: 'model', today: { requests: 3 }, limits: null }] };
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests++;
    assert.equal(url, '/api/usage');
    assert.equal(options.method, 'GET');
    return { ok: true, status: 200, json: async () => response };
  });
  assert.deepEqual(await getUsage(), response);
  assert.equal(requests, 1);
});
