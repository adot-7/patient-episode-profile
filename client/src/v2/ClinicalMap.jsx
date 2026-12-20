import React, { useState } from 'react';
import { allergyExposure, citedBadges, dateSpan, diagnosisRows } from './clinicalMap.js';
import { uiText, clinicalName, formatDate } from './format.js';
import { findingIssue } from './data.js';
import { SourceChips } from './Evidence.jsx';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
import Status from './Status.jsx';

function Badges({ row, findings, risks }) {
  return <div className="clinical-badges">{citedBadges(row, findings, risks).map((item, index) => <span key={item.id || index} className={`badge ${item.severity === 'high' ? 'danger-tag' : 'attention-tag'}`} title={uiText(item.detail || item.reasoning)}>{item.kind ? findingIssue(item) : item.title}</span>)}</div>;
}

export function DiagnosisMap({ rows, episodeId, episodes = [], findings = [], risks = [], factsById, onSource }) {
  const [all, setAll] = useState(false);
  const ordered = diagnosisRows(rows, episodeId);
  const common = { factsById, onSource };
  if (!ordered.length) return <p className="empty-state">No diagnosis entries returned for this view.</p>;
  return <><div className="diagnosis-map">{(all ? ordered : ordered.slice(0, 12)).map((row) => <details className="problem-row" key={row.id}>
    <summary><strong>{clinicalName(row.name)}</strong>{row.primary && <span className="badge neutral">Primary</span>}{row.noteOnly && <span className="note-tag">Note only</span>}
      <span className="muted problem-count">{plural(row.treatments?.length || 0, 'medication')} · {plural(row.noteFactIds?.length || 0, 'note mention')}</span>
    </summary>
    <div className="problem-detail"><div className="problem-recorded"><span className="problem-dates muted">{dateSpan(row.firstDate, row.lastDate)}</span><span className="episode-chips">{(row.episodeIds || []).map((id) => { const ep = episodes.find((item) => item.id === id); return ep && <span key={id} className="badge neutral">E{ep.number}</span>; })}</span></div><h3>Treated with</h3>{row.treatments?.length ? <ul className="treatment-list">{row.treatments.map((med, index) => <li key={med.medKey || index} className={med.sameEpisode === false ? 'other-episode' : ''}>
      <div className="treatment-heading"><strong>{clinicalName(med.name)}</strong>{(med.statuses || []).map((status) => <Status key={status} status={status} origin={med.origin} />)}{med.sameEpisode === false && <span>(other episode)</span>}</div>
      <p className="muted">{dateSpan(med.firstDate, med.lastDate)} · <span className="basis-tag">{med.basis === 'stated' ? 'Stated in note' : 'Typical use · not stated in record'}</span></p><SourceChips ids={med.factIds} {...common} />
    </li>)}</ul> : <p className="muted">No linked medication found in the record.</p>}
      <h3>In notes</h3><p className="muted">{plural(row.noteFactIds?.length || 0, 'note mention')}</p><SourceChips ids={(row.noteFactIds || []).slice(0, 2)} {...common} />
      <Badges row={row} findings={findings} risks={risks} /><SourceChips ids={row.factIds} {...common} />
    </div>
  </details>)}</div>{ordered.length > 12 && <button type="button" className="text-button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${ordered.length}`}</button>}</>;
}

export function AllergyMap({ rows = [], episodeId, factsById, onSource, findings = [] }) {
  const filtered = rows.filter((row) => !episodeId || (row.factIds || []).some((id) => factsById.get(id)?.episodeIds?.includes(episodeId)));
  if (!filtered.length) return <p className="empty-state">No allergy entries returned for this view.</p>;
  return <div className="allergy-map">{filtered.map((row) => <article key={row.id} className="allergy-map-row">
    <div className="treatment-heading"><h3>{clinicalName(row.name)}</h3>{row.severe && <span className="badge danger-tag">Severe reaction recorded</span>}{(row.sources || []).map((source) => <span key={source} className={`badge ${source === 'note' ? 'attention-tag' : 'neutral'}`}>{source === 'list' ? 'Allergy list' : 'Note only'}</span>)}</div>
    <p className="muted">{(Array.isArray(row.reactions) ? row.reactions : [row.reactions]).filter(Boolean).join(' · ') || 'Reaction not recorded'}</p>
    <div className="documented-source"><span className="muted">{row.firstDate ? `First documented ${formatDate(row.firstDate)}` : 'Date first documented not recorded'}</span><SourceChips ids={[(row.factIds || []).find((id) => String(factsById.get(id)?.date || factsById.get(id)?.dateTime || '').slice(0, 10) === String(row.firstDate || '').slice(0, 10)) || row.factIds?.[0]].filter(Boolean)} factsById={factsById} onSource={onSource} /></div>
    <h4>Exposure in this record</h4>{row.exposures?.length ? <ul className="exposure-list">{row.exposures.map((exposure, index) => <li key={`${exposure.medKey}-${index}`} className={exposure.relation === 'cross-reactive' ? 'exposure-related' : 'exposure-same'}>
      <p>{allergyExposure(exposure)}</p><span className="muted">{clinicalName(exposure.name)}</span><SourceChips ids={exposure.factIds} factsById={factsById} onSource={onSource} />
    </li>)}</ul> : <p className="muted">No exposure to this drug or related drugs found in medication orders or notes.</p>}
    <Badges row={row} findings={findings} />
  </article>)}</div>;
}
