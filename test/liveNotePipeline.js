// Explicit live-provider check using synthetic notes only. Not part of npm test.
import assert from 'node:assert/strict';
import { loadServerEnvironment } from '../server/environment.js';

loadServerEnvironment();
process.env.AI_PROVIDER = 'gemini';
process.env.GEMINI_LOCAL_FALLBACK = 'false';
process.env.GEMINI_FACTS_FALLBACK = 'false';
process.env.AI_CACHE_MS = '0';
process.env.NOTE_SYNTHESIS_CHARS = '10000';
const { generateEpisodeSummary } = await import('../server/ai.js');

const source = {
  episodeId: 'SYNTHETIC-ALL-NOTES', episode: { id: 'SYNTHETIC-ALL-NOTES', startDate: '2026-06-22', visitType: 'inpatient' },
  demographics: { age: '50', sex: 'M' },
  diagnoses: [{ diagnosis: 'Recorded pneumonia', dateEntered: '2026-06-22', isPrimary: true }],
  notes: Array.from({ length: 40 }, (_, index) => ({
    noteIen: `SYNTHETIC-${index}`, title: index === 21 ? 'Medication nursing note' : 'Synthetic source note', dateOfEntry: '2026-06-22',
    content: [index === 21 ? 'Course: CEFTRIAXONE NOT ADMINISTERED because approval was not given on 2026-06-22. No administration is confirmed.' : 'Template field: Not entered. '.repeat(50)],
  })),
  noteCoverage: { returnedHeaders: 40, sourceReportedTotal: 40, indexComplete: true, retrievalComplete: true, loadedDetails: 40, failedDetails: 0 },
};
const nativeFetch = globalThis.fetch;
const requests = [];
globalThis.fetch = async (url, options) => {
  assert.ok(String(url).startsWith('https://generativelanguage.googleapis.com/'), 'The live synthetic check must call only the selected provider');
  const body = JSON.parse(options.body);
  requests.push({ stage: body.response_format.json_schema.name, inputChars: body.messages[1].content.length });
  return nativeFetch(url, options);
};
const started = Date.now();
try {
  const result = await generateEpisodeSummary(source);
  assert.equal(result.provider, 'gemini');
  assert.equal(result.inputCoverage.notes.mode, 'hierarchical-extraction');
  assert.equal(result.inputCoverage.notes.passagesSubmitted, result.inputCoverage.notes.totalPassages);
  assert.equal(result.inputCoverage.notes.extractionComplete, true);
  assert.ok(result.noteEvidence.some((note) => note.noteIen === 'SYNTHETIC-21'));
  assert.match(result.summary, /CEFTRIAXONE/i);
  assert.match(result.summary, /not administered|not given|non-administration|withheld/i);
  assert.match(result.summary, /\[N[a-f0-9]{12}\]/);
  console.log(JSON.stringify({ syntheticOnly: true, elapsedMs: Date.now() - started, requests, noteCoverage: result.inputCoverage.notes, summary: result.summary }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ syntheticOnly: true, status: 'blocked-or-failed', elapsedMs: Date.now() - started, error: error.message, requests, noteCoverage: error.noteCoverage }, null, 2));
  process.exitCode = 1;
} finally {
  globalThis.fetch = nativeFetch;
}
