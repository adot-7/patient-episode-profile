import { factLabel, formatDate, titleCase, truncateLabel, withoutCodes } from './format.js';

export const inEpisode = (item, episodeId) => !episodeId || (item.episodeIds || []).includes(episodeId);

export function partitionMedications(rows = []) {
  return {
    current: rows.filter((row) => ['note', 'both'].includes(row.origin) || row.administrations?.length || ['ACTIVE', 'HOLD'].includes(String(row.status).toUpperCase())),
    unreleased: rows.filter((row) => ['UNRELEASED', 'PENDING'].includes(String(row.status).toUpperCase())),
    all: rows,
  };
}

export function medicationFilterKey(partition, selected = 'current') {
  return selected === 'current' && !partition.current.length ? 'all' : selected;
}

const relations = { adverse_reaction_to: 'reaction to', treats: 'treats', led_to: 'led to', monitors: 'monitors', contraindicated_by: 'conflicts with', follows_up: 'follow-up of' };
export const connectionRelation = (relation) => relations[relation] || 'related to';

export function uniqueConnections(links = [], factsById) {
  const pairs = new Set();
  const content = new Set();
  return links.filter((link) => {
    const pair = JSON.stringify([link.from, link.to]);
    const label = (id) => factsById ? factsById.has(id) ? factLabel(factsById.get(id)) : 'Source unavailable' : id;
    const display = JSON.stringify([connectionRelation(link.relation), label(link.from), label(link.to)]);
    if (pairs.has(pair) || content.has(display)) return false;
    pairs.add(pair);
    content.add(display);
    return true;
  });
}

const findingIssues = {
  'allergy-not-on-list': 'Allergy documented in a note but not on the allergy list',
  'allergy-cross-reactivity': 'Related drug given or ordered — possible cross-reactivity',
  'allergy-medication-conflict': 'Given despite a documented allergy',
  'medication-not-on-orders': 'Given per a note with no matching medication order',
  'given-without-order': 'Emergency doses recorded in Non-BCMA notes with no matching medication order',
  'order-status-mismatch': 'Order still active, but a note says it was held or stopped',
  'diagnosis-not-coded': 'Diagnosis in a note but not coded',
};
export const findingIssue = (finding) => /Non-BCMA|administered/i.test(finding.title) ? finding.title : findingIssues[finding.kind] || finding.title;

export function groupFindings(findings = []) {
  const subjects = new Map();
  const info = findings.filter((finding) => finding.severity === 'info');
  const rank = (severity) => severity === 'high' ? 0 : 1;
  for (const finding of findings.filter((item) => item.severity !== 'info')) {
    const subject = String(finding.subject || finding.id?.split(':').slice(2).join(':') || finding.title || 'Record finding').trim().toLowerCase();
    if (!subjects.has(subject)) subjects.set(subject, { subject, title: finding.kind === 'given-without-order' ? 'Medicines given without an order' : titleCase(subject), severity: finding.severity, issues: [] });
    const group = subjects.get(subject);
    if (rank(finding.severity) < rank(group.severity)) group.severity = finding.severity;
    group.issues.push(finding);
  }
  const groups = [...subjects.values()].sort((a, b) => rank(a.severity) - rank(b.severity)).map((group) => {
    const seen = new Set();
    return { ...group, issues: group.issues.map((issue) => ({ ...issue, chipIds: (issue.factIds || []).filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id); return true;
    }) })) };
  });
  return { groups, info, orderCount: new Set(info.flatMap((finding) => finding.factIds || [])).size };
}

export function riskItems(narrative) {
  const rank = { high: 0, moderate: 1, low: 2 };
  return (Array.isArray(narrative?.risks) ? narrative.risks : []).map((risk) => ({
    ...risk,
    priority: Object.hasOwn(rank, risk.priority) ? risk.priority : 'low',
    priorityLabel: titleCase(Object.hasOwn(rank, risk.priority) ? risk.priority : 'low'),
    basisLabel: risk.basis === 'documented' ? 'Documented in record' : 'Clinical reasoning · not stated in record',
    factIds: [...new Set(risk.factIds || [])],
  })).sort((a, b) => rank[a.priority] - rank[b.priority]);
}

export function orderEpisodes(episodes = []) {
  return [...episodes].sort((a, b) => Number(!!b.isCurrent) - Number(!!a.isCurrent)
    || String(b.startDateTime || b.startDate || '').localeCompare(String(a.startDateTime || a.startDate || ''))
    || b.number - a.number);
}

export function episodeBrief(record, episodeId) {
  const diagnoses = (record?.diagnoses || []).filter((item) => inEpisode(item, episodeId) && !/^(INACTIVE|REMOVED|RESOLVED|DENIED)$/i.test(item.status));
  const primary = diagnoses.filter((item) => item.isPrimary);
  const names = (primary.length ? primary : diagnoses.slice(0, 1)).map((item) => titleCase(withoutCodes(item.name)));
  const complaints = [...new Set((record?.complaints || []).filter((item) => inEpisode(item, episodeId))
    .map((item) => String(item.name || '').trim().replace(/\s+/g, ' ').toLowerCase())
    .filter((name) => name && !/^(test\b|dummy\b|n\s*\/?\s*a\b|not applicable\b|none$|nil$|[-.]+$)/i.test(name)))].slice(0, 2);
  const line = (record?.notes || []).filter((item) => inEpisode(item, episodeId))
    .flatMap((note) => note.text ? note.text.split(/\r?\n/) : note.lines || [])
    .map((text) => text.trim()).find((text) => /^(assessment|impression|progress|course|plan|discharge|findings)\s*:/i.test(text));
  const dates = (record?.medications || []).filter((item) => inEpisode(item, episodeId))
    .flatMap((item) => [item.startDate || item.date || item.dateTime, item.stopDate])
    .filter((value) => value && formatDate(value) !== 'Date not recorded').map((value) => value.slice(0, 10)).sort();
  let course = 'No course recorded';
  if (line) course = line;
  else if (dates.length) {
    const first = formatDate(dates[0]); const last = formatDate(dates.at(-1));
    const start = first.slice(-4) === last.slice(-4) ? first.slice(0, -5) : first;
    course = first === last ? `Orders ${first}` : `Orders ${start} – ${last}`;
  }
  return { primaryDiagnosis: [...new Set(names)].join(', ') || 'None coded', notMarkedPrimary: !!diagnoses.length && !primary.length,
    presentation: complaints.map(titleCase).join('; ') || 'Not recorded', course: truncateLabel(course, 110), courseFull: course };
}

export function sortDiagnoses(rows = []) {
  const groups = new Map();
  const rank = (row) => /^(REMOVED)$/i.test(row.status) ? 2 : /^(INACTIVE|RESOLVED|DENIED)$/i.test(row.status) ? 1 : 0;
  const ordered = [...rows].sort((a, b) => rank(a) - rank(b) || Number(!!b.isPrimary) - Number(!!a.isPrimary)
    || String(b.date || b.startDate || b.dateTime || '').localeCompare(String(a.date || a.startDate || a.dateTime || '')));
  for (const item of ordered) {
    const name = withoutCodes(item.name).replace(/\s+/g, ' ').toLowerCase();
    const existing = groups.get(name);
    const entries = item.entries || [{ id: item.id, name: item.name, status: item.status || 'ACTIVE' }];
    if (!existing) groups.set(name, { ...item, entries: [...entries], factIds: [...(item.factIds || [item.id])] });
    else {
      existing.entries.push(...entries);
      existing.factIds = [...new Set([...existing.factIds, ...(item.factIds || [item.id])])];
    }
  }
  return [...groups.values()];
}

export function sectionView(sections = {}, record, episodeId) {
  const filtered = Object.fromEntries(Object.entries(sections).map(([key, rows]) => [key, (rows || []).filter((item) => inEpisode(item, episodeId))]));
  return { medications: filtered.medications || [], diagnoses: sortDiagnoses(filtered.diagnoses), allergies: filtered.allergies || [],
    presentation: filtered.presentation || [],
    results: ['results', 'plans', 'history', 'procedures'].flatMap((key) => filtered[key] || []),
    vitals: (record?.vitals || []).filter((item) => inEpisode(item, episodeId)),
    orders: [...(record?.labOrders || []), ...(record?.radOrders || [])].filter((item) => inEpisode(item, episodeId))
      .map((item) => ({ ...item, origin: 'record', factIds: [item.id] })),
  };
}

function row(item, category) {
  return { ...item, name: item.name || item.allergen || 'Unnamed record item', category,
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
    procedures: [], plans: [], results: (record.labResults || []).flatMap((report) => report.tests.map((test, index) => row({ ...test, id: `${report.id}:test:${index}`, panel: report.panel, reportId: report.id, date: report.date, dateTime: report.dateTime, episodeIds: report.episodeIds, source: report.source }, 'lab_result'))), history: [],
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
  return factIds.length ? { ...finding, factIds: ['pending-orders', 'given-without-order'].includes(finding.kind) ? factIds : finding.factIds } : null;
}

