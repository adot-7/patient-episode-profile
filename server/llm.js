import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const TTL = 6 * 60 * 60 * 1000;

export class LlmError extends Error {
  constructor(message, { code = 'upstream', status = 502, model = null } = {}) {
    super(message);
    this.name = 'LlmError';
    Object.assign(this, { code, status, model, provider: 'gemini' });
  }
}

export function configuredGeminiModels() {
  return [...new Set([process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    ...(process.env.GEMINI_FALLBACK_MODELS ?? 'gemini-3.5-flash,gemini-3.1-flash-lite').split(',')]
    .map((model) => model.trim()).filter(Boolean))];
}

export function createLlm({ apiKey, models = configuredGeminiModels(), minIntervalMs = 4500,
  timeoutMs = 180000, fetchImpl = globalThis.fetch } = {}) {
  const modelList = [...new Set(models.map((model) => model.trim()).filter(Boolean))];
  const redact = (value) => {
    let message = String(value);
    for (const key of [apiKey, apiKey && encodeURIComponent(apiKey)].filter(Boolean)) {
      message = message.replaceAll(key, '[redacted]');
    }
    return message;
  };
  if (!apiKey || !modelList.length) throw new LlmError('Gemini requires an API key and at least one model.', { code: 'configuration' });
  const cache = new Map();
  const cooldowns = new Map();
  let tail = Promise.resolve();
  let lastRequestAt = 0;
  let calls = 0;
  let lastModel = null;

  async function request(model, { name, system, prompt, schema, maxTokens = 4096 }) {
    await delay(Math.max(0, lastRequestAt + minIntervalMs - Date.now()));
    lastRequestAt = Date.now();
    calls += 1;
    lastModel = model;
    try {
      const response = await fetchImpl(URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
          temperature: 0, reasoning_effort: process.env.GEMINI_REASONING_EFFORT || 'low', max_tokens: maxTokens,
          response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } } }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const raw = redact(await response.text());
        let detail = raw.slice(0, 300);
        try { detail = [JSON.parse(raw)].flat()[0]?.error?.message || detail; } catch { /* keep raw text */ }
        const plain = response.status === 503 ? `${model} is overloaded right now (HTTP 503)`
          : response.status === 429 ? `${model} free-tier rate limit reached (HTTP 429)`
            : response.status === 404 ? `${model} is not available (HTTP 404)`
              : `${model} returned HTTP ${response.status}: ${String(detail).slice(0, 200)}`;
        const error = new LlmError(plain, { status: response.status, model });
        error.detail = String(detail).slice(0, 300);
        const retryAfter = response.headers?.get?.('retry-after');
        error.retryMs = /^\d+(\.\d+)?$/.test(retryAfter || '') ? Number(retryAfter) * 1000
          : Math.max(0, Date.parse(retryAfter) - Date.now()) || 0;
        throw error;
      }
      const body = await response.json();
      if (body.choices?.[0]?.finish_reason === 'length') {
        throw new LlmError('Gemini response was truncated.', { code: 'truncated', model });
      }
      let value;
      try {
        value = JSON.parse(body.choices?.[0]?.message?.content);
      } catch {
        throw new LlmError('Gemini returned invalid JSON.', { code: 'invalid-json', model });
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new LlmError('Gemini returned an invalid JSON object.', { code: 'invalid-json', model });
      }
      return value;
    } catch (error) {
      if (error instanceof LlmError) throw error;
      throw new LlmError(`Gemini request failed: ${redact(error.message)}`, {
        code: /timeout|abort/i.test(error.name) ? 'timeout' : 'network', model,
      });
    }
  }

  async function run(args) {
    const key = createHash('sha256').update(args.cacheKey ?? JSON.stringify([args.system, args.prompt, args.schema, modelList])).digest('hex');
    const cached = cache.get(key);
    if (cached && cached.expires > Date.now()) return structuredClone(cached.value);
    cache.delete(key);
    let lastError;
    for (const [index, model] of modelList.entries()) {
      const cooldown = cooldowns.get(model);
      if (cooldown?.until > Date.now()) {
        lastError = cooldown.error;
        continue;
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const value = await request(model, args);
          for (const [entryKey, entry] of cache) if (entry.expires <= Date.now()) cache.delete(entryKey);
          cache.set(key, { value: structuredClone(value), expires: Date.now() + TTL });
          while (cache.size > 500) cache.delete(cache.keys().next().value);
          return value;
        } catch (error) {
          if (![429, 503, 404].includes(error.status)) throw error;
          lastError = error;
          if (error.status === 503 && index === modelList.length - 1 && attempt === 0) continue;
          const minimum = error.status === 404 ? 15 * 60000 : error.status === 429 ? 60000 : 30000;
          cooldowns.set(model, { until: Date.now() + Math.max(minimum, error.retryMs || 0), error });
          break;
        }
      }
    }
    throw lastError || new LlmError('No Gemini model is available.', { code: 'unavailable', status: 503 });
  }

  return {
    json(args) {
      const task = tail.then(() => run(args));
      tail = task.catch(() => {});
      return task;
    },
    stats: () => ({ calls, model: lastModel, lastModel, models: [...modelList] }),
  };
}

export function createLlmFromEnv() {
  if (!process.env.GEMINI_API_KEY) return null;
  return createLlm({ apiKey: process.env.GEMINI_API_KEY, models: configuredGeminiModels(),
    minIntervalMs: Number(process.env.GEMINI_MIN_INTERVAL_MS ?? 4500),
    timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS ?? 180000) });
}
