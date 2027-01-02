import { createHash } from 'node:crypto';
import { request } from './sansysClient.js';
import { fetchLabResults, LAB_ENDPOINT } from './labResults.js';
import { fetchAdministrationHistory, administrationPath } from './medAdministration.js';
import { noteTextLines, isNonBcma, withoutStaffLines } from './noteText.js';

const text = (value) => value == null ? '' : String(value);
const clean = (value) => text(value).trim();
const truthy = (value) => value === true || value === 1 || value === '1';
const enc = encodeURIComponent;
const ENDPOINT = {
  discovery: '/diagnosis/dash/list', demo: '/patientHome/load-demographics/:dfn',
  allergies: '/allergies/dashboard-list/:dfn', problems: '/problems/dash-list',
  complaints: '/chiefcomplaint/dash-list/:dfn', meds: '/med/list', labs: '/lab/list',
  rad: '/rad/cpoe-list', vitals: '/vitals/dash/load/:dfn',
  notes: '/clinical-notes/list', detail: '/clinical-notes/view/:ien',
};

// Calendar dates stay in the source's wall-clock date. Do not apply the host timezone
// or mix the UTC-ish visit labels with raw_date's IST clock.
export function parseSansysDate(value, { dayFirst = false } = {}) {
  const raw = clean(value);
  let year, month, day;
  let match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[ T])/);
  if (match) [, year, month, day] = match;
  else if ((match = raw.match(/^(\d{1,2})\s+([a-z]{3,4})[\s,]+(\d{4})(?:$|\s)/i))) {
    day = match[1]; year = match[3];
    month = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'].indexOf(match[2].slice(0, 3).toUpperCase()) + 1;
  } else if ((match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:$|[\s,])/))) {
    year = match[3]; day = match[dayFirst ? 1 : 2]; month = match[dayFirst ? 2 : 1];
  } else return '';
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() + 1 !== Number(month) || date.getUTCDate() !== Number(day)) return '';
  return date.toISOString().slice(0, 10);
}

function dateTime(value) {
  const date = parseSansysDate(value);
  if (!date) return '';
  const time = text(value).match(/(?:[ T@,])\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (!time) return date;
  let hour = Number(time[1]);
  if (time[4]) hour = hour % 12 + (/PM/i.test(time[4]) ? 12 : 0);
  if (hour > 23 || Number(time[2]) > 59 || Number(time[3] || 0) > 59) return date;
  return `${date}T${String(hour).padStart(2, '0')}:${time[2]}:${time[3] || '00'}`;
}

// Sansys lists the same note under several visits (one ICU patient: two episodes each listed ~485 of
// 606 notes). Keep only the listed episodes whose time window holds the note: an inpatient episode
// runs from its start until the next inpatient episode starts later. Undated notes keep every listing.
export function narrowNoteEpisodes(noteDateTime, listedIds, episodes) {
  if (!noteDateTime || listedIds.length < 2) return [...listedIds].sort();
  const inpatientStarts = [...new Set(episodes.filter((episode) => episode.visitType === 'inpatient' && episode.startDateTime)
    .map((episode) => episode.startDateTime))].sort();
  const inWindow = (episode) => {
    if (!episode.startDateTime || episode.startDateTime > noteDateTime) return false;
    if (episode.visitType !== 'inpatient') return episode.startDate === noteDateTime.slice(0, 10);
    const next = inpatientStarts.find((start) => start > episode.startDateTime);
    return !next || noteDateTime < next;
  };
  const listed = episodes.filter((episode) => listedIds.includes(episode.id));
  const matching = listed.filter(inWindow);
  if (matching.length) return matching.map((episode) => episode.id).sort();
  // Outside every listed window (e.g. written after a later admission began): the latest listed episode that had started.
  const started = listed.filter((episode) => episode.startDateTime && episode.startDateTime <= noteDateTime)
    .sort((a, b) => b.startDateTime.localeCompare(a.startDateTime));
  return started.length ? [started[0].id] : [...listedIds].sort();
}

export function assignEpisodeIds(date, episodes) {
  if (!date) return [];
  const candidates = episodes.filter((episode) => episode.startDate && episode.startDate <= date)
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || Number(b.visitType === 'inpatient') - Number(a.visitType === 'inpatient') || b.number - a.number);
  return candidates.length ? [candidates[0].id] : [];
}

function buildEpisodes(raw) {
  const data = raw.data;
  if (!data?.visits || (!Array.isArray(data.visits.ipVisits) && !Array.isArray(data.visits.opVisits))) {
    throw Object.assign(new Error('Sansys discovery did not contain visit lists.'), { status: 502 });
  }
  const current = text((raw.permissions || data.permissions)?.currentActiveAdmissionId);
  const result = new Map();
  for (const [key, visitType] of [['ipVisits', 'inpatient'], ['opVisits', 'outpatient']]) {
    for (const visit of data.visits[key] || []) {
      const id = clean(visit.id), label = clean(visit.name || visit.label);
      if (!id || id === '0' || /select|--\s*(IP|OP)\s*visits/i.test(label)) continue;
      result.set(id, {
        id, visitType, label, startDate: parseSansysDate(label), startDateTime: dateTime(label),
        location: label.includes(' - ') ? label.slice(label.indexOf(' - ') + 3).trim() : '',
        isCurrent: visitType === 'inpatient' && (id === current || id === `1-${current}`),
      });
    }
  }
  return [...result.values()].sort((a, b) => a.startDateTime.localeCompare(b.startDateTime) || a.id.localeCompare(b.id))
    .map((episode, index) => ({ ...episode, number: index + 1 }));
}

function item(kind, endpoint, recordId, fields, episodeIds = []) {
  const id = clean(recordId) || createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, 20);
  return { id: `${kind}:${id}`, episodeIds, source: { type: 'endpoint', endpoint, recordId: id }, ...fields };
}

const dated = (raw) => ({ date: parseSansysDate(raw), dateRaw: text(raw) });
const coded = (name) => ({ name: clean(name), code: clean(text(name).match(/\(([^()]*)\)\s*$/)?.[1]) });
const list = (raw, key) => Array.isArray(raw?.[key]) ? raw[key] : Array.isArray(raw?.data?.[key]) ? raw.data[key] : [];

export function flattenNoteContent(content) {
  const lines = [];
  function walk(node) {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    if ('question' in node) {
      const answer = clean(node.answer) || (Array.isArray(node.selected_options) ? node.selected_options : [])
        .map((option) => typeof option === 'string' ? option : clean(option.option_label || option.name || option.label || option.option_name)).filter(Boolean).join(', ');
      if (answer) {
        const question = noteTextLines(node.question).join(' ');
        const answers = noteTextLines(answer);
        if (answers.length) lines.push(...(question ? [`${question}: ${answers[0]}`, ...answers.slice(1)] : answers));
      }
    }
    walk(node.questions);
    walk(node.children);
    walk(node.selected_options);
  }
  walk(content);
  return lines;
}

// Addendum schemas are unverified. Only read explicit text/content fields, never
// recursively serialize metadata or patient_objects from the response.
function addendumLines(value) {
  if (Array.isArray(value)) return value.flatMap(addendumLines);
  if (typeof value === 'string') return clean(value) ? noteTextLines(value) : [];
  if (!value || typeof value !== 'object') return [];
  const lines = flattenNoteContent(value.content || value.questions || []);
  for (const key of ['text', 'addendum_text', 'addendum', 'body', 'answer', 'content']) {
    if (typeof value[key] === 'string' && clean(value[key])) lines.push(...noteTextLines(value[key]));
  }
  return [...new Set(lines)];
}

export async function fetchPatientRecord(dfn, { fresh = false, onProgress = () => {} } = {}) {
  dfn = text(dfn);
  const adminPath = administrationPath();
  const perEndpoint = Object.fromEntries([...Object.values(ENDPOINT), ...Object.values(LAB_ENDPOINT), adminPath].map((endpoint) => [endpoint, { ok: true, rows: 0, pages: 0, truncated: false, error: '' }]));
  const get = async (family, method, path, body) => {
    const coverage = perEndpoint[family];
    coverage.pages += 1;
    try { return await request(method, path, body, { fresh }); }
    catch (error) {
      if (family === adminPath && error.upstreamStatus === 404) {
        coverage.available = false;
        return null;
      }
      coverage.ok = false;
      coverage.error = [...new Set([coverage.error, error.message].filter(Boolean))].join('; ');
      return null;
    }
  };
  // Discovery is the single required endpoint; no fallback to another admission.
  perEndpoint[ENDPOINT.discovery].pages += 1;
  const discovery = await request('POST', ENDPOINT.discovery, { dfn, visit_id: '', duz: 1 }, { fresh });
  const episodes = buildEpisodes(discovery);
  const inpatient = episodes.filter((episode) => episode.visitType === 'inpatient');
  const record = {
    dfn, retrievedAt: new Date().toISOString(), demographics: {}, episodes,
    allergies: { assessment: 'not-assessed', items: [] }, diagnoses: [], problems: [], complaints: [],
    medications: [], labResults: [], medicationAdministrations: [], labOrders: [], radOrders: [], vitals: [], notes: [],
    coverage: { perEndpoint, notes: { headers: 0, bodies: 0, empty: 0, failed: 0 } },
  };
  const assign = (raw) => assignEpisodeIds(parseSansysDate(raw), episodes);
  const unique = (rows) => {
    const result = new Map();
    for (const row of rows) {
      const existing = result.get(row.id);
      if (existing) existing.episodeIds = [...new Set([...existing.episodeIds, ...row.episodeIds])].sort();
      else result.set(row.id, row);
    }
    return [...result.values()].sort((a, b) => a.id.localeCompare(b.id));
  };
  const save = (field, family, rows) => {
    record[field] = unique(rows);
    perEndpoint[family].rows = record[field].length;
  };
  await Promise.all([
    (async () => {
      record.labResults = await fetchLabResults(dfn, get, { parseDate: parseSansysDate, dateTime, assign,
        onList: (count) => { perEndpoint[LAB_ENDPOINT.list].rows = count; },
      });
      perEndpoint[LAB_ENDPOINT.report].rows = record.labResults.length;
    })(),
    (async () => {
      record.medicationAdministrations = await fetchAdministrationHistory(dfn, get, {
        fromDate: episodes.map((episode) => episode.startDate).filter(Boolean).sort()[0],
        toDate: record.retrievedAt.slice(0, 10), assign, path: adminPath,
      });
      perEndpoint[adminPath].rows = record.medicationAdministrations.length;
    })(),
    (async () => {
      const raw = await get(ENDPOINT.demo, 'GET', `/patientHome/load-demographics/${enc(dfn)}?userId=1`);
      const data = raw?.data || {};
      record.demographics = {
        name: [clean(data.lfname), clean(data.llname)].filter(Boolean).join(' '), sex: clean(data.lsex), age: clean(data.lage),
        dob: parseSansysDate(data.dob, { dayFirst: true }), uhid: clean(data.cpPID), ipNo: clean(data.cpIPNo),
        ward: clean(data.ward), admitDate: parseSansysDate(data.admdt), status: clean(data.Patstatus),
      };
      perEndpoint[ENDPOINT.demo].rows = raw ? 1 : 0;
    })(),
    (async () => {
      const raw = await get(ENDPOINT.allergies, 'GET', `/allergies/dashboard-list/${enc(dfn)}`);
      const items = unique((Array.isArray(raw?.data) ? raw.data : []).filter((row) => clean(row.id) && clean(row.id) !== '0' && clean(row.allergy)
        && !/^(no allergy assessment|no known (drug )?allergies|nka|nkda|no[_ ]assessment|not assessed|unknown)$/i.test(clean(row.allergy)))
        .map((row) => item('allergy', ENDPOINT.allergies, row.id, {
          allergen: clean(row.allergy), reactionType: clean(row.natureOfReaction), symptoms: clean(row.symptoms),
          observedHistorical: clean(row.observedHistorical), ...dated(row.date),
        })));
      record.allergies = { assessment: items.length ? 'recorded' : raw?.status === 'NKA' ? 'nka' : 'not-assessed', items };
      perEndpoint[ENDPOINT.allergies].rows = items.length;
    })(),
    (async () => {
      const diagnoses = [], problems = [], complaints = [], vitals = [];
      await Promise.all(inpatient.map(async (episode) => {
        const numericId = episode.id.replace(/^1-/, '');
        await Promise.all([
          (async () => {
            const raw = await get(ENDPOINT.discovery, 'POST', ENDPOINT.discovery, { dfn, visit_id: episode.id, duz: 1 });
            diagnoses.push(...list(raw, 'diagnoses').map((row) => item('diagnosis', ENDPOINT.discovery, row.ien, {
              ...coded(row.diagnosis), isPrimary: truthy(row.isPrimary), status: clean(row.status), dateKind: 'entered', ...dated(row.dateEntered),
            }, [episode.id])));
          })(),
          (async () => {
            const raw = await get(ENDPOINT.problems, 'POST', ENDPOINT.problems, { dfn, status: '', visit_id: episode.id });
            problems.push(...list(raw, 'problems').map((row) => item('problem', ENDPOINT.problems, row.ien, {
              ...coded(row.problem), isPrimary: truthy(row.isPrimary), status: clean(row.status), dateKind: 'onset', ...dated(row.dateOnset || row.dateEntered),
            }, assign(row.dateOnset || row.dateEntered))));
          })(),
          (async () => {
            if (!/^\d+$/.test(numericId)) return;
            const raw = await get(ENDPOINT.complaints, 'GET', `/chiefcomplaint/dash-list/${enc(dfn)}?status=1&admissionIen=${numericId}`);
            complaints.push(...list(raw, 'complaints').map((row) => item('complaint', ENDPOINT.complaints, row.child_ien, {
              name: clean(row.complaint_name), type: clean(row.complaint_type), remark: clean(row.remark), status: clean(row.status_id), ...dated(row.date),
            }, assign(row.date))));
          })(),
          (async () => {
            if (!/^\d+$/.test(numericId)) return;
            const raw = await get(ENDPOINT.vitals, 'GET', `/vitals/dash/load/${enc(dfn)}?fromDate=&toDate=&admissionId=${numericId}&range=1`);
            for (const row of list(raw, 'vitals')) {
              if (truthy(row.is_template_data) && /I\/?O|intake|output|fluid|infusion/i.test(text(row.template_name))) continue;
              for (const [name, measurement] of Object.entries(row.measurements || {})) {
                if (!clean(measurement.value) || /^not entered$/i.test(clean(measurement.value))) continue;
                vitals.push(item('vital', ENDPOINT.vitals, measurement.vital_id, {
                  name, value: clean(measurement.value), unit: clean(measurement.unit), abnormal: false,
                  dateTime: dateTime(row.date_time), ...dated(row.date_time),
                }, [episode.id]));
              }
            }
          })(),
        ]);
      }));
      save('diagnoses', ENDPOINT.discovery, diagnoses); save('problems', ENDPOINT.problems, problems);
      save('complaints', ENDPOINT.complaints, complaints); save('vitals', ENDPOINT.vitals, vitals);
    })(),
    (async () => {
      const meds = new Map(), labs = [], rad = [];
      await Promise.all(episodes.map(async (episode) => {
        const body = { dfn, status: '0', visit_id: episode.id, from_date: '', to_date: '' };
        await Promise.all([
          (async () => {
            for (let page = 1; page <= 40; page += 1) {
              const raw = await get(ENDPOINT.meds, 'POST', `/med/list?dfn=${enc(dfn)}`, { ...body, schedule_type: '0', page });
              for (const row of list(raw, 'orders')) {
                const name = clean(row.medication_name), tooltip = clean(row.tooltip);
                const mapped = item('med', ENDPOINT.meds, row.medication_ien, {
                  name, sig: tooltip.startsWith(name) ? tooltip.slice(name.length).trim() : tooltip,
                  status: clean(row.status), ...dated(row.start_date || row.stop_date),
                  startDate: parseSansysDate(row.start_date), startDateRaw: text(row.start_date),
                  stopDate: parseSansysDate(row.stop_date), stopDateRaw: text(row.stop_date),
                  schedule: clean(row.schedule), scheduleType: clean(row.schedule_type), service: clean(row.service),
                  orderedBy: clean(row.ordered_by), duration: clean(row.duration),
                });
                if (!meds.has(mapped.id)) meds.set(mapped.id, { ...mapped, returnedByVisits: [] });
                const existing = meds.get(mapped.id);
                if (!existing.returnedByVisits.includes(episode.id)) existing.returnedByVisits.push(episode.id);
              }
              if (!raw?.data?.pagination?.hasNextPage) break;
              if (page === 40) perEndpoint[ENDPOINT.meds].truncated = true;
            }
          })(),
          (async () => {
            const addLabs = (raw) => labs.push(...list(raw, 'orders').map((row) => item('lab', ENDPOINT.labs, row.orderIen, {
              name: clean(row.itemOrdered), section: clean(row.section), sample: clean(row.sample), status: clean(row.status?.name),
              resultAvailableElsewhere: truthy(row.isResult), ...dated(row.orderDateTime || row.startDate),
            }, assign(row.orderDateTime || row.startDate))));
            const raw = await get(ENDPOINT.labs, 'POST', ENDPOINT.labs, body);
            addLabs(raw);
            if (list(raw, 'orders').length === 100) {
              const statuses = (raw.availableStatuses || []).filter((status) => clean(status.id) && clean(status.id) !== '0');
              if (!statuses.length) perEndpoint[ENDPOINT.labs].truncated = true;
              for (const status of statuses) {
                const split = await get(ENDPOINT.labs, 'POST', ENDPOINT.labs, { ...body, status: text(status.id) });
                addLabs(split);
                if (!split || list(split, 'orders').length >= 100) perEndpoint[ENDPOINT.labs].truncated = true;
              }
            }
          })(),
          (async () => {
            for (let page = 1; ; page += 1) {
              const raw = await get(ENDPOINT.rad, 'POST', ENDPOINT.rad, { ...body, page });
              rad.push(...list(raw, 'orders').map((row) => item('rad', ENDPOINT.rad, row.order_ien, {
                name: clean(row.imaging_procedure), imagingType: clean(row.imaging_type), status: clean(row.status),
                dateTime: dateTime(row.start_date_time || row.exam_date), ...dated(row.start_date_time || row.exam_date),
                resultAvailableElsewhere: truthy(row.actions?.result),
              }, assign(row.start_date_time || row.exam_date))));
              if (!raw?.data?.pagination?.hasNextPage) break;
            }
          })(),
        ]);
      }));
      for (const medication of meds.values()) {
        const ips = medication.returnedByVisits.filter((id) => inpatient.some((episode) => episode.id === id));
        medication.episodeIds = medication.date ? assignEpisodeIds(medication.date, episodes)
          : ips.length === 1 ? ips : /^(UNRELEASED|PENDING)$/i.test(medication.status)
            ? inpatient.filter((episode) => episode.isCurrent).map((episode) => episode.id) : [];
        medication.returnedByVisits.sort();
      }
      save('medications', ENDPOINT.meds, [...meds.values()]); save('labOrders', ENDPOINT.labs, labs); save('radOrders', ENDPOINT.rad, rad);
    })(),
    (async () => {
      const headers = new Map(), headerAddendums = new Map();
      await Promise.all([...episodes.map((episode) => episode.id), ''].map(async (visit_id) => {
        for (let offset = 0; ;) {
          const raw = await get(ENDPOINT.notes, 'POST', ENDPOINT.notes, {
            patient_dfn: dfn, duz: 1, limit: 100, offset, date_from: '', date_to: '', search_text: '', status_filter: '', visit_id,
          });
          const rows = Array.isArray(raw?.data) ? raw.data : [];
          for (const row of rows) {
            const mapped = item('note', ENDPOINT.notes, row.note_ien, {
              noteIen: clean(row.note_ien), title: clean(row.note_title), dateTime: dateTime(row.date_of_entry),
              ...dated(row.date_of_entry), author: clean(row.author_name), status: clean(row.status_name), lines: [], text: '',
            });
            if (isNonBcma(mapped)) { mapped.author = ''; mapped.nonBcma = true; }
            if (!headers.has(mapped.id)) headers.set(mapped.id, mapped);
            headerAddendums.set(mapped.id, [...new Set([...(headerAddendums.get(mapped.id) || []), ...addendumLines(row.addendums)])]);
            const note = headers.get(mapped.id);
            if (visit_id && !note.episodeIds.includes(visit_id)) note.episodeIds.push(visit_id);
          }
          const total = Number(raw?.total_records ?? rows.length);
          if (!raw || offset + rows.length >= total) break;
          if (!rows.length) { perEndpoint[ENDPOINT.notes].truncated = true; break; }
          offset += rows.length;
        }
      }));
      record.notes = [...headers.values()].sort((a, b) => a.id.localeCompare(b.id));
      for (const note of record.notes) note.episodeIds = narrowNoteEpisodes(note.dateTime || note.date, note.episodeIds, episodes);
      perEndpoint[ENDPOINT.notes].rows = headers.size;
      record.coverage.notes.headers = headers.size;
      let cursor = 0, completed = 0;
      onProgress({ stage: 'note-details', completed, total: headers.size });
      const worker = async () => {
        while (cursor < record.notes.length) {
          const note = record.notes[cursor++];
          const raw = await get(ENDPOINT.detail, 'GET', `/clinical-notes/view/${enc(note.noteIen)}`);
          if (!raw || !Array.isArray(raw.data?.content)) {
            record.coverage.notes.failed += 1;
            if (raw) { perEndpoint[ENDPOINT.detail].ok = false; perEndpoint[ENDPOINT.detail].error = 'Sansys note detail did not contain a content array.'; }
          } else {
            const addendums = [...new Set([...headerAddendums.get(note.id), ...addendumLines(raw.data.addendums)])];
            note.lines = [...flattenNoteContent(raw.data.content), ...addendums];
            if (isNonBcma({ ...note, text: note.lines.join('\n') })) {
              note.nonBcma = true;
              note.lines = withoutStaffLines(note.lines);
              note.author = '';
            }
            note.text = note.lines.join('\n');
            record.coverage.notes.bodies += 1;
            if (!note.text) record.coverage.notes.empty += 1;
            perEndpoint[ENDPOINT.detail].rows += 1;
          }
          note.episodeIds.sort();
          onProgress({ stage: 'note-details', completed: ++completed, total: headers.size });
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, headers.size) }, worker));
    })(),
  ]);
  return record;
}
