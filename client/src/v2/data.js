export const inEpisode = (item, episodeId) => !episodeId || (item.episodeIds || []).includes(episodeId);

export function partitionMedications(rows = []) {
  return {
    current: rows.filter((row) => ['note', 'both'].includes(row.origin) || ['ACTIVE', 'HOLD'].includes(String(row.status).toUpperCase())),
    unreleased: rows.filter((row) => ['UNRELEASED', 'PENDING'].includes(String(row.status).toUpperCase())),
    all: rows,
  };
}

export function medicationFilterKey(partition, selected = 'current') {
  return selected === 'current' && !partition.current.length ? 'all' : selected;
}

export function uniqueConnections(links = []) {
  const pairs = new Set();
  return links.filter((link) => {
    const pair = JSON.stringify([link.from, link.to]);
    if (pairs.has(pair)) return false;
    pairs.add(pair);
    return true;
  });
}

function row(item, category) {
  return { ...item, name: item.name || item.allergen || 'Unnamed chart item', category,
    detail: item.detail || item.sig || item.remark || [item.reactionType, item.symptoms, item.observedHistorical].filter(Boolean).join(' · '),
    origin: 'record', factIds: [item.id], sources: item.source ? [item.source] : [] };
}

export function recordView(record) {
  if (!record) return { facts: [], sections: {} };
  const sections = {
    medications: (record.medications || []).map((item) => row(item, 'medication')),
    diagnoses: [...(record.diagnoses || []), ...(record.problems || [])].map((item) => row(item, 'diagnosis')),
    allergies: (record.allergies?.items || []).map((item) => row(item, 'allergy')),
    presentation: (record.complaints || []).map((item) => row(item, 'symptom')),
    procedures: [], plans: [], results: [], history: [],
  };
  const patient = { id: 'patient', category: 'patient', name: record.demographics?.name || 'Patient',
    ...record.demographics, source: { type: 'endpoint', endpoint: 'demographics', recordId: record.dfn },
    episodeIds: (record.episodes || []).map((episode) => episode.id) };
  const episodes = (record.episodes || []).map((episode) => ({ ...episode, id: `episode:${episode.id}`, category: 'episode',
    name: `Episode ${episode.number}`, date: episode.startDate, episodeIds: [episode.id],
    source: { type: 'endpoint', endpoint: '/diagnosis/dash/list', recordId: episode.id } }));
  return { sections, facts: [patient, ...episodes, ...Object.values(sections).flat(),
    ...(record.vitals || []).map((item) => row(item, 'vital')),
    ...(record.labOrders || []).map((item) => row(item, 'lab_order')),
    ...(record.radOrders || []).map((item) => row(item, 'imaging_order'))] };
}

export function makeFactIndex(record, profile) {
  const index = new Map(recordView(record).facts.map((fact) => [fact.id, fact]));
  // Some profile versions omit patient/episode facts. Keep the record fallback.
  for (const fact of profile?.facts || []) index.set(fact.id, fact);
  return index;
}

export function filterFinding(finding, episodeId, factsById) {
  if (!episodeId) return finding;
  const factIds = (finding.factIds || []).filter((id) => inEpisode(factsById.get(id) || {}, episodeId));
  return factIds.length ? { ...finding, factIds } : null;
}
