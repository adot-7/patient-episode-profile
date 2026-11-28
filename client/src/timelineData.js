import { isVitalMeasurementOrder } from '../../shared/vitals.js';

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
export { episodeBrief } from '../../shared/episodeBrief.js';
export const eventTime = (value) => {
  const time = Date.parse(clean(value).replace(/\s*@\s*/, ' ').replace(/,/g, ''));
  return Number.isFinite(time) ? time : null;
};
const dayKey = (value) => {
  const time = eventTime(value);
  if (time === null) return '';
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export function latestEpisodeId(episodes) {
  return [...(episodes || [])].sort((a, b) => (eventTime(b.startDate) ?? -Infinity) - (eventTime(a.startDate) ?? -Infinity))[0]?.id || '';
}

export function mergeTimelineEvidence(records, evidence = []) {
  const byEpisode = new Map(evidence.map((item) => [item.episodeId, item]));
  return records.map((record) => {
    const extra = byEpisode.get(record.patient.episodeId);
    if (!extra) return record;
    const unique = (items, key) => [...new Map(items.map((item) => [key(item), item])).values()];
    return { ...record, patient: { ...record.patient,
      diagnoses: unique([...(record.patient.diagnoses || []), ...(extra.diagnoses || [])], (item) => `${item.diagnosis}|${item.dateEntered}`),
      problems: unique([...(record.patient.problems || []), ...(extra.problems || [])], (item) => `${item.problem}|${item.dateOnset}|${item.status}`),
      medications: unique([...(record.patient.medications || []), ...(extra.medications || [])], (item) => `${item.medication}|${item.startDate}|${item.stopDate}|${item.status}`),
    } };
  });
}

export function timelineContext(item, records, windowDays = 3) {
  const match = String(item || '').match(/\b\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?\b/);
  const time = match ? eventTime(match[0]) : null;
  const explicitId = (records || []).find(({ patient }) => {
    const id = String(patient.episodeId || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return id && new RegExp(`\\bepisode\\s+${id}\\b`, 'i').test(String(item));
  })?.patient.episodeId;
  const candidates = (records || []).filter(({ patient }) => {
    if (explicitId) return patient.episodeId === explicitId;
    if (time === null) return false;
    const from = eventTime(patient.episode?.startDate);
    const to = eventTime(patient.episode?.dateTo);
    return (from === null || time >= from) && (to === null || time <= to + 86400000 - 1);
  });
  const day = time === null ? '' : dayKey(match[0]);
  const diagnoses = candidates.flatMap(({ patient }) => [
    ...(patient.diagnoses || []).filter((diagnosis) => day && dayKey(diagnosis.dateEntered) === day).map((diagnosis) => ({ ...diagnosis, label: diagnosis.diagnosis, date: diagnosis.dateEntered, episodeId: patient.episodeId, kind: 'Diagnosis recorded' })),
    ...(patient.problems || []).filter((problem) => day && dayKey(problem.dateOnset) === day).map((problem) => ({ ...problem, label: problem.problem, date: problem.dateOnset, episodeId: patient.episodeId, kind: 'Problem onset (not a status-change date)' })),
  ]);
  const meds = candidates.flatMap(({ patient }) => (patient.medications || []).map((medication) => ({ ...medication, episodeId: patient.episodeId })));
  const nearby = time === null ? [] : meds.filter((medication) => [medication.startDate, medication.stopDate].some((value) => { const t = eventTime(value); return windowDays === 0 ? dayKey(value) === day : t !== null && Math.abs(t - time) <= windowDays * 86400000; }));
  // Link only explicit source indications; sharing a day/episode is not treatment causality.
  const linked = meds.filter((medication) => medication.indication && diagnoses.some((diagnosis) => clean(medication.indication).toLowerCase() === clean(diagnosis.label).toLowerCase()));
  const unique = (items, key) => [...new Map(items.map((entry) => [key(entry), entry])).values()];
  return {
    date: match?.[0] || '', records: candidates,
    diagnoses: unique(diagnoses, (entry) => `${entry.episodeId}|${entry.label}|${entry.date}`),
    medications: unique([...linked, ...nearby], (entry) => `${entry.medication}|${entry.startDate}|${entry.stopDate}|${entry.status}`).map((entry) => ({ ...entry, relationship: linked.includes(entry) ? 'Explicit recorded indication' : `Recorded within ±${windowDays} days; indication not established` })),
    labs: candidates.flatMap(({ patient }) => (patient.labOrders || []).filter((order) => !isVitalMeasurementOrder(order) && day && dayKey(order.orderDateTime) === day).map((order) => ({ ...order, episodeId: patient.episodeId }))),
  };
}
