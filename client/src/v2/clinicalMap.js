import { formatDate, statusLabel } from './format.js';

export function diagnosisRows(rows = [], episodeId) {
  const groups = new Map();
  for (const row of rows) {
    const key = String(row.name || row.id).replace(/\s*\([^)]*\)\s*$/, '').toLowerCase().trim();
    const existing = groups.get(key);
    const status = /^(INACTIVE|RESOLVED|DENIED)$/i.test(row.status) ? 'inactive' : /^REMOVED$/i.test(row.status) ? 'removed' : 'active';
    const entry = { ...row, status, entries: row.entries ? [...row.entries] : [{ id: row.id, name: row.name, status: row.status || 'ACTIVE' }] };
    if (!existing) groups.set(key, entry);
    else {
      existing.entries.push(...entry.entries);
      existing.factIds = [...new Set([...(existing.factIds || [existing.id]), ...(entry.factIds || [entry.id])])];
      existing.episodeIds = [...new Set([...(existing.episodeIds || []), ...(entry.episodeIds || [])])];
      if (entry.status === 'active' || (entry.status === 'inactive' && existing.status === 'removed')) existing.status = entry.status;
    }
  }
  return [...groups.values()].filter((row) => !episodeId || (row.episodeIds || []).includes(episodeId)).slice().sort((a, b) =>
    ({ active: 0, inactive: 1, removed: 2 }[a.status] - { active: 0, inactive: 1, removed: 2 }[b.status])
    || Number(!!(b.primary || b.isPrimary)) - Number(!!(a.primary || a.isPrimary))
    || Number(!!(b.treatments?.length || b.noteFactIds?.length)) - Number(!!(a.treatments?.length || a.noteFactIds?.length))
    || String(b.lastDate || b.firstDate || b.date || '').localeCompare(String(a.lastDate || a.firstDate || a.date || '')));
}

export function dateSpan(first, last) {
  return !last || last === first ? formatDate(first) : `${formatDate(first)}–${formatDate(last)}`;
}

export function allergyExposure(exposure) {
  return exposure.relation === 'cross-reactive'
    ? `${exposure.drugClass || exposure.name || 'Related drug'} — possible cross-reactivity · AI drug knowledge`
    : `Same drug — given/ordered ${dateSpan(exposure.firstDate, exposure.lastDate)} · ${(exposure.statuses || []).map((status) => statusLabel(status)).join(', ') || 'status not recorded'}`;
}

export function citedBadges(row, findings = [], risks = []) {
  const ids = new Set(row.factIds || []);
  return [...findings.filter((finding) => (row.findingIds || []).includes(finding.id) || finding.factIds?.some((id) => ids.has(id))),
    ...risks.filter((risk) => risk.factIds?.some((id) => ids.has(id)))];
}
