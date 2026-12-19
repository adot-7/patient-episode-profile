import React, { useState } from 'react';
import { factLabel, formatDate, statusLabel, truncateLabel } from './format.js';
import Status from './Status.jsx';

export function FactChip({ fact, onSource }) {
  if (!fact) return <span className="muted">Source unavailable</span>;
  const label = factLabel(fact);
  const note = fact.source?.type === 'note' || fact.origin === 'note';
  const status = (fact.category || fact.kind) === 'medication' && statusLabel(fact.status, note ? 'note' : 'record');
  const text = status ? label.slice(0, -(status.length + 3)) : label;
  const date = fact.date || fact.startDate || fact.dateTime;
  return <button type="button" className="fact-chip" onClick={() => onSource(fact.id)} title={label} aria-label={`View source: ${label}`}>
    <span className="fact-chip-label">{truncateLabel(text, status ? Math.max(16, 48 - status.length - 3) : 48)}</span>{status && <><span aria-hidden="true">·</span>{note ? <span>{status}</span> : <Status status={fact.status} origin="record" />}</>}{date && <small>{formatDate(date)}</small>}{note && <span className="note-glyph" title="Clinical note" aria-label="from a clinical note">▤ <span>note</span></span>}
  </button>;
}

export function SourceChips({ ids = [], factsById, onSource }) {
  const [page, setPage] = useState(0);
  const last = Math.max(0, Math.ceil(ids.length / 20) - 1);
  const current = Math.min(page, last);
  return <div className="source-chips">{ids.slice(current * 20, current * 20 + 20).map((id) => <FactChip key={id} fact={factsById.get(id)} onSource={onSource} />)}
    {ids.length > 20 && <div className="pagination compact"><button type="button" disabled={!current} aria-label="Previous sources" onClick={() => setPage(current - 1)}>Previous sources</button><span>{current * 20 + 1}–{Math.min((current + 1) * 20, ids.length)} of {ids.length}</span><button type="button" disabled={current === last} aria-label="Next sources" onClick={() => setPage(current + 1)}>Next sources</button></div>}
  </div>;
}

export function Citations({ ids = [], numbers, factsById, onSource }) {
  return <span className="citations">{ids.map((id) => <button type="button" className="citation" key={id} onClick={() => onSource(id)}
    aria-label={`Source ${numbers.get(id)}: ${factLabel(factsById.get(id))}`} title={`View source ${numbers.get(id)}: ${factLabel(factsById.get(id))}`}><sup>{numbers.get(id)}</sup></button>)}</span>;
}
