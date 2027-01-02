import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { IncomingMessage, ServerResponse } from 'node:http';
import { PassThrough } from 'node:stream';
import { fixture, fakeLlm } from './v2.helpers.mjs';
import { createApp, createProfileRouter } from '../server/app.js';
import { createLlmFromEnv } from '../server/llm.js';

function withEnvironment(values, run) {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

// Finds the /health route in the app or in a router mounted inside it, and calls it directly.
function findRoute(stack, path) {
  for (const layer of stack) {
    if (layer.route?.path === path) return layer.route;
    const nested = layer.handle?.stack && findRoute(layer.handle.stack, path);
    if (nested) return nested;
  }
  return null;
}

function health(app, path = '/health') {
  let result;
  findRoute(app._router?.stack || app.stack, path).stack[0]
    .handle({}, { json: (value) => { result = value; } });
  return result;
}

test('health reports configuration without contacting an upstream or exposing URL credentials', () => {
  withEnvironment({ APP_BASE_PATH: '/', GEMINI_API_KEY: 'fixture-secret',
    GEMINI_MODEL: ' primary ', GEMINI_FALLBACK_MODELS: 'fallback, primary, , fallback',
    SANSYS_BASE_URL: 'https://user:password@chart.example:5050/private?token=secret',
    RENDER_GIT_COMMIT: 'render-revision', APP_REVISION: 'local-revision' }, () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => { throw new Error('Health must not call an upstream.'); };
    try {
      const result = health(createApp());
      assert.deepEqual(result, { ok: true, service: 'patient-episode-profile',
        revision: 'render-revision', aiModel: 'primary', geminiFallbackModels: ['fallback'],
        sansysBaseUrl: 'chart.example:5050', geminiKeyConfigured: true });
      const llm = createLlmFromEnv();
      assert.deepEqual([result.aiModel, ...result.geminiFallbackModels], llm.stats().models);
    } finally { globalThis.fetch = originalFetch; }
  });
});

test('health supports an absent Gemini key and release metadata', () => {
  withEnvironment({ APP_BASE_PATH: '/', GEMINI_API_KEY: undefined,
    GEMINI_MODEL: undefined, GEMINI_FALLBACK_MODELS: undefined,
    SANSYS_BASE_URL: undefined, RENDER_GIT_COMMIT: undefined, APP_REVISION: undefined }, () => {
    const app = createApp();
    const result = health(app);
    assert.equal(result.geminiKeyConfigured, false);
    assert.equal(result.aiModel, 'gemini-3.5-flash-lite');
    assert.deepEqual(result.geminiFallbackModels, ['gemini-3.1-flash-lite', 'gemini-3.6-flash']);
    assert.equal(result.revision, null);
    process.env.APP_REVISION = 'local-revision';
    assert.equal(health(app).revision, 'local-revision');
  });
});

test('only the v2 API routes and SPA routes are registered at root or a normalized base path', () => {
  for (const [configured, prefix] of [['/', ''], [' /clinical//profile/ ', '/clinical/profile']]) {
    withEnvironment({ APP_BASE_PATH: configured }, () => {
      const app = createApp();
      const routes = app._router.stack.filter((layer) => layer.route).map((layer) => layer.route);
      // The API is one mounted router; its routes are relative to the mount point.
      const apiLayers = app._router.stack.filter((layer) => layer.handle?.stack?.some((inner) => inner.route));
      assert.equal(apiLayers.length, 1);
      assert.ok(apiLayers[0].regexp.test(`${prefix}/api/health`));
      assert.ok(!apiLayers[0].regexp.test(`${prefix}/apix/health`));
      const apiRoutes = apiLayers[0].handle.stack.filter((layer) => layer.route).map((layer) => layer.route);
      assert.deepEqual(apiRoutes.map((route) => [Object.keys(route.methods), route.path]), [
        [['get'], '/health'],
        [['get'], '/usage'],
        [['get'], '/patients/:dfn/record'],
        [['post'], '/patients/:dfn/profile'],
        [['post'], '/patients/:dfn/episodes/:episodeId/draft'],
        [['get'], '/summary-jobs/:id'],
      ]);
      assert.deepEqual(routes.map((route) => route.path),
        prefix ? [prefix, `${prefix}/*`] : ['*']);
      const staticLayer = app._router.stack.find((layer) => layer.name === 'serveStatic');
      assert.ok(staticLayer.regexp.test(`${prefix}/assets/app.js`));
    });
  }
});

// Exercise Express routing without opening a socket or contacting a service.
function request(app, url, { body, method = body ? 'POST' : 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const req = new IncomingMessage(new PassThrough());
    req.method = method; req.url = url;
    const text = body ? JSON.stringify(body) : '';
    if (body) req.headers = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) };
    const res = new ServerResponse(req);
    res.end = (value) => { resolve({ status: res.statusCode, data: value ? JSON.parse(String(value)) : null }); return res; };
    app.handle(req, res, reject);
    req.push(text || null);
    if (text) req.push(null);
  });
}

test('the profile API mounts inside a host Express app under its own prefix', async () => {
  const host = express();
  host.use('/api/patient-profile', createProfileRouter());
  host.get('/api/other', (_req, res) => res.json({ host: true }));
  assert.equal((await request(host, '/api/patient-profile/health')).data.service, 'patient-episode-profile');
  assert.deepEqual((await request(host, '/api/other')).data, { host: true });
  assert.equal((await request(host, '/api/patient-profile/nope', { method: 'DELETE' })).status, 405);
});

function fixtureHost(llm = fakeLlm()) {
  const host = express();
  let creations = 0;
  host.use('/api', createProfileRouter({ fetchRecord: async () => structuredClone(fixture),
    createLlm: () => { creations++; return llm; } }));
  return { host, llm, creations: () => creations };
}

test('records-only open and refresh make zero AI calls, keep deterministic sections, and reuse an existing AI overview', async () => {
  const { host, llm, creations } = fixtureHost();
  for (const body of [{ ai: false }, { ai: false, fresh: true }, { ai: false, async: true }]) {
    const result = await request(host, `/api/patients/${fixture.dfn}/profile`, { body });
    assert.equal(result.status, 200);
    assert.equal(result.data.ai.requested, false);
    assert.equal(result.data.ai.error, undefined);
    assert.equal(result.data.narrative, null);
    assert.equal(result.data.sections.medications.length, fixture.medications.length);
    assert.ok(result.data.findings.length);
    assert.equal(result.data.ai.calls, 0);
  }
  assert.equal(llm.requests.length, 0);
  assert.equal(creations(), 0);
  const overview = await request(host, `/api/patients/${fixture.dfn}/profile`, { body: {} });
  const calls = llm.requests.length;
  const cached = await request(host, `/api/patients/${fixture.dfn}/profile`, { body: { ai: false } });
  assert.deepEqual(cached.data, overview.data);
  assert.equal(llm.requests.length, calls);
  const draft = await request(host, `/api/patients/${fixture.dfn}/episodes/1-19556254/draft`, { body: {} });
  assert.ok(draft.data.narrative.headline);
  assert.deepEqual(llm.requests.slice(calls).map((call) => call.name), ['narrative']);
});

test('episode and overview async jobs can run independently at the same time', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let extractions = 0;
  const llm = fakeLlm({ note_facts: async () => { extractions++; await gate; return { facts: [] }; } });
  const { host } = fixtureHost(llm);
  const overview = await request(host, `/api/patients/${fixture.dfn}/profile`, { body: { async: true } });
  const episode = await request(host, `/api/patients/${fixture.dfn}/episodes/1-19556254/draft`, { body: { async: true } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(extractions, 2);
  const progress = await request(host, `/api/summary-jobs/${episode.data.jobId}`);
  assert.equal(progress.data.status, 'running');
  release();
  await new Promise((resolve) => setImmediate(resolve));
  for (const job of [episode, overview]) {
    assert.equal((await request(host, `/api/summary-jobs/${job.data.jobId}`)).data.status, 'completed');
  }
});
