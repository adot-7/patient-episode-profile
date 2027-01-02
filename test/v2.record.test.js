import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';
import { request, clearSansysClientCaches } from '../server/sansysClient.js';
import { fetchPatientRecord, parseSansysDate, assignEpisodeIds, flattenNoteContent } from '../server/patientRecord.js';
import { createApp } from '../server/app.js';

// Fake Sansys host without a path prefix, so routes match the endpoint paths directly.
process.env.SANSYS_BASE_URL = 'http://sansys.test';
const originalFetch = globalThis.fetch;
let calls;
const response = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => structuredClone(data) });
const fixture = (path) => JSON.parse(readFileSync(new URL(`./fixtures/raw/${path}.json`, import.meta.url), 'utf8'));

function fixtureFetch(input, options = {}) {
  const url = new URL(input);
  const body = options.body ? JSON.parse(options.body) : {};
  const call = { url, body, options };
  calls.push(call);
  const path = url.pathname;
  if (path.startsWith('/lab/results-list/')) return response({ data: [] });
  if (path === '/coversheet/reports/medication-administration') return response({ data: { columns: [], rows: [] } });
  const dfn = body.dfn || body.patient_dfn || path.match(/PAT\d+/)?.[0];
  if (path === '/diagnosis/dash/list' && body.visit_id === '') return response(fixture(`${dfn}.discovery`));
  if (path.startsWith('/patientHome/')) return response(fixture(`${dfn}.demo`));
  if (path.startsWith('/allergies/')) return response(fixture(`${dfn}.allergies`));
  if (path.startsWith('/clinical-notes/view/')) {
    const ien = path.split('/').at(-1);
    return response(/^4695058[1-4]$/.test(ien) ? fixture(`PAT200005/notes/${ien}`) : { data: { content: [], addendums: [] } });
  }
  let visit = body.visit_id || 'ALL';
  let endpoint = ({ '/diagnosis/dash/list': 'diag', '/problems/dash-list': 'problems', '/med/list': 'med', '/lab/list': 'lab', '/rad/cpoe-list': 'rad', '/clinical-notes/list': 'notes' })[path];
  if (path.startsWith('/chiefcomplaint/')) {
    endpoint = 'cc';
    assert.equal(url.searchParams.get('status'), '1');
    assert.match(url.searchParams.get('admissionIen'), /^\d+$/);
    visit = `1-${url.searchParams.get('admissionIen')}`;
  }
  if (path.startsWith('/vitals/')) {
    endpoint = 'vitals';
    assert.match(url.searchParams.get('admissionId'), /^\d+$/);
    visit = `1-${url.searchParams.get('admissionId')}`;
  }
  assert.ok(endpoint, `Unrouted request: ${path}`);
  const raw = fixture(`${dfn}/${visit}.${endpoint}`);
  if (endpoint === 'med') {
    assert.equal(url.searchParams.get('dfn'), body.dfn);
    assert.equal(body.schedule_type, '0');
  }
  if (endpoint === 'med' || endpoint === 'rad') {
    assert.ok(body.page >= 1);
    if (body.page > 1) {
      assert.equal(body.page, 2, 'must stop when hasNextPage is false');
      const extra = endpoint === 'med'
        ? { medication_ien: 'synthetic-page-2', medication_name: 'Page two med', start_date: '2026-12-01', status: 'ACTIVE' }
        : { order_ien: 'synthetic-page-2', imaging_procedure: 'Page two scan', start_date_time: '2026-12-01' };
      return response({ data: { orders: [extra], pagination: { currentPage: 2, hasNextPage: false } } });
    }
  }
  if (endpoint === 'lab' && body.status !== '0') {
    raw.orders = raw.orders.filter((row) => String(row.status.id) === body.status);
    if (body.status === '6') raw.orders.push({ orderIen: 'recovered-by-status', itemOrdered: 'Recovered order', orderDateTime: '2026-12-01', status: { id: 6, name: 'ACTIVE' }, isResult: true });
  }
  if (endpoint === 'notes') {
    raw.data = raw.data.slice(body.offset, body.offset + body.limit);
    raw.fetched_records = raw.data.length;
  }
  return response(raw);
}

beforeEach(() => {
  clearSansysClientCaches();
  calls = [];
  globalThis.fetch = fixtureFetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  clearSansysClientCaches();
});

test('PAT200005 normalizes episodes, orders, allergies, notes and excludes metadata PII', async () => {
  const progress = [];
  const record = await fetchPatientRecord('PAT200005', { onProgress: (value) => progress.push(value) });
  assert.equal(record.episodes.length, 2);
  assert.deepEqual(record.episodes.map((e) => e.number), [1, 2]);
  assert.equal(record.episodes.find((e) => e.visitType === 'inpatient').isCurrent, true);
  assert.equal(record.episodes.find((e) => e.visitType === 'outpatient').isCurrent, false);
  assert.equal(record.episodes[0].location, 'MAX-SMART WARD F1');
  assert.equal(record.episodes[0].startDate, '2026-12-07');
  assert.equal(record.medications.length, 6);
  for (const med of record.medications) {
    assert.deepEqual(med.episodeIds, ['1-19556254']);
    assert.deepEqual(med.returnedByVisits, ['1-19556254']);
    assert.equal(med.source.type, 'endpoint');
  }
  assert.equal(record.medications.find((m) => m.name.startsWith('BICALPRO')).sig, '2.25gm PO BID(08&20HRS) Take after meals');
  assert.equal(record.allergies.assessment, 'recorded');
  assert.equal(record.allergies.items[0].allergen, 'DACARBAZINE');
  assert.equal(record.allergies.items[0].date, '2026-12-20');
  assert.equal(record.allergies.items[0].dateRaw, '12/20/2026, 4:48:00 AM');
  assert.equal(record.vitals.length, 0);
  assert.equal(record.notes.length, 4);
  assert.deepEqual(record.notes.filter((note) => note.text).map((note) => note.text).sort(), [
    'Procedure: we gave 1000mg paracetamol.',
    'Date of Surgery: 2026-12-07\nFindings: the patient has developed an allergy to paracetamol medication',
  ].sort());
  assert.deepEqual(record.coverage.notes, { headers: 4, bodies: 4, empty: 2, failed: 0 });
  assert.equal(progress.at(-1).completed, 4);
  assert.equal(progress.at(-1).total, 4);
  assert.equal(record.demographics.dob, '1984-08-22');
  assert.deepEqual(Object.keys(record.demographics).sort(), ['name', 'sex', 'age', 'dob', 'uhid', 'ipNo', 'ward', 'admitDate', 'status'].sort());
  assert.doesNotMatch(JSON.stringify(record), /0000000000|FIXTURE-REDACTED|patient_name|patient_address|patient_objects/);
  assert.equal(calls.filter((c) => c.url.pathname.startsWith('/chiefcomplaint/')).length, 1);
  assert.equal(calls.filter((c) => c.url.pathname.startsWith('/vitals/')).length, 1);
  assert.equal(calls.filter((c) => c.url.pathname.startsWith('/clinical-notes/view/')).length, 4);
  assert.ok(calls.some((c) => c.url.pathname === '/clinical-notes/list' && c.body.visit_id === ''));
  assert.ok(calls.every((c) => !c.body.page || c.body.page === 1));
});

test('PAT200004 ignores the allergy assessment placeholder', async () => {
  const record = await fetchPatientRecord('PAT200004');
  assert.deepEqual(record.allergies, { assessment: 'not-assessed', items: [] });
});

test('PAT123456 paginates meds/rad, splits capped labs, dedupes and uses only numeric IP admissions', async () => {
  const record = await fetchPatientRecord('PAT123456');
  assert.equal(record.episodes.length, 5);
  assert.ok(record.medications.some((m) => m.id === 'med:synthetic-page-2'));
  assert.ok(record.radOrders.some((m) => m.id === 'rad:synthetic-page-2'));
  assert.equal(record.medications.filter((m) => m.id === 'med:synthetic-page-2').length, 1);
  assert.ok(record.labOrders.some((m) => m.id === 'lab:recovered-by-status'));
  assert.equal(record.coverage.perEndpoint['/lab/list'].truncated, false);
  assert.ok(calls.some((c) => c.url.pathname === '/lab/list' && c.body.status === '6'));
  assert.ok(calls.some((c) => c.url.pathname === '/med/list' && c.body.page === 2));
  assert.ok(calls.some((c) => c.url.pathname === '/rad/cpoe-list' && c.body.page === 2));
  assert.ok(calls.every((c) => !c.body.page || c.body.page <= 2));
  for (const path of ['/chiefcomplaint/', '/vitals/']) {
    const admissions = calls.filter((c) => c.url.pathname.startsWith(path)).map((c) => c.url.searchParams.get(path === '/vitals/' ? 'admissionId' : 'admissionIen')).sort();
    assert.deepEqual(admissions, ['1', '9013']);
  }
  for (const row of record.diagnoses) assert.ok(row.episodeIds[0].startsWith('1-'));
  assert.ok(record.diagnoses.some((row) => row.code === '117.3'));
  assert.ok(record.problems.every((row) => row.dateKind === 'onset'));
  assert.equal(record.allergies.assessment, 'recorded', 'real rows override NKA');
  assert.equal(record.allergies.items.length, 6);
  assert.ok(record.vitals.every((row) => row.abnormal === false && row.id.startsWith('vital:')));
  assert.ok(record.labOrders.filter((row) => row.resultAvailableElsewhere).length);
  assert.ok(record.labOrders.every((row) => !('results' in row) && !('isResult' in row)));
});

test('lab splits still at 100 and medications still paginating at page 40 mark truncation', async () => {
  globalThis.fetch = (input, options) => {
    const path = new URL(input).pathname, body = options?.body ? JSON.parse(options.body) : {};
    if (path === '/lab/list') {
      calls.push({ url: new URL(input), body });
      return response({ orders: Array.from({ length: 100 }, (_, n) => ({ orderIen: n + 1, itemOrdered: `Lab ${n}`, status: { name: 'ACTIVE' } })), availableStatuses: [{ id: '0' }, { id: '6' }] });
    }
    if (path === '/med/list') {
      calls.push({ url: new URL(input), body });
      return response({ data: { orders: [{ medication_ien: 'kept', medication_name: 'Keep me' }], pagination: { hasNextPage: true } } });
    }
    return fixtureFetch(input, options);
  };
  const record = await fetchPatientRecord('PAT200004');
  assert.equal(record.coverage.perEndpoint['/lab/list'].truncated, true);
  assert.equal(record.coverage.perEndpoint['/med/list'].truncated, true);
  assert.equal(record.medications.length, 1);
  assert.deepEqual(record.medications[0].episodeIds, ['1-19556253']);
  assert.equal(Math.max(...calls.filter((c) => c.url.pathname === '/med/list').map((c) => c.body.page)), 40);
});

test('optional endpoint and note detail failures preserve other records and coverage; discovery is required', async () => {
  globalThis.fetch = (input, options) => {
    const path = new URL(input).pathname;
    if (path === '/med/list' || path.endsWith('/46950581')) return response({}, 503);
    return fixtureFetch(input, options);
  };
  const record = await fetchPatientRecord('PAT200005');
  assert.equal(record.medications.length, 0);
  assert.equal(record.allergies.items.length, 1);
  assert.equal(record.coverage.perEndpoint['/med/list'].ok, false);
  assert.match(record.coverage.perEndpoint['/med/list'].error, /503/);
  assert.equal(record.coverage.notes.failed, 1);
  assert.equal(record.notes.length, 4);
  assert.equal(record.coverage.perEndpoint['/clinical-notes/view/:ien'].ok, false);
  globalThis.fetch = async () => response({}, 503);
  await assert.rejects(fetchPatientRecord('MISSING'), /503/);
});

test('request dedupes in flight, caches for 60 seconds, and fresh bypasses and refreshes it', async () => {
  let count = 0;
  globalThis.fetch = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    return response({ version: ++count });
  };
  const [a, b] = await Promise.all([request('GET', '/cache-test'), request('GET', '/cache-test')]);
  assert.deepEqual(a, b);
  assert.equal(count, 1);
  a.version = 100;
  assert.equal((await request('GET', '/cache-test')).version, 1);
  assert.equal((await request('GET', '/cache-test', undefined, { fresh: true })).version, 2);
  assert.equal((await request('GET', '/cache-test')).version, 2);
  const now = Date.now;
  Date.now = () => now() + 60_001;
  try { assert.equal((await request('GET', '/cache-test')).version, 3); }
  finally { Date.now = now; }
});

test('request retries network/5xx twice, does not retry 4xx/invalid JSON and applies timeout', async () => {
  for (const mode of ['network', 'server']) {
    let count = 0;
    globalThis.fetch = async (_url, options) => {
      assert.ok(options.signal instanceof AbortSignal);
      if (++count < 3) {
        if (mode === 'network') throw new TypeError('fetch failed');
        return response({}, 500);
      }
      return response({ ok: true });
    };
    await request('GET', `/retry-${mode}`);
    assert.equal(count, 3);
  }
  for (const mode of ['client', 'json']) {
    let count = 0;
    globalThis.fetch = async () => {
      count += 1;
      return mode === 'client' ? response({}, 404) : { ok: true, json: async () => { throw new SyntaxError(); } };
    };
    await assert.rejects(request('GET', `/bad-${mode}`));
    assert.equal(count, 1);
  }
  const previous = process.env.SANSYS_TIMEOUT_MS;
  process.env.SANSYS_TIMEOUT_MS = '5';
  let attempts = 0;
  globalThis.fetch = (_url, options) => new Promise((_resolve, reject) => {
    attempts += 1;
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  });
  // Keep the test process alive while AbortSignal's unref'ed timer runs.
  const timer = setInterval(() => {}, 100);
  try {
    await assert.rejects(request('GET', '/timeout'), { name: 'TimeoutError' });
    assert.equal(attempts, 3);
  } finally {
    clearInterval(timer);
    if (previous === undefined) delete process.env.SANSYS_TIMEOUT_MS;
    else process.env.SANSYS_TIMEOUT_MS = previous;
  }
});

test('fresh propagates through every record request and the HTTP route', async () => {
  const app = createApp();
  // Invoke the registered Express handler without opening a listening socket.
  const api = app._router.stack.find((layer) => layer.handle?.stack?.some((inner) => inner.route)).handle;
  const route = api.stack.find((layer) => layer.route?.path === '/patients/:dfn/record').route;
  assert.equal(route.methods.get, true);
  const invoke = async (fresh) => {
    let result;
    await route.stack[0].handle({ params: { dfn: 'PAT200005' }, query: { fresh } }, { json: (value) => { result = value; } }, (error) => { throw error; });
    return result;
  };
  assert.equal((await invoke('false')).notes.length, 4);
  const initialCalls = calls.length;
  await fetchPatientRecord('PAT200005');
  assert.equal(calls.length, initialCalls);
  await invoke('true');
  assert.equal(calls.length, initialCalls * 2);
});

test('calendar parsing handles endpoint formats and date windows prefer IP on ties', () => {
  for (const value of ['14 DEC 2026 20:00', '14 DEC, 2026 11:11', '14 Dec 2026 @ 16:34']) assert.equal(parseSansysDate(value), '2026-12-14');
  assert.equal(parseSansysDate('12/20/2026, 4:48:00 AM'), '2026-12-20');
  assert.equal(parseSansysDate('22/08/1984', { dayFirst: true }), '1984-08-22');
  assert.equal(parseSansysDate('2026-12-07'), '2026-12-07');
  for (const value of ['Invalid date', '', '2026-02-30', '31 FEB 2026']) assert.equal(parseSansysDate(value), '');
  const episodes = [
    { id: 'ip', visitType: 'inpatient', startDate: '2026-12-07', number: 1 },
    { id: 'op', visitType: 'outpatient', startDate: '2026-12-07', number: 2 },
    { id: 'next', visitType: 'outpatient', startDate: '2026-12-15', number: 3 },
  ];
  assert.deepEqual(assignEpisodeIds('2026-12-14', episodes), ['ip']);
  assert.deepEqual(assignEpisodeIds('2026-12-15', episodes), ['next']);
  assert.deepEqual(assignEpisodeIds('2026-12-06', episodes), []);
  assert.deepEqual(assignEpisodeIds('', episodes), []);
});

test('flattening retains deeply nested selected answers and skips empty questions', () => {
  assert.deepEqual(flattenNoteContent([{ questions: [
    { question: ' Empty ', answer: '' },
    { question: ' GCS ', answer: '', selected_options: [{ option_label: 'Motor', children: [
      { question: 'Response', answer: 'Normal', selected_options: [{ children: [{ question: 'Score', answer: '6' }] }] },
    ] }] },
    { question: 'Parent', answer: '', children: [{ question: ' Child ', answer: ' yes ' }] },
  ] }]), ['GCS: Motor', 'Response: Normal', 'Score: 6', 'Child: yes']);
});

test('overlapping medication sets retain every order and follow dated/unique-IP/current/unassigned precedence', async () => {
  globalThis.fetch = (input, options) => {
    const body = options?.body ? JSON.parse(options.body) : {};
    if (new URL(input).pathname === '/med/list') {
      const orders = [
        { medication_ien: 'dated', start_date: '24 JUL 2026', status: 'ACTIVE' },
        { medication_ien: 'before-first', start_date: '01 JAN 2025', status: 'PENDING' },
        { medication_ien: 'shared-active', status: 'ACTIVE' },
        { medication_ien: 'shared-pending', status: 'PENDING' },
        { medication_ien: 'invalid-date', start_date: 'Invalid date', status: 'ACTIVE' },
        { medication_name: 'No identifier, still retained', status: 'ACTIVE' },
      ];
      if (body.visit_id === '1-9013' || body.visit_id.startsWith('2-')) orders.push({ medication_ien: 'unique-ip', status: 'ACTIVE' });
      if (body.visit_id.startsWith('2-')) orders.push({ medication_ien: 'op-active', status: 'ACTIVE' }, { medication_ien: 'op-pending', status: 'UNRELEASED' });
      if (body.visit_id === '1-1') orders.push({ medication_ien: 'old-ip', status: 'PENDING' });
      return response({ data: { orders, pagination: { hasNextPage: false } } });
    }
    return fixtureFetch(input, options);
  };
  const record = await fetchPatientRecord('PAT123456');
  const ids = (id) => record.medications.find((row) => row.id === `med:${id}`).episodeIds;
  assert.equal(record.medications.length, 10);
  assert.deepEqual(ids('dated'), ['1-9013']);
  assert.deepEqual(ids('before-first'), []);
  assert.deepEqual(ids('shared-active'), []);
  assert.deepEqual(ids('shared-pending'), ['1-9013']);
  assert.deepEqual(ids('unique-ip'), ['1-9013']);
  assert.deepEqual(ids('op-active'), []);
  assert.deepEqual(ids('op-pending'), ['1-9013']);
  assert.deepEqual(ids('old-ip'), ['1-1']);
  assert.deepEqual(ids('invalid-date'), []);
  const fallbackId = record.medications.find((row) => row.name === 'No identifier, still retained').id;
  assert.match(fallbackId, /^med:[a-f0-9]{20}$/);
  assert.equal((await fetchPatientRecord('PAT123456')).medications.find((row) => row.name === 'No identifier, still retained').id, fallbackId);
});

test('notes page by offset, union visit memberships, limit detail concurrency to six and include safe addendums', async () => {
  const offsets = new Map();
  let active = 0, peak = 0, detailCalls = 0;
  globalThis.fetch = async (input, options) => {
    const path = new URL(input).pathname, body = options?.body ? JSON.parse(options.body) : {};
    if (path === '/clinical-notes/list') {
      assert.equal(body.limit, 100);
      const total = body.visit_id.startsWith('2-') ? 0 : 105;
      const rows = Array.from({ length: total }, (_, index) => ({ note_ien: String(index + 1), note_title: `Note ${index + 1}`, date_of_entry: '14 DEC 2026 20:00', addendums: index === 0 ? [{ text: 'Header addendum', patient_address: 'DO NOT COPY' }] : [] }));
      const previous = offsets.get(body.visit_id) || [];
      offsets.set(body.visit_id, [...previous, body.offset]);
      return response({ data: rows.slice(body.offset, body.offset + body.limit), total_records: total });
    }
    if (path.startsWith('/clinical-notes/view/')) {
      active += 1; detailCalls += 1; peak = Math.max(peak, active);
      await new Promise((resolve) => setImmediate(resolve));
      active -= 1;
      return response({ data: { content: [], addendums: path.endsWith('/1') ? [
        { text: 'Header addendum' }, { addendum_text: 'Detail addendum', metadata: { patient_name: 'DO NOT COPY' } },
        { content: [{ questions: [{ question: 'Plan', answer: 'Review tomorrow' }] }] },
      ] : [] } });
    }
    return fixtureFetch(input, options);
  };
  const progress = [];
  const record = await fetchPatientRecord('PAT200005', { onProgress: (value) => progress.push(value) });
  assert.deepEqual(offsets.get('1-19556254'), [0, 100]);
  assert.deepEqual(offsets.get(''), [0, 100]);
  assert.deepEqual(offsets.get('2-60357231'), [0]);
  assert.equal(record.notes.length, 105);
  assert.equal(detailCalls, 105);
  assert.equal(peak, 6);
  assert.ok(record.notes.every((note) => note.episodeIds.length === 1 && note.episodeIds[0] === '1-19556254'));
  assert.equal(record.notes.find((note) => note.noteIen === '1').text, 'Header addendum\nDetail addendum\nPlan: Review tomorrow');
  assert.doesNotMatch(JSON.stringify(record), /DO NOT COPY/);
  assert.deepEqual(record.coverage.notes, { headers: 105, bodies: 105, empty: 104, failed: 0 });
  assert.deepEqual(progress.map((value) => value.completed), Array.from({ length: 106 }, (_, index) => index));
});

test('an incomplete notes page is disclosed, and blank-only notes remain patient-level', async () => {
  globalThis.fetch = (input, options) => {
    const path = new URL(input).pathname, body = options?.body ? JSON.parse(options.body) : {};
    if (path === '/clinical-notes/list') {
      if (body.visit_id) return response({ data: [], total_records: 3 });
      return response({ data: [{ note_ien: '46950581', note_title: 'Recovered blank-visit note' }], total_records: 1 });
    }
    return fixtureFetch(input, options);
  };
  const record = await fetchPatientRecord('PAT200005');
  assert.equal(record.coverage.perEndpoint['/clinical-notes/list'].truncated, true);
  assert.equal(record.notes.length, 1);
  assert.deepEqual(record.notes[0].episodeIds, []);
});

test('vitals use one row per measurement, dedupe IDs, drop blank/not-entered values and keep real bedside readings', async () => {
  globalThis.fetch = (input, options) => {
    if (new URL(input).pathname.startsWith('/vitals/')) {
      const row = { date_time: '14 Dec 2026 @ 16:34', is_template_data: false, measurements: {
        PULSE: { vital_id: 'pulse', value: '72', unit: '/min', bgColor: 'red' },
        EMPTY: { vital_id: 'empty', value: '' },
        MISSING: { vital_id: 'missing', value: 'Not Entered' },
      } };
      return response({ vitals: [row, row, { ...row, is_template_data: true, template_name: 'Fluid infusion' }] });
    }
    return fixtureFetch(input, options);
  };
  const record = await fetchPatientRecord('PAT200005');
  assert.equal(record.vitals.length, 1);
  assert.deepEqual(record.vitals[0], {
    id: 'vital:pulse', episodeIds: ['1-19556254'], source: { type: 'endpoint', endpoint: '/vitals/dash/load/:dfn', recordId: 'pulse' },
    name: 'PULSE', value: '72', unit: '/min', abnormal: false, dateTime: '2026-12-14T16:34:00', date: '2026-12-14', dateRaw: '14 Dec 2026 @ 16:34',
  });
});

test('record loads lab reports and test ranges; empty result lists are successful coverage', async () => {
  let reportCalls = 0;
  globalThis.fetch = (input, options) => {
    const path = new URL(input).pathname;
    if (path.startsWith('/lab/results-list/')) return response({ data: [{ accession: 'TEST 1', panel_name: 'Blood count', date_time_specimen_taken: '14 DEC 2026 09:00' }] });
    if (path.startsWith('/lab/report-view/')) {
      reportCalls += 1;
      assert.match(path, /TEST%201$/);
      return response({ data: { results: [{ test_name: 'Hemoglobin', result_value: '10.8', units: 'g/dL', range: '13-17' }] } });
    }
    return fixtureFetch(input, options);
  };
  const record = await fetchPatientRecord('PAT200005');
  assert.equal(reportCalls, 1); assert.equal(record.labResults.length, 1);
  assert.equal(record.labResults[0].tests[0].flag, 'low');
  assert.equal(record.labResults[0].dateTime, '2026-12-14T09:00:00');
  assert.deepEqual(record.labResults[0].episodeIds, ['1-19556254']);
  for (const path of ['/lab/results-list/:dfn', '/lab/report-view/:dfn/:accession']) {
    assert.equal(record.coverage.perEndpoint[path].ok, true); assert.equal(record.coverage.perEndpoint[path].rows, 1);
  }
  globalThis.fetch = fixtureFetch;
  const empty = await fetchPatientRecord('PAT200005', { fresh: true });
  assert.deepEqual(empty.labResults, []); assert.equal(empty.coverage.perEndpoint['/lab/results-list/:dfn'].ok, true);
});

test('administration path is configurable, requests earliest Episode through today, and 404 means unavailable', async () => {
  const original = process.env.SANSYS_MED_ADMIN_PATH;
  process.env.SANSYS_MED_ADMIN_PATH = '/local-test/administration';
  let requested;
  globalThis.fetch = (input, options) => {
    if (new URL(input).pathname === '/local-test/administration') {
      requested = JSON.parse(options.body);
      assert.equal(options.method, 'POST');
      return response({}, 404);
    }
    return fixtureFetch(input, options);
  };
  try {
    const record = await fetchPatientRecord('PAT200005');
    assert.deepEqual(requested, { dfn: 'PAT200005', from_date: '2026-12-07', to_date: record.retrievedAt.slice(0, 10) });
    assert.deepEqual(record.medicationAdministrations, []);
    assert.deepEqual(record.coverage.perEndpoint['/local-test/administration'], { ok: true, available: false, rows: 0, pages: 1, truncated: false, error: '' });
    globalThis.fetch = (input, options) => new URL(input).pathname === '/local-test/administration'
      ? response({ data: { columns: ['Medication Name', 'Dosage', '15/12/2026'], rows: [['SULBACTAM', '', 'G - 09:00']] } })
      : fixtureFetch(input, options);
    const available = await fetchPatientRecord('PAT200005', { fresh: true });
    assert.equal(available.medicationAdministrations[0].source.endpoint, '/local-test/administration');
    assert.equal(available.coverage.perEndpoint['/local-test/administration'].rows, 1);
    assert.equal(available.coverage.perEndpoint['/local-test/administration'].ok, true);
  } finally {
    if (original === undefined) delete process.env.SANSYS_MED_ADMIN_PATH; else process.env.SANSYS_MED_ADMIN_PATH = original;
  }
});

test('record sanitizes Non-BCMA staff rows and author before returning sources; other HTML notes are cleaned too', async () => {
  globalThis.fetch = (input, options) => {
    const path = new URL(input).pathname;
    if (path === '/clinical-notes/list') return response({ data: [{ note_ien: '900001', note_title: 'Medication Administration Record (Non-BCMA)', date_of_entry: '14 DEC 2026 20:00', author_name: 'STAFF PLACEHOLDER' },
      { note_ien: '900002', note_title: 'Critical care', date_of_entry: '14 DEC 2026 21:00' }], total_records: 2 });
    if (path === '/clinical-notes/view/900001') return response({ data: { content: [{ questions: [{ question: '', answer: '<table><tr><td>1</td><td>INJ SULBACTAM 3GRAM IV</td><td>14/12/26 AT 8 PM</td></tr><tr><td></td><td>CHECKED BY STAFF PLACEHOLDER B000000</td><td></td></tr></table>' }] }] } });
    if (path === '/clinical-notes/view/900002') return response({ data: { content: [{ questions: [{ question: '', answer: '<p>Awake &amp; alert</p><table><tr><td>Pulse</td><td>72</td></tr><tr><td>&nbsp;</td><td></td></tr></table>' }] }] } });
    return fixtureFetch(input, options);
  };
  const record = await fetchPatientRecord('PAT200005');
  assert.equal(record.notes[0].text, '1 | INJ SULBACTAM 3GRAM IV | 14/12/26 AT 8 PM');
  assert.equal(record.notes[0].author, ''); assert.equal(record.notes[0].nonBcma, true);
  assert.equal(record.notes[1].text, 'Awake & alert\nPulse | 72');
  assert.doesNotMatch(JSON.stringify(record.notes), /STAFF|B000000|<table|<td/);
});

test('a note listed under overlapping visits keeps only the episode whose dates contain it', async () => {
  const { narrowNoteEpisodes } = await import('../server/patientRecord.js');
  const episodes = [
    { id: '1-4', visitType: 'inpatient', startDate: '2026-05-27', startDateTime: '2026-05-27T10:00:00' },
    { id: '1-10', visitType: 'inpatient', startDate: '2026-06-03', startDateTime: '2026-06-03T20:58:00' },
    { id: '1-11', visitType: 'inpatient', startDate: '2026-06-03', startDateTime: '2026-06-03T20:58:00' },
    { id: '1-14', visitType: 'inpatient', startDate: '2026-06-22', startDateTime: '2026-06-22T14:37:00' },
    { id: '2-15', visitType: 'outpatient', startDate: '2026-06-22', startDateTime: '2026-06-22T14:37:00' },
  ];
  const all = ['1-4', '1-10', '1-11', '1-14'];
  assert.deepEqual(narrowNoteEpisodes('2026-05-28T09:00:00', all, episodes), ['1-4']);
  assert.deepEqual(narrowNoteEpisodes('2026-06-10T09:00:00', all, episodes), ['1-10', '1-11']);
  assert.deepEqual(narrowNoteEpisodes('2026-06-24T09:00:00', all, episodes), ['1-14']);
  assert.deepEqual(narrowNoteEpisodes('2026-06-24T09:00:00', ['1-4', '1-10'], episodes), ['1-10']);
  assert.deepEqual(narrowNoteEpisodes('', all, episodes), [...all].sort());
  assert.deepEqual(narrowNoteEpisodes('2026-06-10T09:00:00', ['1-10'], episodes), ['1-10']);
  assert.deepEqual(narrowNoteEpisodes('2026-06-22T16:00:00', ['1-14', '2-15'], episodes), ['1-14', '2-15']);
});
