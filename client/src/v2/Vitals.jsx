import React, { useState } from 'react';
import { clinicalName, episodeText, formatDateTime } from './format.js';
import Pagination from './Pagination.jsx';

export function InspectReadings({ group, episodes = [], onSource }) {
  const [page, setPage] = useState(0);
  const ordered = [...group.rows].sort((a, b) => String(b.dateTime || b.date || '').localeCompare(String(a.dateTime || a.date || '')));
  const current = Math.min(page, Math.max(0, Math.ceil(ordered.length / 25) - 1));
  return <details className="timeline-inspect"><summary>Inspect readings · {clinicalName(group.key)} ({ordered.length})</summary>
    <div className="table-wrap"><table className="clinical-table"><caption className="sr-only">{clinicalName(group.key)} readings</caption><thead><tr><th scope="col">Date / time</th><th scope="col">Value</th><th scope="col">Episode</th><th scope="col">Source</th></tr></thead><tbody>{ordered.slice(current * 25, current * 25 + 25).map((row) => <tr key={row.id}><td>{formatDateTime(row.dateTime || row.date)}</td><td>{row.value} {row.unit}</td><td>{episodeText(row.episodeIds, episodes)}</td><td><button type="button" className="source-badge" onClick={() => onSource(row.id)}>Record</button></td></tr>)}</tbody></table></div><Pagination page={current} count={ordered.length} size={25} onChange={setPage} label="readings" />
  </details>;
}
export function OtherMeasurements({ groups = [] }) {
  if (!groups.length) return null;
  return <div className="table-wrap vitals-other"><table className="clinical-table"><caption>Other measurements</caption><thead><tr><th scope="col">Measurement</th><th scope="col">Latest</th><th scope="col">Recorded</th><th scope="col">Readings</th></tr></thead><tbody>{groups.map((group) => {
    const latest = [...group.rows].sort((a, b) => String(b.dateTime || b.date || '').localeCompare(String(a.dateTime || a.date || '')))[0];
    return <tr key={group.key}><td><strong>{clinicalName(latest.name)}</strong></td><td>{latest.value} {latest.unit}</td><td>{formatDateTime(latest.dateTime || latest.date)}</td><td>{group.rows.length}</td></tr>;
  })}</tbody></table></div>;
}
