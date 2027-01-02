import { statusLabel } from './format.js';
import { diagnosisRows } from './clinicalMap.js';

export const DAY = 86400000;
// Parse record wall times consistently in UTC; the axis must not depend on the viewer's timezone.
export function timelineTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (!value) return NaN;
  const text = String(value).trim().replace(' ', 'T');
  return Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(text) ? `${text}Z` : text);
}
export const itemDates = (row) => [row.dateTime, row.date, row.startDateTime, row.startDate, row.stopDate, row.endDate, row.firstDate, row.lastDate].map(timelineTime).filter(Number.isFinite);
export function timelineItems(record = {}, profile = {}) {
  return [...(record.episodes || []), ...(record.diagnoses || []), ...(record.problems || []), ...(record.complaints || []),
    ...(record.medications || []), ...(record.vitals || []), ...(record.notes || []), ...(record.allergies?.items || []),
    ...(record.labResults || []), ...(record.labOrders || []), ...(record.radOrders || []), ...(profile.facts || []), ...Object.values(profile.sections || {}).flat(),
    ...(profile.clinicalMap?.diagnoses || []), ...(profile.clinicalMap?.allergies || [])];
}
export function recordRange(items = []) {
  const dates = items.flatMap(itemDates);
  if (!dates.length) return null;
  const start = dates.reduce((low, date) => Math.min(low, date), Infinity); const end = dates.reduce((high, date) => Math.max(high, date), -Infinity);
  return { start, end: end === start ? start + DAY : end };
}
export function episodeSpan(episode, items = []) {
  if (!episode) return null;
  const start = timelineTime(episode.startDate || episode.startDateTime);
  const dates = items.filter((item) => item.episodeIds?.includes(episode.id)).flatMap(itemDates);
  const explicitEnd = timelineTime(episode.endDate || episode.stopDate);
  if (Number.isFinite(start)) dates.push(start);
  if (!dates.length) return null;
  return { start: Number.isFinite(start) ? start : Math.min(...dates), end: Number.isFinite(explicitEnd) ? Math.max(start || 0, explicitEnd) : Math.max(...dates) };
}
export function timelineRange(items, episode, lastDays = 0) {
  if (episode) { const span = episodeSpan(episode, items); return span && { start: span.start - DAY, end: span.end + DAY }; }
  const range = recordRange(items);
  const days = lastDays === true ? 14 : Number(lastDays) || 0;
  return range && (days ? { start: Math.max(range.start, range.end - days * DAY), end: range.end } : range);
}
// Long records open on the latest admission onward, so recent data is not squeezed into the right edge.
export function recentRange(range, episodes = [], items = []) {
  if (!range || range.end - range.start <= 180 * DAY) return null;
  const spans = episodes.map((episode) => ({ episode, span: episodeSpan(episode, items) })).filter((row) => row.span);
  const admissions = spans.filter((row) => row.episode.visitType === 'inpatient');
  const latest = (admissions.length ? admissions : spans).sort((a, b) => b.span.start - a.span.start)[0];
  if (!latest) return null;
  const start = Math.max(range.start, latest.span.start - 7 * DAY);
  return start > range.start ? { start, end: range.end, episode: latest.episode } : null;
}
export function defaultSelection(range, episodeId, recent) {
  if (episodeId) return episodeId;
  return recent ? 'recent' : 'all';
}
export function latestStatus(name, unit, value, component = 0) {
  if (!typicalRange(name, unit, value, component)) return null;
  return outsideTypical(name, unit, value, component) ? 'outside' : 'inside';
}
export function timeScale(range, left = 0, right = 1) {
  const span = range.end - range.start || DAY;
  const scale = (time) => left + (time - range.start) / span * (right - left);
  scale.invert = (position) => range.start + (position - left) / (right - left || 1) * span;
  return scale;
}
export function numericVital(value, name = '') {
  const text = String(value ?? '').trim();
  if (/blood pressure|\bbp\b/i.test(name) && /^\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?$/.test(text)) return text.split('/').map(Number);
  return /^-?(?:\d+\.?\d*|\.\d+)$/.test(text) ? [Number(text)] : [];
}
export function typicalRange(name, unit = '', value, component = 0) {
  switch (String(name).toLowerCase().trim()) {
    case 'blood pressure': return component ? [60, 89] : [90, 139];
    case 'pulse': return [60, 100];
    case 'respiration': return [12, 20];
    case 'temperature': return /f|fahrenheit/i.test(unit) || Number(value) > 50 ? [97, 100] : [36.1, 37.8];
    case 'pulse oximetry': return [95, 100];
    case 'pain': return [0, 3];
    default: return null;
  }
}
export function outsideTypical(name, unit, value, component = 0) {
  const band = typicalRange(name, unit, value, component);
  return !!band && Number.isFinite(Number(value)) && (Number(value) < band[0] || Number(value) > band[1]);
}

export function selectMedicationLanes(medications = [], clinicalMap, factsById = new Map(), episodeId, lastDataDate) {
  const sourceFacts = new Map(factsById);
  for (const row of medications) for (const id of row.factIds?.length ? row.factIds : [row.id]) if (!sourceFacts.has(id)) sourceFacts.set(id, { ...row, id });
  const linked = new Map();
  const add = (med, diagnosis) => {
    const key = med.medKey || med.factIds?.[0] || med.id;
    if (!key) return;
    const entry = linked.get(key) || { ...med, diagnoses: [], factIds: [], episodeIds: [] };
    entry.factIds = [...new Set([...entry.factIds, ...(med.factIds || [])])];
    entry.episodeIds = [...new Set([...entry.episodeIds, ...(med.episodeIds || [])])];
    if (diagnosis && !entry.diagnoses.includes(diagnosis)) entry.diagnoses.push(diagnosis);
    linked.set(key, entry);
  };
  for (const dx of (clinicalMap?.diagnoses || []).filter((row) => !row.status || row.status === 'active')) for (const med of dx.treatments || []) add(med, dx.name);
  for (const allergy of clinicalMap?.allergies || []) for (const exposure of allergy.exposures || []) add(exposure);
  const linkedIds = new Map([...linked.entries()].flatMap(([key, med]) => med.factIds.map((id) => [id, key])));
  for (const row of medications) {
    const ids = row.factIds?.length ? row.factIds : [row.id];
    const key = ids.map((id) => linkedIds.get(id)).find(Boolean);
    const isNote = row.origin === 'note' || row.origin === 'both' || row.source?.type === 'note' || ids.some((id) => factsById.get(id)?.source?.type === 'note');
    if (!key && !isNote && !['ACTIVE', 'HOLD', 'HELD'].includes(String(row.status).toUpperCase())) continue;
    add({ ...row, medKey: key || row.medKey || row.generic || row.name?.toLowerCase(), factIds: ids });
  }
  return [...linked.entries()].map(([key, group]) => {
    const facts = group.factIds.map((id) => sourceFacts.get(id)).filter(Boolean);
    const episodes = [...new Set([...(group.episodeIds || []), ...facts.flatMap((fact) => fact.episodeIds || [])])];
    const sourceRows = facts.length ? facts : [group];
    const segments = sourceRows.map((fact) => {
      const origin = fact.origin || (fact.source?.type === 'note' ? 'note' : group.origin);
      const status = String(fact.status || group.statuses?.[0] || group.status || '').toUpperCase();
      const start = timelineTime(fact.startDate || fact.dateTime || fact.date || group.firstDate);
      const stop = timelineTime(fact.stopDate);
      const note = fact.source?.type === 'note' || origin === 'note';
      const active = ['ACTIVE', 'CONTINUED', 'STARTED', 'PRESCRIBED'].includes(status);
      const end = fact.nonBcma ? start : Number.isFinite(stop) ? Math.max(start, stop) : active && Number.isFinite(lastDataDate) ? Math.max(start, lastDataDate) : timelineTime(fact.lastDate || group.lastDate) || start;
      return { id: fact.id || group.factIds[0], start, end, status, note, active, singleEvent: !!fact.nonBcma, episodeIds: fact.episodeIds || episodes };
    }).filter((segment) => !episodeId || segment.episodeIds.includes(episodeId));
    return { ...group, key, episodeIds: episodes, segments };
  }).filter((group) => (!episodeId || group.episodeIds.includes(episodeId)) && group.segments.length)
    .sort((a, b) => Number(!!b.diagnoses.length) - Number(!!a.diagnoses.length) || String(a.name || '').localeCompare(String(b.name || '')));
}
export function timelineDiagnoses(clinicalMap, fallback = [], episodeId) {
  return diagnosisRows(clinicalMap?.diagnoses ?? fallback.map((row) => ({ ...row, primary: row.isPrimary, firstDate: row.date || row.startDate, factIds: row.factIds || [row.id] })), episodeId).filter((row) => row.status === 'active')
    .sort((a, b) => Number(!!b.primary) - Number(!!a.primary) || Number(!!b.treatments?.length) - Number(!!a.treatments?.length) || String(b.lastDate || b.firstDate || '').localeCompare(String(a.lastDate || a.firstDate || '')));
}
export function nearestReadings(groups, time) {
  return groups.map((group) => ({ ...group, nearest: group.rows.reduce((best, row) => {
    const distance = Math.abs(timelineTime(row.dateTime || row.date) - time);
    return Number.isFinite(distance) && (!best || distance < best.distance) ? { row, distance } : best;
  }, null)?.row })).filter((group) => group.nearest);
}
export function activeMedicationsAt(groups, time) {
  return groups.filter((group) => group.segments.some((segment) => (segment.active || ['STOPPED', 'DISCONTINUED', 'EXPIRED'].includes(segment.status) && segment.end > segment.start) && Number.isFinite(segment.start) && time >= segment.start && time <= segment.end));
}

export function vitalPlotPoints(group) {
  const dated = group.rows.map((row) => ({ ...row, time: timelineTime(row.dateTime || row.date), values: numericVital(row.value, group.key) }))
    .filter((row) => Number.isFinite(row.time) && row.values.length).sort((a, b) => a.time - b.time);
  const latest = dated.at(-1);
  const temperature = group.key === 'temperature';
  const fahrenheit = temperature && (/f/i.test(latest?.unit || '') || latest?.values[0] > 50);
  const unit = temperature ? fahrenheit ? '°F' : '°C' : group.unit || ({ 'blood pressure': 'mmHg', pulse: '/min', respiration: '/min', 'pulse oximetry': '%' }[group.key] || '');
  return { unit, points: dated.map((row) => ({ ...row, values: row.values.map((value) => {
    if (!temperature) return value;
    const fromF = /f/i.test(row.unit || '') || value > 50;
    return fromF === fahrenheit ? value : fahrenheit ? value * 9 / 5 + 32 : (value - 32) * 5 / 9;
  }) })) };
}

// Keep every diagnosis available; the drawing decides how many rows to disclose.
export function diagnosisTreatmentRows(diagnoses = [], medications = []) {
  return diagnoses.map((diagnosis) => ({ ...diagnosis,
    medications: medications.filter((med) => med.diagnoses.includes(diagnosis.name)),
  })).sort((a, b) => Number(!!(b.primary || b.isPrimary)) - Number(!!(a.primary || a.isPrimary))
    || Number(!!b.medications.length) - Number(!!a.medications.length)
    || String(b.lastDate || b.firstDate || '').localeCompare(String(a.lastDate || a.firstDate || '')));
}

export function otherMedicationLanes(medications = []) {
  return medications.filter((med) => !med.diagnoses.length && med.segments.some((segment) => segment.active || segment.note || ['HOLD', 'HELD'].includes(segment.status)));
}

// Greedy interval packing: reuse a free track, or the soonest-ending track when
// more than three intervals coincide. No source segment is discarded.
export function stackTreatmentSegments(medications = [], range, maximum = 3) {
  const ends = Array.from({ length: Math.max(1, maximum) }, () => -Infinity);
  return medications.flatMap((med) => med.segments.map((segment) => ({ med, segment })))
    .filter(({ segment }) => Number.isFinite(segment.start) && Number.isFinite(segment.end)
      && (!range || segment.end >= range.start && segment.start <= range.end))
    .sort((a, b) => a.segment.start - b.segment.start || b.segment.end - a.segment.end)
    .map((entry) => {
      let track = ends.findIndex((end) => end < entry.segment.start);
      const crowded = track < 0;
      if (crowded) track = ends.indexOf(Math.min(...ends));
      ends[track] = Math.max(ends[track], entry.segment.end);
      return { ...entry, track, crowded };
    });
}

export function readingsInspectorGroups(groups = { charts: [], other: [] }) {
  return [...groups.charts.map((group) => ({ ...group, label: group.key })),
    ...(groups.other.length ? [{ key: 'other', label: 'Other measurements', rows: groups.other.flatMap((group) => group.rows) }] : [])];
}

// Shared geometry keeps row sizes and the SVG's measured height testable.
export function timelineLayout(diagnosisCount, vitalCount, { more = false, otherCount = 0, expandedOther = false } = {}) {
  const episodeHeader = 22;
  const episodeTop = episodeHeader;
  const problemHeader = episodeTop + 22;
  const diagnosisTop = problemHeader + 18;
  const toggleTop = diagnosisTop + Math.max(1, diagnosisCount) * 22;
  const otherTop = toggleTop + (more ? 18 : 0);
  const eventHeader = otherTop + 22 + (expandedOther ? otherCount * 22 : 0);
  const eventTop = eventHeader;
  const vitalHeader = eventTop + 22;
  const vitalTop = vitalHeader + 18;
  return { episodeHeader, episodeTop, problemHeader, diagnosisTop, toggleTop, otherTop, eventHeader, eventTop, vitalHeader, vitalTop, height: vitalTop + vitalCount * 56 + 18 };
}


export function medicationReadingsAt(medications = [], time) {
  return medications.map((med) => ({ ...med, atTime: med.segments.filter((segment) => time >= segment.start
    && time <= segment.end + (segment.start === segment.end ? DAY : 0)) }))
    .filter((med) => med.atTime.length).map((med) => ({ ...med,
      statuses: [...new Set(med.atTime.map((segment) => `${statusLabel(segment.status)}${segment.note ? ' · Note only' : ''}`))],
    }));
}
