import React, { useId, useState } from 'react';
import { clinicalName, episodeText, formatDate, formatDateTime, sortMedications } from './format.js';
import { medicationFilterKey, partitionMedications } from './data.js';
import Pagination from './Pagination.jsx';
import Status from './Status.jsx';

export function RowSources({ row, factsById, onSource, medication }) {
  const [expanded, setExpanded] = useState(false);
  const optionsId = useId();
  const ids = [...new Set(row.factIds?.length ? row.factIds : [row.id])];
  const sources = ids.map((id, index) => {
    const source = factsById.get(id)?.source || row.sources?.[index] || row.source;
    return { id, source, isNote: source?.type === 'note' || (!source && (row.origin === 'note' || (row.origin === 'both' && index > 0))) };
  });
  const noteCount = new Set(sources.filter((item) => item.isNote).map((item) => item.source?.noteId || item.id)).size;
  const mixed = row.origin === 'both' || (noteCount > 0 && sources.some((item) => !item.isNote));
  const isReport = (id) => factsById.get(id)?.administration || factsById.get(id)?.reportId;
  const recordLabel = sources.some(({ id, isNote }) => !isNote && !isReport(id)) ? medication ? 'Order' : 'Record' : 'Report';
  const reportOnly = sources.every((item) => isReport(item.id));
  const label = reportOnly ? 'Report' : mixed ? `${recordLabel} + note` : noteCount ? `Note${noteCount > 1 ? ` ×${noteCount}` : ''}` : medication ? 'Order' : 'Record';
  return <div className="row-sources">
    <button type="button" className={`source-badge ${noteCount && !mixed ? 'from-note' : ''}`} aria-label={`${ids.length > 1 ? 'Choose' : 'View'} source for ${clinicalName(row.name)}: ${label}`} aria-expanded={ids.length > 1 ? expanded : undefined} aria-controls={ids.length > 1 ? optionsId : undefined} onClick={() => ids.length > 1 ? setExpanded(!expanded) : onSource(ids[0])}>{label}</button>
    {expanded && <div className="row-source-options" id={optionsId} role="group" aria-label={`Sources for ${clinicalName(row.name)}`}>{sources.map(({ id, isNote }, index) => <button type="button" className="text-button" key={id} onClick={() => onSource(id)}>{isNote ? 'Note' : isReport(id) ? 'Report' : medication ? 'Order' : 'Record'} · source {index + 1}</button>)}</div>}
  </div>;
}

function RowName({ row }) {
  const code = row.code || String(row.name || '').match(/\(([A-Z]\d[\dA-Z.]*)\)/i)?.[1];
  return <><strong>{clinicalName(row.name || row.allergen)}</strong>{code && <small className="icd-code">{code}</small>}{row.isPrimary && <span className="badge neutral">Primary</span>}{row.origin === 'note' && <span className="note-tag">Note only</span>}</>;
}

export default function SectionRows({ rows = [], medication, factsById, onSource, episodes = [], emptyMessage }) {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState('current');
  const partition = React.useMemo(() => partitionMedications(rows), [rows]);
  const selectedFilter = medicationFilterKey(partition, filter);
  const filtered = medication ? partition[selectedFilter] : rows;
  const ordered = React.useMemo(() => medication ? sortMedications(filtered) : filtered, [medication, filtered]);
  const current = Math.min(page, Math.max(0, Math.ceil(ordered.length / 50) - 1));
  const dates = (row) => <>{formatDate(row.startDate || row.date || row.dateTime)}{row.stopDate && <small className="end-date">Until {formatDate(row.stopDate)}</small>}</>;
  return <>{medication && <div className="medication-filters" role="group" aria-label="Filter medications">{[['current', 'Current & notes'], ['unreleased', 'Not released'], ['all', 'All']].map(([key, label]) => <button type="button" key={key} aria-pressed={selectedFilter === key} onClick={() => { setFilter(key); setPage(0); }}>{label} <span className="filter-count">({partition[key].length})</span></button>)}</div>}
    {!ordered.length ? <p className="empty-state">{emptyMessage || 'No entries returned for this view.'}</p> : <><div className="table-wrap"><table className={`clinical-table ${medication ? 'medication-table' : ''}`}><caption className="sr-only">{medication ? 'Medication orders and note sources' : 'Record entries and their sources'}</caption><thead><tr>
    <th scope="col">{medication ? 'Medicine' : 'Name'}</th><th scope="col">{medication ? 'Dose / route / schedule' : 'Detail'}</th><th scope="col">Status</th><th scope="col">Dates</th><th scope="col">Episode</th><th scope="col">Source</th>
  </tr></thead><tbody>{ordered.slice(current * 50, current * 50 + 50).map((row, index) => <tr key={row.id || index} className={row.origin === 'note' ? 'note-row' : ''} title={row.origin === 'note' ? 'Found only in a clinical note' : undefined}>
    <td><RowName row={row} /></td><td>{row.detail || row.sig || row.remark || <span className="muted">Not recorded</span>}{(row.factIds || [row.id]).some((id) => factsById.get(id)?.nonBcma) && <p className="nonbcma-label">Given without an order (Non-BCMA record)</p>}{(row.administrations || []).map((admin) => <p className="administration-line" key={admin.id}>Given {admin.counts.given} · refused {admin.counts.refused} · held {admin.counts.held}{admin.lastGiven && ` · last given ${formatDateTime(admin.lastGiven)}`}</p>)}</td><td><Status status={row.status} origin={row.origin} /></td><td className="date-cell">{dates(row)}</td><td>{episodeText(row.episodeIds, episodes)}</td><td><RowSources row={row} factsById={factsById} onSource={onSource} medication={medication} /></td>
  </tr>)}</tbody></table></div><Pagination page={current} count={ordered.length} onChange={setPage} /></>}</>;
}
