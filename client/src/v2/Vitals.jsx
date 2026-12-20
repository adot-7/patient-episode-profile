import React, { useState } from 'react';
import { clinicalName, episodeText, formatDateTime } from './format.js';
import { readingsInspectorGroups } from './timeline.js';
import Pagination from './Pagination.jsx';

export function InspectReadings({ groups, episodes = [], onSource }) {
  const options = readingsInspectorGroups(groups);
  const [selected, setSelected] = useState(null);
  const [page, setPage] = useState(0);
  const group = options.find((option) => option.key === selected) || options[0];
  if (!group) return null;
  const ordered = [...group.rows].sort((a, b) => String(b.dateTime || b.date || '').localeCompare(String(a.dateTime || a.date || '')));
  const current = Math.min(page, Math.max(0, Math.ceil(ordered.length / 25) - 1));
  const total = options.reduce((sum, option) => sum + option.rows.length, 0);
  return <details className="timeline-inspect"><summary>Inspect readings ({total})</summary>
    <div className="reading-toggles" role="group" aria-label="Select readings">{options.map((option) => <button type="button" key={option.key} aria-pressed={group.key === option.key} onClick={() => { setSelected(option.key); setPage(0); }}>{clinicalName(option.label)} ({option.rows.length})</button>)}</div>
    <div className="table-wrap"><table className="clinical-table"><caption className="sr-only">{clinicalName(group.label)} readings</caption><thead><tr><th scope="col">Date / time</th>{group.key === 'other' && <th scope="col">Measurement</th>}<th scope="col">Value</th><th scope="col">Episode</th><th scope="col">Source</th></tr></thead><tbody>{ordered.slice(current * 25, current * 25 + 25).map((row) => <tr key={row.id}><td>{formatDateTime(row.dateTime || row.date)}</td>{group.key === 'other' && <td>{clinicalName(row.name)}</td>}<td>{row.value} {row.unit}</td><td>{episodeText(row.episodeIds, episodes)}</td><td><button type="button" className="source-badge" onClick={() => onSource(row.id)}>Source</button></td></tr>)}</tbody></table></div><Pagination page={current} count={ordered.length} size={25} onChange={setPage} label="readings" />
  </details>;
}
