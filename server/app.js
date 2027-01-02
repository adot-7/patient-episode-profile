import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchPatientRecord } from './patientRecord.js';
import { configuredGeminiModels, createLlmFromEnv } from './llm.js';
import { buildEpisodeDraft, buildProfile } from './profile.js';
import { createSummaryJobs } from './summaryJobs.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function appMountPath() {
  const configured = String(process.env.APP_BASE_PATH || '/').trim();
  const segments = configured.split('/').filter(Boolean);
  return segments.length ? `/${segments.join('/')}` : '';
}

// The profile API as an Express router, so a host backend (the EHR's own Express app) can mount it:
//   app.use('/api/patient-profile', authMiddleware, createProfileRouter());
// Routes are relative (/health, /patients/:dfn/profile, ...). Jobs and caches live in this process's memory.
export function createProfileRouter({ fetchRecord = fetchPatientRecord, createLlm = createLlmFromEnv } = {}) {
  const router = express.Router();
  const jobs = createSummaryJobs({ concurrency: 2 });
  router.use(express.json({ limit: '100kb' }));

  router.get(`/health`, (_req, res) => {
    const [aiModel, ...geminiFallbackModels] = configuredGeminiModels();
    const sansysBaseUrl = new URL(process.env.SANSYS_BASE_URL || 'https://ctehr.sansysinformatics.in/api').host;
    res.json({ ok: true, service: 'patient-episode-profile',
      revision: process.env.RENDER_GIT_COMMIT || process.env.APP_REVISION || null,
      aiModel, geminiFallbackModels, sansysBaseUrl,
      geminiKeyConfigured: Boolean(process.env.GEMINI_API_KEY) });
  });
  router.get(`/usage`, (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const current = getLlm();
    res.json(current?.usage ? current.usage() : { resetsAt: null, models: [] });
  });
  router.get(`/patients/:dfn/record`, async (req, res, next) => {
    try {
      res.json(await fetchRecord(req.params.dfn, { fresh: req.query.fresh === 'true' }));
    } catch (error) {
      next(error);
    }
  });
  // v2: one patient-level profile job (record → verified note facts → findings → links → narrative).
  let llm;
  const getLlm = () => (llm === undefined ? (llm = createLlm()) : llm);
  const profiles = new Map(); // dfn → last completed ProfileResult (in memory only)
  const runProfile = async (dfn, fresh, onProgress) => {
    onProgress({ stage: 'fetching-record' });
    const record = await fetchRecord(dfn, { fresh, onProgress });
    const profile = await buildProfile(record, { llm: getLlm(), onProgress });
    profile.generatedAt = new Date().toISOString();
    // If the AI service is busy, keep showing the last complete profile (clearly marked) instead of
    // downgrading the doctor's view to records-only.
    const previous = profiles.get(dfn);
    if (profile.ai?.mode !== 'full' && previous?.ai?.mode === 'full') {
      return { ...previous, ai: { ...previous.ai, stale: { reason: profile.ai?.error || 'AI service unavailable', attemptedAt: profile.generatedAt, generatedAt: previous.generatedAt } } };
    }
    profiles.set(dfn, profile);
    while (profiles.size > 20) profiles.delete(profiles.keys().next().value);
    return profile;
  };
  router.post(`/patients/:dfn/profile`, async (req, res, next) => {
    try {
      const fresh = req.body?.fresh === true;
      // Opening a patient never starts AI work. A completed AI overview can be returned for free.
      if (req.body?.ai === false) {
        const cached = !fresh && profiles.get(req.params.dfn);
        if (cached && ['full', 'partial'].includes(cached.ai?.mode)) return res.json(cached);
        const record = await fetchRecord(req.params.dfn, { fresh });
        return res.json(await buildProfile(record, { llm: null, aiRequested: false }));
      }
      if (req.body?.async === true) return res.status(202).json(jobs.start(JSON.stringify(['profile', req.params.dfn, fresh]), (progress) => runProfile(req.params.dfn, fresh, progress)));
      return res.json(await runProfile(req.params.dfn, fresh, () => {}));
    } catch (error) { return next(error); }
  });
  router.post(`/patients/:dfn/episodes/:episodeId/draft`, async (req, res, next) => {
    try {
      const { dfn, episodeId } = req.params;
      const task = async (onProgress) => {
        const profile = profiles.get(dfn);
        onProgress({ stage: 'fetching-record' });
        const record = profile?.record || await fetchRecord(dfn, { onProgress });
        return buildEpisodeDraft(record, profile, episodeId, { llm: getLlm(), onProgress });
      };
      if (req.body?.async === true) return res.status(202).json(jobs.start(JSON.stringify(['draft', dfn, episodeId]), task));
      return res.json(await task(() => {}));
    } catch (error) { return next(error); }
  });
  router.get(`/summary-jobs/:id`, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const job = jobs.get(req.params.id);
    return job ? res.json(job) : res.status(404).json({ error: 'Summary job expired or was lost after a server restart. Generate again.' });
  });
  // Clinical data remains read-only; POST routes generate transient AI views.
  router.use((_req, res) => res.status(405).set('Allow', 'GET, POST').json({ error: 'Unsupported profile API request.' }));
  router.use((error, req, res, _next) => {
    const status = Number(error.status) || 500;
    const message = error.message || 'Clinical data request failed.';
    console.error(`[profile-api] ${req.method} ${req.originalUrl} -> ${status}: ${message}`);
    res.status(status).json({ error: message });
  });
  return router;
}

export function createApp() {
  const app = express();
  const mountPath = appMountPath();
  app.use(`${mountPath}/api`, createProfileRouter());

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
