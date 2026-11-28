import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { clearSansysCaches } from '../server/sansys.js';

const originalFetch = globalThis.fetch;
let fetchCalls;

function jsonResponse(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

function sansysFixtureFetch(input, options = {}) {
  const url = new URL(String(input));
  const method = options.method || 'GET';
  const body = options.body ? JSON.parse(options.body) : {};
  fetchCalls.push(`${method} ${url.pathname}`);

  if (url.pathname === '/diagnosis/dash/list' && method === 'POST' && body.dfn === 'EXPLICIT-EPISODE' && !body.visit_id) {
    return jsonResponse({ success: true, data: { visits: { ipVisits: [{ id: '0', name: 'Select IP Visit' }] } } });
  }
  if (url.pathname === '/patientHome/load-demographics/EXPLICIT-EPISODE') {
    return jsonResponse({ success: true, data: { lfname: 'Explicit', llname: 'Episode', lsex: 'Male', lage: '50' } });
  }
  if (url.pathname === '/allergies/dashboard-list/EXPLICIT-EPISODE') {
    return jsonResponse({ success: true, status: 'No Allergy Assessment', data: [] });
  }

  if (url.pathname === '/diagnosis/dash/list' && method === 'POST' && body.dfn === 'PAT123456' && !body.visit_id) {
    return jsonResponse({ success: true, data: {
      default_visit: '2-2026',
      visits: {
        ipVisits: [{ id: '0', name: 'Select IP Visit' }],
        opVisits: [
          { id: '0', name: 'Select OP Visit' },
          { id: '2-2026', name: '04 FEB, 2026 10:00 - OUTPATIENT CLINIC' },
        ],
      },
    } });
  }
  if (url.pathname === '/patientHome/load-demographics/PAT123456') {
    return jsonResponse({ success: true, data: { lfname: 'Outpatient', llname: 'Profile', lsex: 'Female', lage: '40' } });
  }
  if (url.pathname === '/allergies/dashboard-list/PAT123456') {
    return jsonResponse({ success: true, status: 'No Allergy Assessment', data: [] });
  }

  if (url.pathname === '/diagnosis/dash/list' && method === 'POST' && body.dfn === 'MIXED-PROFILE' && !body.visit_id) {
    return jsonResponse({ success: true, data: {
      default_visit: '1-2026',
      visits: {
        ipVisits: [
          { id: '1-2026', name: '10 JAN, 2026 10:00 - IP WARD' },
          { id: '1-2025', name: '02 JAN, 2025 10:00 - IP WARD' },
        ],
        opVisits: [{ id: '2-2026', name: '05 JAN, 2026 10:00 - OP CLINIC' }],
      },
    } });
  }
  if (url.pathname === '/patientHome/load-demographics/MIXED-PROFILE') {
    return jsonResponse({ success: true, data: { lfname: 'Mixed', llname: 'Profile', lsex: 'Female', lage: '40' } });
  }
  if (url.pathname === '/allergies/dashboard-list/MIXED-PROFILE') {
    return jsonResponse({ success: true, status: 'No Allergy Assessment', data: [] });
  }

  if (url.pathname === '/diagnosis/dash/list' && method === 'POST' && !body.visit_id) {
    return jsonResponse({ success: true, data: {
      default_visit: '1-2025',
       visits: { ipVisits: [
         { id: '0', name: 'Invalid non-episode' },
         { id: '1-2025', name: '12 JAN 2025 11:00 - MEDICAL WARD' },
         { id: '1-2024', name: '03 MAY 2024 09:00 - SURGICAL WARD' },
         { id: '2023', name: '17 NOV 2023 08:00 - MEDICAL WARD' },
      ] },
      diagnoses: [],
    } });
  }
  if (url.pathname === '/patientHome/load-demographics/TEST-PROFILE-1') {
    return jsonResponse({ success: true, data: { lfname: 'Sample', llname: 'Patient', lsex: 'Female', lage: '42', cpPID: 'TEST-UHID', cpIPNo: 'IP-1', admdt: '2025-01-12' } });
  }
  if (url.pathname === '/allergies/dashboard-list/TEST-PROFILE-1') {
    return jsonResponse({ success: true, status: 'Known allergies', data: [{ allergy: 'Example allergen', natureOfReaction: 'Drug', symptoms: 'Rash', date: '2024-01-01' }] });
  }
  if (url.pathname === '/clinical-notes/list' && method === 'POST') {
    assert.equal(body.visit_id, '1-2025');
    return jsonResponse({ success: true, total_records: 1, data: [{ note_ien: 'NOTE-1', note_title: 'Ward review', date_of_entry: '12 JAN 2025', status_name: 'SIGNED', author_name: 'Clinician' }] });
  }
  if (url.pathname === '/clinical-notes/view/NOTE-1') {
    return jsonResponse({ success: true, data: {
      content: [{ questions: [{ question: 'Assessment', answer: 'Recorded findings.' }, { question: 'Smoking history', answer: 'Former smoker' }, { question: 'Family history', answer: 'Father: hypertension' }, { question: 'Alcohol', answer: '' }] }],
      patient_objects: { medications: [{ medication_name: 'Note-only medication', status: 'ACTIVE', route: 'ORAL' }] },
    } });
  }
  if (url.pathname === '/lab/list') return jsonResponse({ success: true, data: { orders: [
    { orderIen: 'LAB-1', itemOrdered: 'CBC', orderDateTime: '2025-01-12', status: { name: 'COMPLETED' }, isResult: true, results: [{ name: 'Platelets', value: '80', unit: '10^9/L', dateTime: '2025-01-12 14:00', referenceRange: '150–450', flag: 'LOW' }] },
    { itemOrdered: 'Result-marked order without values', orderDateTime: '2025-01-13', isResult: true },
    { itemOrdered: 'Old CBC', orderDateTime: '2024-01-12', status: { name: 'COMPLETED' } },
  ] } });
  if (url.pathname === '/rad/cpoe-list') return jsonResponse({ success: true, data: { orders: [] } });
  if (url.pathname.startsWith('/vitals/dash/load/')) return jsonResponse({ success: true, data: { vitals: [{ date_time: '2025-01-12 10:00', measurements: { 'BLOOD PRESSURE': { value: '124/78', unit: 'mmHg' }, PULSE: { value: '72' } } }], admissions: [] } });
  if (url.pathname === '/problems/dash-list') return jsonResponse({ success: true, data: { problems: [{ problem: 'Recorded problem', status: 'ACTIVE', dateOnset: '2020-01-01' }] } });
  if (url.pathname === '/diagnosis/dash/list' && body.visit_id) return jsonResponse({ success: true, data: { diagnoses: [{ diagnosis: 'Recorded diagnosis', isPrimary: true, type: 'Primary', dateEntered: '2025-01-12' }] } });
  if (url.pathname === '/chiefcomplaint/dash-list/TEST-PROFILE-1') return jsonResponse({ success: true, data: { complaints: [{ complaint_name: 'Headache', complaint_type: 'Chief Complaint', remark: 'Recorded complaint', date: '2025-01-12' }] } });
  if (url.pathname === '/med/list') return jsonResponse({ success: true, data: { orders: [
    { medication_name: 'Endpoint medication', status: 'ACTIVE', route: 'ORAL', start_date: '2025-01-12' },
    { medication_name: 'Old medication', status: 'ACTIVE', route: 'ORAL', start_date: '2024-01-12' },
  ] } });
  throw new Error(`Unexpected Sansys fixture request: ${method} ${url.pathname}`);
}

beforeEach(() => {
  clearSansysCaches();
  fetchCalls = [];
  globalThis.fetch = sansysFixtureFetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('profile API builds episodes from Sansys discovery and ignores invalid visit rows', async () => {
  const response = await request(createApp()).get('/api/patients/TEST-PROFILE-1/shell');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.episodes.map((episode) => episode.id), ['1-2025', '1-2024', '2023']);
  assert.equal(response.body.episodeId, '1-2025');
  assert.equal(response.body.demographics.firstName, 'Sample');
  assert.equal(response.body.allergies.items[0].allergy, 'Example allergen');
});

test('profile API loads selected episode collections, notes, and source provenance', async () => {
  const response = await request(createApp()).get('/api/patients/TEST-PROFILE-1?episodeId=1-2025');
  assert.equal(response.status, 200);
  assert.equal(response.body.episodeId, '1-2025');
  assert.equal(response.body.diagnoses[0].diagnosis, 'Recorded diagnosis');
  assert.equal(response.body.medications.length, 2);
  assert.ok(response.body.medications.some((item) => item.medication === 'Note-only medication' && item.needsVerification));
  assert.equal(response.body.notes[0].content[0], 'Assessment: Recorded findings.');
  assert.equal(response.body.labOrders[0].name, 'CBC');
  assert.equal(response.body.labOrders[0].results[0].value, '80');
  assert.equal(response.body.labOrders[0].results[0].dateTime, '2025-01-12 14:00');
  assert.equal(response.body.labOrders[0].provenance[0].recordId, 'LAB-1');
  assert.equal(response.body.labOrders[1].isResultAvailable, true);
  assert.deepEqual(response.body.labOrders[1].results, []);
  assert.equal(response.body.backgroundHistory[0].value, 'Former smoker');
  assert.equal(response.body.backgroundHistory[1].category, 'Family history');
  assert.equal(response.body.backgroundHistory.length, 2);
  assert.equal(response.body.backgroundHistory[0].date, '12 JAN 2025');
  assert.ok(!response.body.labOrders.some((item) => item.name === 'Old CBC'));
  assert.ok(!response.body.medications.some((item) => item.medication === 'Old medication'));
  assert.equal(response.body.vitals[0].measurements.find((item) => item.name === 'BLOOD PRESSURE').value, '124/78');
  assert.ok(response.body.diagnoses[0].provenance[0].endpoint.includes('/diagnosis/dash/list'));
  assert.ok(fetchCalls.some((call) => call === 'GET /clinical-notes/view/NOTE-1'));
});

test('profile API honors an EHR-provided episode when discovery only has the placeholder visit', async () => {
  const response = await request(createApp()).get('/api/patients/EXPLICIT-EPISODE/shell?episodeId=1-7788');
  assert.equal(response.status, 200);
  assert.equal(response.body.episodeId, '1-7788');
  assert.deepEqual(response.body.episodes.map((episode) => episode.id), ['1-7788']);
  assert.equal(response.body.episodes[0].admissionId, '7788');
});

test('profile API includes PAT123456 outpatient episodes when it has no inpatient visits', async () => {
  const response = await request(createApp()).get('/api/patients/PAT123456/shell');
  assert.equal(response.status, 200);
  assert.equal(response.body.episodeId, '2-2026');
  assert.deepEqual(response.body.episodes.map((episode) => episode.id), ['2-2026']);
  assert.equal(response.body.episodes[0].visitType, 'outpatient');
});

test('profile API keeps date windows separate for inpatient and outpatient episodes', async () => {
  const response = await request(createApp()).get('/api/patients/MIXED-PROFILE/shell');
  assert.equal(response.status, 200);
  const inpatient = response.body.episodes.filter((episode) => episode.visitType === 'inpatient');
  const outpatient = response.body.episodes.filter((episode) => episode.visitType === 'outpatient');
  assert.equal(inpatient[0].dateTo, '');
  assert.equal(inpatient[1].dateTo, '2026-01-09');
  assert.equal(outpatient[0].dateTo, '');
});

test('three same-type visits end at the nearest next visit, not the newest visit', async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/diagnosis/dash/list') return jsonResponse({ data: { visits: { opVisits: [
      { id: '2-new', name: '02 NOV 2026 10:00 - OP' },
      { id: '2-mid', name: '10 JUN 2026 10:00 - OP' },
      { id: '2-old', name: '23 MAR 2026 10:00 - OP' },
    ] } } });
    if (url.pathname.startsWith('/patientHome/')) return jsonResponse({ data: {} });
    if (url.pathname.startsWith('/allergies/')) return jsonResponse({ data: [] });
    throw new Error('Unexpected source request');
  };
  const response = await request(createApp()).get('/api/patients/THREE-SAME-TYPE/shell');
  assert.equal(response.status, 200);
  assert.equal(response.body.episodes.find((episode) => episode.id === '2-old').dateTo, '2026-06-09');
  assert.equal(response.body.episodes.find((episode) => episode.id === '2-mid').dateTo, '2026-11-01');
});

test('same-day sibling visits share a bounded date fallback instead of reopening older episodes', async () => {
  globalThis.fetch = async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === '/diagnosis/dash/list') return jsonResponse({ data: { visits: { ipVisits: [
      { id: '1-june22', name: '22 JUN 2026 10:00 - IP' },
      { id: '1-june3a', name: '03 JUN 2026 20:56 - IP' },
      { id: '1-june3b', name: '03 JUN 2026 20:57 - IP' },
    ] } } });
    return jsonResponse({ data: {} });
  };
  const response = await request(createApp()).get('/api/patients/SIBLING-DATES/shell');
  assert.equal(response.status, 200);
  assert.ok(response.body.episodes.filter((episode) => episode.startDate === '2026-06-03').every((episode) => episode.dateTo === '2026-06-21'));
  assert.equal(response.body.episodes[0].startDateTime, '2026-06-22T10:00');
  assert.equal(response.body.episodes[1].startDateTime, '2026-06-03T20:57');
});

test('historical medication absence discloses later-date source orders excluded by the fallback window', async () => {
  globalThis.fetch = async (input, options) => {
    const path = new URL(String(input)).pathname;
    if (path === '/clinical-notes/list') return jsonResponse({ data: [], total_records: 0 });
    if (path === '/med/list') return jsonResponse({ data: { orders: [{ medication_name: 'Later source medicine', start_date: '04 NOV 2026 15:07', status: 'PENDING' }] } });
    return sansysFixtureFetch(input, options);
  };
  const response = await request(createApp()).get('/api/patients/TEST-PROFILE-1?episodeId=1-2024&includeNoteDetails=false');
  assert.equal(response.status, 200);
  assert.equal(response.body.medications.length, 0);
  assert.equal(response.body.medicationCoverage.returnedOrders, 1);
  assert.equal(response.body.medicationCoverage.excludedOutsideWindow, 1);
});

test('lightweight episode requests fetch no note details and concurrent identical requests share upstream work', async () => {
  const [first, second] = await Promise.all([request(createApp()).get('/api/patients/TEST-PROFILE-1?episodeId=1-2025&includeNoteDetails=false'), request(createApp()).get('/api/patients/TEST-PROFILE-1?episodeId=1-2025&includeNoteDetails=false')]);
  assert.equal(first.status, 200); assert.equal(second.status, 200);
  assert.equal(fetchCalls.filter((call) => call === 'POST /lab/list').length, 1);
  assert.equal(fetchCalls.filter((call) => call.startsWith('GET /clinical-notes/view/')).length, 0);
  assert.equal(first.body.noteCoverage.loadedDetails, 0);
});

test('repeated upstream note pages terminate rather than looping forever', async () => {
  let pages = 0;
  globalThis.fetch = async (input, options) => {
    if (new URL(String(input)).pathname === '/clinical-notes/list') {
      pages += 1;
      return jsonResponse({ total_records: 1000, data: Array.from({ length: 25 }, (_, index) => ({ note_ien: String(index), note_title: 'Repeated source page', date_of_entry: '2025-01-12' })) });
    }
    return sansysFixtureFetch(input, options);
  };
  const response = await request(createApp()).get('/api/patients/TEST-PROFILE-1?episodeId=1-2025&includeNoteDetails=false');
  assert.equal(response.status, 200);
  assert.equal(pages, 2);
  assert.equal(response.body.notes.length, 25);
});

test('note enrichment reuses initial endpoint records and returns disclosed bounded detail coverage', async () => {
  await request(createApp()).get('/api/patients/TEST-PROFILE-1?episodeId=1-2025&includeNoteDetails=false');
  const response = await request(createApp()).get('/api/patients/TEST-PROFILE-1?episodeId=1-2025&includeNoteDetails=true&noteDetailLimit=1');
  assert.equal(response.status, 200);
  assert.equal(fetchCalls.filter((call) => call === 'POST /lab/list').length, 1);
  assert.equal(fetchCalls.filter((call) => call === 'POST /clinical-notes/list').length, 1);
  assert.equal(fetchCalls.filter((call) => call === 'GET /clinical-notes/view/NOTE-1').length, 1);
  assert.equal(response.body.noteCoverage.detailLimit, 1);
  assert.equal(response.body.noteCoverage.headerLimit, 200);
  assert.ok(response.body.medications.some((item) => item.medication === 'Note-only medication'));
});

test('ISO timestamps do not bypass closed-episode date filtering', async () => {
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    if (url.pathname === '/clinical-notes/list') return jsonResponse({ data: [], total_records: 0 });
    if (url.pathname === '/lab/list') return jsonResponse({ data: { orders: [
      { itemOrdered: 'Within window', orderDateTime: '2024-06-01T10:00:00Z' },
      { itemOrdered: 'After window', orderDateTime: '2025-01-12T10:00:00Z' },
    ] } });
    return sansysFixtureFetch(input, options);
  };
  const response = await request(createApp()).get('/api/patients/TEST-PROFILE-1?episodeId=1-2024');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.labOrders.map((item) => item.name), ['Within window']);
});

test('closed historical episodes retain pre-existing problems but exclude later onset dates', async () => {
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    if (url.pathname === '/clinical-notes/list') return jsonResponse({ success: true, total_records: 0, data: [] });
    if (url.pathname === '/problems/dash-list') return jsonResponse({ success: true, data: { problems: [
      { problem: 'Pre-existing problem', status: 'ACTIVE', dateOnset: '2020-01-01' },
      { problem: 'Later problem', status: 'ACTIVE', dateOnset: '2026-09-28' },
    ] } });
    return sansysFixtureFetch(input, options);
  };
  const response = await request(createApp()).get('/api/patients/TEST-PROFILE-1?episodeId=1-2024&includeNoteDetails=false');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.problems.map((problem) => problem.problem), ['Pre-existing problem']);
});

test('profile API rejects writes and converts upstream failures to a clear 502', async () => {
  const write = await request(createApp()).post('/api/patients/TEST-PROFILE-1').send({});
  assert.equal(write.status, 405);
  assert.equal(fetchCalls.length, 0);

  globalThis.fetch = async () => jsonResponse({ error: 'unavailable' }, 500);
  const response = await request(createApp()).get('/api/patients/TEST-PROFILE-FAIL/shell');
  assert.equal(response.status, 502);
  assert.match(response.body.error, /HTTP 500/);
});

test('profile API supports deployment beneath an EHR URL prefix', async () => {
  const previous = process.env.APP_BASE_PATH;
  process.env.APP_BASE_PATH = '/patient-profile/';
  try {
    const response = await request(createApp()).get('/patient-profile/api/health');
    assert.equal(response.status, 200);
    assert.equal(response.body.service, 'patient-episode-profile');
  } finally {
    if (previous === undefined) delete process.env.APP_BASE_PATH;
    else process.env.APP_BASE_PATH = previous;
  }
});

test('longitudinal endpoint fetches selected server-side episodes and reports coverage', async () => {
  const originalKey = process.env.BHARATCODE_API_KEY;
  process.env.BHARATCODE_API_KEY = 'fixture-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/chat/completions')) {
      const body = JSON.parse(options.body);
      assert.match(body.messages[1].content, /Overall clinical story/);
      assert.match(body.messages[1].content, /Former smoker/);
      assert.match(body.messages[1].content, /Platelets/);
      const sections = ['Overall clinical story', 'Dated clinical timeline', 'Condition and investigation trends', 'Medication course', 'Recorded background', 'Monitoring considerations'].map((title, index) => ({ title, items: [index === 0 ? 'Dated recorded story.' : 'Not recorded in supplied records.'] }));
      return jsonResponse({ choices: [{ message: { content: JSON.stringify({ sections }) } }] });
    }
    return sansysFixtureFetch(url, options);
  };
  try {
    const response = await request(createApp()).post('/api/patients/TEST-PROFILE-1/longitudinal-summary').send({ episodeIds: ['1-2025'] });
    assert.equal(response.status, 200);
    assert.match(response.body.summary, /Dated recorded story/);
    assert.equal(response.body.coverage.summarizedEpisodes, 1);
    assert.equal(response.body.backgroundHistory[0].value, 'Former smoker');
    assert.deepEqual(response.body.coverage.failedEpisodes, []);
  } finally {
    if (originalKey === undefined) delete process.env.BHARATCODE_API_KEY;
    else process.env.BHARATCODE_API_KEY = originalKey;
  }
});
