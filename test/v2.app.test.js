import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../server/app.js';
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

function health(app, path = '/api/health') {
  let result;
  app._router.stack.find((layer) => layer.route?.path === path).route.stack[0]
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
    assert.deepEqual(result.geminiFallbackModels, ['gemini-3.5-flash', 'gemini-3.1-flash-lite']);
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
      const apiRoutes = routes.filter((route) => route.path.startsWith(`${prefix}/api/`));
      assert.deepEqual(apiRoutes.map((route) => [Object.keys(route.methods), route.path]), [
        [['get'], `${prefix}/api/health`],
        [['get'], `${prefix}/api/usage`],
        [['get'], `${prefix}/api/patients/:dfn/record`],
        [['post'], `${prefix}/api/patients/:dfn/profile`],
        [['post'], `${prefix}/api/patients/:dfn/episodes/:episodeId/draft`],
        [['get'], `${prefix}/api/summary-jobs/:id`],
      ]);
      assert.deepEqual(routes.filter((route) => !apiRoutes.includes(route)).map((route) => route.path),
        prefix ? [prefix, `${prefix}/*`] : ['*']);
      const staticLayer = app._router.stack.find((layer) => layer.name === 'serveStatic');
      assert.ok(staticLayer.regexp.test(`${prefix}/assets/app.js`));
    });
  }
});
