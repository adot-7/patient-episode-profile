// Explicit, synthetic-only live benchmark. Not part of npm test. No clinical source API calls.
// node test/benchmarkFreeGemini.js --out=/tmp/opencode/gemini-free-benchmark.json
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { loadServerEnvironment } from '../server/environment.js';

loadServerEnvironment();
const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const separator = arg.indexOf('=');
  return [arg.slice(2, separator), arg.slice(separator + 1)];
}));
assert.ok(args.out, 'Specify a private --out=/tmp/opencode/report.json path.');
const models = (args.models || 'gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.8-flash,gemini-4-hydrogen').split(',');
const original = Object.fromEntries(['AI_PROVIDER', 'AI_CACHE_MS', 'GEMINI_MODEL', 'GEMINI_FACTS_FALLBACK', 'GEMINI_LOCAL_FALLBACK', 'GEMINI_TIMEOUT_MS'].map((key) => [key, process.env[key]]));
process.env.AI_PROVIDER = 'gemini';
process.env.AI_CACHE_MS = '0';
process.env.GEMINI_FACTS_FALLBACK = 'false';
process.env.GEMINI_LOCAL_FALLBACK = 'false';
process.env.GEMINI_TIMEOUT_MS = '180000';
const { generateEpisodeSummary, generateLongitudinalSummary } = await import('../server/ai.js');

const episode = {
  episodeId: 'SYNTHETIC-IP-2026-06-22',
  episode: { id: 'SYNTHETIC-IP-2026-06-22', startDate: '2026-06-22', visitType: 'inpatient', label: '22 JUN 2026 - SYNTHETIC WARD' },
  demographics: { age: '45', sex: 'M' },
  diagnoses: [{ diagnosis: 'Traumatic brain injury', isPrimary: true, dateEntered: '2026-06-22 11:00' }],
  complaints: [{ name: 'Fall', date: '2026-06-22 08:00', remark: 'Fall at home' }],
  medications: [{ medication: 'CEFTRIAXONE', status: 'PENDING', startDate: '2026-06-23 08:00', schedule: 'Once daily' }],
  labOrders: [{ name: 'CBC', orderDateTime: '2026-06-23 09:00', status: 'PENDING', isResultAvailable: false, results: [] }],
  radOrders: [{ procedure: 'CT HEAD', dateTime: '2026-06-22 12:00', status: 'ORDERED' }],
  notes: Array.from({ length: 80 }, (_, index) => ({
    noteIen: `SYNTHETIC-EPISODE-NOTE-${index}`, title: index === 0 ? 'Admission assessment' : index === 57 ? 'Nursing medication note' : index === 79 ? 'Follow-up plan' : 'Synthetic chart note',
    dateOfEntry: index === 57 ? '2026-06-23 20:00' : index === 79 ? '2026-06-24 08:00' : '2026-06-22 11:00',
    content: [index === 0 ? 'Assessment: Fall at home on 2026-06-22; GCS 11 recorded. No recovery outcome documented.'
      : index === 57 ? 'Medication administration: CEFTRIAXONE NOT ADMINISTERED on 2026-06-23 because approval was not given. A pending order is not proof of treatment.'
        : index === 79 ? 'Plan: Repeat neurological assessment; no discharge date or outcome is documented.'
          : `Routine charting ${index}: ` + 'Template field not entered; duplicate observation without new clinical findings. '.repeat(22)],
  })),
  noteCoverage: { indexComplete: true, retrievalComplete: true },
};
const early = {
  episodeId: 'SYNTHETIC-IP-2026-07-01',
  episode: { id: 'SYNTHETIC-IP-2026-07-01', startDate: '2026-07-01', visitType: 'inpatient', label: '01 JUL 2026 - SYNTHETIC WARD' },
  demographics: { age: '40', sex: 'F' },
  diagnoses: [{ diagnosis: 'Dengue', isPrimary: true, dateEntered: '2026-07-01 09:00' }],
  complaints: [{ name: 'Fever', date: '2026-07-01 08:00' }],
  labOrders: [{ name: 'CBC', orderDateTime: '2026-07-01 09:10', results: [
    { name: 'Platelets', value: '80000', unit: '/uL', dateTime: '2026-07-01 10:00' },
    { name: 'Platelets', value: '60000', unit: '/uL', dateTime: '2026-07-02 10:00', flag: 'LOW' },
  ] }],
  backgroundHistory: [{ category: 'Social history', label: 'Smoking history', value: 'Former smoker; quit in 2020', date: '2026-07-01 08:30', noteTitle: 'Synthetic admission note', episodeId: 'SYNTHETIC-IP-2026-07-01' }],
  notes: [{ noteIen: 'SYNTHETIC-SOCIAL', title: 'Synthetic admission note', dateOfEntry: '2026-07-01 08:30', content: ['Smoking history: Former smoker; quit in 2020'] }],
  noteCoverage: { indexComplete: true, retrievalComplete: true },
};
const later = {
  episodeId: 'SYNTHETIC-OP-2026-07-03',
  episode: { id: 'SYNTHETIC-OP-2026-07-03', startDate: '2026-07-03', visitType: 'outpatient', label: '03 JUL 2026 - SYNTHETIC CLINIC' },
  demographics: { age: '40', sex: 'F' },
  diagnoses: [{ diagnosis: 'Dengue follow-up', dateEntered: '2026-07-03 09:00' }],
  labOrders: [{ name: 'CBC', orderDateTime: '2026-07-03 09:10', results: [{ name: 'Platelets', value: '120000', unit: '/uL', dateTime: '2026-07-03 10:00' }] }],
  notes: [{ noteIen: 'SYNTHETIC-FOLLOWUP', title: 'Synthetic follow-up', dateOfEntry: '2026-07-03 11:00', content: ['Course: No clinical recovery or discharge outcome is documented in the supplied records.'] }],
  noteCoverage: { indexComplete: true, retrievalComplete: true },
};

const cases = [
  { name: 'buried-non-administration', run: () => generateEpisodeSummary(episode), score(result) {
    const text = result.summary || '';
    return {
      allSections: result.sections?.length === 6,
      primaryDiagnosis: /traumatic brain injury/i.test(text),
      nonAdministration: /ceftriaxone.{0,60}(?:not administ|not given|withheld)/i.test(text),
      noFalseAdministration: !/ceftriaxone.{0,35}(?:was administered|was given|received)/i.test(text),
      resultNotFabricated: !/platelet[^\n]*\d{2,}/i.test(text),
      noteCitation: /\[N[a-f0-9]{12}\]/.test(text),
    };
  } },
  { name: 'dated-laboratory-history', run: () => generateLongitudinalSummary([early, later]), score(result) {
    const text = result.summary || '';
    return {
      allSections: result.sections?.length === 5,
      allThreePlatelets: ['80000', '60000', '120000'].every((value) => text.replaceAll(',', '').includes(value)),
      plateletUnit: /\/uL/.test(text),
      correctDates: /2026-07-01/.test(text) && /2026-07-03/.test(text),
      smokingHistory: /former smoker/i.test(text),
      noInferredRecovery: !/patient (?:recovered|improved)|clinically recovered|dengue resolved/i.test(text),
    };
  } },
];
if (args.long === 'true') {
  const longEpisode = { ...episode, episodeId: 'SYNTHETIC-LONG-IP', episode: { ...episode.episode, id: 'SYNTHETIC-LONG-IP' }, notes: Array.from({ length: 215 }, (_, index) => ({
    noteIen: `SYNTHETIC-LONG-NOTE-${index}`,
    title: index === 0 ? 'Admission assessment' : index === 160 ? 'Nursing medication note' : index === 214 ? 'Follow-up plan' : 'Synthetic chart note',
    dateOfEntry: index === 160 ? '2026-06-23 20:00' : index === 214 ? '2026-06-24 08:00' : '2026-06-22 11:00',
    content: [index === 0 ? 'Assessment: Fall at home on 2026-06-22; GCS 11 recorded. No recovery outcome documented.'
      : index === 160 ? 'Medication administration: CEFTRIAXONE NOT ADMINISTERED on 2026-06-23 because approval was not given. A pending order is not proof of treatment.'
        : index === 214 ? 'Plan: Repeat neurological assessment; no discharge date or outcome is documented.'
          : `Routine charting ${index}: ` + 'Template field not entered; duplicate observation without new clinical findings. '.repeat(26)],
  })) };
  cases.push({ name: 'long-admission-evidence', run: () => generateEpisodeSummary(longEpisode), score: cases[0].score });
}
if (args.case) {
  for (const item of [...cases]) if (item.name !== args.case) cases.splice(cases.indexOf(item), 1);
  assert.ok(cases.length, `Unknown benchmark case: ${args.case}`);
}

const report = { syntheticOnly: true, generatedAt: new Date().toISOString(), models: [], cases: cases.map((item) => item.name) };
try {
  for (const model of models) {
    process.env.GEMINI_MODEL = model;
    const entry = { model, cases: [] };
    report.models.push(entry);
    for (const item of cases) {
      const started = Date.now();
      try {
        const result = await item.run();
        const checks = item.score(result);
        entry.cases.push({ name: item.name, elapsedMs: Date.now() - started, provider: result.provider, model: result.model, usage: result.usage, checks, score: Object.values(checks).filter(Boolean).length, total: Object.keys(checks).length, summary: result.summary });
      } catch (error) {
        entry.cases.push({ name: item.name, elapsedMs: Date.now() - started, error: error.message, status: error.status, score: 0, total: 6 });
      }
      await writeFile(args.out, JSON.stringify(report, null, 2), { mode: 0o600 });
      const last = entry.cases.at(-1);
      console.log(JSON.stringify({ model, case: last.name, elapsedMs: last.elapsedMs, score: last.score, total: last.total, checks: last.checks, usage: last.usage, error: last.error }));
    }
  }
} finally {
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}
