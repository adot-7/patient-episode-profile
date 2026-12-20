import { formatDate, statusLabel } from './format.js';

export function diagnosisRows(rows = [], episodeId) {
  return rows.filter((row) => !episodeId || (row.episodeIds || []).includes(episodeId)).slice().sort((a, b) =>
    Number(!!(b.primary || b.isPrimary)) - Number(!!(a.primary || a.isPrimary))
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
