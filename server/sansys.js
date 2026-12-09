import { episodeStartDateTime, compareEpisodes } from '../shared/episodes.js';

const BASE_URL = (process.env.SANSYS_BASE_URL || 'http://182.70.249.137:5050').replace(/\/$/, '');
const DUZ = Number(process.env.SANSYS_DUZ || 1);
const TIMEOUT_MS = Number(process.env.SANSYS_TIMEOUT_MS || 30000);
const PAGE_SIZE = 25;
const CACHE_MS = 60_000;
const MAX_CACHE_ENTRIES = 12;
const DEFAULT_NOTE_DETAIL_LIMIT = 48;
const MAX_NOTE_HEADERS = 200;
const MAX_COMPLETE_NOTE_HEADERS = 10000;
const NOTE_DETAIL_CONCURRENCY = Math.max(1, Math.min(16, Number(process.env.NOTE_DETAIL_CONCURRENCY || 8)));
const shellCache = new Map();
const patientCache = new Map();
const episodeInflight = new Map();
const noteIndexCache = new Map();
const noteDetailCache = new Map();
const noteDetailInflight = new Map();
const requestInflight = new Map();
const requestCache = new Map();

export function clearSansysCaches() {
  for (const cache of [shellCache, patientCache, noteIndexCache, noteDetailCache, requestCache]) cache.clear();
}

const asText = (value) => (value === null || value === undefined ? '' : String(value));
const clean = (value) => asText(value).replace(/\s+/g, ' ').trim();
const isRecordedAllergen = (value) => Boolean(clean(value)) && !/^(?:no[_ ]assessment|no allergy assessment|no known allergies|no known drug allergies|nkda|nka|not assessed|not recorded|unknown|allergy status unknown)$/i.test(clean(value));
const encoded = (value) => encodeURIComponent(String(value));

class SansysError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'SansysError';
    this.status = status;
  }
}

function retryable(error) {
  if (error?.retryable) return true;
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return true;
  const code = error?.cause?.code || error?.code;
  return ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'].includes(code);
}

async function requestJson(method, path, body) {
  const key = JSON.stringify([method, path, body]);
  const cached = readCache(requestCache, key);
  if (cached) return cached;
  if (requestInflight.has(key)) return requestInflight.get(key);
  const task = requestJsonUncached(method, path, body).then((result) => {
    // Do not retain oversized source arrays in this small response cache.
    const recognized = (!path.startsWith('/clinical-notes/view/') || Array.isArray(dataOf(result)?.content))
      && (path !== '/clinical-notes/list' || recognizedNoteIndex(result));
    if (result?.success !== false && recognized && JSON.stringify(result).length < 1500000) writeCache(requestCache, key, result);
    return result;
  }).finally(() => requestInflight.delete(key));
  requestInflight.set(key, task);
  return task;
}

async function requestJsonUncached(method, path, body) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(`${BASE_URL}${path}`, {
        method,
        headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        const error = new SansysError(`Sansys ${method} ${path} returned HTTP ${response.status}.`, 502);
        error.retryable = response.status >= 500 || response.status === 429;
        throw error;
      }
      try {
        return await response.json();
      } catch (cause) {
        throw new SansysError(`Sansys ${method} ${path} returned invalid JSON: ${cause.message}`, 502);
      }
    } catch (error) {
      lastError = error;
      if (attempt === 2 || !retryable(error)) break;
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  if (lastError instanceof SansysError) throw lastError;
  throw new SansysError(`Cannot reach Sansys ${method} ${path}: ${lastError?.message || 'network error'}.`, 502);
}

function dataOf(raw) {
  return raw?.data ?? raw ?? {};
}

function listOf(raw, key) {
  if (Array.isArray(raw?.[key])) return raw[key];
  if (Array.isArray(raw?.data)) return raw.data;
  if (Array.isArray(raw?.data?.[key])) return raw.data[key];
  if (Array.isArray(raw?.[key]?.[key])) return raw[key][key];
  return [];
}

function recognizedNoteIndex(response) {
  const total = response?.total_records ?? response?.data?.total_records;
  return Array.isArray(response?.data) || Array.isArray(response?.notes) || Array.isArray(response?.data?.notes)
    || Array.isArray(response?.notes?.notes) || total === 0 || total === '0';
}

function dateValue(value) {
  const date = clean(value);
  return /^(invalid date|n\/?a|null|undefined)$/i.test(date) ? '' : date;
}

function parseEpisodeDate(label) {
  const match = clean(label).match(/^(\d{1,2})\s+([A-Z]{3,4})[ ,]+(\d{4})/i);
  if (!match) return '';
  const months = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, SEPT: 8, OCT: 9, NOV: 10, DEC: 11 };
  const month = months[match[2].toUpperCase()];
  if (month === undefined) return '';
  return new Date(Date.UTC(Number(match[3]), month, Number(match[1]))).toISOString().slice(0, 10);
}

function parseLooseDate(value) {
  const text = clean(value)
    .replace(/@/g, ' ')
    .replace(/,/g, '')
    .replace(/\bSEPT\b/gi, 'SEP');
  if (!text || /^(invalid date|n\/?a|null|undefined)$/i.test(text)) return '';
  const iso = text.match(/^(\d{4}-\d{2}-\d{2})(?:$|[ T])/);
  if (iso) {
    const time = Date.parse(`${iso[1]}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === iso[1] ? iso[1] : '';
  }
  const date = new Date(`${text} UTC`);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

function inEpisodeWindow(value, episode) {
  const date = parseLooseDate(value);
  if (!date || !episode?.startDate) return true;
  return date >= episode.startDate && (!episode.dateTo || date <= episode.dateTo);
}

function medicationWindowStatus(medication, episode) {
  const start = parseLooseDate(medication.startDate);
  const stop = parseLooseDate(medication.stopDate);
  const windowStart = parseLooseDate(episode?.startDate);
  // Outpatient context is the visit day, not every day until the next OP visit.
  // Inpatient boundaries still use the inferred next IP visit when available.
  const outpatient = episode?.visitType === 'outpatient';
  const windowEnd = outpatient ? windowStart : parseLooseDate(episode?.dateTo);
  if (!start && !stop) return { matched: false, reason: 'order date not recorded' };
  if (!windowStart) return { matched: false, reason: 'visit date not recorded' };
  const courseStart = start || stop;
  const courseEnd = stop || start;
  if (courseEnd < windowStart) return { matched: false, reason: 'order course ends before visit window' };
  if (windowEnd && courseStart > windowEnd) return { matched: false, reason: 'order course starts after visit window' };
  if (!windowEnd && start && start > windowStart) return { matched: false, reason: 'visit end boundary unknown; order starts after visit date' };
  return { matched: true, reason: outpatient ? 'order course overlaps outpatient visit day' : windowEnd ? 'order dates overlap inferred inpatient visit window' : 'order started on/before open inpatient visit window; stay boundary unknown' };
}

function partitionMedicationOrders(orders, episode) {
  const inWindow = [];
  const unassigned = [];
  for (const order of orders || []) {
    const association = medicationWindowStatus(order, episode);
    const row = { ...order, temporalAssociation: association.reason };
    (association.matched ? inWindow : unassigned).push(row);
  }
  return { inWindow, unassigned };
}

function addDays(value, amount) {
  if (!value) return '';
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function buildEpisodes(raw) {
  const data = dataOf(raw);
  const visits = [
    ['inpatient', data?.visits?.ipVisits ?? raw?.visits?.ipVisits ?? []],
    ['outpatient', data?.visits?.opVisits ?? raw?.visits?.opVisits ?? []],
  ];
  const episodes = new Map();
  for (const [visitType, visitList] of visits) {
    for (const visit of visitList) {
      const id = asText(visit?.id);
      const label = asText(visit.name || visit.label || id);
      if (!id || id === '0' || /^select\s+(ip|op)\s+visit$/i.test(label)) continue;
      const admissionId = id.includes('-') ? id.slice(id.indexOf('-') + 1) : id;
      if (episodes.has(id)) continue;
      episodes.set(id, {
        id,
        label,
        visitType,
        startDate: parseEpisodeDate(label),
        startDateTime: episodeStartDateTime({ label }),
        startPrecision: episodeStartDateTime({ label }) ? 'minute' : 'date',
        admissionId,
        admissionIen: admissionId,
      });
    }
  }
  const result = [...episodes.values()].sort((left, right) => compareEpisodes(right, left));
  result.forEach((episode, index) => {
    episode.dateFrom = episode.startDate;
    const previousSameType = result.slice(0, index).findLast((candidate) => candidate.visitType === episode.visitType && candidate.startDate > episode.startDate);
    const boundary = previousSameType ? addDays(previousSameType.startDate, -1) : '';
    episode.dateTo = boundary && (!episode.startDate || boundary >= episode.startDate) ? boundary : '';
  });
  return result;
}

function explicitEpisode(id) {
  const value = clean(id);
  if (!value) return null;
  const admissionId = value.includes('-') ? value.slice(value.indexOf('-') + 1) : value;
  return {
    id: value,
    label: value,
    startDate: '',
    admissionId,
    admissionIen: admissionId,
    dateFrom: '',
    dateTo: '',
  };
}

function provenance(endpoint, path, episode, recordId) {
  return {
    sourceType: 'sansys-endpoint',
    endpoint,
    path,
    ...(episode ? { episodeId: episode.id } : {}),
    ...(recordId ? { recordId: asText(recordId) } : {}),
  };
}

function noteProvenance(note, path) {
  return {
    sourceType: 'clinical-note',
    endpoint: `/clinical-notes/view/${encoded(note.note_ien)}`,
    path,
    noteIen: asText(note.note_ien),
    noteTitle: asText(note.note_title),
    noteDate: asText(note.date_of_entry),
    needsVerification: true,
  };
}

function normalizeDemographics(raw) {
  const value = dataOf(raw);
  return {
    firstName: asText(value.lfname),
    lastName: asText(value.llname),
    sex: asText(value.lsex),
    dob: dateValue(value.dob),
    age: asText(value.lage),
    uhid: asText(value.cpPID),
    ipNo: asText(value.cpIPNo),
    ward: asText(value.ward),
    admitDate: dateValue(value.admdt),
    primaryPhysician: asText(value.pphy),
    dischargeDate: dateValue(value.DisDate),
  };
}

function mapDiagnosis(item, source) {
  return {
    diagnosis: clean(item.diagnosis ?? item.diagnosis_name_with_icd ?? item.master_name),
    isPrimary: item.isPrimary === true || /^primary$/i.test(asText(item.isPrimarySecondary)),
    type: asText(item.type || item.isPrimarySecondary),
    dateEntered: dateValue(item.dateEntered ?? item.diag_entered_date ?? item.entered_datetime),
    provenance: [source],
  };
}

function mapProblem(item, source) {
  const comorbidity = item.comorbidity;
  return {
    problem: clean(item.problem ?? item.problem_name_with_icd ?? item.problem_name),
    status: asText(item.status),
    dateOnset: dateValue(item.dateOnset ?? item.date_of_onset),
    comorbidity: comorbidity === true || comorbidity === 1 || ['true', '1', 'yes', 'y'].includes(asText(comorbidity).toLowerCase()),
    provenance: [source],
  };
}

function mapComplaint(item, source) {
  const type = clean(item.complaint_type ?? item.type);
  return {
    name: clean(item.complaint_name ?? item.name),
    type: /^associated complaint$/i.test(type) ? 'Associated Complaint' : 'Chief Complaint',
    remark: clean(item.remark),
    date: dateValue(item.date ?? item.entry_datetime),
    provenance: [source],
  };
}

function mapMedication(item, source) {
  return {
    medication: clean(item.medication_name ?? item.medication),
    startDate: dateValue(item.start_date ?? item.startDate),
    stopDate: dateValue(item.stop_date ?? item.stopDate),
    status: asText(item.status),
    schedule: asText(item.schedule),
    scheduleType: asText(item.schedule_type ?? item.scheduleType),
    route: asText(item.route),
    service: asText(item.service),
    indication: clean(item.indication ?? item.indication_name ?? ''),
    provenance: [source],
    ...(source.needsVerification ? { needsVerification: true } : {}),
  };
}

function mappedLabResults(item, source) {
  const collection = item.results ?? item.labResults ?? item.lab_results ?? item.observations ?? item.resultItems;
  const rawResults = Array.isArray(collection) ? collection : collection && typeof collection === 'object' ? [collection] : [];
  const single = item.resultValue ?? item.result_value ?? item.observedValue ?? item.observed_value ?? item.result;
  if (single !== undefined && single !== null && typeof single !== 'object' && !rawResults.length) rawResults.push({ value: single });

  return rawResults.map((result, index) => {
    const value = typeof result === 'object' && result !== null
      ? result.value ?? result.resultValue ?? result.result_value ?? result.observedValue ?? result.observed_value ?? result.result ?? result.text
      : result;
    const name = clean(result?.name ?? result?.testName ?? result?.test_name ?? result?.itemOrdered ?? item.itemOrdered ?? item.lab_name ?? item.name);
    if (value === undefined || value === null || typeof value === 'object' || !clean(value)) return null;
    return {
      name,
      value: asText(value),
      unit: asText(result?.unit ?? result?.units ?? item.resultUnit ?? item.result_unit),
      referenceRange: asText(result?.referenceRange ?? result?.reference_range ?? result?.normalRange ?? result?.normal_range),
      flag: asText(result?.flag ?? result?.abnormalFlag ?? result?.abnormal_flag),
      dateTime: dateValue(result?.dateTime ?? result?.date_time ?? result?.resultDateTime ?? item.resultDateTime ?? item.result_date_time ?? item.reportedAt ?? item.reported_at),
      provenance: [{ ...source, path: `${source.path}.results[${index}]` }],
    };
  }).filter(Boolean);
}

function mapLab(item, source) {
  const results = mappedLabResults(item, source);
  return {
    name: clean(item.itemOrdered ?? item.lab_name ?? item.name),
    section: asText(item.section),
    orderDateTime: dateValue(item.orderDateTime ?? item.entry_datetime),
    resultDateTime: dateValue(item.resultDateTime ?? item.result_date_time ?? item.reportedAt ?? item.reported_at),
    status: asText(item.status?.name ?? item.status ?? ''),
    sample: asText(item.sample),
    isResultAvailable: item.isResult === true || item.isResult === 1 || ['true', '1', 'yes', 'y'].includes(asText(item.isResult).toLowerCase()),
    results,
    provenance: [source],
  };
}

function mapRadiology(item, source) {
  return {
    procedure: clean(item.imaging_procedure ?? item.radiology_name ?? item.procedure),
    imagingType: asText(item.imaging_type),
    status: asText(item.status?.name ?? item.status ?? ''),
    dateTime: dateValue(item.start_date_time ?? item.entry_datetime ?? item.dateTime),
    provenance: [source],
  };
}

function normalizeVitals(raw, episode) {
  return listOf(raw, 'vitals').map((item, index) => {
    let measurements = item.measurements ?? [];
    if (!Array.isArray(measurements) && measurements && typeof measurements === 'object') {
      measurements = Object.entries(measurements).map(([name, measurement]) => ({
        name,
        value: measurement?.value,
        unit: measurement?.unit,
        is_abnormal: measurement?.is_abnormal ?? measurement?.isAbnormal ?? measurement?.bgColor != null,
      }));
    }
    return {
      dateTime: dateValue(item.date_time ?? item.dateTime),
      measurements: measurements
        .filter((measurement) => clean(measurement?.value) && clean(measurement.value).toLowerCase() !== 'not entered')
        .map((measurement) => ({
          name: asText(measurement.name),
          value: asText(measurement.value),
          unit: asText(measurement.unit),
          isAbnormal: measurement.is_abnormal === true || measurement.is_abnormal === 1 || ['true', '1', 'yes', 'y'].includes(asText(measurement.is_abnormal).toLowerCase()),
        })),
      provenance: [provenance('/vitals/dash/load/:dfn', `data.vitals[${index}]`, episode)],
    };
  }).filter((item) => item.measurements.length).sort((left, right) => left.dateTime.localeCompare(right.dateTime));
}

function flattenNoteContent(content, lines = []) {
  for (const group of Array.isArray(content) ? content : []) {
    for (const question of group?.questions || []) {
      const title = asText(question.question);
      const answer = asText(question.answer);
      if (title || answer) lines.push(`${title}${title ? ': ' : ''}${answer}`);
      flattenNoteContent(question.children, lines);
    }
  }
  return lines;
}

function compactPatientObjects(objects = {}) {
  return Object.fromEntries(Object.entries(objects).filter(([, value]) => (
    Array.isArray(value) ? value.length > 0
      : value && typeof value === 'object' ? Object.keys(value).length > 0
        : Boolean(value)
  )));
}

function mapNote(note, detail, episode) {
  const detailData = dataOf(detail);
  return {
    noteIen: asText(note.note_ien),
    episodeId: episode?.id || '',
    title: asText(note.note_title),
    dateOfEntry: asText(note.date_of_entry),
    status: asText(note.status_name),
    author: asText(note.author_name),
    content: flattenNoteContent(detailData.content),
    patientObjects: compactPatientObjects(detailData.patient_objects || {}),
    provenance: [noteProvenance(note, 'data.content')],
    needsVerification: true,
    detailStatus: detail ? (flattenNoteContent(detailData.content).length ? 'loaded' : 'empty') : 'not-requested',
  };
}

async function fetchNotes(dfn, episode, detailLimit = DEFAULT_NOTE_DETAIL_LIMIT, existingIndex = null, onProgress = () => {}) {
  const index = !existingIndex || (detailLimit === 'all' && !existingIndex.coverage.indexComplete)
    ? await fetchNoteIndex(dfn, episode, detailLimit === 'all') : existingIndex;
  const indexNotes = index.notes;
  const detailIndexes = Array.from({ length: detailLimit === 'all' ? indexNotes.length : Math.min(indexNotes.length, detailLimit) }, (_, position) => position);
  const notes = [...indexNotes];
  let attemptedDetails = 0;
  onProgress({ stage: 'retrieving-notes', episodeId: episode.id, completed: 0, total: detailIndexes.length });
  for (let offset = 0; offset < detailIndexes.length; offset += NOTE_DETAIL_CONCURRENCY) {
    const batchIndexes = detailIndexes.slice(offset, offset + NOTE_DETAIL_CONCURRENCY);
    const batch = await Promise.all(batchIndexes.map(async (noteIndex) => {
      const note = indexNotes[noteIndex];
      try {
        const key = `${dfn}:${note.noteIen}`;
        let detail = readCache(noteDetailCache, key);
        if (!detail) {
          if (!noteDetailInflight.has(key)) noteDetailInflight.set(key, requestJson('GET', `/clinical-notes/view/${encoded(note.noteIen)}`).then((result) => {
            if (result?.success === false) throw new SansysError('Sansys note-detail response reported failure.');
            if (!Array.isArray(dataOf(result)?.content)) throw new SansysError('Sansys note-detail response did not contain a recognized content array.');
            return writeCache(noteDetailCache, key, result, 2048);
          }).finally(() => noteDetailInflight.delete(key)));
          detail = await noteDetailInflight.get(key);
        }
        return { index: noteIndex, detail };
      } catch (error) {
        console.warn(`[sansys] note detail unavailable (${error.message})`);
        return { index: noteIndex, detail: null };
      }
    }));
    for (const result of batch) {
      const note = indexNotes[result.index];
      notes[result.index] = mapNote({ note_ien: note.noteIen, note_title: note.title, date_of_entry: note.dateOfEntry, status_name: note.status, author_name: note.author }, result.detail, episode);
      if (!result.detail) notes[result.index].detailStatus = 'failed';
    }
    attemptedDetails += batch.length;
    onProgress({ stage: 'retrieving-notes', episodeId: episode.id, completed: attemptedDetails, total: detailIndexes.length });
  }
  return { notes, coverage: {
    ...index.coverage,
    detailLimit,
    attemptedDetails,
    loadedDetails: notes.filter((note) => note.detailStatus === 'loaded').length,
    emptyDetails: notes.filter((note) => note.detailStatus === 'empty').length,
    failedDetails: notes.filter((note) => note.detailStatus === 'failed').length,
    failedNoteIds: notes.filter((note) => note.detailStatus === 'failed').map((note) => note.noteIen),
    retrievalComplete: index.coverage.indexComplete && attemptedDetails === notes.length && !notes.some((note) => note.detailStatus === 'failed'),
  } };
}

export function extractBackgroundHistory(notes) {
  const entries = [];
  const seen = new Set();
  for (const note of notes || []) {
    for (const [lineIndex, line] of (note.content || []).entries()) {
      const text = clean(line);
      const separator = text.indexOf(':');
      const label = (separator > 0 ? text.slice(0, separator) : text).trim();
      const answer = separator > 0 ? text.slice(separator + 1).trim() : '';
      const family = /^(family history|family medical history|family history of .+)$/i.test(label);
      const social = /^(social history|smoking history|smoking|smoker|tobacco use|alcohol use|alcohol|substance use|drug use|occupation|living situation)$/i.test(label);
      if (!family && !social) continue;
      const value = answer;
      if (!value) continue;
      const item = {
        category: family ? 'Family history' : 'Social history',
        label: family ? 'Family history' : label,
        value,
        date: note.dateOfEntry || '',
        noteTitle: note.title || 'Clinical note',
        episodeId: note.episodeId || '',
        provenance: [noteProvenance({ note_ien: note.noteIen, note_title: note.title, date_of_entry: note.dateOfEntry }, `data.content[${lineIndex}]`)],
        needsVerification: true,
      };
      const key = JSON.stringify(item);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push(item);
    }
  }
  return entries;
}

function factKey(type, item) {
  if (type === 'diagnoses') return clean(item.diagnosis).toLowerCase();
  if (type === 'problems') return clean(item.problem).toLowerCase();
  if (type === 'complaints') return [item.type, item.name, item.date].map(clean).join('|').toLowerCase();
  if (type === 'medications') return [item.medication, item.route, item.startDate].map(clean).join('|').toLowerCase();
  if (type === 'labOrders') return [item.name, item.orderDateTime].map(clean).join('|').toLowerCase();
  if (type === 'radOrders') return [item.procedure, item.dateTime].map(clean).join('|').toLowerCase();
  if (type === 'allergies') return [item.allergy, item.reaction, item.symptoms].map(clean).join('|').toLowerCase();
  return [item.dateTime, ...(item.measurements || []).map((measurement) => `${measurement.name}:${measurement.value}`)].map(clean).join('|').toLowerCase();
}

export function mergeFacts(endpointFacts, noteFacts, type) {
  const result = [];
  const indexes = new Map();
  for (const fact of [...endpointFacts, ...noteFacts]) {
    const key = factKey(type, fact);
    if (!key.replaceAll('|', '')) continue;
    if (!indexes.has(key)) {
      indexes.set(key, result.length);
      result.push({ ...fact, needsVerification: (fact.provenance || []).some((source) => source.sourceType === 'clinical-note') && !(fact.provenance || []).some((source) => source.sourceType === 'sansys-endpoint') });
      continue;
    }
    const index = indexes.get(key);
    const existing = result[index];
    const sources = [...(existing.provenance || []), ...(fact.provenance || [])];
    const uniqueSources = [...new Map(sources.map((source) => [JSON.stringify(source), source])).values()];
    result[index] = {
      ...fact,
      ...existing,
      ...(type === 'labOrders' ? {
        results: [...new Map([...(existing.results || []), ...(fact.results || [])].map((result) => [JSON.stringify(result), result])).values()],
        isResultAvailable: Boolean(existing.isResultAvailable || fact.isResultAvailable),
      } : {}),
      provenance: uniqueSources,
      needsVerification: uniqueSources.some((source) => source.sourceType === 'clinical-note')
        && !uniqueSources.some((source) => source.sourceType === 'sansys-endpoint'),
    };
  }
  return result;
}

export function factsFromNotes(notes) {
  const facts = { diagnoses: [], problems: [], complaints: [], medications: [], labOrders: [], radOrders: [], allergies: [], vitals: [] };
  for (const note of notes) {
    const objects = note.patientObjects || {};
    for (const [lineIndex, line] of (note.content || []).entries()) {
      const match = clean(line).match(/^(?:chief|presenting) complaint:\s*(.+)$/i);
      if (!match || /^(?:none|not recorded|not documented|n\/?a)$/i.test(match[1])) continue;
      facts.complaints.push({ name: match[1], type: 'Chief Complaint', remark: '', date: note.dateOfEntry || '', provenance: [noteProvenance({ note_ien: note.noteIen, note_title: note.title, date_of_entry: note.dateOfEntry }, `data.content[${lineIndex}]`)], needsVerification: true });
    }
    const noteFact = (field, index) => noteProvenance({
      note_ien: note.noteIen,
      note_title: note.title,
      date_of_entry: note.dateOfEntry,
    }, `data.patient_objects.${field}[${index}]`);
    for (const [key, value, mapper] of [
      ['diagnoses', objects.diagnoses, mapDiagnosis],
      ['problems', objects.problems, mapProblem],
      ['complaints', objects.complaints, mapComplaint],
      ['medications', objects.medications, mapMedication],
      ['labOrders', objects.labs, mapLab],
      ['radOrders', objects.radiology, mapRadiology],
    ]) {
      (Array.isArray(value) ? value : []).forEach((item, index) => facts[key].push(mapper(item, noteFact(key, index))));
    }
    (Array.isArray(objects.allergies) ? objects.allergies : []).forEach((item, index) => {
      if (!isRecordedAllergen(item.allergy ?? item.allergy_name)) return;
      facts.allergies.push({
        allergy: clean(item.allergy ?? item.allergy_name),
        reaction: asText(item.reaction ?? item.natureOfReaction ?? item.nature),
        symptoms: asText(item.symptoms),
        date: dateValue(item.date ?? item.entry_datetime),
        provenance: [noteFact('allergies', index)],
        needsVerification: true,
      });
    });
    (Array.isArray(objects.vitals) ? objects.vitals : []).forEach((item, index) => facts.vitals.push({
      dateTime: dateValue(item.date_time ?? item.entry_datetime),
      measurements: [{
        name: clean(item.name ?? item.vital_name),
        value: asText(item.value ?? item.vital_value),
        unit: asText(item.unit ?? item.vital_unit),
        isAbnormal: false,
      }],
      provenance: [noteFact('vitals', index)],
      needsVerification: true,
    }));
  }
  return facts;
}

function mapEndpointList(raw, key, endpoint, episode, mapper, recordId) {
  return listOf(raw, key).map((item, index) => mapper(item, provenance(endpoint, `data.${key}[${index}]`, episode, recordId?.(item))));
}

function readCache(cache, key) {
  const entry = cache.get(key);
  if (!entry || entry.expiresAt < Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache(cache, key, value, maximum = MAX_CACHE_ENTRIES) {
  const now = Date.now();
  cache.delete(key);
  for (const [cachedKey, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(cachedKey);
  }
  while (cache.size >= maximum) cache.delete(cache.keys().next().value);
  cache.set(key, { value, expiresAt: now + CACHE_MS });
  return value;
}

export async function fetchPatientShell(dfn, requestedEpisodeId = '') {
  dfn = clean(dfn);
  requestedEpisodeId = clean(requestedEpisodeId);
  if (!dfn || dfn.length > 128) throw new SansysError('A valid patient identifier is required.', 400);
  const cacheKey = `shell:${dfn}:${requestedEpisodeId}`;
  const cached = readCache(shellCache, cacheKey);
  if (cached) return structuredClone(cached);

  const [discovery, demographics, allergiesRaw] = await Promise.all([
    requestJson('POST', '/diagnosis/dash/list', { dfn, visit_id: '', duz: DUZ }),
    requestJson('GET', `/patientHome/load-demographics/${encoded(dfn)}?userId=1`),
    requestJson('GET', `/allergies/dashboard-list/${encoded(dfn)}`),
  ]);
  const episodes = buildEpisodes(discovery);
  const defaultId = asText(dataOf(discovery).default_visit);
  const requestedEpisode = episodes.find((candidate) => candidate.id === requestedEpisodeId) || explicitEpisode(requestedEpisodeId);
  const episode = requestedEpisode || episodes.find((candidate) => candidate.id === defaultId) || episodes[0] || null;
  const availableEpisodes = requestedEpisode && !episodes.some((candidate) => candidate.id === requestedEpisode.id)
    ? [requestedEpisode, ...episodes]
    : episodes;
  const allergyItems = listOf(allergiesRaw, 'data').map((item, index) => ({
    allergy: clean(item.allergy ?? item.allergy_name),
    reaction: asText(item.natureOfReaction ?? item.nature),
    symptoms: asText(item.symptoms),
    date: dateValue(item.date ?? item.entry_datetime),
    provenance: [provenance('/allergies/dashboard-list/:patientIen', `data[${index}]`, null)],
  })).filter((item) => isRecordedAllergen(item.allergy));
  return structuredClone(writeCache(shellCache, cacheKey, {
    dfn,
    demographics: normalizeDemographics(demographics),
    allergies: { status: asText(allergiesRaw.status), items: allergyItems },
    episodes: availableEpisodes,
    episodeId: episode?.id || '',
    episode,
    notes: [],
    complaints: [],
    diagnoses: [],
    problems: [],
    medications: [],
    activeMedications: [],
    dischargeMedications: [],
    labOrders: [],
    radOrders: [],
    vitals: [],
  }));
}

async function fetchVitals(dfn, episode) {
  let response = await requestJson('GET', `/vitals/dash/load/${encoded(dfn)}?fromDate=&toDate=&admissionId=${encoded(episode.admissionId)}&range=1`);
  if (listOf(response, 'vitals').length === 0) {
    const admissions = dataOf(response)?.admissions ?? response?.admissions ?? [];
    if (admissions.length && asText(admissions[0].id) !== episode.admissionId) {
      response = await requestJson('GET', `/vitals/dash/load/${encoded(dfn)}?fromDate=&toDate=&admissionId=${encoded(admissions[0].id)}&range=1`);
    }
  }
  return response;
}

export async function fetchEpisodePatient(dfn, requestedEpisodeId, options = {}) {
  const key = `${clean(dfn)}:${requestedEpisodeId}:${options.includeNoteDetails !== false}:${options.noteDetailLimit ?? DEFAULT_NOTE_DETAIL_LIMIT}`;
  if (episodeInflight.has(key)) return structuredClone(await episodeInflight.get(key));
  const task = fetchEpisodeUncached(dfn, requestedEpisodeId, options);
  episodeInflight.set(key, task);
  try { return await task; } finally { episodeInflight.delete(key); }
}

async function fetchEpisodeUncached(dfn, requestedEpisodeId, options = {}) {
  dfn = clean(dfn);
  const includeNoteDetails = options.includeNoteDetails !== false;
  const noteDetailLimit = options.noteDetailLimit === 'all' ? 'all' : Math.max(0, Math.min(48, Number.isFinite(Number(options.noteDetailLimit)) ? Number(options.noteDetailLimit) : DEFAULT_NOTE_DETAIL_LIMIT));
  const cacheKey = `episode:${dfn}:${requestedEpisodeId}:${includeNoteDetails ? `details-${noteDetailLimit}` : 'index'}`;
  const cached = readCache(patientCache, cacheKey);
  if (cached) return structuredClone(cached);
  if (includeNoteDetails) {
    // Reuse normalized endpoint collections; enrichment fetches note details only.
    const base = await fetchEpisodePatient(dfn, requestedEpisodeId, { includeNoteDetails: false });
    const enriched = await fetchNotes(dfn, base.episode, noteDetailLimit, { notes: base.notes, coverage: base.noteCoverage }, options.onProgress);
    const { notes } = enriched;
    const facts = factsFromNotes(notes);
    const merged = {};
    for (const name of ['diagnoses', 'problems', 'complaints', 'labOrders', 'radOrders', 'vitals']) merged[name] = mergeFacts(base[name] || [], facts[name] || [], name);
    const medicationPartition = partitionMedicationOrders(
      mergeFacts([...(base.medications || []), ...(base.unassignedMedicationOrders || [])], facts.medications || [], 'medications'),
      base.episode,
    );
    merged.medications = medicationPartition.inWindow;
    merged.problems = merged.problems.filter((problem) => { const onset = parseLooseDate(problem.dateOnset); return !base.episode.dateTo || !onset || onset <= base.episode.dateTo; });
    const patient = {
      ...base, ...merged, notes,
      unassignedMedicationOrders: medicationPartition.unassigned,
      backgroundHistory: extractBackgroundHistory(notes),
      allergies: { ...base.allergies, items: mergeFacts(base.allergies.items, facts.allergies, 'allergies') },
      noteCoverage: enriched.coverage,
      medicationCoverage: { ...base.medicationCoverage, unassignedOrders: medicationPartition.unassigned.length, openEndedWindow: base.episode.visitType !== 'outpatient' && !base.episode.dateTo },
      activeMedications: merged.medications.filter((item) => clean(item.status).toLowerCase() === 'active'),
      dischargeMedications: merged.medications.filter((item) => clean(item.status).toLowerCase() === 'active' && !/(infusion|injection|\binj\b|\biv\b|intraven|vial|ampoule|\bamp\b|dextrose|saline|chemotherapy|dressing)/i.test(`${item.medication} ${item.service} ${item.route}`)),
    };
    const incomplete = patient.noteCoverage.failedDetails || (noteDetailLimit === 'all' && !patient.noteCoverage.retrievalComplete);
    return structuredClone(incomplete ? patient : writeCache(patientCache, cacheKey, patient, 48));
  }
  const shell = await fetchPatientShell(dfn, requestedEpisodeId);
  const episode = shell.episodes.find((candidate) => candidate.id === requestedEpisodeId);
  if (!episode) throw new SansysError(`Episode ${requestedEpisodeId || '(empty)'} was not found for this patient.`, 404);

  const [noteIndex, labsRaw, radRaw, vitalsRaw, problemsRaw, diagnosisRaw, complaintsRaw, medicationsRaw] = await Promise.all([
    fetchNoteIndex(dfn, episode),
    requestJson('POST', '/lab/list', { dfn, status: '0', visit_id: episode.id, from_date: '', to_date: '' }),
    requestJson('POST', '/rad/cpoe-list', { dfn, status: '0', visit_id: episode.id, from_date: '', to_date: '' }),
    fetchVitals(dfn, episode),
    requestJson('POST', '/problems/dash-list', { dfn, status: '', visit_id: episode.id }),
    requestJson('POST', '/diagnosis/dash/list', { dfn, visit_id: episode.id, duz: DUZ }),
    requestJson('GET', `/chiefcomplaint/dash-list/${encoded(dfn)}?status=1&admissionIen=${encoded(episode.admissionIen)}`),
    requestJson('POST', `/med/list?dfn=${encoded(dfn)}`, { dfn, status: '0', schedule_type: '0', visit_id: episode.id, from_date: '', to_date: '' }),
  ]);
  const notes = noteIndex.notes;

  const noteFacts = factsFromNotes(notes);
  const endpointDiagnoses = mapEndpointList(diagnosisRaw, 'diagnoses', '/diagnosis/dash/list', episode, mapDiagnosis, (item) => item.ien)
    .filter((item) => inEpisodeWindow(item.dateEntered, episode));
  const endpointProblems = mapEndpointList(problemsRaw, 'problems', '/problems/dash-list', episode, mapProblem);
  const endpointComplaints = mapEndpointList(complaintsRaw, 'complaints', '/chiefcomplaint/dash-list/:patientIen', episode, mapComplaint)
    .filter((item) => inEpisodeWindow(item.date, episode));
  const endpointMedicationRows = mapEndpointList(medicationsRaw, 'orders', '/med/list', episode, mapMedication, (item) => item.medication_ien);
  const endpointMedicationPartition = partitionMedicationOrders(endpointMedicationRows, episode);
  const endpointMedications = endpointMedicationPartition.inWindow;
  const endpointLabs = mapEndpointList(labsRaw, 'orders', '/lab/list', episode, mapLab, (item) => item.orderIen ?? item.order_ien)
    .filter((item) => inEpisodeWindow(item.orderDateTime, episode));
  const endpointRadiology = mapEndpointList(radRaw, 'orders', '/rad/cpoe-list', episode, mapRadiology, (item) => item.order_ien)
    .filter((item) => inEpisodeWindow(item.dateTime, episode));
  const episodeVitals = normalizeVitals(vitalsRaw, episode)
    .filter((item) => inEpisodeWindow(item.dateTime, episode));
  const diagnoses = mergeFacts(endpointDiagnoses, noteFacts.diagnoses, 'diagnoses').sort((left, right) => Number(right.isPrimary) - Number(left.isPrimary));
  const problems = mergeFacts(endpointProblems, noteFacts.problems, 'problems').filter((problem) => {
    const onset = parseLooseDate(problem.dateOnset);
    return !episode.dateTo || !onset || onset <= episode.dateTo;
  });
  const complaints = mergeFacts(endpointComplaints, noteFacts.complaints, 'complaints');
  const medicationPartition = partitionMedicationOrders(mergeFacts(endpointMedicationRows, noteFacts.medications, 'medications'), episode);
  const medications = medicationPartition.inWindow;
  const patient = {
    ...shell,
    episodeId: episode.id,
    episode,
    notes,
    noteCoverage: { ...noteIndex.coverage, detailLimit: 0, attemptedDetails: 0, loadedDetails: 0, emptyDetails: 0, failedDetails: 0, retrievalComplete: noteIndex.coverage.indexComplete && notes.length === 0 },
    backgroundHistory: extractBackgroundHistory(notes),
    diagnoses,
    problems,
    complaints,
    medications,
    unassignedMedicationOrders: medicationPartition.unassigned,
    medicationCoverage: {
      returnedOrders: listOf(medicationsRaw, 'orders').length,
      matchedDatedWindow: endpointMedications.filter((item) => parseLooseDate(item.startDate || item.stopDate)).length,
      undatedOrders: endpointMedicationPartition.unassigned.filter((item) => !parseLooseDate(item.startDate || item.stopDate)).length,
      excludedOutsideWindow: listOf(medicationsRaw, 'orders').length - endpointMedications.length,
      unassignedOrders: medicationPartition.unassigned.length,
      laterOrdersOnOpenVisit: medicationPartition.unassigned.filter((item) => item.temporalAssociation === 'visit end boundary unknown; order starts after visit date').length,
      openEndedWindow: episode.visitType !== 'outpatient' && !episode.dateTo,
      medicationWindowFrom: episode.startDate || '',
      medicationWindowTo: episode.visitType === 'outpatient' ? episode.startDate || '' : episode.dateTo || '',
      windowMeaning: episode.visitType === 'outpatient' ? 'Outpatient visit-day overlap; a course may begin before or continue after the visit.' : 'Inpatient interval inferred from this visit to the day before the next inpatient visit; an open interval has no verified end.',
      visitType: episode.visitType || 'recorded',
      association: 'Requested visit plus medication start/stop overlap with the stated visit window; source rows may not contain an episode ID. Later and undated orders remain unassigned. Order association does not establish administration or indication.',
    },
    activeMedications: medications.filter((item) => [item.status, ...(item.statuses || [])].some((status) => clean(status).toLowerCase() === 'active')),
    dischargeMedications: medications.filter((item) => [item.status, ...(item.statuses || [])].some((status) => clean(status).toLowerCase() === 'active') && !/(infusion|injection|\binj\b|\biv\b|intraven|vial|ampoule|\bamp\b|dextrose|saline|chemotherapy|dressing)/i.test(`${item.medication} ${item.service} ${item.route}`)),
    allergies: {
      ...shell.allergies,
      items: mergeFacts(shell.allergies.items, noteFacts.allergies, 'allergies'),
    },
    labOrders: mergeFacts(endpointLabs, noteFacts.labOrders, 'labOrders'),
    radOrders: mergeFacts(endpointRadiology, noteFacts.radOrders, 'radOrders'),
    vitals: mergeFacts(episodeVitals, noteFacts.vitals, 'vitals').sort((left, right) => left.dateTime.localeCompare(right.dateTime)),
  };
  return structuredClone(writeCache(patientCache, cacheKey, patient, 48));
}

async function fetchNoteIndex(dfn, episode, complete = false) {
  const headerLimit = complete ? MAX_COMPLETE_NOTE_HEADERS : MAX_NOTE_HEADERS;
  const cacheKey = `${dfn}:${episode.id}:${episode.dateFrom}:${episode.dateTo}:${complete}`;
  const cached = readCache(noteIndexCache, cacheKey);
  if (cached) return cached;
  const rawNotes = [];
  const seen = new Set();
  let fetchedCount = 0;
  let offset = 0;
  let reportedTotal = null;
  let indexComplete = false;
  let stopReason = 'header-limit';
  let filteredOutHeaders = 0;
  while (rawNotes.length < headerLimit && offset < MAX_COMPLETE_NOTE_HEADERS) {
    const response = await requestJson('POST', '/clinical-notes/list', {
      patient_dfn: dfn,
      duz: DUZ,
      limit: PAGE_SIZE,
      offset,
      date_from: episode.dateFrom,
      date_to: episode.dateTo,
      search_text: '',
      status_filter: '',
      visit_id: episode.id,
    });
    if (response?.success === false) throw new SansysError('Sansys clinical-note index reported failure.');
    if (!recognizedNoteIndex(response)) throw new SansysError('Sansys clinical-note index returned an unrecognized response, not a verified empty list.');
    const page = listOf(response, 'notes');
    fetchedCount += page.length;
    const unseen = page.filter((note) => { const key = asText(note.note_ien) || JSON.stringify(note); if (seen.has(key)) return false; seen.add(key); return true; });
    if (page.length && !unseen.length) { stopReason = 'repeated-page'; break; }
    const inScope = unseen.filter((note) => inEpisodeWindow(note.date_of_entry, episode));
    filteredOutHeaders += unseen.length - inScope.length;
    const availableSlots = headerLimit - rawNotes.length;
    rawNotes.push(...inScope.slice(0, availableSlots));
    const total = response?.total_records ?? dataOf(response)?.total_records;
    if (total !== undefined && total !== null && Number.isFinite(Number(total))) reportedTotal = Number(total);
    if (!page.length || (reportedTotal !== null && seen.size >= reportedTotal) || (reportedTotal === null && page.length < PAGE_SIZE)) {
      const totalMatches = reportedTotal === null || seen.size >= reportedTotal;
      indexComplete = inScope.length <= availableSlots && totalMatches;
      stopReason = indexComplete ? 'exhausted' : !totalMatches ? 'total-mismatch' : 'header-limit';
      break;
    }
    offset += page.length;
  }
  const result = { notes: rawNotes.map((note) => mapNote(note, null, episode)), coverage: {
    returnedHeaders: rawNotes.length, headerLimit, sourceReportedTotal: reportedTotal,
    fetchedHeaderEntries: fetchedCount, filteredOutHeaders, indexComplete, stopReason,
    headersMayBeTruncated: !indexComplete,
    scope: 'Requested visit and fallback date window; visit-to-admission grouping is not verified.',
    retrievedAt: new Date().toISOString(),
  } };
  return indexComplete ? writeCache(noteIndexCache, cacheKey, result) : result;
}

export async function checkSansysConnection() {
  const healthDfn = clean(process.env.SANSYS_HEALTH_DFN);
  if (!healthDfn) {
    return { ok: false, configured: false, message: 'Set SANSYS_HEALTH_DFN to run the Sansys connectivity probe.' };
  }
  const started = Date.now();
  await requestJson('GET', `/patientHome/load-demographics/${encoded(healthDfn)}?userId=1`);
  return { ok: true, configured: true, elapsedMs: Date.now() - started, baseUrl: BASE_URL };
}
