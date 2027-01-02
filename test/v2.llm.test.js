import test from 'node:test';
import assert from 'node:assert/strict';
import { createLlm, createLlmFromEnv, LlmError } from '../server/llm.js';

const args = { name: 'sample', system: 'Return JSON.', prompt: 'sample prompt',
  schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }, maxTokens: 123 };
const success = (value = { ok: true }) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }] }));

test('Gemini uses strict JSON schema, temperature zero, reasoning low, and caches independently cloned results', async () => {
  const requests = [];
  const saved = process.env.GEMINI_REASONING_EFFORT;
  delete process.env.GEMINI_REASONING_EFFORT;
  try {
    const llm = createLlm({ apiKey: 'private-key', models: ['primary'], minIntervalMs: 0,
      fetchImpl: async (url, options) => { requests.push({ url, ...options }); return success(); } });
    const first = await llm.json(args);
    first.ok = false;
    assert.deepEqual(await llm.json(args), { ok: true });
    assert.equal(llm.stats().calls, 1);
    assert.equal(llm.stats().model, 'primary');
    assert.equal(requests[0].url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    const body = JSON.parse(requests[0].body);
    assert.deepEqual(body.response_format, { type: 'json_schema', json_schema: { name: 'sample', strict: true, schema: args.schema } });
    assert.equal(body.temperature, 0);
    assert.equal(body.reasoning_effort, 'low');
    assert.equal(body.max_tokens, 123);
    assert.equal(requests[0].headers.Authorization, 'Bearer private-key');
    assert.ok(requests[0].signal instanceof AbortSignal);
  } finally {
    if (saved === undefined) delete process.env.GEMINI_REASONING_EFFORT;
    else process.env.GEMINI_REASONING_EFFORT = saved;
  }
});

test('serialises concurrent calls, spaces request starts and shares cached results', async () => {
  const starts = [];
  let active = 0;
  let maximum = 0;
  const llm = createLlm({ apiKey: 'key', models: ['primary'], minIntervalMs: 25, fetchImpl: async () => {
    starts.push(Date.now());
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return success();
  } });
  await Promise.all([llm.json(args), llm.json(args), llm.json({ ...args, prompt: 'second' })]);
  assert.equal(maximum, 1);
  assert.equal(starts.length, 2);
  assert.ok(starts[1] - starts[0] >= 24);
});

for (const status of [429, 503, 404]) {
  test(`HTTP ${status} fails over and cools down the failed model`, async () => {
    const models = [];
    const llm = createLlm({ apiKey: 'key', models: ['primary', 'fallback'], minIntervalMs: 0,
      fetchImpl: async (_, options) => {
        const model = JSON.parse(options.body).model;
        models.push(model);
        return model === 'primary' ? new Response('unavailable', { status }) : success();
      } });
    await llm.json(args);
    await llm.json({ ...args, prompt: 'another prompt' });
    assert.deepEqual(models, ['primary', 'fallback', 'fallback']);
    assert.equal(llm.stats().calls, 3);
    assert.equal(llm.stats().lastModel, 'fallback');
  });
}

test('retries a 503 exactly once on the last model and does not retry 429', async () => {
  let calls = 0;
  const llm = createLlm({ apiKey: 'key', models: ['primary'], minIntervalMs: 0,
    fetchImpl: async () => ++calls === 1 ? new Response('busy', { status: 503 }) : success() });
  assert.deepEqual(await llm.json(args), { ok: true });
  assert.equal(calls, 2);
  const down = createLlm({ apiKey: 'key', models: ['primary'], minIntervalMs: 0,
    fetchImpl: async () => new Response('busy', { status: 503 }) });
  await assert.rejects(down.json(args), LlmError);
  await assert.rejects(down.json({ ...args, prompt: 'second' }), LlmError);
  assert.equal(down.stats().calls, 2);
  const quota = createLlm({ apiKey: 'key', models: ['primary'], minIntervalMs: 0,
    fetchImpl: async () => new Response('quota', { status: 429 }) });
  await assert.rejects(quota.json(args), LlmError);
  assert.equal(quota.stats().calls, 1);
});

test('typed errors redact keys, reject malformed JSON and recover the queue after failure', async () => {
  const key = 'secret-key';
  let calls = 0;
  const llm = createLlm({ apiKey: key, models: ['primary'], minIntervalMs: 0,
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return new Response(`Invalid key ${key}`, { status: 401 });
      if (calls === 2) throw new Error(`network included ${key}`);
      if (calls === 3) return new Response(JSON.stringify({ choices: [{ message: { content: 'not JSON' } }] }));
      return success();
    } });
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(llm.json(args), (error) => {
      assert.ok(error instanceof LlmError);
      assert.equal(error.message.includes(key), false);
      if (i === 2) assert.equal(error.code, 'invalid-json');
      return true;
    });
  }
  assert.deepEqual(await llm.json(args), { ok: true });
});

test('rejects truncated or non-object JSON without caching failures', async () => {
  for (const body of [
    { choices: [{ finish_reason: 'length', message: { content: '{}' } }] },
    { choices: [{ message: { content: 'null' } }] },
    { choices: [{ message: { content: '[]' } }] },
  ]) {
    const llm = createLlm({ apiKey: 'key', models: ['primary'], minIntervalMs: 0,
      fetchImpl: async () => new Response(JSON.stringify(body)) });
    await assert.rejects(llm.json(args), LlmError);
  }
});

test('request timeout aborts fetch and raises a typed timeout error', async () => {
  const llm = createLlm({ apiKey: 'key', models: ['primary'], minIntervalMs: 0, timeoutMs: 5,
    fetchImpl: async (_, { signal }) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(success()), 200);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    }) });
  await assert.rejects(llm.json(args), (error) => error instanceof LlmError && error.code === 'timeout');
  assert.equal(llm.stats().calls, 1);
});

test('cache respects explicit keys, six-hour TTL and maximum 500 entries', async () => {
  let calls = 0;
  const llm = createLlm({ apiKey: 'key', models: ['primary'], minIntervalMs: 0,
    fetchImpl: async () => { calls += 1; return success(); } });
  await llm.json({ ...args, cacheKey: 'shared' });
  await llm.json({ ...args, prompt: 'different', cacheKey: 'shared' });
  assert.equal(calls, 1);
  const now = Date.now;
  const fixed = now();
  Date.now = () => fixed + 6 * 60 * 60 * 1000 + 1;
  try { await llm.json({ ...args, cacheKey: 'shared' }); } finally { Date.now = now; }
  assert.equal(calls, 2);
  // A new client avoids mixing real time with the TTL test's simulated time.
  const bounded = createLlm({ apiKey: 'key', models: ['primary'], minIntervalMs: 0,
    fetchImpl: async () => success() });
  for (let i = 0; i <= 500; i += 1) await bounded.json({ ...args, cacheKey: String(i) });
  await bounded.json({ ...args, cacheKey: '500' });
  assert.equal(bounded.stats().calls, 501);
  await bounded.json({ ...args, cacheKey: '0' });
  assert.equal(bounded.stats().calls, 502);
});

test('environment factory is null without a key and reads configured models and reasoning', async () => {
  const keys = ['GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_FALLBACK_MODELS', 'GEMINI_MIN_INTERVAL_MS', 'GEMINI_REASONING_EFFORT'];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    delete process.env.GEMINI_API_KEY;
    assert.equal(createLlmFromEnv(), null);
    Object.assign(process.env, { GEMINI_API_KEY: 'key', GEMINI_MODEL: 'primary', GEMINI_FALLBACK_MODELS: 'fallback, primary', GEMINI_MIN_INTERVAL_MS: '0', GEMINI_REASONING_EFFORT: 'minimal' });
    assert.deepEqual(createLlmFromEnv().stats().models, ['primary', 'fallback']);
    let body;
    const llm = createLlm({ apiKey: 'key', minIntervalMs: 0, fetchImpl: async (_, options) => { body = JSON.parse(options.body); return success(); } });
    await llm.json(args);
    assert.equal(body.reasoning_effort, 'minimal');
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});

test('usage metering: daily quota skips to the fallback model and per-profile counts are reported', async () => {
  const { createLlm, parseLimits } = await import('../server/llm.js');
  const limits = parseLimits('primary=//1, fallback=60/1000000/');
  assert.deepEqual(limits.get('primary'), { rpm: null, tpm: null, rpd: 1 });
  const seen = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body); seen.push(body.model);
    return { ok: true, headers: new Map(), json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 100, completion_tokens: 7 } }) };
  };
  const llm = createLlm({ apiKey: 'k', models: ['primary', 'fallback'], minIntervalMs: 0, fetchImpl, limits });
  const schema = { type: 'object', properties: { ok: { type: 'boolean' } } };
  await llm.json({ name: 'one', system: 's', prompt: 'a', schema });
  await llm.json({ name: 'two', system: 's', prompt: 'b', schema });
  assert.deepEqual(seen, ['primary', 'fallback']);
  const stats = llm.stats();
  assert.equal(stats.inputTokens, 200);
  assert.equal(stats.outputTokens, 14);
  assert.deepEqual(stats.byName.one, { calls: 1, inputTokens: 100, outputTokens: 7 });
  assert.equal(stats.cooldowns[0].model, 'primary');
  const usage = llm.usage();
  assert.equal(usage.models[0].today.requests, 1);
  assert.ok(usage.models[0].cooldownUntil);
  assert.ok(Date.parse(usage.resetsAt) > Date.now());
});

test('concurrent generation scopes meter their own calls and tokens while sharing the paced cache', async () => {
  const llm = createLlm({ apiKey: 'fake', models: ['primary'], minIntervalMs: 0,
    fetchImpl: async () => new Response(JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2 },
      choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }] })) });
  const episode = llm.scope();
  const overview = llm.scope();
  await Promise.all([episode.json(args), overview.json({ ...args, prompt: 'overview' }), episode.json(args)]);
  assert.equal(episode.stats().calls, 1);
  assert.equal(overview.stats().calls, 1);
  assert.equal(episode.stats().inputTokens, 10);
  assert.equal(overview.stats().outputTokens, 2);
  assert.equal(episode.stats().byName.sample.calls, 1);
  assert.equal(llm.stats().calls, 2);
  assert.equal(episode.cacheIdentity, overview.cacheIdentity);
});
