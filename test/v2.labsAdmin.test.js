import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchLabResults, flagResult, parseRange } from '../server/labResults.js';
import { fetchAdministrationHistory, parseAdministrationCell, parseDayFirst } from '../server/medAdministration.js';

const helpers = {
  parseDate: (value) => value.match(/\d{4}-\d{2}-\d{2}/)?.[0] || '',
  dateTime: (value) => value.match(/\d{4}-\d{2}-\d{2}/)?.[0] || '',
  assign: (value) => (String(value).startsWith('2026-06') ? ['1-9013'] : []),
};

test('lab ranges and flags follow the report range only', () => {
  assert.deepEqual(parseRange('13-17'), { low: 13, high: 17 });
  assert.deepEqual(parseRange('11.5 – 14.5'), { low: 11.5, high: 14.5 });
  assert.deepEqual(parseRange('<5'), { low: null, high: 5 });
  assert.deepEqual(parseRange('Negative'), { low: null, high: null });
  assert.equal(flagResult('10.8', '13-17'), 'low');
  assert.equal(flagResult('18.5', '11.5-14.5'), 'high');
  assert.equal(flagResult('15', '13-17'), 'normal');
  assert.equal(flagResult('Positive', 'Negative'), '');
  assert.equal(flagResult('7.2 H', ''), '');
});

test('lab results list then each report view, with encoded accessions and episode assignment', async () => {
  const calls = [];
  const get = async (_family, method, path) => {
    calls.push(`${method} ${path}`);
    if (path.startsWith('/lab/results-list/')) {
      return { success: true, data: [
        { accession: 'CH 0806 1', date_time_specimen_taken: '2026-06-15 10:30', date_report_completed: '2026-06-15 14:00', panel_name: 'CBC', order_ien: '77' },
        { accession: '', panel_name: 'No accession' },
      ] };
    }
    return { success: true, data: { results: [
      { test_name: 'Hemoglobin', result_value: '10.8', units: 'g/dL', range: '13-17' },
      { test_name: 'MCV', result_value: '84.1', units: 'fL', range: '80-100' },
      { test_name: 'Comment', result_value: '', units: '', range: '' },
    ] } };
  };
  const [report, ...rest] = await fetchLabResults('PAT123456', get, helpers);
  assert.equal(rest.length, 0);
  assert.deepEqual(calls, ['GET /lab/results-list/PAT123456', 'GET /lab/report-view/PAT123456/CH%200806%201']);
  assert.equal(report.id, 'lab-result:CH 0806 1');
  assert.deepEqual(report.episodeIds, ['1-9013']);
  assert.equal(report.panel, 'CBC');
  assert.deepEqual(report.tests.map((item) => [item.name, item.flag]), [['Hemoglobin', 'low'], ['MCV', 'normal']]);
  assert.equal(report.source.endpoint, '/lab/report-view/:dfn/:accession');
});

test('administration grid cells parse into given, refused and held events with day-first dates', async () => {
  assert.equal(parseDayFirst('15/06/2026'), '2026-06-15');
  assert.equal(parseDayFirst('31/02/2026'), '');
  assert.deepEqual(parseAdministrationCell('G - 09:00<br>R - 21:00').map((item) => [item.action, item.time]), [['given', '09:00'], ['refused', '21:00']]);
  assert.deepEqual(parseAdministrationCell('X - 9:00').map((item) => [item.code, item.action, item.time]), [['X', 'unknown', '09:00']]);
  let body;
  const get = async (_family, method, path, requestBody) => {
    body = [method, path, requestBody];
    return { success: true, data: { columns: ['Sr.No.', 'Medication Name', 'Dosage', '15/06/2026', '16/06/2026', '17/06/2026'],
      rows: [[1, 'CALAPTIN SR 120MG TAB', 'No instructions', 'G - 09:00<br>G - 21:00', 'G - 09:00<br>R - 21:00', 'H - 09:00'], [2, 'EMPTY', '', '', '', '']] } };
  };
  const [row, ...rest] = await fetchAdministrationHistory('PAT123456', get, { fromDate: '2026-06-01', toDate: '2026-06-19', assign: helpers.assign });
  assert.deepEqual(body, ['POST', '/coversheet/reports/medication-administration', { from_date: '2026-06-01', to_date: '2026-06-19', dfn: 'PAT123456' }]);
  assert.equal(rest.length, 0);
  assert.equal(row.name, 'CALAPTIN SR 120MG TAB');
  assert.equal(row.dosage, '');
  assert.deepEqual(row.counts, { given: 3, infusing: 0, completed: 0, stopped: 0, refused: 1, held: 1, unknown: 0, administered: 3 });
  assert.equal(row.lastGiven, '2026-06-16T09:00:00');
  assert.deepEqual(row.episodeIds, ['1-9013']);
});

test('live report words: GIVEN/REFUSED/HELD/INFUSING/COMPLETED/STOPPED, dashes and repeated entries', async () => {
  const { normalizeAdministrationReport, administrationSummary } = await import('../server/medAdministration.js');
  const raw = { success: true, data: { report_name: 'Medication Administration History Log',
    columns: ['Sr.No.', 'Medication Name', 'Dosage', '15/06/2026', '16/06/2026', '17/06/2026'],
    rows: [[1, 'DRUG A TAB ', 'No instructions', 'GIVEN - 14:30', 'GIVEN - 02:30<br>GIVEN - 14:30', 'REFUSED - 02:30<br>HELD - 14:30'],
      [2, 'SALINE INJ ', '', 'INFUSING - 17:12<br>INFUSING - 17:12', 'COMPLETED - 16:48', 'STOPPED - 09:00'],
      [3, 'PATCH ', '', '-', '-', '-']] } };
  const [drug, saline, ...rest] = normalizeAdministrationReport(raw, { assign: () => ['1-1'] });
  assert.equal(rest.length, 0);
  assert.equal(drug.name, 'DRUG A TAB');
  assert.equal(drug.counts.given, 3); assert.equal(drug.counts.refused, 1); assert.equal(drug.counts.held, 1);
  assert.equal(drug.lastGiven, '2026-06-16T14:30:00');
  assert.equal(saline.counts.infusing, 1);
  assert.equal(saline.counts.administered, 1);
  assert.equal(saline.lastGiven, '2026-06-15T17:12:00');
  assert.equal(administrationSummary(saline.counts), 'Infusion started 1 · infusion completed 1 · stopped 1');
  assert.equal(administrationSummary(drug.counts), 'Given 3 · refused 1 · held 1');
});
