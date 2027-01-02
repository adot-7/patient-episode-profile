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
    ...(process.env.GEMINI_FALLBACK_MODELS ?? 'gemini-3.1-flash-lite,gemini-3.6-flash').split(',')]
    .map((model) => model.trim()).filter(Boolean))];
}

// "model=rpm/tpm/rpd,model2=..." — copy the numbers from the project's AI Studio rate-limit page.
// Free-tier limits read off AI Studio on 2026-12-20 (rpm/tpm/rpd); override with GEMINI_LIMITS.
export const DEFAULT_LIMITS = 'gemini-3.5-flash-lite=15/250000/500,gemini-3.1-flash-lite=15/250000/500,gemini-3.6-flash=5/250000/20,gemini-3.5-flash=5/250000/20';
export function parseLimits(text = '') {
  const limits = new Map();
  for (const part of String(text).split(',')) {
    const match = part.trim().match(/^([^=\s]+)\s*=\s*(\d*)\/(\d*)\/(\d*)$/);
    if (match) limits.set(match[1], { rpm: Number(match[2]) || null, tpm: Number(match[3]) || null, rpd: Number(match[4]) || null });
  }
  return limits;
}

// Gemini daily quotas reset at midnight Pacific time.
function pacificDay(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(now));
}
export function nextPacificMidnight(now = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23',
    hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(now)).map((part) => [part.type, part.value]));
  const elapsed = ((Number(parts.hour) * 60 + Number(parts.minute)) * 60 + Number(parts.second)) * 1000 + (now % 1000);
  return now + 24 * 3600 * 1000 - elapsed;
}

export function createLlm({ apiKey, models = configuredGeminiModels(), minIntervalMs = 4500,
  timeoutMs = 180000, fetchImpl = globalThis.fetch, limits = new Map(), now = () => Date.now() } = {}) {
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
  const events = []; // { at, model, inputTokens } within the last minute, for RPM/TPM pacing
  const daily = new Map(); // model → { day, requests, inputTokens, outputTokens }
  const totals = { inputTokens: 0, outputTokens: 0, byName: {} };
  const dayOf = (model) => {
    const day = pacificDay(now());
    if (daily.get(model)?.day !== day) daily.set(model, { day, requests: 0, inputTokens: 0, outputTokens: 0 });
    return daily.get(model);
  };
  const lastMinute = (model) => {
    while (events.length && events[0].at <= now() - 60000) events.shift();
    const mine = events.filter((event) => event.model === model);
    return { requests: mine.length, inputTokens: mine.reduce((sum, event) => sum + event.inputTokens, 0), oldest: mine[0]?.at };
  };
  // Waits for the per-minute window if a configured RPM/TPM would be exceeded; returns false when the
  // model's daily quota is spent (the caller then moves to the next model).
  async function admit(model, estimatedTokens) {
    const limit = limits.get(model);
    if (!limit) return true;
    if (limit.rpd && dayOf(model).requests >= limit.rpd) {
      const error = new LlmError(`${model} daily request quota (${limit.rpd}) is used up until midnight Pacific time`, { status: 429, model, code: 'quota' });
      cooldowns.set(model, { until: nextPacificMidnight(now()), error });
      return false;
    }
    for (let guard = 0; guard < 3; guard += 1) {
      const window = lastMinute(model);
      const overRpm = limit.rpm && window.requests + 1 > limit.rpm;
      const overTpm = limit.tpm && window.inputTokens + estimatedTokens > limit.tpm && window.requests > 0;
      if (!overRpm && !overTpm) return true;
      await delay(Math.max(250, (window.oldest || now()) + 60000 - now() + 50));
    }
    return true;
  }
  function record(model, name, usage, estimatedTokens) {
    const input = Number(usage?.prompt_tokens) || estimatedTokens;
    const output = Number(usage?.completion_tokens) || 0;
    const day = dayOf(model);
    day.inputTokens += input; day.outputTokens += output;
    totals.inputTokens += input; totals.outputTokens += output;
    const stage = totals.byName[name] || (totals.byName[name] = { calls: 0, inputTokens: 0, outputTokens: 0 });
    stage.calls += 1; stage.inputTokens += input; stage.outputTokens += output;
    const event = [...events].reverse().find((item) => item.model === model);
    if (event && usage?.prompt_tokens) event.inputTokens = input;
  }

  async function request(model, { name, system, prompt, schema, maxTokens = 4096 }) {
    await delay(Math.max(0, lastRequestAt + minIntervalMs - Date.now()));
    lastRequestAt = Date.now();
    calls += 1;
    lastModel = model;
    const estimatedTokens = Math.ceil((String(system).length + String(prompt).length) / 4);
    events.push({ at: now(), model, inputTokens: estimatedTokens });
    dayOf(model).requests += 1;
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
      record(model, name, body.usage, estimatedTokens);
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
      if (!(await admit(model, Math.ceil((String(args.system).length + String(args.prompt).length) / 4)))) {
        lastError = cooldowns.get(model).error;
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

  const client = {
    // Measure inside the paced queue, so simultaneous Episode/overview runs have separate totals.
    scope() {
      const totals = { calls: 0, inputTokens: 0, outputTokens: 0, byName: {} };
      return { cacheIdentity: client,
        json: (args) => client.json(args, totals),
        stats: () => ({ ...client.stats(), ...structuredClone(totals) }) };
    },
    json(args, scope) {
      const task = tail.then(async () => {
        const before = client.stats();
        try { return await run(args); }
        finally {
          if (scope) {
            const after = client.stats();
            if (after.calls > before.calls) scope.model = after.model;
            for (const key of ['calls', 'inputTokens', 'outputTokens']) scope[key] += after[key] - before[key];
            for (const [name, value] of Object.entries(after.byName)) {
              const stage = scope.byName[name] || (scope.byName[name] = { calls: 0, inputTokens: 0, outputTokens: 0 });
              for (const key of ['calls', 'inputTokens', 'outputTokens']) stage[key] += value[key] - (before.byName[name]?.[key] || 0);
            }
          }
        }
      });
      tail = task.catch(() => {});
      return task;
    },
    stats: () => ({ calls, model: lastModel, lastModel, models: [...modelList],
      inputTokens: totals.inputTokens, outputTokens: totals.outputTokens, byName: structuredClone(totals.byName),
      cooldowns: [...cooldowns.entries()].filter(([, value]) => value.until > now())
        .map(([model, value]) => ({ model, until: new Date(value.until).toISOString(), reason: value.error?.message || '' })) }),
    usage: () => ({ resetsAt: new Date(nextPacificMidnight(now())).toISOString(),
      models: modelList.map((model) => {
        const day = dayOf(model); const window = lastMinute(model); const cooldown = cooldowns.get(model);
        return { model, today: { requests: day.requests, inputTokens: day.inputTokens, outputTokens: day.outputTokens },
          lastMinute: { requests: window.requests, inputTokens: window.inputTokens }, limits: limits.get(model) || null,
          cooldownUntil: cooldown?.until > now() ? new Date(cooldown.until).toISOString() : null };
      }) }),
  };
  return client;
}

export function createLlmFromEnv() {
  if (!process.env.GEMINI_API_KEY) return null;
  return createLlm({ apiKey: process.env.GEMINI_API_KEY, models: configuredGeminiModels(),
    minIntervalMs: Number(process.env.GEMINI_MIN_INTERVAL_MS ?? 4500),
    timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS ?? 60000), limits: parseLimits(process.env.GEMINI_LIMITS ?? DEFAULT_LIMITS) });
}
