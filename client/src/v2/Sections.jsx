import React, { useState } from 'react';
import SectionRows, { RowSources } from './SectionRows.jsx';
import Timeline from './Timeline.jsx';
import { AllergyMap, DiagnosisMap } from './ClinicalMap.jsx';
import { diagnosisRows } from './clinicalMap.js';
import PredictiveAnalysis from './PredictiveAnalysis.jsx';
import Status from './Status.jsx';
import { uiText, clinicalName, formatDate, presentationRows, sourceName } from './format.js';

const sectionEndpoints = {
  medications: ['/med/list'], diagnoses: ['/diagnosis/', '/problems/'], allergies: ['/allergies/'],
  presentation: ['/chiefcomplaint/'], timeline: ['/vitals/'], 'results-history': ['/lab/', '/rad/', '/clinical-notes/'],
};

function SectionCard({ id, title, count, record, loading, error, children, empty }) {
  const issues = Object.entries(record?.coverage?.perEndpoint || {}).filter(([endpoint, data]) =>
    sectionEndpoints[id]?.some((path) => endpoint.includes(path)) && (!data.ok || data.truncated));
  return <section id={id} className={`card record-card ${empty ? 'compact-empty' : ''}`} aria-labelledby={`${id}-heading`}>
    <div className="card-heading"><h2 id={`${id}-heading`}>{title}</h2><span className="muted">{count} {id === 'timeline' ? (count === 1 ? 'reading' : 'readings') : (count === 1 ? 'entry' : 'entries')}</span></div>
    {issues.map(([endpoint, data]) => <p key={endpoint} className="notice amber">{sourceName(endpoint)} {data.ok ? 'returned a partial response. This list may be incomplete.' : 'could not be loaded. Available sources are shown below.'}</p>)}
    {loading && !record ? <p className="empty-state" role="status">Loading EHR records…</p> : !record && error ? <p className="empty-state">Record entries are unavailable. {uiText(error)}</p> : children}
  </section>;
}

function CompactList({ rows = [], limit = 10, factsById, onSource, emptyMessage }) {
  const [expanded, setExpanded] = useState(false);
  if (!rows.length) return <p className="empty-state">{emptyMessage || 'No entries returned for this view.'}</p>;
  return <><ul className="compact-list">{(expanded ? rows : rows.slice(0, limit)).map((row, index) => <li key={row.id || index}>
    <div className="compact-entry"><div><strong>{clinicalName(row.name || row.allergen)}</strong>{row.isPrimary && <span className="badge neutral">Primary</span>}{row.origin === 'note' && <span className="note-tag">Note only</span>}{row.category && row.category !== 'diagnosis' && row.category !== 'symptom' && <span className="entry-category muted">{clinicalName(row.category)}</span>}</div>
      <div className="compact-meta"><span className="muted">{formatDate(row.date || row.startDate || row.dateTime)}</span><RowSources row={row} factsById={factsById} onSource={onSource} /></div></div>
    {(row.detail || row.remark) && <p className="muted">{row.detail || row.remark}</p>}
  </li>)}</ul>
    {rows.length > limit && <button type="button" className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : `Show all ${rows.length}`}</button>}
  </>;
}

function Allergies({ rows, factsById, onSource }) {
  if (!rows.length) return <p className="empty-state">No allergy entries returned for this view.</p>;
  return <div className="table-wrap"><table className="clinical-table allergy-table"><caption className="sr-only">Allergens, reactions and record sources</caption>
    <thead><tr>{['Allergen', 'Reaction', 'Source', 'Date', 'Status / Note only'].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={row.id || index} className={row.origin === 'note' ? 'note-row' : ''}>
      <td><strong>{clinicalName(row.allergen || row.name)}</strong></td><td>{[row.reactionType, row.symptoms].filter(Boolean).join(' · ') || row.detail || <span className="muted">Not recorded</span>}</td>
      <td><RowSources row={row} factsById={factsById} onSource={onSource} /></td><td className="date-cell">{formatDate(row.date || row.dateTime)}</td><td>{row.origin === 'note' ? <span className="note-tag">Note only</span> : <Status status={row.status || row.observedHistorical} origin={row.origin} />}</td>
    </tr>)}</tbody>
  </table></div>;
}

function Orders({ rows, ...common }) {
  const [expanded, setExpanded] = useState(false);
  if (!rows.length) return null;
  return <div className="orders-section"><button type="button" className="disclosure" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><span aria-hidden="true">{expanded ? '−' : '+'}</span>Lab &amp; imaging orders ({rows.length})</button>
    {expanded && <CompactList rows={rows} {...common} />}
  </div>;
}

function LabReports({ rows, factsById, onSource }) {
  const reports = new Map();
  for (const row of rows) reports.set(row.reportId, [...(reports.get(row.reportId) || []), row]);
  return <div className="lab-reports">{[...reports].map(([id, tests]) => <article className="lab-report" key={id}>
    <h3>{clinicalName(tests[0].panel || 'Lab report')}</h3><p className="muted">Specimen {formatDate(tests[0].dateTime || tests[0].date)}</p>
    <div className="table-wrap"><table className="clinical-table"><caption className="sr-only">{tests[0].panel || 'Lab report'} results</caption><thead><tr><th>Test</th><th>Result</th><th>Report range</th><th>Source</th></tr></thead><tbody>{tests.map((test) => <tr key={test.id} className={['high', 'low'].includes(test.flag) ? 'lab-abnormal' : ''}>
      <th scope="row">{clinicalName(test.name)}</th><td>{test.value} {test.unit}{['high', 'low'].includes(test.flag) && <span className="badge danger-tag">{test.flag === 'high' ? 'High' : 'Low'}</span>}</td><td>{test.range || 'Not recorded'}</td><td><RowSources row={test} factsById={factsById} onSource={onSource} /></td>
    </tr>)}</tbody></table></div>
  </article>)}</div>;
}

export default function Sections({ view, record, narrative, factsById, onSource, loading, error, profile, episodeId }) {
  const common = { factsById, onSource };
  const card = { record, loading, error };
  const diagnoses = profile?.clinicalMap?.diagnoses;
  const allergies = profile?.clinicalMap?.allergies;
  const mapped = { ...common, episodeId, findings: profile?.findings || [] };
  return <>
    <SectionCard id="medications" title="Medications" count={view.medications.length} empty={!view.medications.length} {...card}>{view.medications.length ? <SectionRows rows={view.medications} medication {...common} episodes={record?.episodes || []} /> : <p className="empty-state">No medication entries returned for this view.</p>}</SectionCard>
    <SectionCard id="diagnoses" title="Diagnoses" count={diagnoses ? diagnosisRows(diagnoses, episodeId).length : view.diagnoses.length} empty={!(diagnoses?.length || view.diagnoses.length)} {...card}>{profile?.clinicalMap?.basisNote && <p className="muted clinical-map-basis">{uiText(profile.clinicalMap.basisNote)}</p>}{diagnoses ? <DiagnosisMap rows={diagnoses} episodes={record?.episodes} risks={narrative?.risks || profile?.narrative?.risks || []} {...mapped} /> : <DiagnosisMap rows={view.diagnoses} episodes={record?.episodes} {...mapped} episodeId={null} />}</SectionCard>
    <SectionCard id="allergies" title="Allergies" count={view.allergies.length} empty={!view.allergies.length} {...card}>{allergies ? <AllergyMap rows={allergies} {...mapped} /> : <Allergies rows={view.allergies} {...common} />}</SectionCard>
    <PredictiveAnalysis narrative={narrative} {...common} />
    <SectionCard id="timeline" title="Timeline" count={view.vitals.length} {...card}><Timeline record={record} profile={profile} view={view} episodeId={episodeId} {...common} /></SectionCard>
    {episodeId && <SectionCard id="presentation" title="Presentation & complaints" count={view.presentation.length} empty={!view.presentation.length} {...card}><CompactList rows={presentationRows(view.presentation)} limit={8} {...common} /></SectionCard>}
    <SectionCard id="results-history" title="Results & history" count={view.results.length + view.orders.length} empty={!view.results.length && !view.orders.length} {...card}><LabReports rows={view.results.filter((row) => row.reportId)} {...common} /><CompactList rows={view.results.filter((row) => !row.reportId)} emptyMessage={view.results.some((row) => row.reportId) ? 'No other results, plans, history or procedures returned for this view.' : 'No results, plans, history or procedures returned for this view.'} {...common} /><Orders rows={view.orders} {...common} /></SectionCard>
  </>;
}
