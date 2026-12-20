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
  return { calls: Object.values(byStage).reduce((sum, item) => sum + item.calls, 0),
    inputTokens: (after.inputTokens || 0) - (before.inputTokens || 0),
    outputTokens: (after.outputTokens || 0) - (before.outputTokens || 0), byStage };
}

export async function buildProfile(record, { llm = null, onProgress } = {}) {
  const errors = [];
  const initialStats = llm?.stats?.() || {};
  const initialCalls = initialStats.calls || 0;
  let extraction = { facts: [], rejected: [], batches: 0 };
  let ingredients = new Map();
  const notesById = new Map((record.notes || []).map((note) => [note.id, note]));
  async function stage(name, action, fallback) {
    onProgress?.({ stage: name });
    try { return await action(); } catch (error) {
      errors.push(`${name}: ${error.message || String(error)}`);
      return error.partialResult || fallback;
    }
  }
  if (llm) {
    extraction = await stage('extraction', () => extractNoteFacts(record, llm, { onProgress }), extraction);
    if (!ingredientLookups.has(llm)) ingredientLookups.set(llm, createIngredientLookup(llm));
    const names = [...(record.medications || []).map((item) => item.name),
      ...(record.allergies?.items || []).map((item) => item.allergen || item.name)];
    ingredients = await stage('ingredients', () => ingredientLookups.get(llm)(names), ingredients);
  } else errors.push('Gemini is unavailable; clinical notes were not read by AI (GEMINI_API_KEY is not configured).');
  onProgress?.({ stage: 'reconcile' });
  const reconciled = reconcile(record, extraction.facts, { ingredients });
  // Diagnosis → treatment and allergy → exposure map; its cross-reactivity findings feed the narrative.
  const mapped = llm ? await stage('clinical-map', () => buildClinicalMap(reconciled, llm), null) : null;
  const clinicalMap = mapped || await buildClinicalMap(reconciled, null);
  reconciled.findings.push(...clinicalMap.findings);
  const deterministicConnections = await findConnections(reconciled.facts, reconciled.findings, null, { notesById });
  const connections = llm ? await stage('connections', () => findConnections(reconciled.facts, reconciled.findings, llm, { notesById }), deterministicConnections)
    : deterministicConnections;
  const narrative = llm ? await stage('narrative', () => writeNarrative(record, reconciled.facts, reconciled.findings, connections.links, llm), fallbackNarrative(record))
    : fallbackNarrative(record);
  const stats = llm?.stats?.() || {};
  const coverage = { notesRead: llm ? (record.notes || []).filter((note) => note.text?.trim()).length : 0,
    notesWithText: (record.notes || []).filter((note) => note.text?.trim()).length,
    factsExtracted: extraction.facts.length, factsRejected: extraction.rejected.length,
    sentencesDropped: narrative.dropped, linksDropped: connections.dropped };
  // If extraction stopped midway, only count the notes actually submitted successfully.
  if (errors.some((error) => error.startsWith('extraction:'))) coverage.notesRead = extraction.notesRead || 0;
  finishClinicalMap(clinicalMap.clinicalMap, { links: connections.links, findings: reconciled.findings, facts: reconciled.facts });
  const result = { record, ...reconciled, links: connections.links, narrative, clinicalMap: clinicalMap.clinicalMap,
    ai: { provider: llm ? 'gemini' : null, model: stats.model || stats.lastModel || null,
      calls: (stats.calls || 0) - initialCalls,
      usage: usageDelta(initialStats, stats),
      ...(stats.cooldowns?.length ? { cooldowns: stats.cooldowns } : {}),
      // Only a failure to read the notes makes this a records-only view; later-stage failures are warnings.
      mode: !llm || errors.some((error) => error.startsWith('extraction:')) ? 'records-only' : errors.length ? 'partial' : 'full',
      ...(errors.length ? { error: errors.join('; ') } : {}) }, coverage };
  onProgress?.({ stage: 'complete', coverage });
  return result;
}

export async function buildEpisodeDraft(record, profile, episodeId, { llm = null } = {}) {
  if (!(record.episodes || []).some((episode) => episode.id === episodeId)) {
    throw new Error(`Unknown episode: ${episodeId}`);
  }
  return writeNarrative(record, profile.facts, profile.findings, profile.links, llm, { episodeId });
}
