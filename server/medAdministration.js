// Medication administration history (BCMA log): POST /coversheet/reports/medication-administration
// { from_date, to_date, dfn } → a grid: one row per medication, one column per day, cells like
// "GIVEN - 09:00<br>REFUSED - 21:00". Unknown statuses are kept as written.
import { createHash } from 'node:crypto';

const text = (value) => value == null ? '' : String(value);
const clean = (value) => text(value).replace(/\s+/g, ' ').trim();

export const ADMIN_ENDPOINT = '/coversheet/reports/medication-administration';
export const administrationPath = () => process.env.SANSYS_MED_ADMIN_PATH?.trim() || ADMIN_ENDPOINT;
// The live report writes words (GIVEN, REFUSED, HELD, INFUSING, COMPLETED, STOPPED; "-" = nothing);
// the first sample used letters (G/R/H). Both are accepted.
export const ADMIN_ACTIONS = { G: 'given', GIVEN: 'given', R: 'refused', REFUSED: 'refused', H: 'held', HELD: 'held',
  INFUSING: 'infusing', COMPLETED: 'completed', STOPPED: 'stopped' };
// Actions that mean the drug actually entered the patient.
export const ADMINISTERED = new Set(['given', 'infusing']);
const COUNTED = ['given', 'infusing', 'completed', 'stopped', 'refused', 'held', 'unknown'];

// "Given 3 · infusion started 2 · refused 1"; zero counts are left out.
export function administrationSummary(counts = {}) {
  const labels = { given: 'Given', infusing: 'infusion started', completed: 'infusion completed', stopped: 'stopped',
    refused: 'refused', held: 'held', unknown: 'other' };
  const parts = COUNTED.filter((action) => counts[action] > 0).map((action) => `${labels[action]} ${counts[action]}`);
  return parts.length ? parts.join(' · ').replace(/^./, (first) => first.toUpperCase()) : 'No doses recorded';
}

// "15/06/2026" → 2026-06-15 (the report writes day first).
export function parseDayFirst(value) {
  const match = clean(value).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return '';
  const [, day, month, year] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : '';
}

export function parseAdministrationCell(cell) {
  const seen = new Set();
  return text(cell).split(/<br\s*\/?>|\n/i).map(clean).filter((entry) => entry && entry !== '-').map((entry) => {
    const match = entry.match(/^([A-Za-z]+)\s*[-:]\s*(\d{1,2}:\d{2})?/);
    if (!match) return { code: '', action: 'unknown', time: '', raw: entry };
    const code = match[1].toUpperCase();
    return { code, action: ADMIN_ACTIONS[code] || 'unknown', time: match[2] ? match[2].padStart(5, '0') : '', raw: entry };
  }).filter((event) => {
    // The report repeats identical entries ("INFUSING - 17:12<br>INFUSING - 17:12").
    const key = `${event.action}|${event.time}|${event.raw}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

export function normalizeAdministrationReport(raw, { assign, path = ADMIN_ENDPOINT }) {
  const data = raw?.data || {};
  const columns = Array.isArray(data.columns) ? data.columns.map(clean) : [];
  const nameIndex = columns.findIndex((column) => /medication/i.test(column));
  const doseIndex = columns.findIndex((column) => /dos(e|age)|instruction/i.test(column));
  const dayColumns = columns.map((column, index) => ({ index, date: parseDayFirst(column) })).filter((column) => column.date);
  const result = [];
  for (const row of Array.isArray(data.rows) ? data.rows : []) {
    if (!Array.isArray(row)) continue;
    const name = clean(row[nameIndex >= 0 ? nameIndex : 1]);
    if (!name) continue;
    const dosage = clean(row[doseIndex >= 0 ? doseIndex : 2]);
    const events = dayColumns.flatMap(({ index, date }) => parseAdministrationCell(row[index])
      .map((event) => ({ ...event, date, dateTime: event.time ? `${date}T${event.time}:00` : date })));
    if (!events.length) continue;
    const counts = Object.fromEntries(COUNTED.map((action) => [action, events.filter((event) => event.action === action).length]));
    counts.administered = events.filter((event) => ADMINISTERED.has(event.action)).length;
    const given = events.filter((event) => ADMINISTERED.has(event.action)).map((event) => event.dateTime).sort();
    const id = createHash('sha256').update(JSON.stringify([name, dosage])).digest('hex').slice(0, 20);
    result.push({
      id: `med-admin:${id}`, kind: 'med-admin', name, dosage: /^no instructions$/i.test(dosage) ? '' : dosage,
      source: { type: 'endpoint', endpoint: path, recordId: name },
      episodeIds: [...new Set(events.flatMap((event) => assign(event.date)))].sort(),
      events, counts, firstDate: events[0]?.date || '', lastDate: events.at(-1)?.date || '',
      lastGiven: given.at(-1) || '',
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchAdministrationHistory(dfn, get, { fromDate, toDate, assign, path = administrationPath() }) {
  if (!fromDate || !toDate) return [];
  const raw = await get(path, 'POST', path, { from_date: fromDate, to_date: toDate, dfn });
  return raw ? normalizeAdministrationReport(raw, { assign, path }) : [];
}
