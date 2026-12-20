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
      export { default as Header } from './Header.jsx';
    `,
    resolveDir: fileURLToPath(new URL('../client/src/v2/', import.meta.url)), loader: 'jsx',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'],
  define: { 'import.meta.env.BASE_URL': '"/"' },
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { ClinicalCourse, Findings, Connections, PredictiveAnalysis, EpisodeRail, Sections, Header } = compiled.exports;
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
  assert.match(markup, /Documented in chart/);
  assert.match(markup, /Clinical reasoning · not stated in chart/);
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

test('chart cards render in order without tabs, with compact limits and the complete allergy table', () => {
  const item = (id) => ({ id, name: id, factIds: [id], date: '2026-12-20' });
  const rows = (prefix, count) => Array.from({ length: count }, (_, index) => item(`${prefix} ${index + 1}`));
  const sections = { diagnoses: rows('Diagnosis', 14), presentation: rows('Complaint', 12), results: rows('Result', 13), allergies: rows('Allergen', 16) };
  const view = sectionView(sections);
  const markup = render(Sections, { view, factsById: new Map(), onSource: noop });
  assert.deepEqual([...markup.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((match) => match[1]), [
    'Medications', 'Diagnoses', 'Allergies', 'Predictive analysis', 'Vital signs', 'Presentation &amp; complaints', 'Results &amp; history',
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
