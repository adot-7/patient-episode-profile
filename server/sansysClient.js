const CACHE_MS = 60_000;
const cache = new Map();
const inflight = new Map();

export function clearSansysClientCaches() {
  cache.clear();
}

async function fetchJson(method, url, body) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        method,
        headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(Number(process.env.SANSYS_TIMEOUT_MS || 30_000)),
      });
      if (!response.ok) {
        const error = new Error(`Sansys ${method} ${new URL(url).pathname} returned HTTP ${response.status}.`);
        error.upstreamStatus = response.status;
        error.retryable = response.status >= 500;
        throw error;
      }
      // Parsing errors and application failures are not network errors.
      let result;
      try { result = await response.json(); }
      catch (error) {
        if (error instanceof SyntaxError) throw Object.assign(new Error('Sansys returned invalid JSON.'), { retryable: false });
        throw error; // A socket failure or timeout while reading the body is retryable.
      }
      if (result?.success === false) throw Object.assign(new Error('Sansys response reported failure.'), { retryable: false });
      return result;
    } catch (error) {
      if (attempt === 2 || error.retryable === false) {
        throw Object.assign(error, { status: 502 });
      }
    }
  }
}

export async function request(method, path, body, { fresh = false } = {}) {
  const base = (process.env.SANSYS_BASE_URL || 'https://ctehr.sansysinformatics.in/api').replace(/\/$/, '');
  const url = `${base}${path}`;
  method = method.toUpperCase();
  const key = JSON.stringify([method, url, body]);
  const cached = cache.get(key);
  if (!fresh && cached && cached.expires > Date.now()) return structuredClone(cached.value);
  // A fresh caller may share a live request; it never shares a cached response.
  if (!inflight.has(key)) {
    const task = fetchJson(method, url, body).then((value) => {
      cache.delete(key);
      cache.set(key, { value, expires: Date.now() + CACHE_MS });
      // Bound the process-wide response cache during long-running use.
      if (cache.size > 2048) cache.delete(cache.keys().next().value);
      return value;
    }).finally(() => inflight.delete(key));
    inflight.set(key, task);
  }
  return structuredClone(await inflight.get(key));
}
