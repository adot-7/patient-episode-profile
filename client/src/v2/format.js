const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dateParts(value) {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    return [value.getFullYear(), value.getMonth() + 1, value.getDate(), value.getHours(), value.getMinutes()];
  }
  // API dates are record-local wall times. Do not shift a date-only value by timezone.
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!match) return null;
  const [, y, m, d, h = '0', min = '0'] = match;
  const check = new Date(Date.UTC(+y, +m - 1, +d));
  if (check.getUTCFullYear() !== +y || check.getUTCMonth() !== +m - 1 || check.getUTCDate() !== +d || +h > 23 || +min > 59) return null;
  return [+y, +m, +d, +h, +min];
}

export function formatDate(value) {
  const parts = dateParts(value);
  return parts ? `${parts[2]} ${months[parts[1] - 1]} ${parts[0]}` : 'Date not recorded';
}

export function formatDateTime(value) {
  const parts = dateParts(value);
  if (!parts) return 'Date not recorded';
  const date = formatDate(value);
  return value instanceof Date || /[T ]\d{2}:\d{2}/.test(String(value))
    ? `${date}, ${String(parts[3]).padStart(2, '0')}:${String(parts[4]).padStart(2, '0')}` : date;
}

export function withoutCodes(value = '') {
  return String(value).replace(/\s*\((?:[A-Z]\d[\dA-Z.]*|\d{3}(?:\.\d{1,2})?)(?:\s*[,;]\s*(?:[A-Z]\d[\dA-Z.]*|\d{3}(?:\.\d{1,2})?))*\)/gi, '').trim();
}

export function titleCase(value = '') {
  return String(value || '').replace(/\p{L}[\p{L}\p{M}]*/gu, (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}

export function clinicalName(value = '') {
  const text = withoutCodes(value);
  const readable = text === text.toUpperCase() ? text.toLowerCase() : text;
  return readable.charAt(0).toUpperCase() + readable.slice(1);
}

export function splitQuote(text = '', start, end) {
  // Never search for an approximate quote or silently move an invalid offset.
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length) {
    return { before: text, mark: '', after: '' };
  }
  return { before: text.slice(0, start), mark: text.slice(start, end), after: text.slice(end) };
}

const categoryOf = (fact) => fact.category || fact.kind;

export function statusLabel(status, origin) {
  if (!status) return '';
  if (/^\d+$/.test(String(status))) return 'Not specified';
  const upper = String(status).toUpperCase();
  if (['UNRELEASED', 'PENDING'].includes(upper)) return 'Not released · not signed by a doctor';
  if (origin === 'note') return String(status).toLowerCase().replaceAll('_', ' ');
  return upper === 'ACTIVE' ? 'ACTIVE' : String(status).toLowerCase().replaceAll('_', ' ');
}

export function factLabel(fact = {}) {
  const name = clinicalName(fact.name || fact.allergen || fact.generic || 'EHR record');
  const detail = fact.detail || fact.sig || fact.remark || '';
  switch (categoryOf(fact)) {
    case 'medication': {
      const origin = fact.source?.type === 'note' || fact.origin === 'note' ? 'note' : 'record';
      const status = statusLabel(fact.status, origin);
      return [[name, detail].filter(Boolean).join(' '), status].filter(Boolean).join(' · ');
    }
    case 'allergy': return `Allergy · ${name}`;
    case 'diagnosis': return `Dx · ${name}${/^(INACTIVE|REMOVED|RESOLVED)$/i.test(fact.status) ? ` · ${statusLabel(fact.status)}` : ''}`;
    case 'symptom': return name;
    case 'assessment': return [name, detail].filter(Boolean).join(' · ');
    case 'vital': return [name, detail || [fact.value, fact.unit].filter((value) => value != null && value !== '').join(' ')].filter(Boolean).join(' ');
    case 'episode': {
      const number = fact.number ?? fact.episodeNumbers?.[0] ?? `${fact.detail || ''} ${fact.name || ''}`.match(/\bEpisode\s+(\d+)/i)?.[1];
      const type = `${fact.visitType || ''} ${fact.name || ''}`.match(/\b(inpatient|outpatient)\b/i)?.[1];
      return [`Episode${number != null ? ` ${number}` : ''}`, type && titleCase(type)].filter(Boolean).join(' · ');
    }
    case 'patient': return 'Patient';
    default: return [name, detail].filter(Boolean).join(' · ');
  }
}

export function truncateLabel(label, limit = 48) {
  const chars = Array.from(label);
  return chars.length > limit ? `${chars.slice(0, limit - 1).join('').trimEnd()}…` : label;
}

export function findingTitle(finding, factsById = new Map()) {
  const facts = (finding.factIds || []).map((id) => factsById.get(id)).filter(Boolean);
  const medication = facts.find((fact) => categoryOf(fact) === 'medication');
  const allergy = facts.find((fact) => categoryOf(fact) === 'allergy');
  const diagnosis = facts.find((fact) => categoryOf(fact) === 'diagnosis');
  const drug = clinicalName(medication?.generic || medication?.name || allergy?.generic || allergy?.name || 'Medication');
  const allergen = clinicalName(allergy?.generic || allergy?.name || medication?.generic || medication?.name || 'Allergy');
  switch (finding.kind) {
    case 'allergy-cross-reactivity': return 'Related drug given or ordered — possible cross-reactivity';
    case 'allergy-not-on-list': return `${allergen} allergy is documented in a note but not on the allergy list`;
    case 'allergy-medication-conflict': {
      const status = String(medication?.status || '').toLowerCase();
      const action = ['given', 'started', 'prescribed', 'continued'].includes(status) ? `was ${status}` : 'has a medication order';
      return `${drug} ${action} and a ${allergen.toLowerCase()} allergy is documented`;
    }
    case 'given-without-order': {
      const drugs = [...new Set(facts.filter((fact) => categoryOf(fact) === 'medication').map((fact) => clinicalName(fact.generic || fact.name)))];
      return `${drugs.length} ${drugs.length === 1 ? 'medicine' : 'medicines'} given without an order (Non-BCMA records): ${drugs.join(', ')}`;
    }
    case 'medication-not-on-orders': return `${drug} ${medication?.status || 'documented'} per a note has no matching medication order`;
    case 'order-status-mismatch': {
      const note = facts.find((fact) => categoryOf(fact) === 'medication' && fact.source?.type === 'note');
      const order = facts.find((fact) => categoryOf(fact) === 'medication' && fact.source?.type !== 'note');
      return `${drug} order is ${String(order?.status || 'active').toLowerCase()} but a note says it was ${note?.status || 'held'}`;
    }
    case 'diagnosis-not-coded': return `${clinicalName(diagnosis?.name || 'Diagnosis')} appears in a note but is not a coded diagnosis`;
    case 'pending-orders': return `${(finding.factIds || []).length} orders not signed by a doctor yet (not released)`;
    default: return clinicalName(finding.title || 'Record finding');
  }
}

function dateValue(row) {
  const value = Date.parse(row.date || row.startDate || row.dateTime || '');
  return Number.isFinite(value) ? value : -Infinity;
}
export function sortMedications(rows = []) {
  const rank = (row) => String(row.status).toUpperCase() === 'ACTIVE' ? 0 : row.origin === 'note' ? 1 : 2;
  return [...rows].sort((a, b) => rank(a) - rank(b) || (dateValue(b) > dateValue(a) ? 1 : dateValue(b) < dateValue(a) ? -1 : 0));
}

export function sourceName(endpoint = '') {
  if (endpoint.includes('demographics')) return 'Patient demographics';
  const names = [['/lab/report-view', 'Lab report'], ['/lab/results-list', 'Lab reports'], ['medication-administration', 'Medication administration report'], ['/med/list', 'Medication orders'], ['/allergies/', 'Allergy list'], ['/diagnosis/dash/list', 'Diagnoses'], ['/problems/dash-list', 'Problem list'], ['/vitals/', 'Vitals'], ['/chiefcomplaint/', 'Chief complaints'], ['/lab/list', 'Lab orders'], ['/rad/cpoe-list', 'Imaging orders']];
  return names.find(([path]) => endpoint.includes(path))?.[1] || 'EHR record';
}

export function episodeText(ids = [], episodes = []) {
  const numbers = ids.map((id) => episodes.find((episode) => episode.id === id)?.number).filter((n) => n != null);
  return numbers.length ? `Episode ${numbers.join(', ')}` : 'Patient level / unassigned';
}

export function prettifyModelId(value = '') {
  if (!value) return 'Not available';
  return String(value).replace(/^models\//i, '').split(/[-\s]+/)
    .map((part) => /^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join(' ');
}

export function presentationRows(rows = []) {
  return [...rows].sort((a, b) => dateValue(b) - dateValue(a) || 0);
}

export const TERMS = Object.freeze({
  slowResponse: 'Gemini is responding slowly. If it does not answer within 60 s the server switches to a backup Gemini model.',
});

// Normalize AI-authored explanations at the display boundary. Exact EHR source
// text in the drawer remains verbatim.
export function uiText(value = '') {
  return String(value || '').replace(/\bmodel knowledge\b/gi, 'AI drug knowledge')
    .replace(/\bmodel\b/gi, 'AI').replace(/\bchart\b/gi, 'record')
    .replace(/\bvisits?\b/gi, (word) => /s$/i.test(word) ? 'Episodes' : 'Episode')
    .replace(/\bhandover\b/gi, 'clinical course').replace(/\bpending\b/gi, 'Not released');
}

// Mirrors server/medAdministration.js administrationSummary: nonzero counts only.
export function administrationSummary(counts = {}) {
  const labels = [['given', 'Given'], ['infusing', 'infusion started'], ['completed', 'infusion completed'], ['stopped', 'stopped'],
    ['refused', 'refused'], ['held', 'held'], ['unknown', 'other']];
  const parts = labels.filter(([key]) => counts[key] > 0).map(([key, label]) => `${label} ${counts[key]}`);
  return parts.length ? parts.join(' · ').replace(/^./, (first) => first.toUpperCase()) : 'No doses recorded';
}
