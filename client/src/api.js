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

export async function generateEpisodeSummary(dfn, episodeId, signal, regenerate = false) {
  let response;
  try {
    response = await fetch(`${API_BASE}/patients/${encodeURIComponent(dfn)}/episode-summary`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ episodeId, regenerate }),
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new Error('Cannot reach the AI summary service.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || `AI summary service returned ${response.status}.`);
  return body;
}

export async function generateLongitudinalSummary(dfn, episodeIds, signal, regenerate = false) {
  let response;
  try {
    response = await fetch(`${API_BASE}/patients/${encodeURIComponent(dfn)}/longitudinal-summary`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ episodeIds, regenerate }),
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new Error('Cannot reach the AI longitudinal summary service.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || `AI longitudinal summary service returned ${response.status}.`);
  return body;
}
