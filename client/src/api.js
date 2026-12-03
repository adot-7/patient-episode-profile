const API_BASE = `${import.meta.env.BASE_URL || '/'}api`;

async function get(path, signal) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, { signal, headers: { Accept: 'application/json' } });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new Error('Cannot reach the clinical data service. Check the Sansys backend connection.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || `Clinical data service returned ${response.status}.`);
  return body;
}

export function fetchPatientShell(dfn, signal, episodeId) {
  const query = episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : '';
  return get(`/patients/${encodeURIComponent(dfn)}/shell${query}`, signal);
}

export function fetchEpisode(dfn, episodeId, signal, details = false) {
  const query = new URLSearchParams({ episodeId, includeNoteDetails: String(details), ...(details ? { noteDetailLimit: '8' } : {}) });
  return get(`/patients/${encodeURIComponent(dfn)}?${query}`, signal);
}

async function summaryResult(response, signal, onProgress) {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || `AI summary service returned ${response.status}.`);
  if (response.status !== 202) return body;
  const cancel = () => { fetch(`${API_BASE}/summary-jobs/${encodeURIComponent(body.jobId)}`, { method: 'DELETE', keepalive: true }).catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) { signal.removeEventListener('abort', cancel); cancel(); throw new DOMException('Aborted', 'AbortError'); }
  try {
    while (true) {
      const job = await get(`/summary-jobs/${encodeURIComponent(body.jobId)}`, signal);
      onProgress?.(job.progress);
      if (job.status === 'completed') return job.result;
      if (job.status === 'failed') throw new Error(job.error || 'Summary preparation failed.');
      if (job.status === 'canceled') throw new DOMException('Summary preparation canceled.', 'AbortError');
      await new Promise((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, 1000);
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
      });
    }
  } finally { signal?.removeEventListener('abort', cancel); }
}

export async function generateEpisodeSummary(dfn, episodeId, signal, regenerate = false, onProgress) {
  let response;
  try {
    response = await fetch(`${API_BASE}/patients/${encodeURIComponent(dfn)}/episode-summary`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ episodeId, regenerate, async: true }),
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new Error('Cannot reach the AI summary service.');
  }
  return summaryResult(response, signal, onProgress);
}

export async function generateLongitudinalSummary(dfn, episodeIds, signal, regenerate = false, onProgress) {
  let response;
  try {
    response = await fetch(`${API_BASE}/patients/${encodeURIComponent(dfn)}/longitudinal-summary`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ episodeIds, regenerate, async: true }),
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new Error('Cannot reach the AI longitudinal summary service.');
  }
  return summaryResult(response, signal, onProgress);
}
