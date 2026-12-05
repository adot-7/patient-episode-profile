import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchEpisode, fetchPatientShell, generateEpisodeSummary, generateLongitudinalSummary } from './api.js';
import { buildPatientProfile, episodeReport, episodeSnapshot, shortDate, shortTimestamp, compareDateValues } from './profileData.js';
import { clinicalReadingText, displayClinicalText, formatUnitExponent, noteEvidenceIds } from './displayData.js';
import { clinicianGlance } from './glanceData.js';
import VitalsChart from './VitalsChart.jsx';
import LabTrendChart from './LabTrendChart.jsx';
import { isVitalMeasurementOrder, vitalParameterRows } from '../../shared/vitals.js';
import { episodeBrief, latestEpisodeIds, compareEpisodes, episodeStartDateTime, episodeNumbers as buildEpisodeNumbers, mergeTimelineEvidence } from './timelineData.js';

const OVERVIEW = '__overview__';

function GenerationSource({ state, episodeNumbers = new Map() }) {
  if (!state?.model) {
    const progress = state?.progress;
    const labels = { queued: 'Waiting to prepare evidence', 'discovering-visits': 'Loading source visits', 'loading-visits': 'Retrieving selected visits', 'retrieving-notes': 'Retrieving all available note bodies', 'extracting-note-evidence': 'Processing all note passages in batches', 'reducing-note-evidence': 'Combining source-linked evidence', 'waiting-for-model-quota': 'Waiting for the model input quota to reset', synthesizing: 'Writing the clinical synthesis' };
    return progress ? <p className="coverage-note" role="status">{labels[progress.stage] || 'Preparing summary'}{progress.visitNumber ? ` · Episode ${progress.visitNumber}` : ''}{progress.waitSeconds ? ` · about ${progress.waitSeconds}s` : ` · ${progress.completed} / ${progress.total}`}</p> : null;
  }
  const label = ({ ollama: 'Local Ollama', gemini: 'Gemini', bharatcode: 'BharatCode', anthropic: 'Anthropic', recorded: 'Recorded source data' })[state.provider] || 'AI';
  const notes = state.inputCoverage?.notes;
  return <>
    <p className="coverage-note">{state.provider === 'recorded' ? 'Prepared from' : 'Generated with'} {label} · {state.model} · {state.summaryMode === 'recorded-facts' ? 'dated source excerpts; not AI-generated' : state.summaryMode === 'evidence-selection' ? 'AI-selected dated source excerpts; no generated clinical claims' : 'source-linked synthesis'} · draft for clinician review</p>
    {state.fallback && <p className="coverage-note" role="status">Gemini {state.fallback.reason}. Showing {state.provider === 'recorded' ? 'recorded source facts' : 'local recorded-evidence highlights'} instead.</p>}
    {notes && <details className="summary-source-coverage"><summary>Source coverage · {notes.uniqueFetchedBodies} note bodies / {notes.retrievedHeaders} headers</summary>
      <p className="coverage-note">Retrieved {notes.uniqueFetchedBodies} distinct non-empty notes from {notes.retrievedHeaders} header entries; {notes.duplicateBodyInstances} repeated copies deduplicated. {notes.retrievalComplete ? 'All available in-scope headers and note details retrieved.' : 'Source retrieval is incomplete or unverified; this is a partial record.'}</p>
      {notes.extractionComplete ? <p className="coverage-note">{notes.mode === 'full-text' ? 'Full fetched note text supplied to synthesis.' : `${notes.passagesSubmitted} / ${notes.totalPassages} passages passed through extraction; ${notes.extractionBatchesCompleted} / ${notes.extractionBatchesTotal} batches completed.`} {notes.includedUniqueBodies} notes represented in final evidence · {notes.includedUniqueBodyChars.toLocaleString()} / {notes.availableUniqueBodyChars.toLocaleString()} source characters. {notes.mode !== 'full-text' ? `${notes.truncatedUniqueBodies} notes represented by excerpts; ${notes.omittedUniqueBodies} notes not selected for final synthesis. ` : ''}Retrieval and passage processing do not guarantee clinical completeness.</p> : <p className="coverage-note" role="status">Evidence processing stopped after {notes.extractionBatchesCompleted} / {notes.extractionBatchesTotal} batches and {notes.passagesSubmitted} / {notes.totalPassages} passages. No complete AI narrative was generated; the displayed source highlights use a separate extractive fallback.</p>}
      {notes.visits?.some((visit) => visit.failedDetails || !visit.indexComplete) && <details><summary>Inspect source retrieval gaps</summary><ul>{notes.visits.filter((visit) => visit.failedDetails || !visit.indexComplete).map((visit) => <li key={visit.episodeId}>Episode {episodeNumbers.get(visit.episodeId) || '?'}: index {visit.indexComplete ? 'complete' : visit.stopReason || 'unverified'}; {visit.failedDetails || 0} failed note details. {visit.failedNoteIds?.join(', ')}</li>)}</ul></details>}
    </details>}
  </>;
}

function NoteEvidence({ evidence = [], episodeNumbers = new Map() }) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  if (!evidence.length) return null;
  const visible = evidence.filter((note) => `${note.evidenceId} ${note.noteIen} ${note.title} ${note.content || note.passages?.map((passage) => passage.text).join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  return <details className="note-evidence" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>Inspect note evidence supplied to synthesis · {evidence.length} sources</summary>
    {expanded && <><label>Find source ID or text <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label><p className="coverage-note">Exact supplied text. An excerpt can omit other parts of the note. Source visit associations do not establish one continuous admission.</p>{visible.map((note) => <details key={note.evidenceId} id={note.evidenceId}>
      <summary>{note.evidenceId} · {note.title || 'Clinical note'} · {note.dateOfEntry ? shortTimestamp(note.dateOfEntry) : 'Date not recorded'} · source note {note.noteIen || 'ID not supplied'}</summary>
      <p className="coverage-note">Visits: {note.sourceEpisodeIds.map((id) => `Episode ${episodeNumbers.get(id) || '?'}`).join(', ')} · {note.includedChars} / {note.sourceChars} source characters</p>
      {note.content ? <pre className="source-note-text">{note.content}</pre> : note.passages?.map((passage) => <div key={passage.id}><small>Source characters {passage.start}–{passage.end}</small><pre className="source-note-text">{passage.text}</pre></div>)}
    </details>)}</>}
  </details>;
}

function NoteSourceLinks({ item, evidence = [], episodeNumbers = new Map() }) {
  const ids = noteEvidenceIds(item);
  if (!ids.length) return null;
  const sources = ids.map((id) => evidence.find((note) => note.evidenceId === id)).filter(Boolean);
  return <details className="summary-note-sources"><summary>View {sources.length ? `${sources.length} source note${sources.length === 1 ? '' : 's'}` : 'source reference'}</summary>
    {sources.length ? sources.map((note) => <div key={note.evidenceId}>
      <strong>{note.title || 'Clinical note'} · {shortTimestamp(note.dateOfEntry)} · {note.sourceEpisodeIds.map((id) => `Episode ${episodeNumbers.get(id) || '?'}`).join(', ')}</strong>
      {note.content ? <pre className="source-note-text">{note.content}</pre> : note.passages?.map((passage) => <pre key={passage.id} className="source-note-text">{passage.text}</pre>)}
      <small>Source ID: {note.evidenceId} · {note.noteIen || 'source note ID not supplied'}</small>
    </div>) : <p>Source text is not available in this response; inspect the source-note panel.</p>}
  </details>;
}

function displayName(patient) {
  const demographics = patient?.demographics || {};
  return [demographics.firstName, demographics.lastName].filter(Boolean).join(' ') || 'Patient profile';
}

function episodeLabel(episode) {
  const label = String(episode?.label || episode?.name || episode?.id || 'Recorded episode');
  const place = label.replace(/^\d{1,2}\s+[A-Z]{3,4}[ ,]+\d{4}(?:\s+\d{1,2}:\d{2})?\s*-?\s*/i, '').trim();
  if (!place || place === episode?.id || /^[12]-[\w-]+$/.test(place)) return 'Visit details not supplied';
  return place;
}

function uniqueProvenance(facts) {
  const seen = new Set();
  return (facts || []).flatMap((fact) => Array.isArray(fact?.provenance) ? fact.provenance : []).filter((source) => {
    const key = JSON.stringify(source);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function ProvenanceAppendix({ records }) {
  const [expanded, setExpanded] = useState(false);
  if (!expanded) return <details className="provenance-appendix" onToggle={(event) => { if (event.currentTarget.open) setExpanded(true); }}><summary>Source provenance · expand to inspect sources</summary></details>;
  const noteSources = new Map();
  const endpointSources = new Map();

  for (const record of records) {
    const patient = record.patient;
    const episode = patient.episode?.label || patient.episodeId;
    const facts = [
      ...(patient.notes || []),
      ...(patient.diagnoses || []),
      ...(patient.problems || []),
      ...(patient.complaints || []),
      ...(patient.medications || []),
      ...(patient.allergies?.items || []),
      ...(patient.labOrders || []),
      ...(patient.radOrders || []),
      ...(patient.vitals || []),
    ];
    for (const source of uniqueProvenance(facts)) {
      if (source.sourceType === 'clinical-note') {
        const key = `${patient.episodeId}|${source.noteIen || source.endpoint}`;
        const item = noteSources.get(key) || {
          episodeId: patient.episodeId,
          episode,
          title: source.noteTitle || source.endpoint,
          noteDate: source.noteDate || '',
          paths: new Set(),
        };
        if (source.path) item.paths.add(source.path);
        noteSources.set(key, item);
        continue;
      }
      const key = `${patient.episodeId}|${source.endpoint}|${source.path}`;
      const item = endpointSources.get(key) || {
        episodeId: source.episodeId || patient.episodeId,
        episode,
        endpoint: source.endpoint || 'Sansys endpoint',
        path: source.path || '',
        count: 0,
      };
      item.count += 1;
      endpointSources.set(key, item);
    }
  }

  const notes = [...noteSources.values()].sort((a, b) => String(b.noteDate).localeCompare(String(a.noteDate)));
  const endpoints = [...endpointSources.values()].sort((a, b) => a.episode.localeCompare(b.episode) || a.endpoint.localeCompare(b.endpoint));
  if (!notes.length && !endpoints.length) return null;

  return <details className="provenance-appendix" open={expanded} onToggle={(event) => { if (!event.currentTarget.open) setExpanded(false); }}>
    <summary>Source provenance · {notes.length} notes · {endpoints.length} data sources</summary>
    <div className="provenance-appendix-content">
      {notes.length > 0 && <section>
        <h3>Clinical note sources</h3>
        <div className="table-wrap"><table className="provenance-table">
          <thead><tr><th>Episode</th><th>Note</th><th>Date</th><th>Source paths</th></tr></thead>
          <tbody>{notes.map((item, index) => <tr key={`${item.episodeId}-${item.title}-${index}`}>
            <td>{item.episode}</td><td>{item.title}</td><td>{item.noteDate || 'Not recorded'}</td><td>{[...item.paths].join('; ')}</td>
          </tr>)}</tbody>
        </table></div>
      </section>}
      {endpoints.length > 0 && <section>
        <h3>Sansys endpoint sources</h3>
        <div className="table-wrap"><table className="provenance-table">
          <thead><tr><th>Episode</th><th>Endpoint</th><th>Response path</th><th>Facts</th></tr></thead>
          <tbody>{endpoints.map((item, index) => <tr key={`${item.episodeId}-${item.endpoint}-${item.path}-${index}`}>
            <td>{item.episode}</td><td>{item.endpoint}</td><td>{item.path}</td><td>{item.count}</td>
          </tr>)}</tbody>
        </table></div>
      </section>}
    </div>
  </details>;
}

function Card({ title, eyebrow, action, className = '', children }) {
  return <section className={`card ${className}`}>
    <header className="card-header">
      <div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h2>{title}</h2></div>
      {action && <div className="card-action">{action}</div>}
    </header>
    {children}
  </section>;
}

function Empty({ children = 'No matching entry is recorded in the available data.' }) {
  return <p className="empty-state">{children}</p>;
}

function StatusPill({ children, tone = 'neutral' }) {
  if (!children) return null;
  const raw = String(children);
  const lower = raw.trim().toLowerCase();
  const autoTone = /^(active|completed|administered|verified)$/.test(lower) ? 'green'
    : /^(pending|hold|on hold|in progress)$/.test(lower) ? 'amber'
      : /^(low|high|abnormal|allergy)$/.test(lower) ? 'red'
        : /^(unreleased|inactive|removed|discontinued|cancelled|canceled)$/.test(lower) ? 'gray' : tone;
  const label = raw === raw.toUpperCase() && /[A-Z]/.test(raw)
    ? raw.toLowerCase().replace(/(^|[\s_-])([a-z])/g, (_match, gap, letter) => `${gap}${letter.toUpperCase()}`)
    : raw;
  return <span className={`pill pill-${autoTone}`}>{label}</span>;
}

function readableSourceLabel(value) {
  const text = clinicalReadingText(value);
  if (!text || text !== text.toLocaleUpperCase() || !/[A-Z]/.test(text)) return text;
  const sentenceCase = `${text[0]}${text.slice(1).toLocaleLowerCase()}`;
  const acronyms = { BP: 'BP', CBC: 'CBC', CT: 'CT', ECG: 'ECG', ER: 'ER', GCS: 'GCS', HIV: 'HIV', ICU: 'ICU', IM: 'IM', IP: 'IP', IV: 'IV', MRI: 'MRI', OP: 'OP', PPG: 'PPG', TB: 'TB', WBC: 'WBC' };
  return sentenceCase.replace(/\b(?:BP|CBC|CT|ECG|ER|GCS|HIV|ICU|IM|IP|IV|MRI|OP|PPG|TB|WBC)\b/gi, (word) => acronyms[word.toUpperCase()] || word);
}

function briefText(value, limit = 105) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

function episodeName(episodeNumber) { return `Episode ${episodeNumber || '?'}`; }
function visitTypeName(episode) { return String(episode?.visitType || '').toLowerCase() === 'inpatient' ? 'Inpatient' : 'Outpatient'; }

function medicationStatuses(medication) {
  return [...new Set([medication.status, ...(Array.isArray(medication.statuses) ? medication.statuses : [])].filter(Boolean))];
}

const TrendCards = React.memo(function TrendCards({ readings, episodeNumbers = new Map(), emptyMessage = 'No numeric vital trends are available for these episodes.' }) {
  const metrics = ['Systolic blood pressure', 'Diastolic blood pressure', 'Pulse', 'Temperature', 'Oxygen saturation', 'Respiratory rate', 'Weight'];
  const present = metrics.filter((metric) => readings.some((reading) => reading.name === metric));
  if (!present.length) return <Empty>{emptyMessage}</Empty>;
  return <div className="vitals-grid">{present.map((metric) => <VitalsChart key={metric} readings={readings} metric={metric} episodeNumbers={episodeNumbers} />)}</div>;
});

function VitalParameters({ records, episodeNumbers = new Map() }) {
  const rows = vitalParameterRows(records);
  const orders = records.flatMap(({ patient }) => (patient.labOrders || []).filter(isVitalMeasurementOrder).map((order) => ({ ...order, episodeId: patient.episodeId })));
  return <Card title="Vital parameters" eyebrow="Recorded measurements · separate from investigations">
    <p className="coverage-note">Latest recorded value per parameter. Each row retains its own measurement timestamp.</p>
    {rows.length ? <dl className="vital-parameter-list">{rows.map((row) => <div className="vital-parameter-row" key={`${row.name.toLowerCase()}-${row.unit}`}>
      <dt>{row.name}</dt>
       <dd><strong>{row.value}{row.unit ? ` ${row.unit}` : ' (unit not supplied)'}</strong><span>{row.dateTime ? shortTimestamp(row.dateTime) : 'Date not recorded'}{row.episodeId ? ` · Episode ${episodeNumbers.get(row.episodeId) || '?'}` : ''}</span></dd>
    </div>)}</dl> : <Empty>No measured vital parameters are recorded in these episode records.</Empty>}
     {orders.length > 0 && <details className="vital-measurement-orders"><summary>Vital measurement orders · {orders.length}</summary><p className="coverage-note">These are orders, not confirmed measurements. They are kept separate from laboratory and imaging investigations.</p><ul className="clean-list">{orders.map((order, index) => <li key={`${order.episodeId}-${index}`}><strong className="source-clinical-label">{readableSourceLabel(order.name)}</strong><span>{order.status || 'Status not supplied'} · {order.orderDateTime || 'Order date not supplied'} · Episode {episodeNumbers.get(order.episodeId) || '?'}</span></li>)}</ul></details>}
  </Card>;
}

function EpisodeReport({ patient, episodeNumber }) {
  const sections = episodeReport(patient).filter((section) => section.key !== 'observations');
  return <section className="episode-report">
    <header className="episode-report-header"><h2>Recorded visit facts</h2><span>Episode {episodeNumber || '?'} · {patient.episode?.startDate ? shortDate(patient.episode.startDate) : 'Date not recorded'}</span></header>
    <div className="episode-report-grid">{sections.map((section) => <section className={`report-section report-${section.key}`} key={section.title}>
      <h3>{section.title}</h3>
      {section.lines.length === 1 ? <p>{displayClinicalText(section.lines[0])}</p> : <ul>{section.lines.map((line, index) => <li key={`${section.title}-${index}`}>{displayClinicalText(line)}</li>)}</ul>}
    </section>)}</div>
  </section>;
}

function PatientHeading({ patient, dfn }) {
  const demographics = patient?.demographics || {};
  return <div className="patient-heading">
    <div className="patient-heading-main">
      <div className="patient-name-row"><h1>{displayName(patient)}</h1>{demographics.syntheticDemo && <StatusPill tone="blue">Fictional demo data</StatusPill>}</div>
      <div className="patient-demographics">
        <span><b>Patient ID</b> {demographics.uhid || dfn || '—'}</span>
        <span><b>Age / sex</b> {[demographics.age, demographics.sex].filter(Boolean).join(' / ') || '—'}</span>
        <span><b>DOB</b> {demographics.dob ? shortDate(demographics.dob) : '—'}</span>
        <span><b>IP number</b> {demographics.ipNo || '—'}</span>
        {demographics.primaryPhysician && <span><b>Primary physician</b> {demographics.primaryPhysician}</span>}
      </div>
    </div>
  </div>;
}

function FactSource({ label, provenance = [], noteEvidence = [] }) {
  const noteOnly = provenance.some((source) => source.sourceType === 'clinical-note') && !provenance.some((source) => source.sourceType === 'sansys-endpoint');
  return <details className="fact-source"><summary>{noteOnly ? 'Clinical-note source · verify' : 'Source & coding'}</summary>
    <p>Recorded wording: {label}</p>
    <ul>{provenance.map((source, index) => {
      const note = noteEvidence.find((item) => item.noteIen === source.noteIen);
      return <li key={index}>{source.sourceType === 'clinical-note'
        ? <>Clinical note · {source.noteTitle || note?.title || 'Untitled'} · {shortTimestamp(source.noteDate || note?.dateOfEntry)}{source.path ? ` · ${source.path}` : ''}{note?.content && <pre className="source-note-text">{note.content}</pre>}</>
        : <>API record · {source.endpoint || 'endpoint not recorded'}{source.path ? ` · ${source.path}` : ''}</>}</li>;
    })}</ul>
  </details>;
}

function ClinicianGlance({ records, shell, episodeNumbers, onEpisode, noteEvidence = [], provider, noteStatus }) {
  const { latest, presentations, recentLabs, latestOxygen, reviewOrders } = useMemo(() => clinicianGlance(records), [records]);
  const allergy = shell?.allergies?.items?.[0];
  const sourceKind = (fact) => fact.provenance?.some((source) => source.sourceType === 'clinical-note') && !fact.provenance?.some((source) => source.sourceType === 'sansys-endpoint') ? 'Clinical note · verify' : 'API record';
  return <Card title="Clinician quick view" eyebrow="Recorded facts · select a row to inspect its visit" className="glance-card">
    <p className="coverage-note">A fast starting point across visits. These are recorded facts and deterministic groupings, not an AI diagnosis or a statement about the patient’s current state. {noteStatus === 'error' ? 'Some note-derived facts may be unavailable; inspect source notes in the visit.' : noteStatus !== 'ready' ? 'Note-derived entries may appear after source-note retrieval.' : ''}</p>
    <div className="glance-grid">
      <section><h3>Latest recorded visit</h3>{latest ? <>
        <button type="button" className="glance-fact" onClick={() => onEpisode(latest.episodeId)}><strong>{episodeName(episodeNumbers.get(latest.episodeId))} · {visitTypeName(latest.episode)}</strong><span>{shortTimestamp(episodeStartDateTime(latest.episode) || latest.episode?.startDate)}</span></button>
        <p>Primary diagnosis: {latest.diagnoses?.find((item) => item.isPrimary) ? readableSourceLabel(latest.diagnoses.find((item) => item.isPrimary).diagnosis) : 'Not marked in source'}</p>
      </> : <Empty>No visit records loaded.</Empty>}</section>
      <section><h3>Presenting concerns</h3>{presentations.length ? <ul>{presentations.map((item, index) => <li key={`${item.episodeId}-${item.name}-${index}`}>
        <button type="button" className="glance-fact" onClick={() => onEpisode(item.episodeId, { kind: 'complaint', name: item.name, date: item.date })}><strong>{readableSourceLabel(item.name)}</strong><span>{shortTimestamp(item.date)} · Episode {episodeNumbers.get(item.episodeId) || '?'}</span><small>{sourceKind(item)}</small></button>
        <FactSource label={item.name} provenance={item.provenance} noteEvidence={noteEvidence} />
      </li>)}</ul> : <Empty>None in structured records; notes may contain further presentation detail.</Empty>}</section>
      <section><h3>Recent measured facts</h3>{[...recentLabs, ...(latestOxygen ? [latestOxygen] : [])].length ? <ul>{[...recentLabs, ...(latestOxygen ? [latestOxygen] : [])].map((reading, index) => <li key={`${reading.name}-${reading.dateTime}-${index}`}><button type="button" className="glance-fact" onClick={() => onEpisode(reading.episodeId)}><strong>{reading.name}: {reading.displayValue ?? reading.value} {formatUnitExponent(reading.unit)}</strong><span>{shortTimestamp(reading.dateTime)} · Episode {episodeNumbers.get(reading.episodeId) || '?'}</span><small>Measured result · open visit</small></button></li>)}</ul> : <Empty>No dated numerical results returned.</Empty>}</section>
      <section><h3>Review before acting</h3>{allergy && <p><strong>Allergy recorded:</strong> {readableSourceLabel(allergy.allergy)}{allergy.reaction ? ` · ${allergy.reaction}` : ''}</p>}{reviewOrders.length ? <ul>{reviewOrders.map((item, index) => <li key={`${item.episodeId}-${item.medication}-${index}`}><button type="button" className="glance-fact" onClick={() => onEpisode(item.episodeId)}><strong>{readableSourceLabel(item.medication)}</strong><span>{item.status} order · {shortTimestamp(item.startDate)} · Episode {episodeNumbers.get(item.episodeId) || '?'}</span></button></li>)}</ul> : <p>No pending or unreleased orders in loaded visit windows.</p>}<small>An order does not confirm administration.</small></section>
    </div>
    <details className="glance-method"><summary>What is AI-generated here?</summary><p>This quick view, diagnosis/problem groups, orders, allergies, and graphs organize API records and explicitly extracted note facts. {provider === 'recorded' ? 'AI synthesis is unavailable; the summary shows recorded excerpts.' : provider ? 'AI writes the overall clinical story and possible-risk outlook, and synthesizes the investigation and medication narratives.' : 'The AI synthesis is still pending; the recorded-facts view does not depend on it.'} When AI runs, it also selects source passages if note text exceeds the model budget. A labelled chief-complaint line or structured note object can be shown with a clinical-note source; an arbitrary assessment is not automatically promoted to a confirmed diagnosis. Expand sources to check the exact text and dates.</p></details>
  </Card>;
}

function EpisodeDiagnoses({ records, episodeNumbers, onEpisode, noteEvidence = [] }) {
  const episodes = [...records].sort((left, right) => compareEpisodes(left.patient.episode, right.patient.episode));
  const diagnosed = episodes.map((record) => ({
    ...record,
    diagnoses: [...(record.patient.diagnoses || [])].sort((left, right) => compareDateValues(left.dateEntered, right.dateEntered)),
    problems: [...(record.patient.problems || [])].sort((left, right) => compareDateValues(left.dateOnset, right.dateOnset)),
  }));
  const renderVisits = (visits) => <div className="episode-diagnosis-list">{visits.map(({ patient, diagnoses, problems }) => {
    const number = episodeNumbers.get(patient.episodeId);
    const meds = patient.medications || [];
    const unassigned = patient.unassignedMedicationOrders || [];
    return <article className={`episode-diagnosis-group episode-accent-${((number || 1) - 1) % 5}`} key={patient.episodeId}>
      <header className="episode-diagnosis-header">
        <div><button type="button" className="episode-diagnosis-visit" onClick={() => onEpisode(patient.episodeId)}>{episodeName(number)} <StatusPill tone={patient.episode?.visitType === 'inpatient' ? 'blue' : 'gray'}>{visitTypeName(patient.episode)}</StatusPill><span className="visually-hidden"> · open visit</span></button><span>{shortTimestamp(episodeStartDateTime(patient.episode) || patient.episode?.startDate)}{patient.episode?.label ? ` · ${readableSourceLabel(episodeLabel(patient.episode))}` : ''}</span></div>
        <div className="episode-diagnosis-counts">{diagnoses.length > 0 && <StatusPill>{`${diagnoses.length} diagnoses`}</StatusPill>}{problems.length > 0 && <StatusPill tone="gray">{`${problems.length} problems`}</StatusPill>}</div>
      </header>
      <div className="episode-diagnosis-facts">{diagnoses.length === 0 && problems.length === 0 && <p className="episode-no-diagnosis">No diagnosis or problem rows were returned for this visit.</p>}{diagnoses.map((diagnosis, index) => <div className="episode-fact-wrapper" key={`${diagnosis.diagnosis}-${index}`}><button type="button" className="episode-diagnosis-link" onClick={() => onEpisode(patient.episodeId, { kind: 'diagnosis', name: diagnosis.diagnosis, date: diagnosis.dateEntered })} title="Open this visit and focus this diagnosis">
         <span><strong className="source-clinical-label">{readableSourceLabel(diagnosis.diagnosis)}</strong>{diagnosis.isPrimary && <StatusPill tone="blue">Primary</StatusPill>}</span>
         <small>{diagnosis.dateEntered ? `Recorded ${shortTimestamp(diagnosis.dateEntered)}` : 'Diagnosis date not recorded'}</small>
      </button><FactSource label={diagnosis.diagnosis} provenance={diagnosis.provenance} noteEvidence={noteEvidence} /></div>)}{problems.map((problem, index) => <div className="episode-fact-wrapper" key={`${problem.problem}-${index}`}><button type="button" className="episode-problem-link" onClick={() => onEpisode(patient.episodeId, { kind: 'problem', name: problem.problem, date: problem.dateOnset })} title="Open this visit and focus this problem">
         <span><strong className="source-clinical-label">{readableSourceLabel(problem.problem)}</strong>{problem.status && <StatusPill>{problem.status}</StatusPill>}</span>
         <small>{problem.dateOnset ? `Onset recorded ${shortTimestamp(problem.dateOnset)}` : 'Onset date not recorded'} · onset is not a status-change date</small>
      </button><FactSource label={problem.problem} provenance={problem.provenance} noteEvidence={noteEvidence} /></div>)}</div>
      <details className="episode-diagnosis-orders"><summary>{meds.length} medication orders overlapping this visit{unassigned.length ? ` · ${unassigned.length} unassigned source orders` : ''}</summary>
        <p className="coverage-note">{patient.medicationCoverage?.windowMeaning || 'Orders are grouped by dated visit overlap.'} Date proximity does not establish why an order was placed or confirm administration.</p>
        {meds.length > 0 && <ul>{meds.map((medication, index) => <li key={`${medication.medication}-${index}`}><strong className="source-clinical-label">{readableSourceLabel(medication.medication)}</strong> {medicationStatuses(medication).map((status) => <StatusPill key={status}>{status}</StatusPill>)}<small>{[medication.startDate && `Start ${shortTimestamp(medication.startDate)}`, medication.stopDate && `Stop ${shortTimestamp(medication.stopDate)}`].filter(Boolean).join(' · ') || 'Order dates not recorded'}{medication.indication ? ` · Source indication: ${readableSourceLabel(medication.indication)}` : ' · No explicit indication returned'}</small></li>)}</ul>}
        {unassigned.length > 0 && <details><summary>Other-date or undated source orders · {unassigned.length}</summary><ul>{unassigned.map((medication, index) => <li key={`unassigned-${medication.medication}-${index}`}><strong className="source-clinical-label">{readableSourceLabel(medication.medication)}</strong> {medicationStatuses(medication).map((status) => <StatusPill key={status}>{status}</StatusPill>)}<small>{medication.startDate ? `Order starts ${shortTimestamp(medication.startDate)}` : 'Order start not recorded'} · not assigned to this visit</small></li>)}</ul></details>}
      </details>
    </article>;
  })}</div>;
  return <Card title="Diagnoses & problems by episode" eyebrow="Select a row to open and focus that record · source details expand separately">
    <p className="coverage-note">Source diagnoses are grouped under the visit where Sansys returned them. The number means chronological visit order, not a confirmed admission number.</p>
    {diagnosed.length ? renderVisits(diagnosed) : <Empty>No visit records are loaded.</Empty>}
  </Card>;
}

function PatientOverview({ shell, records, profile, failedRecords, episodeNumbers, onEpisode, longitudinal, onRegenerate }) {
  const conditions = profile.conditions;
  const allergies = profile.allergies.length ? profile.allergies : (shell?.allergies?.items || []);
  const allergyEvents = allergies.flatMap((allergy) => (allergy.records?.length ? allergy.records : [{ episodeId: '', date: allergy.date || '' }])
    .map((record) => ({ ...allergy, recordDate: record.date, recordEpisodeId: record.episodeId })))
    .sort((left, right) => compareDateValues(left.recordDate, right.recordDate));
  const history = longitudinal.backgroundHistory || records.flatMap((record) => record.patient.backgroundHistory || []);
  const synthesizing = ['queued', 'loading'].includes(longitudinal.status);
  const diagnosisRecords = useMemo(() => mergeTimelineEvidence(records, longitudinal.timelineEvidence), [records, longitudinal.timelineEvidence]);
  const medications = [...profile.medications].sort((left, right) => (
    Number(right.statuses.some((status) => status.toLowerCase() === 'active'))
      - Number(left.statuses.some((status) => status.toLowerCase() === 'active'))
    || left.name.localeCompare(right.name)
  ));
  const visibleConditions = conditions.slice(0, 8);
  const visibleMedications = medications.slice(0, 10);
  return <div className="view-stack">
    <div className="view-title-row">
       <div><h1>Patient overview</h1><p>{records.length} recorded visit{records.length === 1 ? '' : 's'}</p></div>
    </div>
    <ClinicianGlance records={diagnosisRecords} shell={shell} episodeNumbers={episodeNumbers} onEpisode={onEpisode} noteEvidence={longitudinal.noteEvidence} provider={longitudinal.provider} noteStatus={longitudinal.status} />
    <Card title={longitudinal.provider === 'recorded' ? 'Recorded cross-episode highlights (AI unavailable)' : 'Longitudinal clinical summary'} eyebrow={longitudinal.provider === 'recorded' ? 'Source facts · across episodes' : 'AI synthesis · across episodes'} action={<button type="button" disabled={!records.length || synthesizing} onClick={onRegenerate}>{synthesizing ? 'Synthesizing…' : 'Regenerate'}</button>}>
      {longitudinal.error && <div className="error-banner" role="alert">{longitudinal.error}</div>}
      <GenerationSource state={longitudinal} episodeNumbers={episodeNumbers} />
      {longitudinal.summary ? <AiSummary summary={longitudinal.summary} exclude={['monitoring considerations', 'recorded background', 'diagnoses by episode']} narrative={longitudinal.provider === 'gemini' || longitudinal.provider === 'anthropic' || longitudinal.provider === 'bharatcode'} episodeNumbers={episodeNumbers} evidence={longitudinal.noteEvidence} onEpisode={onEpisode} /> : <Empty>{synthesizing ? 'Connecting the clinical story across dated visit records…' : longitudinal.status === 'error' ? 'The longitudinal synthesis is unavailable. Dated source records remain available below.' : 'The AI longitudinal synthesis will appear after visit records finish loading.'}</Empty>}
      {longitudinal.coverage && (longitudinal.coverage.failedEpisodes?.length || longitudinal.coverage.truncated) ? <p className="coverage-note">Covered {longitudinal.coverage.summarizedEpisodes} of {longitudinal.coverage.requestedEpisodes} selected visits. {longitudinal.coverage.failedEpisodes?.length ? `${longitudinal.coverage.failedEpisodes.length} visit records could not be loaded. ` : ''}{longitudinal.coverage.truncated ? 'Only the first 30 selected visits were included.' : ''}</p> : null}
      <NoteEvidence evidence={longitudinal.noteEvidence} episodeNumbers={episodeNumbers} />
    </Card>
    <EpisodeDiagnoses records={diagnosisRecords} episodeNumbers={episodeNumbers} onEpisode={onEpisode} noteEvidence={longitudinal.noteEvidence} />
    <div className="overview-brief-grid">
      <Card title="History & habits" eyebrow="Recorded background">
         {history.length ? <ul className="history-timeline">{history.slice().sort((left, right) => compareDateValues(left.date, right.date)).map((item, index) => <li key={`${item.category}-${item.label}-${index}`}><time>{item.date ? shortTimestamp(item.date) : 'Date not recorded'}</time><div><strong>{item.category === 'Social history' ? 'Habits' : item.category === 'Family history' ? 'Related history' : item.category || 'History'}{item.label && !/^(social history|family history)$/i.test(item.label) ? ` · ${item.label}` : ''}</strong><span>{item.value}</span><small>{item.noteTitle}{item.episodeId && <> · <button type="button" className="text-link" onClick={() => onEpisode(item.episodeId)}>Episode {episodeNumbers.get(item.episodeId) || '?'}</button></>}</small></div></li>)}</ul> : <Empty>No history or habits were found in the retrieved note details.</Empty>}
      </Card>
      <section className="allergy-brief" aria-label="Recorded allergies">
        <h2>Allergy record</h2>
        {allergyEvents.length
          ? <ol className="allergy-timeline">{allergyEvents.map((allergy, index) => <li key={`${allergy.allergy}-${allergy.recordEpisodeId}-${allergy.recordDate}-${index}`}><time>{allergy.recordDate ? `Recorded ${shortTimestamp(allergy.recordDate)}` : 'Record date not supplied'}</time><div><strong>{readableSourceLabel(allergy.allergy)}</strong>{allergy.reaction && <span>Reaction: {allergy.reaction}</span>}{allergy.symptoms && <span>Recorded symptoms: {allergy.symptoms}</span>}{allergy.recordEpisodeId && <small><button type="button" className="text-link" onClick={() => onEpisode(allergy.recordEpisodeId)}>Episode {episodeNumbers.get(allergy.recordEpisodeId) || '?'}</button></small>}</div></li>)}</ol>
          : <p>{shell?.allergies?.status || 'No allergy items returned.'}</p>}
      </section>
    </div>
    <Card title="Possible risk outlook & monitoring priorities" eyebrow={longitudinal.provider === 'recorded' ? 'Recorded review points · AI unavailable' : 'AI-generated possible concerns · clinician review'}>
      <p className="coverage-note">Possible concerns are hypotheses from historical records, not confirmed outcomes or an individualized risk score. The patient's current state is unknown.</p>
      {longitudinal.summary ? <AiSummary summary={longitudinal.summary} only={['monitoring considerations']} episodeNumbers={episodeNumbers} evidence={longitudinal.noteEvidence} onEpisode={onEpisode} /> : <Empty>{synthesizing ? 'Reviewing recorded conditions and trends…' : 'Monitoring considerations require the longitudinal AI synthesis.'}</Empty>}
    </Card>
    <LabResults records={records} episodeNumbers={episodeNumbers} />
    <Card title="Vital-sign trends" className="span-two">
       <TrendCards readings={profile.vitalReadings} episodeNumbers={episodeNumbers} />
    </Card>
    <details className="overview-details">
      <summary>Expanded patient history · diagnoses, problems, and medication courses</summary>
      <div className="overview-grid">
      <Card title="Conditions recorded">
        {visibleConditions.length ? <div className="condition-list">{visibleConditions.map((condition) => <article className="condition-row" key={`${condition.kind}-${condition.label}`}>
           <div className="condition-main"><strong>{readableSourceLabel(condition.label)}</strong><div className="condition-meta"><span>{condition.kind}</span>{condition.primary && <StatusPill tone="blue">Primary</StatusPill>}{condition.statuses.map((status) => <StatusPill key={status}>{status}</StatusPill>)}</div></div>
          <div className="condition-episodes">{condition.episodes.map((episode) => <button type="button" className="text-link" key={episode.id} onClick={() => onEpisode(episode.id)} title={episode.date || 'Visit date not recorded'}>Episode {episodeNumbers.get(episode.id) || '?'}</button>)}</div>
        </article>)}</div> : <Empty />}
         {conditions.length > visibleConditions.length && <details className="more-records"><summary>Show {conditions.length - visibleConditions.length} more recorded conditions</summary><div className="condition-list">{conditions.slice(visibleConditions.length).map((condition) => <article className="condition-row" key={`${condition.kind}-${condition.label}`}><div className="condition-main"><strong>{readableSourceLabel(condition.label)}</strong><div className="condition-meta"><span>{condition.kind}</span>{condition.statuses.map((status) => <StatusPill key={status}>{status}</StatusPill>)}</div></div><div className="condition-episodes">{condition.episodes.map((episode) => <button type="button" className="text-link" key={episode.id} onClick={() => onEpisode(episode.id)} title={episode.date || 'Visit date not recorded'}>Episode {episodeNumbers.get(episode.id) || '?'}</button>)}</div></article>)}</div></details>}
      </Card>
      <Card title="Medication history">
        {visibleMedications.length ? <div className="table-wrap"><table className="clinical-table">
          <thead><tr><th>Medication</th><th>Recorded status</th><th>Schedule / course</th><th>Episodes</th></tr></thead>
          <tbody>{visibleMedications.map((medication) => <tr key={`${medication.name}-${medication.route}`}>
            <td><strong className="source-clinical-label">{readableSourceLabel(medication.name)}</strong>{medication.route && <small>{readableSourceLabel(medication.route)}</small>}</td>
            <td>{medication.statuses.length ? medication.statuses.map((status) => <StatusPill key={status}>{status}</StatusPill>) : 'Not recorded'}</td>
            <td>{[...medication.schedules, medication.starts.length ? `Order starts ${medication.starts.map(shortTimestamp).join(', ')}` : '', medication.stops.length ? `Order ends ${medication.stops.map(shortTimestamp).join(', ')}` : ''].filter(Boolean).join(' · ') || 'No schedule or dates recorded'}</td>
            <td><div className="episode-chip-list">{medication.episodes.map((episode) => <button type="button" className="text-link" key={episode.id} onClick={() => onEpisode(episode.id)} title={episode.date || 'Visit date not recorded'}>Episode {episodeNumbers.get(episode.id) || '?'}</button>)}</div></td>
          </tr>)}</tbody>
        </table></div> : <Empty />}
        {medications.length > visibleMedications.length && <details className="more-records"><summary>Show {medications.length - visibleMedications.length} more medication records</summary><div className="table-wrap"><table className="clinical-table"><thead><tr><th>Medication</th><th>Status</th><th>Schedule / course</th><th>Episodes</th></tr></thead><tbody>{medications.slice(visibleMedications.length).map((medication) => <tr key={`${medication.name}-${medication.route}`}><td><strong className="source-clinical-label">{readableSourceLabel(medication.name)}</strong>{medication.route && <small>{readableSourceLabel(medication.route)}</small>}</td><td>{medication.statuses.map((status) => <StatusPill key={status}>{status}</StatusPill>)}</td><td>{[...medication.schedules, ...medication.starts.map((date) => `Order starts ${shortTimestamp(date)}`), ...medication.stops.map((date) => `Order ends ${shortTimestamp(date)}`)].filter(Boolean).join(' · ') || 'Not recorded'}</td><td>{medication.episodes.map((episode) => <button type="button" className="text-link" key={episode.id} onClick={() => onEpisode(episode.id)}>Episode {episodeNumbers.get(episode.id) || '?'}</button>)}</td></tr>)}</tbody></table></div></details>}
      </Card>
      {failedRecords.length > 0 && <Card title="Episodes not loaded" eyebrow="Data availability" className="span-two">
        {failedRecords.map((record) => <div className="load-failure" key={record.episode.id}><strong>{episodeLabel(record.episode)}</strong><span>{record.error}</span></div>)}
      </Card>}
      </div>
    </details>
  </div>;
}

function DiagnosisCard({ patient, focusedDiagnosis }) {
  const diagnoses = patient.diagnoses || [];
  return <Card title="Diagnoses" eyebrow="Episode record">
    {diagnoses.length ? <div className="fact-list">{diagnoses.map((diagnosis, index) => <article className={`fact-row ${focusedDiagnosis?.kind === 'diagnosis' && focusedDiagnosis.name === diagnosis.diagnosis && focusedDiagnosis.date === diagnosis.dateEntered ? 'clinical-fact-focused' : ''}`} tabIndex={focusedDiagnosis?.kind === 'diagnosis' && focusedDiagnosis.name === diagnosis.diagnosis && focusedDiagnosis.date === diagnosis.dateEntered ? -1 : undefined} key={`${diagnosis.diagnosis}-${index}`}>
      <div><strong className="source-clinical-label">{readableSourceLabel(diagnosis.diagnosis)}</strong>{diagnosis.isPrimary && <StatusPill tone="blue">Primary</StatusPill>}<span>{diagnosis.type || ''} {diagnosis.dateEntered ? `· Recorded ${shortTimestamp(diagnosis.dateEntered)}` : '· Date not recorded'}</span></div>
      <FactSource label={diagnosis.diagnosis} provenance={diagnosis.provenance} />
    </article>)}</div> : <Empty />}
  </Card>;
}

function EpisodeMedicationCard({ patient, alternatives = [], episodeNumbers = new Map(), onEpisode }) {
  const [expanded, setExpanded] = useState(false);
  const medications = [...(patient.medications || [])].sort((left, right) => Number(String(right.status).toLowerCase() === 'active') - Number(String(left.status).toLowerCase() === 'active') || compareDateValues(left.startDate, right.startDate));
  const visible = expanded ? medications : medications.slice(0, 6);
  const coverage = patient.medicationCoverage;
  const unassigned = patient.unassignedMedicationOrders || [];
  return <Card title={`Medication orders · ${medications.length}`} className="episode-medications">
    <p className="coverage-note">{coverage?.windowMeaning || 'Orders overlapping the inferred visit window.'} An order or ACTIVE status does not confirm administration or indicate which diagnosis it treats.</p>
    {coverage?.excludedOutsideWindow > 0 && <p className="medication-source-notice">Sansys returned {coverage.returnedOrders} orders; {coverage.excludedOutsideWindow} were not assigned to this visit ({coverage.medicationWindowFrom ? shortDate(coverage.medicationWindowFrom) : 'start unknown'} – {coverage.medicationWindowTo ? shortDate(coverage.medicationWindowTo) : 'end unknown'}). See the other-date/undated orders below.</p>}
    {unassigned.length > 0 && <details className="medication-source-notice"><summary>{unassigned.length} other-date or undated source orders</summary><p>These orders are visible for review but do not count as orders overlapping this visit's medication window.</p><ul>{unassigned.map((medication, index) => <li key={`unassigned-${index}`}><strong className="source-clinical-label">{readableSourceLabel(medication.medication)}</strong> {medication.startDate ? `· Order starts ${shortTimestamp(medication.startDate)}` : '· Order start not recorded'} {medicationStatuses(medication).map((status) => <StatusPill key={status}>{status}</StatusPill>)}</li>)}</ul></details>}
    {medications.length ? <div className="fact-list medication-course-grid">{visible.map((medication, index) => {
      const statuses = medicationStatuses(medication);
      return <article className="fact-row" key={`${medication.medication}-${index}`}>
        <div className="fact-row-top"><strong className="source-clinical-label">{readableSourceLabel(medication.medication)}</strong><span className="fact-statuses">{statuses.length ? statuses.map((status) => <StatusPill key={status}>{status}</StatusPill>) : <StatusPill>Not recorded</StatusPill>}</span></div>
      <span>{[medication.schedule, medication.scheduleType, medication.route].filter(Boolean).join(' · ') || 'Schedule / route not recorded'}</span>
        <dl className="medication-dates"><div><dt>Order starts</dt><dd>{medication.startDate ? shortTimestamp(medication.startDate) : 'Not recorded'}</dd></div><div><dt>Order ends</dt><dd>{medication.stopDate ? shortTimestamp(medication.stopDate) : 'Not recorded'}</dd></div></dl>
      </article>;
     })}</div> : <Empty>{coverage?.excludedOutsideWindow ? 'No dated medication orders could be assigned to this visit window. Other-date/undated orders are listed separately, not silently treated as this visit’s treatment.' : `Sansys returned no medication orders for this ${patient.episode?.visitType || 'recorded'} visit. This does not mean the patient has no medication history.`}</Empty>}
    {medications.length > 6 && <button className="text-link" type="button" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : `Show all ${medications.length} medication orders`}</button>}
      {!medications.length && alternatives.length > 0 && <div className="medication-other-visits"><strong>Orders available in other visits</strong>{alternatives.slice(0, 3).map(({ patient: other }) => <button className="text-link" type="button" key={other.episodeId} onClick={() => onEpisode?.(other.episodeId)}>{episodeName(episodeNumbers.get(other.episodeId))} · {visitTypeName(other.episode)} · {shortTimestamp(episodeStartDateTime(other.episode) || other.episode?.startDate)} · {other.medications.length} orders</button>)}</div>}
  </Card>;
}

function OrderCard({ title, items, labelKey, dateKey }) {
  return <Card title={title}>
    {items?.length ? <div className="fact-list">{items.map((item, index) => <article className="fact-row" key={`${item[labelKey]}-${index}`}>
      <div className="fact-row-top"><strong className="source-clinical-label">{readableSourceLabel(item[labelKey])}</strong><StatusPill>{item.status}</StatusPill></div>
      <span>{[item.section, item.imagingType].filter(Boolean).join(' · ') || 'Order record'}</span>
      {item[dateKey] && <small>{shortTimestamp(item[dateKey])}</small>}
    </article>)}</div> : <Empty />}
  </Card>;
}

function LabResults({ records, episodeNumbers = new Map() }) {
  const [focus, setFocus] = useState('all');
  const profile = useMemo(() => buildPatientProfile(records), [records]);
  const orders = records.flatMap(({ patient }) => (patient.labOrders || []).filter((order) => !isVitalMeasurementOrder(order)).map((order) => ({ ...order, episodeId: patient.episodeId })));
  const results = orders.flatMap((order) => (order.results || []).map((result) => ({ ...result, name: result.name || order.name, episodeId: order.episodeId, orderDateTime: order.orderDateTime })));
  const patterns = { dengue: /platelet|hematocrit|haematocrit|wbc|white blood|haemoglobin|hemoglobin/i, diabetes: /glucose|blood sugar|hba1c|creatinine|ketone/i, renal: /creatinine|urea|egfr|potassium|sodium/i, liver: /bilirubin|ast|alt|albumin|inr/i };
  const pattern = patterns[focus];
  const visible = pattern ? results.filter((result) => pattern.test(result.name)) : results;
  const series = [...new Set(profile.labReadings.filter((reading) => !pattern || pattern.test(reading.name)).map((reading) => reading.name))];
  return <Card title="Laboratory results & trends" eyebrow="Measured results · timestamped" action={<label className="focus-picker">Clinical focus <select disabled={!results.length} value={focus} onChange={(event) => setFocus(event.target.value)}><option value="all">All results</option><option value="dengue">Dengue / haematology</option><option value="diabetes">Diabetes / glucose</option><option value="renal">Renal / electrolytes</option><option value="liver">Liver function</option></select></label>}>
    {!results.length && <p className="coverage-note">No measured results available to filter. {orders.length} laboratory order records loaded.</p>}
    <p className="coverage-note">Focus changes result emphasis only; it does not assign a diagnosis.</p>
    {visible.length ? <>
       {series.length > 0 && <div className="vitals-grid">{series.map((name) => <LabTrendChart key={name} readings={profile.labReadings} testName={name} episodeNumbers={episodeNumbers} />)}</div>}
       <div className="table-wrap"><table className="clinical-table result-table"><thead><tr><th>Test / episode</th><th>Result</th><th>Reference / flag</th><th>Result recorded</th><th>Order placed</th></tr></thead><tbody>{visible.map((result, index) => <tr key={`${result.episodeId}-${result.name}-${index}`}><td><strong className="source-clinical-label">{readableSourceLabel(result.name)}</strong><small>Episode {episodeNumbers.get(result.episodeId) || '?'}</small></td><td><strong>{result.value} {formatUnitExponent(result.unit)}</strong></td><td>{formatUnitExponent(result.referenceRange) || 'Not supplied'}{result.flag && <StatusPill>{result.flag}</StatusPill>}</td><td>{result.dateTime ? shortTimestamp(result.dateTime) : 'Not supplied'}</td><td>{result.orderDateTime ? shortTimestamp(result.orderDateTime) : 'Not supplied'}</td></tr>)}</tbody></table></div>
    </> : <Empty>{results.length ? 'No supplied results match this focus. Select All results to view the other tests.' : orders.some((order) => order.isResultAvailable) ? 'Sansys flags some orders as having results, but the connected response does not include their values or reports. Numerical trends cannot be plotted from order status alone.' : 'No laboratory result values were returned for these records. Orders are listed separately; an order is not a measured result.'}</Empty>}
  </Card>;
}

function NotesCard({ notes, onLoadDetails, detailsLoading, detailsError }) {
  const visibleNotes = (notes || []).slice(0, 30);
  return <details className="note-index span-two">
    <summary>Source notes · {notes?.length || 0}</summary>
    {onLoadDetails && <button className="text-link" type="button" disabled={detailsLoading} onClick={onLoadDetails}>{detailsLoading ? 'Loading note preview…' : 'Load source-note preview (first 8)'}</button>}
    {detailsError && <p className="error-banner" role="alert">{detailsError}</p>}
    {notes?.length ? <div className="note-timeline">{visibleNotes.map((note, index) => <details className="note-entry" key={`${note.noteIen}-${index}`}>
      <summary><span className="note-title"><strong>{note.title || 'Clinical note'}</strong><small>{note.author || 'Author not recorded'} · {note.dateOfEntry || 'Date not recorded'} · {note.status || 'Status not recorded'}</small></span></summary>
      {note.content?.length > 0 && <div className="note-body"><div className="note-content">{note.content.map((line, lineIndex) => <p key={lineIndex}>{line}</p>)}</div></div>}
    </details>)}</div> : <p className="empty-state">No notes were returned for this episode.</p>}
    <p className="note-index-count">Showing {visibleNotes.length} of {notes?.length || 0} loaded note headers. This lightweight source preview is separate from the summary pipeline, which requests all available notes.</p>
  </details>;
}

function ProblemCard({ patient, focusedDiagnosis }) {
  const problems = patient.problems || [];
  return <Card title="Problem list" eyebrow="Recorded conditions">
    {problems.length ? <div className="fact-list">{problems.map((problem, index) => <article className={`fact-row ${focusedDiagnosis?.kind === 'problem' && focusedDiagnosis.name === problem.problem && focusedDiagnosis.date === problem.dateOnset ? 'clinical-fact-focused' : ''}`} tabIndex={focusedDiagnosis?.kind === 'problem' && focusedDiagnosis.name === problem.problem && focusedDiagnosis.date === problem.dateOnset ? -1 : undefined} key={`${problem.problem}-${index}`}>
      <div className="fact-row-top"><strong>{readableSourceLabel(problem.problem)}</strong><StatusPill tone={String(problem.status).toLowerCase() === 'active' ? 'green' : 'neutral'}>{problem.status}</StatusPill></div>
      {problem.dateOnset && <small>Onset recorded: {problem.dateOnset}</small>}
      <FactSource label={problem.problem} provenance={problem.provenance} />
    </article>)}</div> : <Empty />}
  </Card>;
}

const SUMMARY_HEADINGS = new Set([
  'presentation',
  'hospital course',
  'diagnoses and problems',
  'key medications',
  'investigations',
  'follow-up / open items',
  'overall clinical story',
  'diagnoses by episode',
  'condition and investigation trends',
  'medication course',
  'recorded background',
  'monitoring considerations',
]);

function cleanSummaryLine(value) {
  return String(value || '')
    .replace(/^\s*#{1,6}\s*/, '')
    .replace(/^\s*\*\*(.*?)\*\*\s*$/, '$1')
    .replace(/^\s*__(.*?)__\s*$/, '$1')
    .trim();
}

function renderSummaryEmphasis(value, episodeNumbers, onEpisode) {
  const idsByNumber = new Map([...episodeNumbers].map(([id, number]) => [number, id]));
  const renderLinks = (part, index) => part.split(/(\bEpisode \d+\b)/g).map((text, partIndex) => {
    const number = /^Episode (\d+)$/.exec(text);
    const id = number && idsByNumber.get(Number(number[1]));
    return id && onEpisode ? <button type="button" key={`${index}-${partIndex}`} className="inline-episode-link" onClick={() => onEpisode(id)} title={`Open ${text}`}>{text}</button> : text;
  });
  return String(value).split(/(\*\*[^*]+\*\*)/g).map((part, index) => part.startsWith('**') && part.endsWith('**')
    ? <strong key={index}>{renderLinks(part.slice(2, -2), index)}</strong> : <React.Fragment key={index}>{renderLinks(part, index)}</React.Fragment>);
}

function parseAiSummary(summary) {
  const sections = [];
  let current = null;
  const addSection = (title) => {
    current = { title, items: [] };
    sections.push(current);
  };

  for (const rawLine of String(summary || '').split(/\r?\n/)) {
    const line = cleanSummaryLine(rawLine);
    if (!line) continue;
    const heading = line.replace(/:$/, '').trim();
    if (SUMMARY_HEADINGS.has(heading.toLocaleLowerCase())) {
      addSection(heading);
      continue;
    }
    const bullet = line.replace(/^[-*•]\s+/, '').trim();
    if (!current) addSection('Summary');
    if (bullet !== line || !current.items.length) {
      current.items.push(bullet);
    } else {
      current.items[current.items.length - 1] = `${current.items.at(-1)} ${bullet}`.trim();
    }
  }
  return sections;
}

function AiSummary({ summary, only, exclude = [], narrative = false, episodeNumbers = new Map(), evidence = [], onEpisode }) {
  const sections = parseAiSummary(summary).filter((section) => (!only || only.includes(section.title.toLowerCase())) && !exclude.includes(section.title.toLowerCase()));
  if (!sections.length) return <Empty>No supported information was generated for this section.</Empty>;
  return <div className="ai-summary-text">{sections.map((section) => <section className={`ai-summary-section summary-${section.title.toLowerCase().replace(/[^a-z]+/g, '-')}`} key={section.title}>
    <h3>{section.title}</h3>
    {narrative && section.title.toLowerCase() === 'overall clinical story'
      ? <><p className="clinical-story-paragraph">{renderSummaryEmphasis(section.items.map((item) => displayClinicalText(item, episodeNumbers)).join(' '), episodeNumbers, onEpisode)}</p>{section.items.map((item, index) => <NoteSourceLinks key={index} item={item} evidence={evidence} episodeNumbers={episodeNumbers} />)}</>
      : <ul>{section.items.map((item, index) => <li key={`${section.title}-${index}`}>{renderSummaryEmphasis(displayClinicalText(item, episodeNumbers), episodeNumbers, onEpisode)}<NoteSourceLinks item={item} evidence={evidence} episodeNumbers={episodeNumbers} /></li>)}</ul>}
  </section>)}</div>;
}

function EpisodeView({ record, dfn, aiState, onRegenerate, medicationVisits, episodeNumber, episodeNumbers, onEpisode, focusedDiagnosis }) {
  const [details, setDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState('');
  const detailController = useRef(null);
  const recordsRef = useRef(null);
  useEffect(() => () => detailController.current?.abort(), []);
  useEffect(() => {
    if (!focusedDiagnosis || focusedDiagnosis.episodeId !== record.patient.episodeId || !recordsRef.current) return;
    recordsRef.current.open = true;
    const frame = requestAnimationFrame(() => {
      const target = recordsRef.current?.querySelector('.clinical-fact-focused');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusedDiagnosis, record.patient.episodeId]);
  const patient = details || record.patient;
  async function loadDetails() {
    const controller = new AbortController(); detailController.current = controller;
    setDetailsLoading(true); setDetailsError('');
    try { const result = await fetchEpisode(dfn, patient.episodeId, controller.signal, true); if (!controller.signal.aborted) setDetails(result); }
    catch (error) { if (!controller.signal.aborted) setDetailsError(error.message); }
    finally { if (!controller.signal.aborted) setDetailsLoading(false); }
  }
  const snapshot = episodeSnapshot(patient);
  const episodeRecords = useMemo(() => [{ ...record, patient }], [record, patient]);
  const vitals = useMemo(() => buildPatientProfile(episodeRecords).vitalReadings, [episodeRecords]);
  const aiSummary = aiState?.summary || '';
  const aiLoading = aiState?.status === 'queued' || aiState?.status === 'loading';
  const aiError = aiState?.error || '';

  return <div className="view-stack">
    <div className="view-title-row episode-title-row">
      <div><div className="eyebrow">{episodeName(episodeNumber)} · {visitTypeName(patient.episode)}</div><h1>{readableSourceLabel(episodeLabel(patient.episode))}</h1><p>{shortTimestamp(episodeStartDateTime(patient.episode) || patient.episode?.startDate)} · Visit record, not a verified hospital-stay boundary</p></div>
    </div>
    <Card title={aiState?.provider === 'recorded' ? 'Recorded episode highlights (AI unavailable)' : 'AI episode summary'} action={<button type="button" onClick={onRegenerate} disabled={aiLoading}>{aiLoading ? 'Generating…' : aiSummary ? 'Regenerate' : 'Generate summary'}</button>}>
      {aiError && <div className="error-banner" role="alert">{aiError}</div>}
      <GenerationSource state={aiState} episodeNumbers={new Map([[patient.episodeId, episodeNumber]])} />
      {aiSummary
        ? <AiSummary summary={aiSummary} episodeNumbers={episodeNumbers} evidence={aiState?.noteEvidence} onEpisode={onEpisode} />
        : <p className="empty-state">{aiLoading ? 'Generating this episode summary from its recorded data…' : aiError ? 'AI summary unavailable. Recorded episode facts are shown below.' : 'Historical episode summaries are generated only when requested. Recorded data is available below.'}</p>}
      <NoteEvidence evidence={aiState?.noteEvidence} episodeNumbers={episodeNumbers} />
    </Card>
     {!aiSummary && <EpisodeReport patient={patient} episodeNumber={episodeNumber} />}
     <EpisodeMedicationCard patient={patient} episodeNumbers={episodeNumbers} alternatives={medicationVisits?.filter(({ patient: other }) => other.episodeId !== patient.episodeId)} onEpisode={onEpisode} />
     <VitalParameters records={episodeRecords} episodeNumbers={episodeNumbers} />
     <LabResults records={episodeRecords} episodeNumbers={episodeNumbers} />
      <Card title="Vital-sign trends" eyebrow="Recorded measurements"><TrendCards readings={vitals} episodeNumbers={episodeNumbers} emptyMessage="No numeric vital measurements are recorded within this episode's date range. Measurements from other episodes are excluded." /></Card>
    <details className="episode-details" ref={recordsRef}>
      <summary>Detailed episode records · {snapshot.diagnosisCount} diagnoses · {snapshot.medicationCount} medication entries · {snapshot.noteCount} notes</summary>
      <div className="overview-grid episode-record-grid">
         <DiagnosisCard patient={patient} focusedDiagnosis={focusedDiagnosis} />
         <ProblemCard patient={patient} focusedDiagnosis={focusedDiagnosis} />
        <Card title="Presenting complaints" eyebrow="Episode record">
          {snapshot.complaints.length ? <ul className="clean-list">{(patient.complaints || []).map((complaint, index) => <li className={focusedDiagnosis?.kind === 'complaint' && focusedDiagnosis.name === complaint.name && focusedDiagnosis.date === complaint.date ? 'clinical-fact-focused' : ''} tabIndex={focusedDiagnosis?.kind === 'complaint' && focusedDiagnosis.name === complaint.name && focusedDiagnosis.date === complaint.date ? -1 : undefined} key={`${complaint.name}-${index}`}><strong>{readableSourceLabel(complaint.name)}</strong>{complaint.type && <span>{complaint.type}</span>}{complaint.remark && <p>{complaint.remark}</p>}{complaint.date && <small>{shortTimestamp(complaint.date)}</small>}<FactSource label={complaint.name} provenance={complaint.provenance} noteEvidence={aiState?.noteEvidence} /></li>)}</ul> : <Empty />}
        </Card>
      <OrderCard title="Laboratory orders" items={(patient.labOrders || []).filter((order) => !isVitalMeasurementOrder(order))} labelKey="name" dateKey="orderDateTime" />
      <OrderCard title="Radiology orders" items={patient.radOrders} labelKey="procedure" dateKey="dateTime" />
      </div>
      <NotesCard notes={patient.notes} onLoadDetails={details ? null : loadDetails} detailsLoading={detailsLoading} detailsError={detailsError} />
    </details>
  </div>;
}

export default function App() {
  const initialContext = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return { dfn: params.get('dfn') || '', episodeId: params.get('episodeId') || '' };
  }, []);
  const [dfnInput, setDfnInput] = useState(initialContext.dfn);
  const [loadedDfn, setLoadedDfn] = useState('');
  const [shell, setShell] = useState(null);
  const [records, setRecords] = useState([]);
  const [selectedEpisode, setSelectedEpisode] = useState(initialContext.episodeId || OVERVIEW);
  const [focusedDiagnosis, setFocusedDiagnosis] = useState(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState('');
  const [aiSummaries, setAiSummaries] = useState({});
  const [longitudinal, setLongitudinal] = useState({ status: 'idle' });
  const controllerRef = useRef(null);
  const aiRunRef = useRef(0);
  const aiQueueRef = useRef([]);
  const aiRequestedRef = useRef(new Set());
  const aiControllersRef = useRef(new Set());
  const aiActiveRef = useRef(0);
  const autoLoadRef = useRef(false);

  function episodeAiKey(dfn, episodeId) {
    return `${dfn}:${episodeId}`;
  }

  function pumpEpisodeSummaries() {
    while (aiActiveRef.current < 1 && aiQueueRef.current.length) {
      const job = aiQueueRef.current.shift();
      if (job.runId !== aiRunRef.current) continue;
      aiActiveRef.current += 1;
      const controller = new AbortController();
      aiControllersRef.current.add(controller);
      const isLongitudinal = job.kind === 'longitudinal';
      if (isLongitudinal) setLongitudinal({ status: 'loading' });
      else setAiSummaries((current) => ({ ...current, [job.episodeId]: { status: 'loading' } }));
      const onProgress = (progress) => {
        if (job.runId !== aiRunRef.current) return;
        const visitNumber = progress.episodeId ? episodeNumbers.get(progress.episodeId) : undefined;
        const friendlyProgress = { ...progress, episodeId: undefined, ...(visitNumber ? { visitNumber } : {}) };
        if (isLongitudinal) setLongitudinal((current) => ({ ...current, progress: friendlyProgress }));
        else setAiSummaries((current) => ({ ...current, [job.episodeId]: { ...current[job.episodeId], progress: friendlyProgress } }));
      };
      const request = isLongitudinal
        ? generateLongitudinalSummary(job.dfn, job.episodeIds, controller.signal, job.regenerate, onProgress)
        : generateEpisodeSummary(job.dfn, job.episodeId, controller.signal, job.regenerate, onProgress);
      request
        .then((result) => {
          if (job.runId === aiRunRef.current) {
            if (isLongitudinal) setLongitudinal({ ...result, status: 'ready' });
            else setAiSummaries((current) => ({ ...current, [job.episodeId]: { ...result, status: 'ready' } }));
          }
        })
        .catch((summaryError) => {
          if (job.runId === aiRunRef.current && summaryError?.name !== 'AbortError') {
            const failure = { status: 'error', error: summaryError.message || 'AI summary could not be generated.' };
            if (isLongitudinal) setLongitudinal(failure);
            else setAiSummaries((current) => ({ ...current, [job.episodeId]: failure }));
          }
        })
        .finally(() => {
          aiControllersRef.current.delete(controller);
          if (job.runId !== aiRunRef.current) return;
          aiActiveRef.current -= 1;
          pumpEpisodeSummaries();
        });
    }
  }

  function queueEpisodeSummary(dfn, episodeId, regenerate = false) {
    const key = episodeAiKey(dfn, episodeId);
    if (aiRequestedRef.current.has(key)) return;
    aiRequestedRef.current.add(key);
    aiQueueRef.current.push({ dfn, episodeId, regenerate, runId: aiRunRef.current });
    setAiSummaries((current) => ({ ...current, [episodeId]: { status: 'queued' } }));
    pumpEpisodeSummaries();
  }

  function resetEpisodeSummaries() {
    aiRunRef.current += 1;
    aiQueueRef.current = [];
    aiRequestedRef.current.clear();
    aiControllersRef.current.forEach((controller) => controller.abort());
    aiControllersRef.current.clear();
    aiActiveRef.current = 0;
    setAiSummaries({});
    setLongitudinal({ status: 'idle' });
  }

  function createLongitudinalSummary(dfn, episodeIds, regenerate = false) {
    if (!episodeIds.length) return;
    aiQueueRef.current.unshift({ kind: 'longitudinal', dfn, episodeIds, regenerate, runId: aiRunRef.current });
    setLongitudinal({ status: 'queued' });
    pumpEpisodeSummaries();
  }

  function regenerateEpisodeSummary(dfn, episodeId) {
    aiRequestedRef.current.delete(episodeAiKey(dfn, episodeId));
    queueEpisodeSummary(dfn, episodeId, true);
  }

  useEffect(() => () => {
    controllerRef.current?.abort();
    aiRunRef.current += 1;
    aiQueueRef.current = [];
    aiControllersRef.current.forEach((controller) => controller.abort());
    aiControllersRef.current.clear();
  }, []);

  const successfulRecords = useMemo(() => records.filter((record) => record.patient), [records]);
  const failedRecords = useMemo(() => records.filter((record) => record.error), [records]);
  const profile = useMemo(() => buildPatientProfile(successfulRecords), [records]);
  const selectedRecord = selectedEpisode === OVERVIEW ? null : successfulRecords.find((record) => record.patient.episodeId === selectedEpisode);
  const selectedFailure = selectedEpisode === OVERVIEW ? null : failedRecords.find((record) => record.episode.id === selectedEpisode);

  async function loadPatient(event) {
    event.preventDefault();
    const dfn = dfnInput.trim();
    if (!dfn || loading && dfn === loadedDfn) return;
    controllerRef.current?.abort();
    resetEpisodeSummaries();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError('');
    setShell(null);
    setRecords([]);
    setFocusedDiagnosis(null);
    const contextEpisodeId = dfn === initialContext.dfn ? initialContext.episodeId : '';
    setSelectedEpisode(contextEpisodeId || OVERVIEW);
    setLoadedDfn(dfn);
    setProgress({ done: 0, total: 0 });

    try {
      const patientShell = await fetchPatientShell(dfn, controller.signal, contextEpisodeId);
      if (controller.signal.aborted) return;
      const episodes = patientShell.episodes || [];
      setShell(patientShell);
      setSelectedEpisode(contextEpisodeId || OVERVIEW);
      if (!episodes.length) {
        setError('Patient found, but no episode records were returned for this DFN.');
        return;
      }
      setProgress({ done: 0, total: episodes.length });
      const results = Array(episodes.length);
      let cursor = 0;
      let completed = 0;
      const worker = async () => {
        while (true) {
          const index = cursor;
          cursor += 1;
          if (index >= episodes.length || controller.signal.aborted) return;
          const episode = episodes[index];
          try {
            const patient = await fetchEpisode(dfn, episode.id, controller.signal);
            if (controller.signal.aborted) return;
            results[index] = { episode, patient };
          } catch (episodeError) {
            if (episodeError?.name === 'AbortError') return;
            results[index] = { episode, error: episodeError.message || 'Episode could not be loaded.' };
          } finally {
            if (controller.signal.aborted) return;
            completed += 1;
            setRecords(results.filter(Boolean));
            setProgress({ done: completed, total: episodes.length });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(2, episodes.length) }, worker));
      if (controller.signal.aborted) return;
      setRecords(results.filter(Boolean));
      if (contextEpisodeId) queueEpisodeSummary(dfn, contextEpisodeId);
      else createLongitudinalSummary(dfn, results.filter((record) => record?.patient).map((record) => record.episode.id));
      if (!results.some((record) => record?.patient)) setError('None of the patient episodes could be loaded. Check the Sansys service and try again.');
    } catch (loadError) {
      if (loadError?.name !== 'AbortError') setError(loadError.message || 'Patient profile could not be loaded.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    if (!initialContext.dfn || autoLoadRef.current) return;
    const timer = window.setTimeout(() => {
      if (autoLoadRef.current) return;
      autoLoadRef.current = true;
      loadPatient({ preventDefault() {} });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialContext.dfn]);

  const [episodeOrder, setEpisodeOrder] = useState('oldest');
  const navigationEpisodes = useMemo(() => [...(shell?.episodes || [])].sort((left, right) => (episodeOrder === 'oldest' ? 1 : -1) * compareEpisodes(left, right)), [shell, episodeOrder]);
  const episodeNumbers = useMemo(() => buildEpisodeNumbers(shell?.episodes), [shell]);
  const briefs = useMemo(() => new Map([...successfulRecords.map(({ patient }) => [patient.episodeId, episodeBrief(patient)]), ...(longitudinal.episodeBriefs || []).map((brief) => [brief.episodeId, brief])]), [successfulRecords, longitudinal.episodeBriefs]);
  const inpatientVisits = (shell?.episodes || []).filter((episode) => episode.visitType === 'inpatient');
  const latestVisitIds = latestEpisodeIds(shell?.episodes);
  const latestInpatientIds = latestEpisodeIds(inpatientVisits);
  const medicationVisits = useMemo(() => successfulRecords.filter(({ patient }) => patient.medications?.length).slice().sort((left, right) => compareEpisodes(right.patient.episode, left.patient.episode)), [successfulRecords]);

  const renderEpisodeNavItem = (episode) => {
    const brief = briefs.get(episode.id);
    const failure = failedRecords.find((item) => item.episode.id === episode.id);
    const latestBadge = latestVisitIds.includes(episode.id)
      ? latestVisitIds.length > 1 ? 'Latest visit · tied' : episode.visitType === 'inpatient' ? 'Latest visit · inpatient' : 'Latest visit · outpatient'
      : latestInpatientIds.includes(episode.id) ? 'Latest inpatient' : '';
    return <button type="button" className={`nav-item episode-nav-item ${selectedEpisode === episode.id ? 'nav-selected' : ''}`} data-episode-id={episode.id} key={episode.id} onClick={() => { setFocusedDiagnosis(null); setSelectedEpisode(episode.id); }}>
      <span className="nav-timeline-mark" />
      <span className="episode-brief"><strong>{episodeName(episodeNumbers.get(episode.id))}{latestBadge && <span className="latest-episode-badge">{latestBadge}</span>}</strong><small><StatusPill tone={episode.visitType === 'inpatient' ? 'blue' : 'gray'}>{visitTypeName(episode)}</StatusPill> · {episode.startDate ? shortTimestamp(episodeStartDateTime(episode) || episode.startDate) : 'Date not recorded'}</small><span className="episode-place">{readableSourceLabel(episodeLabel(episode))}</span>{brief ? <dl><div><dt>Primary diagnosis</dt><dd title={brief.primary}>{briefText(readableSourceLabel(brief.primary))}</dd></div><div><dt>Presentation</dt><dd title={brief.presentation}>{briefText(readableSourceLabel(brief.presentation), 72)}</dd></div><div><dt>Course</dt><dd title={brief.course}>{briefText(readableSourceLabel(brief.course), 90)}{brief.date && brief.courseSource === 'note' && <small>{shortDate(brief.date)}</small>}</dd></div></dl> : <small>{failure ? 'Could not load source records' : 'Loading clinical records…'}</small>}</span>
    </button>;
  };

  return <div className="app-shell">
    <header className="app-header">
      <span className="app-title">PATIENT EPISODE PROFILE</span>
    </header>

    <main className="page-frame" id="top">
      <section className={`welcome-row ${shell ? 'welcome-row-loaded' : ''}`}>
        <div>{shell
          ? <><div className="eyebrow">Patient record</div><div className="loaded-search-copy">Open a different patient</div></>
          : <><div className="eyebrow">Patient overview</div><h1>Patient episode profile</h1><p>Episode summaries and recorded clinical trends.</p></>}</div>
        <form className="patient-search" onSubmit={loadPatient}>
          <label htmlFor="patient-id">Patient ID / DFN</label>
          <div><input id="patient-id" value={dfnInput} onChange={(event) => setDfnInput(event.target.value)} placeholder="Enter patient identifier" autoComplete="off" /><button type="submit" disabled={loading && dfnInput.trim() === loadedDfn || !dfnInput.trim()}>{loading && dfnInput.trim() === loadedDfn ? 'Loading…' : 'Open profile'}</button></div>
        </form>
      </section>

      {error && <div className="error-banner" role="alert"><strong>Profile unavailable</strong><span>{error}</span></div>}
      {loading && <div className="loading-banner" role="status"><span className="loading-spinner" /><span>{shell ? `Loading episode records ${progress.done} of ${progress.total}…` : 'Finding patient and episode history…'}</span><div className="progress-track"><span style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 8}%` }} /></div></div>}

      {shell && <>
        <PatientHeading patient={shell} dfn={loadedDfn} />
        <div className="profile-layout">
          <aside className="episode-sidebar" aria-label="Patient episode navigation">
             <div className="sidebar-heading"><div className="eyebrow">Patient record</div><strong>Visit history</strong><label className="sidebar-order">Order <select value={episodeOrder} onChange={(event) => setEpisodeOrder(event.target.value)}><option value="oldest">Oldest first</option><option value="newest">Latest first</option></select></label></div>
              <button type="button" className={`nav-item nav-overview ${selectedEpisode === OVERVIEW ? 'nav-selected' : ''}`} onClick={() => { setFocusedDiagnosis(null); setSelectedEpisode(OVERVIEW); }}>
               <span><strong>Patient overview</strong><small>Across all visits</small></span>
            </button>
              <div className="episode-nav-heading"><span>All visits · Episode 1 is earliest</span><span>{navigationEpisodes.length}</span></div>
              <div className="episode-nav-list">{navigationEpisodes.map(renderEpisodeNavItem)}</div>
          </aside>
          <section className="profile-content" aria-live="polite">
               {selectedEpisode === OVERVIEW ? <PatientOverview shell={shell} records={successfulRecords} profile={profile} failedRecords={failedRecords} episodeNumbers={episodeNumbers} onEpisode={(episodeId, diagnosis) => { setFocusedDiagnosis(diagnosis ? { ...diagnosis, episodeId } : null); setSelectedEpisode(episodeId); }} longitudinal={longitudinal} onRegenerate={() => createLongitudinalSummary(loadedDfn, successfulRecords.map((record) => record.episode.id), true)} />
                : selectedRecord ? <EpisodeView key={`${loadedDfn}:${selectedRecord.patient.episodeId}`} record={mergeTimelineEvidence([selectedRecord], longitudinal.timelineEvidence)[0]} dfn={loadedDfn} aiState={aiSummaries[selectedRecord.patient.episodeId]} onRegenerate={() => regenerateEpisodeSummary(loadedDfn, selectedRecord.patient.episodeId)} medicationVisits={medicationVisits} episodeNumber={episodeNumbers.get(selectedRecord.patient.episodeId)} episodeNumbers={episodeNumbers} onEpisode={(episodeId) => { setFocusedDiagnosis(null); setSelectedEpisode(episodeId); }} focusedDiagnosis={focusedDiagnosis} />
                : selectedFailure ? <div className="error-banner episode-failure-view"><strong>Episode unavailable</strong><span>{selectedFailure.error}</span></div>
                : <div className="episode-pending"><span className="loading-spinner" /><strong>Loading episode summary…</strong><span>Episode records may take a short time to retrieve.</span></div>}
            <ProvenanceAppendix records={mergeTimelineEvidence(successfulRecords, longitudinal.timelineEvidence)} />
          </section>
        </div>
      </>}

       {!shell && !loading && !error && <section className="welcome-card">
         <div><div className="eyebrow">Patient lookup</div><h2>Open the patient profile</h2><p>Enter a patient identifier to review episode summaries and recorded trends.</p></div>
      </section>}
    </main>
  </div>;
}
