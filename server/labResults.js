// Lab results: GET /lab/results-list/:dfn lists completed reports; GET /lab/report-view/:dfn/:accession
// returns each test's value, unit and reference range. Accessions can contain spaces ("CH 0806 1").
import { createHash } from 'node:crypto';

const text = (value) => value == null ? '' : String(value);
const clean = (value) => text(value).replace(/\s+/g, ' ').trim();
const rows = (raw, key) => Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data
  : Array.isArray(raw?.data?.[key]) ? raw.data[key] : Array.isArray(raw?.[key]) ? raw[key] : [];
const number = (value) => {
  const match = clean(value).replace(/,/g, '').match(/^[<>]?=?\s*(-?\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : null;
};

export const LAB_ENDPOINT = { list: '/lab/results-list/:dfn', report: '/lab/report-view/:dfn/:accession' };

// "13-17", "13.0 - 17.0", "11.5–14.5", "<5", ">= 40", "Negative".
export function parseRange(range) {
  const raw = clean(range).replace(/[–—]/g, '-');
  let match = raw.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)/);
  if (match) return { low: Number(match[1]), high: Number(match[2]) };
  if ((match = raw.match(/^<=?\s*(-?\d+(?:\.\d+)?)/))) return { low: null, high: Number(match[1]) };
  if ((match = raw.match(/^>=?\s*(-?\d+(?:\.\d+)?)/))) return { low: Number(match[1]), high: null };
  return { low: null, high: null };
}

// Flag only what the report's own range supports; no range means no flag.
export function flagResult(value, range) {
  const numeric = number(value);
  const { low, high } = parseRange(range);
  if (numeric == null || (low == null && high == null)) return '';
  if (low != null && (numeric < low || numeric === low && /^>\s*[^=]/.test(clean(range)))) return 'low';
  if (high != null && (numeric > high || numeric === high && /^<\s*[^=]/.test(clean(range)))) return 'high';
  return 'normal';
}

export function normalizeLabReport(listRow, reportRaw, { parseDate, dateTime, assign }) {
  const accession = clean(listRow.accession);
  const report = reportRaw?.data || {};
  const tests = rows(report, 'results').map((row) => {
    const value = clean(row.result_value ?? row.result ?? row.value);
    const range = clean(row.range ?? row.reference_range ?? row.ref_range);
    return { name: clean(row.test_name ?? row.name), value, numeric: number(value), unit: clean(row.units ?? row.unit), range,
      ...parseRange(range), flag: flagResult(value, range) };
  }).filter((test) => test.name && test.value);
  const taken = clean(listRow.date_time_specimen_taken || report.date_time_specimen_taken);
  const completed = clean(listRow.date_report_completed || report.date_report_completed);
  const date = parseDate(taken) || parseDate(completed);
  const id = accession || createHash('sha256').update(JSON.stringify(listRow)).digest('hex').slice(0, 20);
  return {
    id: `lab-result:${id}`, kind: 'lab-result', episodeIds: assign(taken || completed),
    source: { type: 'endpoint', endpoint: LAB_ENDPOINT.report, recordId: accession },
    accession, panel: clean(listRow.panel_name || report.panel_name), orderIen: clean(listRow.order_ien),
    date, dateTime: dateTime(taken) || date, dateRaw: taken, completedDate: parseDate(completed), completedRaw: completed,
    tests,
  };
}

export async function fetchLabResults(dfn, get, helpers) {
  const enc = encodeURIComponent;
  const list = rows(await get(LAB_ENDPOINT.list, 'GET', `/lab/results-list/${enc(dfn)}`), 'results');
  helpers.onList?.(list.length);
  const reports = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const row = list[cursor++];
      if (!clean(row.accession)) continue;
      const raw = await get(LAB_ENDPOINT.report, 'GET', `/lab/report-view/${enc(dfn)}/${enc(clean(row.accession))}`);
      if (raw) reports.push(normalizeLabReport(row, raw, helpers));
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
  return reports.sort((a, b) => (a.dateTime || '').localeCompare(b.dateTime || '') || a.id.localeCompare(b.id));
}
