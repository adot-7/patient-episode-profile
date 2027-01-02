// Medication administration history (BCMA log): POST /reports/medication-administration/coversheet
// { from_date, to_date, dfn } → a grid: one row per medication, one column per day, cells like
// "G - 09:00<br>R - 21:00" (G given, R refused, H held). Unknown codes are kept as written.
import { createHash } from 'node:crypto';

const text = (value) => value == null ? '' : String(value);
const clean = (value) => text(value).replace(/\s+/g, ' ').trim();

export const ADMIN_ENDPOINT = '/reports/medication-administration/coversheet';
export const administrationPath = () => process.env.SANSYS_MED_ADMIN_PATH?.trim() || ADMIN_ENDPOINT;
export const ADMIN_ACTIONS = { G: 'given', R: 'refused', H: 'held' };

// "15/06/2026" → 2026-06-15 (the report writes day first).
export function parseDayFirst(value) {
  const match = clean(value).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return '';
  const [, day, month, year] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : '';
}

export function parseAdministrationCell(cell) {
  return text(cell).split(/<br\s*\/?>|\n/i).map(clean).filter(Boolean).map((entry) => {
    const match = entry.match(/^([A-Za-z]{1,3})\s*[-:]\s*(\d{1,2}:\d{2})?/);
    if (!match) return { code: '', action: 'unknown', time: '', raw: entry };
    const code = match[1].toUpperCase();
    return { code, action: ADMIN_ACTIONS[code] || 'unknown', time: match[2] ? match[2].padStart(5, '0') : '', raw: entry };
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
    const counts = Object.fromEntries(['given', 'refused', 'held', 'unknown'].map((action) => [action, events.filter((event) => event.action === action).length]));
    const given = events.filter((event) => event.action === 'given').map((event) => event.dateTime).sort();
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
