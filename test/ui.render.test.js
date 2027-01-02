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
      export { DraftingFeedback } from './Handover.jsx';
      export { default as ClinicalCourse } from './Handover.jsx';
      export { default as Findings } from './Findings.jsx';
      export { default as Connections } from './Connections.jsx';
      export { default as PredictiveAnalysis } from './PredictiveAnalysis.jsx';
      export { default as EpisodeRail } from './EpisodeRail.jsx';
      export { default as Sections } from './Sections.jsx';
      export { default as Timeline } from './Timeline.jsx';
      export { DiagnosisMap, AllergyMap } from './ClinicalMap.jsx';
      export { getUsage, configureApi, fetchProfile, draftEpisode } from './api.js';
      export { default as PatientProfile } from './PatientProfile.jsx';
      export { SectionJumps } from './App.jsx';
      export { default as Progress } from './Progress.jsx';
      export { default as SourceDrawer } from './SourceDrawer.jsx';
      export { default as Banner } from './Banner.jsx';
      export { default as AllergyStrip } from './AllergyStrip.jsx';
      export { default as Header } from './Header.jsx';
    `,
    resolveDir: fileURLToPath(new URL('../client/src/v2/', import.meta.url)), loader: 'jsx',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'], loader: { '.css': 'empty' },
  define: { 'import.meta.env.BASE_URL': '"/"' },
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { PatientProfile, configureApi, fetchProfile, draftEpisode, DraftingFeedback, ClinicalCourse, Findings, Connections, PredictiveAnalysis, EpisodeRail, Sections, Header, Timeline, DiagnosisMap, AllergyMap, getUsage, SectionJumps, Progress, SourceDrawer, Banner, AllergyStrip } = compiled.exports;
const fixture = (patient) => JSON.parse(fs.readFileSync(new URL(`./fixtures/ui/profile-pat${patient}.json`, import.meta.url)));
const noop = () => {};
const render = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));
const common = (profile) => ({ factsById: makeFactIndex(profile.record, profile), onSource: noop });

test('clinical course starts with the eyebrow, has cited prose and no title or bullet list', () => {
  const profile = fixture('200005');
  const markup = render(ClinicalCourse, { narrative: profile.narrative, coverage: profile.coverage, ai: profile.ai, episodeCount: 2, ...common(profile) });
  assert.match(markup, /Clinical course · across 2 episodes · AI-drafted, every sentence linked to sources/);
  assert.match(markup, /class="course-story"/);
  assert.match(markup, /class="citation"/);
  assert.match(markup, /unsupported sentences removed/);
  assert.doesNotMatch(markup, /handover|<h2|<ul|<li/i);
  const episode = render(ClinicalCourse, { episode: { number: 4 }, onDraft: noop, ...common(profile) });
  assert.match(episode, /Clinical course · Episode 4 · AI-drafted, every sentence linked to sources/);
  assert.match(episode, />Generate clinical course for this episode<\/button>/);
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
  assert.match(markup, /5 orders not signed by a doctor yet \(not released\)/);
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
  const markup = render(Sections, { view, episodeId: 'episode', factsById: new Map(), onSource: noop });
  assert.deepEqual([...markup.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((match) => match[1]), [
    'Medications', 'Diagnoses', 'Allergies', 'Predictive analysis', 'Timeline', 'Presentation &amp; complaints', 'Results &amp; history',
  ]);
  assert.doesNotMatch(markup, /role="tab|tablist/);
  for (const count of [14, 12, 13]) assert.match(markup, new RegExp(`Show all ${count}`));
  assert.match(markup, /<strong>Diagnosis 12<\/strong>/);
  assert.doesNotMatch(markup, /<strong>Diagnosis 13<\/strong>/);
  assert.match(markup, /<strong>Complaint 8<\/strong>/);
  assert.doesNotMatch(markup, /<strong>Complaint 9<\/strong>/);
  assert.match(markup, /<strong>Result 10<\/strong>/);
  assert.doesNotMatch(markup, /<strong>Result 11<\/strong>/);
  assert.equal((markup.match(/<tr(?:\s|>)/g) || []).length, 17);
  for (const label of ['Allergen', 'Reaction', 'Source', 'Date', 'Status / Note only']) assert.match(markup, new RegExp(`>${label}<`));
  const empty = render(Sections, { view: sectionView(), factsById: new Map(), onSource: noop });
  assert.equal((empty.match(/<h2/g) || []).length, 6);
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
  assert.match(related, /Carbapenem antibiotic — possible cross-reactivity · AI drug knowledge/);
  assert.match(related, /Related drug given or ordered — possible cross-reactivity/);
  assert.match(related, /class="fact-chip"/);
});

test('shared timeline renders all clinical lanes, per-lane text alternatives, range controls and source inspection', () => {
  const profile = fixture('123456');
  const view = sectionView(profile.sections, profile.record);
  const markup = render(Timeline, { record: profile.record, profile, view, ...common(profile) });
  assert.equal((markup.match(/class="timeline-svg"/g) || []).length, 1);
  for (const label of ['Episodes', 'Problems &amp; treatment', 'Other medicines', 'Note events &amp; results', 'Blood pressure', 'Pulse', 'Respiration', 'Temperature', 'Pulse oximetry', 'Pain', 'Weight']) assert.ok(markup.includes(label), label);
  assert.match(markup, /typical adult range, not patient-specific/);
  assert.match(markup, /class="out-of-range"/);
  assert.match(markup, /timeline-secondary/);
  assert.match(markup, /Other measurements/);
  assert.match(markup, /Inspect readings \(116\)/);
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
  assert.match(markup, /class="problem-row"/);
  const text = markup.replace(/<[^>]*>/g, ' ');
  assert.doesNotMatch(text, /\bchart\b/i);
  const extended = render(Sections, { record: profile.record, profile: { ...profile, clinicalMap: { basisNote: 'Mapping unavailable' } }, view: sectionView(profile.sections, profile.record), ...common(profile) });
  assert.match(extended, /Mapping unavailable/);
  assert.match(extended, /allergy-table/);
});

test('coverage footer shows profile token usage and today model requests; cooldown notices ignore expired models', () => {
  const profile = fixture('200005');
  const markup = render(ClinicalCourse, { ai: { ...profile.ai, cooldowns: [{ model: 'gemini-3.5-flash-lite', until: Date.now() + 25000 }, { model: 'gemini-expired', until: Date.now() - 10000 }] }, usage: { models: [{ model: profile.ai.model, today: { requests: 12 }, limits: { rpd: 1000 } }] }, ...common(profile) });
  assert.match(markup, /5 AI calls · 12\.4k input \/ 2\.4k output tokens/);
  assert.match(markup, /Today: Gemini 3\.5 Flash Lite 12\/1000 requests/);
  assert.match(markup, /Gemini 3\.5 Flash Lite is at its free-tier limit — available again in ~\d+ s/);
  assert.doesNotMatch(markup, /Gemini Expired/);
  assert.doesNotMatch(render(ClinicalCourse, common(profile)), /AI calls|Today:|free-tier limit/);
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

test('overview omits presentation and its jump; episode presentation is chronological and limited to eight', () => {
  const profile = fixture('123456');
  const rows = Array.from({ length: 12 }, (_, index) => ({ id: `complaint-${index}`, name: `Complaint ${index}`, date: `2026-12-${String(index + 1).padStart(2, '0')}` }));
  const view = { ...sectionView(profile.sections, profile.record), presentation: rows };
  const props = { view, profile, record: profile.record, ...common(profile) };
  const overview = render(Sections, props) + render(SectionJumps, { view, ...common(profile) });
  assert.doesNotMatch(overview, /id="presentation"|href="#presentation"|Presentation &amp; complaints/);
  const episode = render(Sections, { ...props, episodeId: profile.record.episodes[0].id });
  const presentation = episode.slice(episode.indexOf('<section id="presentation"'), episode.indexOf('<section id="results-history"'));
  assert.deepEqual([...presentation.matchAll(/<strong>Complaint (\d+)<\/strong>/g)].map((match) => Number(match[1])), [11, 10, 9, 8, 7, 6, 5, 4]);
  assert.match(presentation, /12 Dec 2026/);
  assert.match(presentation, /aria-label="View source for Complaint 11/);
  assert.match(presentation, /Show all 12/);
  assert.match(render(SectionJumps, { view, episode: profile.record.episodes[0], ...common(profile) }), /href="#presentation"/);
});

test('both fixture overviews and episode views use consistent terms in text, tooltips and accessible labels', () => {
  for (const patient of ['123456', '200005']) {
    const profile = fixture(patient);
    for (const episode of [null, profile.record.episodes[0]]) {
      const view = sectionView(profile.sections, profile.record, episode?.id);
      const props = { view, profile, record: profile.record, episodeId: episode?.id, ...common(profile) };
      const markup = render(Header, { dfn: patient, onOpen: noop })
        + render(Banner, { record: profile.record })
        + render(AllergyStrip, { rows: view.allergies, ...common(profile) })
        + render(EpisodeRail, { episodes: profile.record.episodes, record: profile.record, onSelect: noop })
        + render(ClinicalCourse, { narrative: profile.narrative, ai: profile.ai, coverage: profile.coverage, episode, ...common(profile) })
        + render(SectionJumps, { view, episode, ...common(profile) })
        + render(Findings, { findings: profile.findings, ready: true, ...common(profile) })
        + render(Connections, { links: profile.links, ready: true, ...common(profile) })
        + render(Sections, props);
      // The technical AI footer value is allowed to name the specific AI.
      const checked = markup.replace(/AI: Gemini[^<]*/g, '');
      for (const forbidden of [/\bmodel\b/i, /chart/i, /Pending/, /\bVisit\b/, /handover/i]) {
        const match = checked.match(forbidden);
        assert.equal(match, null, `${patient} ${episode?.id || 'overview'}: ${match?.[0]} near ${match ? checked.slice(Math.max(0, match.index - 90), match.index + 160) : ''}`);
      }
    }
  }
});

test('large overview timeline has compact geometry, one episode row and one collapsed readings inspector', () => {
  const profile = fixture('123456');
  const markup = render(Timeline, { record: profile.record, profile, view: sectionView(profile.sections, profile.record), ...common(profile) });
  const svg = markup.match(/<svg class="timeline-svg" viewBox="0 0 (\d+) (\d+)"/);
  assert.equal(Number(svg[2]), 784);
  console.log(`pat123456 overview timeline SVG height: ${svg[2]}px`);
  assert.equal((markup.match(/class="lane-group-header"/g) || []).length, 4);
  assert.equal((markup.match(/class="timeline-inspect"/g) || []).length, 1);
  assert.match(markup, /<details class="timeline-inspect"><summary>Inspect readings \(116\)<\/summary>/);
  assert.match(markup, /role="group" aria-label="Select readings"/);
  assert.match(markup, /Blood pressure \(38\)/);
  assert.match(markup, /aria-pressed="true">Blood pressure/);
  assert.match(markup, /Other measurements \(3\)/);
  assert.doesNotMatch(markup, /vitals-other|Inspect readings ·/);
  assert.match(markup, /Show 20 more/);
  assert.match(markup, /Other medicines \(\d+\)/);
  const drawing = markup.slice(markup.indexOf('<svg'), markup.indexOf('</svg>'));
  const episodeYs = [...drawing.matchAll(/class="episode-band"/g)].map((match) => drawing.slice(drawing.lastIndexOf('<rect', match.index), match.index).match(/ y="([^"]+)"/)[1]);
  assert.ok(episodeYs.length);
  assert.equal(new Set(episodeYs).size, 1);
  assert.match(drawing, /height="8"/);
});

test('drafting course and profile progress show elapsed seconds and profile cooldowns', () => {
  const props = { episode: { number: 1 }, drafting: true, onDraft: noop, ai: { cooldowns: [{ model: 'gemini-3.5-flash-lite', until: Date.now() + 25000 }] }, factsById: new Map(), onSource: noop };
  const markup = render(ClinicalCourse, props);
  assert.match(markup, /class="draft-spinner"/);
  assert.match(markup, /Drafting clinical course… 0 s/);
  assert.match(markup, /disabled=""/);
  assert.match(markup, /Gemini 3\.5 Flash Lite is at its free-tier limit/);
  assert.doesNotMatch(markup, /responding slowly/);
  const progress = render(Progress, { progress: { stage: 'narrative' }, ai: props.ai });
  assert.match(progress, /Draft clinical course · 0 s/);
  assert.match(progress, /Gemini 3\.5 Flash Lite is at its free-tier limit/);
});

test('source drawer uses Episode, AI drug knowledge and Not released in its UI labels', () => {
  const profile = fixture('200005');
  const episode = profile.record.episodes[0];
  const markup = render(SourceDrawer, { record: profile.record, fact: { id: `episode:${episode.id}`, category: 'episode' }, onClose: noop });
  assert.match(markup, /Episode type/);
  assert.doesNotMatch(markup, /Visit|evidence/i);
  const drug = render(SourceDrawer, { record: profile.record, fact: { id: 'med', ingredientSource: 'model-knowledge', generic: 'test', status: 'PENDING' }, onClose: noop });
  assert.match(drug, /Ingredient \(AI drug knowledge\)/);
  assert.match(drug, /Not released/);
  assert.doesNotMatch(drug, /model|Pending/i);
});

test('slow drafting guidance appears at twenty seconds and uses the requested backup Gemini wording', () => {
  assert.match(render(DraftingFeedback, { elapsed: 12 }), /Drafting clinical course… 12 s/);
  assert.doesNotMatch(render(DraftingFeedback, { elapsed: 19 }), /responding slowly/);
  const markup = render(DraftingFeedback, { elapsed: 20 });
  assert.match(markup, /Gemini is responding slowly\. If it does not answer within 60 s the server switches to a backup Gemini model\./);
  assert.match(markup, /class="muted"/);
  assert.doesNotMatch(markup, /backup AI model/);
});

test('elapsed timer follows wall time, resets for each operation, and clears its interval on completion and unmount', (t) => {
  let now = 1000;
  const timers = new Map(); let timerId = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', (callback) => { timers.set(++timerId, callback); return timerId; });
  t.mock.method(globalThis, 'clearInterval', (id) => timers.delete(id));
  let state = 0; let deps; let effect; let cleanup;
  const fakeReact = {
    useState: () => [state, (value) => { state = value; }],
    useEffect: (next, values) => {
      if (!deps || values.some((value, i) => value !== deps[i])) { effect = next; deps = values; }
    },
  };
  const hook = buildSync({ entryPoints: [fileURLToPath(new URL('../client/src/v2/useElapsedSeconds.js', import.meta.url))], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'] });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', hook.outputFiles[0].text)(() => fakeReact, module, module.exports);
  const renderHook = (active, key) => {
    let value = module.exports.default(active, key);
    if (effect) { cleanup?.(); cleanup = effect(); effect = null; value = module.exports.default(active, key); }
    return value;
  };
  assert.equal(renderHook(true), 0);
  now = 13500; timers.forEach((callback) => callback());
  assert.equal(renderHook(true), 12);
  now = 22500; timers.forEach((callback) => callback());
  assert.equal(renderHook(true), 21);
  assert.equal(renderHook(false), 0);
  assert.equal(timers.size, 0);
  assert.equal(renderHook(true), 0);
  now = 26000; timers.forEach((callback) => callback());
  assert.equal(renderHook(true), 3);
  assert.equal(renderHook(true, 'refresh'), 0);
  assert.equal(timers.size, 1);
  cleanup();
  assert.equal(timers.size, 0);
});

test('embeddable PatientProfile drops our header and patient search, keeps refresh, and scopes styles', () => {
  const markup = render(PatientProfile, { dfn: 'PAT200005', apiBaseUrl: '/api/patient-profile', stickyTop: 56 });
  assert.match(markup, /class="pep-embedded"/);
  assert.match(markup, /--pep-sticky-top:56px/);
  assert.match(markup, /class="pep-root"/);
  assert.match(markup, /class="refresh-button"[^>]*>(Refreshing…|Refresh from EHR)</);
  assert.doesNotMatch(markup, /patient-search|Patient ID<\/label>|Skip to patient content/);
  assert.doesNotMatch(markup, /patient-banner/);
  assert.match(render(PatientProfile, { dfn: 'PAT200005', showBanner: true }), /patient-banner/);
  assert.match(render(PatientProfile, { dfn: '' }), /No patient selected/);
});

test('configureApi points requests at the embedding app proxy with its headers', async () => {
  const original = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url, options }); return { ok: true, status: 200, json: async () => ({ resetsAt: null, models: [] }) }; };
  try {
    configureApi({ baseUrl: '/api/patient-profile/', getHeaders: async () => ({ Authorization: 'Bearer t' }), credentials: 'include' });
    await getUsage();
    assert.equal(calls[0].url, '/api/patient-profile/usage');
    assert.equal(calls[0].options.headers.Authorization, 'Bearer t');
    assert.equal(calls[0].options.credentials, 'include');
    configureApi();
    await getUsage();
    assert.equal(calls[1].url, '/api/usage');
  } finally { globalThis.fetch = original; configureApi(); }
});


test('overview and episode generation buttons are explicit and unrequested AI has a neutral state', () => {
  const props = { ai: { requested: false, mode: 'records-only', usage: { calls: 0 } },
    coverage: { notesRead: 0, factsExtracted: 0 }, factsById: new Map(), onSource: noop };
  const overview = render(ClinicalCourse, { ...props, onGenerate: noop });
  assert.match(overview, />Generate overview<\/button>/);
  assert.match(overview, /EHR records are ready to review/);
  assert.doesNotMatch(overview, /notice amber|busy or unavailable|Reused cached AI results/);
  const episode = render(ClinicalCourse, { ...props, episode: { number: 3 }, onDraft: noop });
  assert.match(episode, />Generate clinical course for this episode<\/button>/);
  assert.doesNotMatch(episode, /Generate overview|busy or unavailable/);
  const failure = render(ClinicalCourse, { ...props, ai: { mode: 'records-only', requested: true, error: 'Unavailable' } });
  assert.match(failure, /AI service is busy or unavailable/);
});

test('profile API opens with ai:false; explicit overview and episode requests use independent async jobs', async (t) => {
  const calls = [];
  configureApi();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return { ok: true, status: 200, json: async () => ({ narrative: null }) };
  });
  await fetchProfile('PAT200005');
  await fetchProfile('PAT200005', undefined, undefined, true);
  await fetchProfile('PAT200005', undefined, undefined, false, true);
  await draftEpisode('PAT200005', 'episode-3');
  assert.deepEqual(calls.map((call) => call.body), [{ ai: false }, { ai: false, fresh: true }, { async: true }, { async: true }]);
  assert.equal(calls[3].url, '/api/patients/PAT200005/episodes/episode-3/draft');
});

test('patient hook opens without AI, enables AI only on Generate overview, and preserves Refresh behavior', async () => {
  const slots = []; let cursor = 0; const pending = [];
  const profiles = []; const records = [];
  let currentProfile = { record: { episodes: [] }, sections: {}, ai: { requested: false } };
  const fakeReact = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (next) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
    },
    useCallback: (callback) => callback,
    useEffect(callback, deps) {
      const index = cursor++;
      const previous = slots[index];
      if (!previous || deps.some((value, i) => value !== previous.deps[i])) {
        pending.push(() => { previous?.cleanup?.(); slots[index] = { deps, cleanup: callback() }; });
      }
    },
  };
  const hook = buildSync({ entryPoints: [fileURLToPath(new URL('../client/src/v2/usePatient.js', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', './api.js'] });
  const module = { exports: {} };
  const fakeApi = {
    fetchRecord: async (dfn) => { records.push(dfn); return currentProfile.record; },
    fetchProfile: async (...args) => { profiles.push(args); return currentProfile; },
  };
  new Function('require', 'module', 'exports', hook.outputFiles[0].text)((name) => name === 'react' ? fakeReact : fakeApi, module, module.exports);
  const renderHook = async () => {
    cursor = 0; let value = module.exports.default('patient');
    pending.splice(0).forEach((effect) => effect());
    await new Promise((resolve) => setImmediate(resolve));
    cursor = 0; value = module.exports.default('patient');
    return value;
  };
  let value = await renderHook();
  assert.equal(records.length, 1);
  assert.equal(profiles.length, 1);
  assert.deepEqual(profiles[0].slice(3), [false, false]);
  value.refresh(); value = await renderHook();
  assert.deepEqual(profiles[1].slice(3), [true, false]);
  currentProfile = { ...currentProfile, ai: { requested: true, mode: 'full' } };
  value.generateOverview(); value = await renderHook();
  assert.deepEqual(profiles[2].slice(3), [false, true]);
  value.refresh(); await renderHook();
  assert.deepEqual(profiles[3].slice(3), [true, true]);
  slots.forEach((slot) => slot?.cleanup?.());
});

test('diagnosis statuses render Active first, muted past entries and a collapsed Removed group with row statuses', () => {
  const facts = [
    { id: 'p1', category: 'diagnosis', name: "Parkinson's disease", status: 'REMOVED' },
    { id: 'p2', category: 'diagnosis', name: "Parkinson's disease", status: 'INACTIVE' },
    { id: 'p3', category: 'diagnosis', name: "Parkinson's disease", status: 'ACTIVE' },
    { id: 'p4', category: 'diagnosis', name: 'Asthma', status: 'INACTIVE' },
    { id: 'p5', category: 'diagnosis', name: "Crohn's disease", status: 'REMOVED' },
  ];
  const rows = facts.map((fact) => ({ ...fact, factIds: [fact.id] }));
  const markup = render(DiagnosisMap, { rows, factsById: new Map(facts.map((fact) => [fact.id, fact])), onSource: noop,
    findings: [{ id: 'past-finding', title: 'Past condition requires treatment', factIds: ['p4'] }], risks: [{ title: 'Unsupported past risk', factIds: ['p5'] }] });
  assert.ok(markup.indexOf('Parkinson') < markup.indexOf('Inactive / past'));
  assert.match(markup, /Recorded as no longer active/); assert.match(markup, /badge neutral">Inactive/);
  assert.match(markup, /class="problem-row past-diagnosis"/);
  assert.match(markup, /<details class="removed-diagnoses"><summary>Removed from problem list \(1\)/);
  assert.doesNotMatch(markup, /removed-diagnoses" open|Past condition requires treatment|Unsupported past risk/);
  for (const status of ['active', 'inactive', 'removed']) assert.match(markup, new RegExp(`>${status}<`, 'i'));
});

test('results group by report and flag report ranges; medication rows show Non-BCMA and compact administration history', async () => {
  const { reconcile } = await import('../server/reconcile.js');
  const record = { episodes: [], notes: [{ id: 'note:1', noteIen: '1', title: 'Medication Administration Record (Non-BCMA)', text: '1 | INJ SULBACTAM 3GRAM IV | 16/06/26 AT 9 AM', episodeIds: [] }],
    medications: [], labResults: [{ id: 'lab-result:test', panel: 'Blood count', date: '2026-06-16', episodeIds: [], source: { type: 'endpoint', endpoint: '/lab/report-view/:dfn/:accession', recordId: 'TEST' },
      tests: [{ name: 'Hemoglobin', value: '10.8', unit: 'g/dL', range: '13-17', flag: 'low' }, { name: 'Platelets', value: '250', unit: '10^9/L', range: '150-450', flag: 'normal' }] }],
    medicationAdministrations: [{ id: 'med-admin:1', name: 'Sulbactam', counts: { given: 5, refused: 1, held: 1 }, lastGiven: '2026-06-16T09:00:00', episodeIds: [], source: { type: 'endpoint', endpoint: '/reports/medication-administration/coversheet', recordId: '1' } }],
    coverage: { perEndpoint: { '/reports/medication-administration/coversheet': { ok: true, available: false, rows: 0 } } } };
  const profile = { record, ...reconcile(record) };
  const markup = render(Sections, { view: sectionView(profile.sections, record), record, profile, ...common(profile) });
  assert.match(markup, /Given without an order \(Non-BCMA record\)/);
  assert.match(markup, /Given 5 · refused 1 · held 1 · last given 16 Jun 2026, 09:00/);
  assert.match(markup, /source for Sulbactam: Report \+ note/);
  assert.match(markup, /<h3>Blood count<\/h3>/); assert.match(markup, /Specimen 16 Jun 2026/);
  assert.match(markup, /class="lab-abnormal"/); assert.match(markup, />Low<\/span>/); assert.match(markup, /13-17/);
  assert.doesNotMatch(markup, /could not be loaded|results are not available through this API/);
  const source = render(SourceDrawer, { fact: profile.facts.find((fact) => fact.category === 'lab_result'), record, onClose: noop });
  assert.match(source, /Lab report/); assert.match(source, /Report range/); assert.match(source, /13-17/);
  const timeline = render(Timeline, { record, profile, view: sectionView(profile.sections, record), ...common(profile) });
  assert.match(timeline, /Hemoglobin: 10.8 g\/dL/);
});


test('clinical course coverage explains Non-BCMA parsing separately from AI note reading', () => {
  const markup = render(ClinicalCourse, { coverage: { notesRead: 0, notesParsedDeterministically: 3, factsExtracted: 4 }, ai: { requested: true }, factsById: new Map(), onSource: noop });
  assert.match(markup, /Read 0 notes with text/);
  assert.match(markup, /3 Non-BCMA notes parsed without AI/);
  assert.match(markup, /4 facts extracted from notes/);
});
