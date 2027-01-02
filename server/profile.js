import { isNonBcma } from './noteText.js';
import { scopeToEpisode } from './episodeScope.js';
import { extractNoteFacts } from './noteFacts.js';
import { createIngredientLookup, reconcile } from './reconcile.js';
import { findConnections } from './connections.js';
import { buildClinicalMap, finishClinicalMap } from './clinicalMap.js';
import { fallbackNarrative, writeNarrative } from './narrative.js';

const ingredientLookups = new WeakMap();

function usageDelta(before = {}, after = {}) {
  const byStage = {};
  for (const [name, value] of Object.entries(after.byName || {})) {
    const prior = before.byName?.[name] || {};
    const delta = { calls: value.calls - (prior.calls || 0), inputTokens: value.inputTokens - (prior.inputTokens || 0),
      outputTokens: value.outputTokens - (prior.outputTokens || 0) };
    if (delta.calls > 0) byStage[name] = delta;
  }
  return { calls: (after.calls || 0) - (before.calls || 0),
    inputTokens: (after.inputTokens || 0) - (before.inputTokens || 0),
    outputTokens: (after.outputTokens || 0) - (before.outputTokens || 0), byStage };
}

export async function buildProfile(record, { llm = null, onProgress, episodeId, aiRequested = true } = {}) {
  llm = llm?.scope?.() || llm;
  const errors = [];
  const initialStats = llm?.stats?.() || {};
  const initialCalls = initialStats.calls || 0;
  let extraction = { facts: [], rejected: [], batches: 0 };
  let ingredients = new Map();
  const notes = (record.notes || []).filter((note) => !episodeId || note.episodeIds?.includes(episodeId));
  const notesById = new Map(notes.map((note) => [note.id, note]));
  async function stage(name, action, fallback) {
    onProgress?.({ stage: name });
    try { return await action(); } catch (error) {
      errors.push(`${name}: ${error.message || String(error)}`);
      return error.partialResult || fallback;
    }
  }
  if (llm) {
    extraction = await stage('extraction', () => extractNoteFacts({ ...record, notes }, llm, { onProgress }), extraction);
    const cacheIdentity = llm.cacheIdentity || llm;
    if (!ingredientLookups.has(cacheIdentity)) ingredientLookups.set(cacheIdentity, createIngredientLookup(llm));
    const names = [...(record.medications || []).map((item) => item.name),
      ...(record.allergies?.items || []).map((item) => item.allergen || item.name)];
    ingredients = await stage('ingredients', () => ingredientLookups.get(cacheIdentity)(names, llm), ingredients);
  } else if (aiRequested) errors.push('Gemini is unavailable; clinical notes were not read by AI (GEMINI_API_KEY is not configured).');
  onProgress?.({ stage: 'reconcile' });
  const reconciled = scopeToEpisode(reconcile(record, extraction.facts, { ingredients }), episodeId);
  // Diagnosis → treatment and allergy → exposure map; its cross-reactivity findings feed the narrative.
  const mapped = llm ? await stage('clinical-map', () => buildClinicalMap(reconciled, llm), null) : null;
  const clinicalMap = mapped || await buildClinicalMap(reconciled, null);
  reconciled.findings.push(...clinicalMap.findings);
  const deterministicConnections = await findConnections(reconciled.facts, reconciled.findings, null, { notesById });
  const connections = llm ? await stage('connections', () => findConnections(reconciled.facts, reconciled.findings, llm, { notesById }), deterministicConnections)
    : deterministicConnections;
  const narrative = llm ? await stage('narrative', () => writeNarrative(record, reconciled.facts, reconciled.findings, connections.links, llm, { episodeId }), fallbackNarrative(record, { episodeId }))
    : aiRequested ? fallbackNarrative(record, { episodeId }) : null;
  const stats = llm?.stats?.() || {};
  const coverage = { notesRead: llm ? notes.filter((note) => note.text?.trim() && !isNonBcma(note)).length : 0,
    notesParsedDeterministically: notes.filter((note) => note.text?.trim() && isNonBcma(note)).length,
    notesWithText: notes.filter((note) => note.text?.trim()).length,
    factsExtracted: extraction.facts.length + reconciled.facts.filter((fact) => fact.nonBcma).length, factsRejected: extraction.rejected.length,
    sentencesDropped: narrative?.dropped || 0, linksDropped: connections.dropped };
  // If extraction stopped midway, only count the notes actually submitted successfully.
  if (errors.some((error) => error.startsWith('extraction:'))) coverage.notesRead = extraction.notesRead || 0;
  finishClinicalMap(clinicalMap.clinicalMap, { links: connections.links, findings: reconciled.findings, facts: reconciled.facts });
  const result = { record, ...reconciled, links: connections.links, narrative, clinicalMap: clinicalMap.clinicalMap,
    ai: { requested: aiRequested, provider: llm ? 'gemini' : null, model: stats.model || stats.lastModel || null,
      calls: (stats.calls || 0) - initialCalls,
      usage: usageDelta(initialStats, stats),
      ...(stats.cooldowns?.length ? { cooldowns: stats.cooldowns } : {}),
      // Only a failure to read the notes makes this a records-only view; later-stage failures are warnings.
      mode: !llm || errors.some((error) => error.startsWith('extraction:')) ? 'records-only' : errors.length ? 'partial' : 'full',
      ...(errors.length ? { error: errors.join('; ') } : {}) }, coverage };
  onProgress?.({ stage: 'complete', coverage });
  return result;
}

export async function buildEpisodeDraft(record, profile, episodeId, { llm = null, onProgress } = {}) {
  if (!(record.episodes || []).some((episode) => episode.id === episodeId)) {
    throw new Error(`Unknown episode: ${episodeId}`);
  }
  if (!profile || !['full', 'partial'].includes(profile.ai?.mode)) {
    return buildProfile(record, { llm, onProgress, episodeId });
  }
  llm = llm?.scope?.() || llm;
  const initialStats = llm?.stats?.() || {};
  const scoped = scopeToEpisode(profile, episodeId);
  onProgress?.({ stage: 'narrative' });
  const narrative = await writeNarrative(record, scoped.facts, scoped.findings, scoped.links, llm, { episodeId });
  const stats = llm?.stats?.() || {};
  return { record, ...scoped, facts: profile.facts, clinicalMap: profile.clinicalMap, narrative,
    coverage: { ...profile.coverage, scope: 'profile', sentencesDropped: narrative.dropped },
    ai: { provider: llm ? 'gemini' : null, requested: true, model: stats.model || stats.lastModel || null,
      mode: llm ? 'full' : 'records-only', usage: usageDelta(initialStats, stats),
      calls: (stats.calls || 0) - (initialStats.calls || 0),
      ...(stats.cooldowns?.length ? { cooldowns: stats.cooldowns } : {}),
      ...(!llm ? { error: 'Gemini is unavailable; clinical notes were not read by AI (GEMINI_API_KEY is not configured).' } : {}) } };
}
