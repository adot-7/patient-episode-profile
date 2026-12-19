import { extractNoteFacts } from './noteFacts.js';
import { createIngredientLookup, reconcile } from './reconcile.js';
import { findConnections } from './connections.js';
import { fallbackNarrative, writeNarrative } from './narrative.js';

const ingredientLookups = new WeakMap();

export async function buildProfile(record, { llm = null, onProgress } = {}) {
  const errors = [];
  const initialCalls = llm?.stats?.().calls || 0;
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
  const result = { record, ...reconciled, links: connections.links, narrative,
    ai: { provider: llm ? 'gemini' : null, model: stats.model || stats.lastModel || null,
      calls: (stats.calls || 0) - initialCalls,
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
