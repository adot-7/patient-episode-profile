import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSansysConnection, fetchEpisodePatient, fetchPatientShell } from './sansys.js';
import { fetchPatientRecord } from './patientRecord.js';
import { createLlmFromEnv } from './llm.js';
import { buildEpisodeDraft, buildProfile } from './profile.js';
import { configuredGeminiModels, generateEpisodeSummary, generateLongitudinalSummary } from './ai.js';
import { episodeBrief } from '../shared/episodeBrief.js';
import { buildNoteCorpus, searchNoteCorpus } from './notePipeline.js';
import { createSummaryJobs } from './summaryJobs.js';
import { demoEpisodePatient, demoPatientShell, isDemoPatientDfn } from './demoPatient.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function patientShell(dfn, episodeId = '') {
  return isDemoPatientDfn(dfn) ? demoPatientShell(episodeId) : fetchPatientShell(dfn, episodeId);
}

function episodePatient(dfn, episodeId, options = {}) {
  return isDemoPatientDfn(dfn) ? demoEpisodePatient(episodeId, options) : fetchEpisodePatient(dfn, episodeId, options);
}

function appMountPath() {
  const configured = String(process.env.APP_BASE_PATH || '/').trim();
  const segments = configured.split('/').filter(Boolean);
  return segments.length ? `/${segments.join('/')}` : '';
}

export function createApp() {
  const app = express();
  const jobs = createSummaryJobs();
  app.use(express.json({ limit: '100kb' }));
  const mountPath = appMountPath();
  const apiPath = `${mountPath}/api` || '/api';

  app.get(`${apiPath}/health`, (_req, res) => {
    const [aiModel, ...geminiFallbackModels] = configuredGeminiModels();
    res.json({ ok: true, service: 'patient-episode-profile', aiProvider: process.env.AI_PROVIDER || 'auto', aiModel, geminiFallbackModels, notePipeline: 'all-notes-hierarchical-v2', noteSynthesisChars: Number(process.env.NOTE_SYNTHESIS_CHARS || 600000), noteBatchChars: Number(process.env.NOTE_BATCH_CHARS || 500000), noteDetailConcurrency: Math.max(1, Math.min(16, Number(process.env.NOTE_DETAIL_CONCURRENCY || 8))), geminiTpm: Number(process.env.GEMINI_TPM || 250000), revision: process.env.RENDER_GIT_COMMIT || process.env.APP_REVISION || null });
  });
  app.get(`${apiPath}/health/sansys`, async (_req, res, next) => {
    try {
      res.json(await checkSansysConnection());
    } catch (error) {
      next(error);
    }
  });
  app.get(`${apiPath}/patients/:dfn/shell`, async (req, res, next) => {
    try {
      res.json(await patientShell(req.params.dfn, req.query.episodeId));
    } catch (error) {
      next(error);
    }
  });
  app.get(`${apiPath}/patients/:dfn/record`, async (req, res, next) => {
    try {
      res.json(await fetchPatientRecord(req.params.dfn, { fresh: req.query.fresh === 'true' }));
    } catch (error) {
      next(error);
    }
  });
  // v2: one patient-level profile job (record → verified note facts → findings → links → narrative).
  let llm;
  const getLlm = () => (llm === undefined ? (llm = createLlmFromEnv()) : llm);
  const profiles = new Map(); // dfn → last completed ProfileResult (in memory only)
  const runProfile = async (dfn, fresh, onProgress) => {
    onProgress({ stage: 'fetching-record' });
    const record = await fetchPatientRecord(dfn, { fresh, onProgress });
    const profile = await buildProfile(record, { llm: getLlm(), onProgress });
    profiles.set(dfn, profile);
    while (profiles.size > 20) profiles.delete(profiles.keys().next().value);
    return profile;
  };
  app.post(`${apiPath}/patients/:dfn/profile`, async (req, res, next) => {
    try {
      const fresh = req.body?.fresh === true;
      if (req.body?.async === true) return res.status(202).json(jobs.start(JSON.stringify(['profile', req.params.dfn, fresh]), (progress) => runProfile(req.params.dfn, fresh, progress)));
      return res.json(await runProfile(req.params.dfn, fresh, () => {}));
    } catch (error) { return next(error); }
  });
  app.post(`${apiPath}/patients/:dfn/episodes/:episodeId/draft`, async (req, res, next) => {
    try {
      const { dfn, episodeId } = req.params;
      const task = async (onProgress) => {
        const profile = profiles.get(dfn) || await runProfile(dfn, false, onProgress);
        onProgress({ stage: 'narrative' });
        return buildEpisodeDraft(profile.record, profile, episodeId, { llm: getLlm() });
      };
      if (req.body?.async === true) return res.status(202).json(jobs.start(JSON.stringify(['draft', dfn, episodeId, Date.now()]), task));
      return res.json(await task(() => {}));
    } catch (error) { return next(error); }
  });
  app.get(`${apiPath}/patients/:dfn`, async (req, res, next) => {
    try {
      res.json(await episodePatient(req.params.dfn, req.query.episodeId, {
        includeNoteDetails: req.query.includeNoteDetails !== 'false',
        noteDetailLimit: req.query.noteDetailLimit === 'all' ? 'all' : req.query.noteDetailLimit === undefined ? undefined : Math.max(0, Math.min(48, Number(req.query.noteDetailLimit) || 0)),
      }));
    } catch (error) {
      next(error);
    }
  });
  const longitudinal = async (dfn, body, onProgress = () => {}) => {
      onProgress({ stage: 'discovering-visits', completed: 0, total: 1 });
      const shell = await patientShell(dfn);
      const requestedIds = Array.isArray(body?.episodeIds)
        ? new Set(body.episodeIds.map((id) => String(id)))
        : null;
      const selectedEpisodes = (shell.episodes || []).filter((episode) => !requestedIds || requestedIds.has(episode.id)).slice(0, 30);
      if (!selectedEpisodes.length) {
        throw Object.assign(new Error('No selected episodes are available for a longitudinal summary.'), { status: 400 });
      }

      const patients = [];
      const failures = [];
      let cursor = 0;
      const worker = async () => {
        while (cursor < selectedEpisodes.length) {
          onProgress({ stage: 'loading-visits', completed: patients.length + failures.length, total: selectedEpisodes.length });
          const episode = selectedEpisodes[cursor];
          cursor += 1;
          try {
            patients.push(await episodePatient(dfn, episode.id, { includeNoteDetails: true, noteDetailLimit: 'all', onProgress }));
          } catch (error) {
            if (error.name === 'AbortError') throw error;
            failures.push({ episodeId: episode.id, error: error.message || 'Episode data could not be loaded.' });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(2, selectedEpisodes.length) }, worker));
      if (!patients.length) throw Object.assign(new Error('No episode records could be loaded to build the longitudinal summary.'), { status: 502 });

      const generated = await generateLongitudinalSummary(patients, { regenerate: body?.regenerate === true, onProgress });
      if (failures.length && generated.inputCoverage?.notes) {
        generated.inputCoverage.notes.retrievalComplete = false;
        generated.inputCoverage.notes.failedEpisodeIds = failures.map((failure) => failure.episodeId);
      }
      const backgroundHistory = [...new Map(patients.flatMap((patient) => patient.backgroundHistory || []).map((item) => [JSON.stringify(item), item])).values()];
      return {
        ...generated,
        backgroundHistory,
        episodeBriefs: patients.map((patient) => ({ episodeId: patient.episodeId, ...episodeBrief(patient) })),
        timelineEvidence: patients.map((patient) => ({ episodeId: patient.episodeId, diagnoses: patient.diagnoses.slice(0, 100), problems: patient.problems.slice(0, 100), complaints: patient.complaints.slice(0, 100), medications: patient.medications.filter((item) => item.needsVerification || item.provenance?.some((source) => source.sourceType === 'clinical-note')).slice(0, 64) })),
        coverage: {
          requestedEpisodes: selectedEpisodes.length,
          summarizedEpisodes: patients.length,
          failedEpisodes: failures,
          truncated: (shell.episodes || []).length > selectedEpisodes.length,
          noteDetailLimitPerEpisode: 'all',
        },
      };
  };
  const episodeSummary = async (dfn, body, onProgress = () => {}) => {
    onProgress({ stage: 'discovering-visits', completed: 0, total: 1 });
    const patient = await episodePatient(dfn, body?.episodeId, { includeNoteDetails: true, noteDetailLimit: 'all', onProgress });
    return generateEpisodeSummary(patient, { regenerate: body?.regenerate === true, onProgress });
  };
  app.get(`${apiPath}/summary-jobs/:id`, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const job = jobs.get(req.params.id);
    return job ? res.json(job) : res.status(404).json({ error: 'Summary job expired or was lost after a server restart. Generate again.' });
  });
  app.delete(`${apiPath}/summary-jobs/:id`, (req, res) => {
    jobs.cancel(req.params.id);
    const job = jobs.get(req.params.id);
    return job ? res.json(job) : res.status(404).json({ error: 'Summary job not found.' });
  });
  app.get(`${apiPath}/patients/:dfn/note-search`, async (req, res, next) => {
    try {
      if (!String(req.query.q || '').trim()) return res.status(400).json({ error: 'Provide a note-search query in q.' });
      const patient = await episodePatient(req.params.dfn, req.query.episodeId, { includeNoteDetails: true, noteDetailLimit: 'all' });
      return res.json({ retrieval: 'BM25 lexical source retrieval', coverage: patient.noteCoverage, results: searchNoteCorpus(buildNoteCorpus([patient]), String(req.query.q), Number(req.query.limit) || 10) });
    } catch (error) { return next(error); }
  });
  app.post(`${apiPath}/patients/:dfn/longitudinal-summary`, async (req, res, next) => {
    try {
      if (req.body?.async === true) return res.status(202).json(jobs.start(JSON.stringify(['longitudinal', req.params.dfn, req.body.episodeIds, req.body.regenerate === true]), (progress) => longitudinal(req.params.dfn, req.body, progress)));
      return res.json(await longitudinal(req.params.dfn, req.body));
    } catch (error) {
      return next(error);
    }
  });
  app.post(`${apiPath}/patients/:dfn/episode-summary`, async (req, res, next) => {
    try {
      if (req.body?.async === true) return res.status(202).json(jobs.start(JSON.stringify(['episode', req.params.dfn, req.body.episodeId, req.body.regenerate === true]), (progress) => episodeSummary(req.params.dfn, req.body, progress)));
      res.json(await episodeSummary(req.params.dfn, req.body));
    } catch (error) {
      next(error);
    }
  });

  // Clinical data remains read-only; the only write-like route generates a transient AI view.
  app.use(apiPath, (_req, res) => res.status(405).set('Allow', 'GET, POST').json({ error: 'Unsupported profile API request.' }));
  app.use((error, req, res, _next) => {
    const status = Number(error.status) || 500;
    const message = error.message || 'Clinical data request failed.';
    console.error(`[profile-api] ${req.method} ${req.originalUrl} -> ${status}: ${message}`);
    res.status(status).json({ error: message });
  });

  const dist = path.join(here, '..', 'dist');
  app.use(mountPath || '/', express.static(dist));
  const sendIndex = (_req, res) => res.sendFile(path.join(dist, 'index.html'), (error) => {
    if (error) res.status(503).send('Patient profile UI is not built. Run npm run build first.');
  });
  if (mountPath) {
    app.get(mountPath, sendIndex);
    app.get(`${mountPath}/*`, sendIndex);
  } else {
    app.get('*', sendIndex);
  }
  return app;
}
