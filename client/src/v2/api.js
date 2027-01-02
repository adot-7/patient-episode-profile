const DEFAULT_BASE = `${import.meta.env?.BASE_URL || '/'}api`;
// Embedding apps (e.g. the EHR) point this at their proxy, e.g. '/api/patient-profile',
// and may add headers (auth) per request. See docs/ehr-integration.md.
let config = { baseUrl: DEFAULT_BASE, getHeaders: null, credentials: 'same-origin' };
export function configureApi({ baseUrl, getHeaders, credentials } = {}) {
  config = {
    baseUrl: (baseUrl || DEFAULT_BASE).replace(/\/$/, ''),
    getHeaders: getHeaders || null,
    credentials: credentials || 'same-origin',
  };
}

async function request(path, { signal, body } = {}) {
  let response;
  try {
    const extra = (await config.getHeaders?.()) || {};
    response = await fetch(`${config.baseUrl}${path}`, {
      method: body ? 'POST' : 'GET', signal, credentials: config.credentials,
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Cannot reach the clinical data service. Check the Sansys connection and try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Clinical data service returned ${response.status}.`);
  if (!data) throw new Error('The clinical data service returned an empty response. Try again.');
  return { data, status: response.status };
}

function pause(signal) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, 1000);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
}

// Ported from the existing client: async jobs are polled once per second.
export async function summaryResult(response, signal, onProgress) {
  if (response.status !== 202) return response.data;
  const jobId = response.data.jobId;
  if (!jobId) throw new Error('The summary service did not return a job ID.');
  while (true) {
    const { data: job } = await request(`/summary-jobs/${encodeURIComponent(jobId)}`, { signal });
    onProgress?.(job.progress);
    if (job.status === 'completed') {
      if (!job.result) throw new Error('Summary preparation completed without a result.');
      return job.result;
    }
    if (job.status === 'failed') throw new Error(job.error || 'Summary preparation failed.');
    if (job.status === 'canceled') throw new Error('Summary preparation was canceled. Try again.');
    await pause(signal);
  }
}

export async function fetchRecord(dfn, signal) {
  return (await request(`/patients/${encodeURIComponent(dfn)}/record`, { signal })).data;
}
export async function fetchProfile(dfn, signal, onProgress, fresh = false, ai = false) {
  const response = await request(`/patients/${encodeURIComponent(dfn)}/profile`, { signal, body: { ...(ai ? { async: true } : { ai: false }), ...(fresh ? { fresh: true } : {}) } });
  return summaryResult(response, signal, onProgress);
}
export async function draftEpisode(dfn, episodeId, signal, onProgress) {
  const response = await request(`/patients/${encodeURIComponent(dfn)}/episodes/${encodeURIComponent(episodeId)}/draft`, { signal, body: { async: true } });
  return summaryResult(response, signal, onProgress);
}

export async function getUsage(signal) {
  return (await request('/usage', { signal })).data;
}
