import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchEpisode, fetchPatientShell, generateEpisodeSummary, generateLongitudinalSummary } from './api.js';
import { buildPatientProfile, episodeReport, episodeSnapshot, shortDate, shortTimestamp, compareDateValues } from './profileData.js';
import VitalsChart from './VitalsChart.jsx';
import LabTrendChart from './LabTrendChart.jsx';
import { isVitalMeasurementOrder, vitalParameterRows } from '../../shared/vitals.js';
import ClinicalTimeline from './ClinicalTimeline.jsx';
import { episodeBrief, latestEpisodeId, latestEpisodeIds, compareEpisodes, episodeStartDateTime, mergeTimelineEvidence } from './timelineData.js';

const OVERVIEW = '__overview__';

function GenerationSource({ state }) {
  if (!state?.model) {
    const progress = state?.progress;
    const labels = { queued: 'Waiting to prepare evidence', 'discovering-visits': 'Loading source visits', 'loading-visits': 'Retrieving selected visits', 'retrieving-notes': 'Retrieving all available note bodies', 'extracting-note-evidence': 'Processing all note passages in batches', 'reducing-note-evidence': 'Combining source-linked evidence', 'waiting-for-model-quota': 'Waiting for the model input quota to reset', synthesizing: 'Writing the clinical synthesis' };
    return progress ? <p className="coverage-note" role="status">{labels[progress.stage] || 'Preparing summary'}{progress.episodeId ? ` · visit ${progress.episodeId}` : ''}{progress.waitSeconds ? ` · about ${progress.waitSeconds}s` : ` · ${progress.completed} / ${progress.total}`}</p> : null;
  }
  const label = ({ ollama: 'Local Ollama', gemini: 'Gemini', bharatcode: 'BharatCode', anthropic: 'Anthropic', recorded: 'Recorded source data' })[state.provider] || 'AI';
  const notes = state.inputCoverage?.notes;
  return <>
    <p className="coverage-note">{state.provider === 'recorded' ? 'Prepared from' : 'Generated with'} {label} · {state.model} · {state.summaryMode === 'recorded-facts' ? 'dated source excerpts; not AI-generated' : state.summaryMode === 'evidence-selection' ? 'AI-selected dated source excerpts; no generated clinical claims' : 'source-linked synthesis'} · draft for clinician review</p>
    {state.fallback && <p className="coverage-note" role="status">Gemini {state.fallback.reason}. Showing {state.provider === 'recorded' ? 'recorded source facts' : 'local recorded-evidence highlights'} instead.</p>}
    {notes && <>
      <p className="coverage-note">Retrieved {notes.uniqueFetchedBodies} distinct non-empty notes from {notes.retrievedHeaders} header entries; {notes.duplicateBodyInstances} repeated copies deduplicated. {notes.retrievalComplete ? 'All available in-scope headers and note details retrieved.' : 'Source retrieval is incomplete or unverified; this is a partial record.'}</p>
      {notes.extractionComplete ? <p className="coverage-note">{notes.mode === 'full-text' ? 'Full fetched note text supplied to synthesis.' : `${notes.passagesSubmitted} / ${notes.totalPassages} passages passed through extraction; ${notes.extractionBatchesCompleted} / ${notes.extractionBatchesTotal} batches completed.`} {notes.includedUniqueBodies} notes represented in final evidence · {notes.includedUniqueBodyChars.toLocaleString()} / {notes.availableUniqueBodyChars.toLocaleString()} source characters. {notes.mode !== 'full-text' ? `${notes.truncatedUniqueBodies} notes represented by excerpts; ${notes.omittedUniqueBodies} notes not selected for final synthesis. ` : ''}Retrieval and passage processing do not guarantee clinical completeness.</p> : <p className="coverage-note" role="status">Evidence processing stopped after {notes.extractionBatchesCompleted} / {notes.extractionBatchesTotal} batches and {notes.passagesSubmitted} / {notes.totalPassages} passages. No complete AI narrative was generated; the displayed source highlights use a separate extractive fallback.</p>}
      {notes.visits?.some((visit) => visit.failedDetails || !visit.indexComplete) && <details><summary>Inspect source retrieval gaps</summary><ul>{notes.visits.filter((visit) => visit.failedDetails || !visit.indexComplete).map((visit) => <li key={visit.episodeId}>Visit {visit.episodeId}: index {visit.indexComplete ? 'complete' : visit.stopReason || 'unverified'}; {visit.failedDetails || 0} failed note details. {visit.failedNoteIds?.join(', ')}</li>)}</ul></details>}
    </>}
    <NoteEvidence evidence={state.noteEvidence} />
  </>;
}

function NoteEvidence({ evidence = [] }) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  if (!evidence.length) return null;
  const visible = evidence.filter((note) => `${note.evidenceId} ${note.noteIen} ${note.title} ${note.content || note.passages?.map((passage) => passage.text).join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  return <details className="note-evidence" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>Inspect note evidence supplied to synthesis · {evidence.length} sources</summary>
    {expanded && <><label>Find source ID or text <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label><p className="coverage-note">Exact supplied text. An excerpt can omit other parts of the note. Source visit associations do not establish one continuous admission.</p>{visible.map((note) => <details key={note.evidenceId} id={note.evidenceId}>
      <summary>{note.evidenceId} · {note.title || 'Clinical note'} · {note.dateOfEntry || 'Date not recorded'} · source note {note.noteIen || 'ID not supplied'}</summary>
      <p className="coverage-note">Visits: {note.sourceEpisodeIds.join(', ')} · {note.includedChars} / {note.sourceChars} source characters</p>
      {note.content ? <pre className="source-note-text">{note.content}</pre> : note.passages?.map((passage) => <div key={passage.id}><small>Source characters {passage.start}–{passage.end}</small><pre className="source-note-text">{passage.text}</pre></div>)}
    </details>)}</>}
  </details>;
}

function displayName(patient) {
  const demographics = patient?.demographics || {};
  return [demographics.firstName, demographics.lastName].filter(Boolean).join(' ') || 'Patient profile';
}

function episodeLabel(episode) {
  const label = String(episode?.label || episode?.name || episode?.id || 'Recorded episode');
  return label.replace(/^\d{1,2}\s+[A-Z]{3}[ ,]+\d{4}\s+\d{1,2}:\d{2}\s*-?\s*/i, '') || 'Recorded visit';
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
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

function medicationStatuses(medication) {
  return [...new Set([medication.status, ...(Array.isArray(medication.statuses) ? medication.statuses : [])].filter(Boolean))];
}

const TrendCards = React.memo(function TrendCards({ readings, emptyMessage = 'No numeric vital trends are available for these episodes.' }) {
  const metrics = ['Systolic blood pressure', 'Diastolic blood pressure', 'Pulse', 'Temperature', 'Oxygen saturation', 'Respiratory rate', 'Weight'];
  const present = metrics.filter((metric) => readings.some((reading) => reading.name === metric));
  if (!present.length) return <Empty>{emptyMessage}</Empty>;
  return <div className="vitals-grid">{present.map((metric) => <VitalsChart key={metric} readings={readings} metric={metric} />)}</div>;
});

function VitalParameters({ records }) {
  const rows = vitalParameterRows(records);
  const orders = records.flatMap(({ patient }) => (patient.labOrders || []).filter(isVitalMeasurementOrder).map((order) => ({ ...order, episodeId: patient.episodeId })));
  return <Card title="Vital parameters" eyebrow="Recorded measurements · separate from investigations">
    <p className="coverage-note">Latest recorded value per parameter. Each row retains its own measurement timestamp.</p>
    {rows.length ? <dl className="vital-parameter-list">{rows.map((row) => <div className="vital-parameter-row" key={`${row.name.toLowerCase()}-${row.unit}`}>
      <dt>{row.name}</dt>
      <dd><strong>{row.value}{row.unit ? ` ${row.unit}` : ' (unit not supplied)'}</strong><span>{row.dateTime ? shortTimestamp(row.dateTime) : 'Date not recorded'}{row.episodeId ? ` · episode ${row.episodeId}` : ''}</span></dd>
    </div>)}</dl> : <Empty>No measured vital parameters are recorded in these episode records.</Empty>}
    {orders.length > 0 && <details className="vital-measurement-orders"><summary>Vital measurement orders · {orders.length}</summary><p className="coverage-note">These are orders, not confirmed measurements. They are kept separate from laboratory and imaging investigations.</p><ul className="clean-list">{orders.map((order, index) => <li key={`${order.episodeId}-${index}`}><strong>{order.name}</strong><span>{order.status || 'Status not supplied'} · {order.orderDateTime || 'Order date not supplied'} · episode {order.episodeId}</span></li>)}</ul></details>}
  </Card>;
}

function EpisodeReport({ patient }) {
  const sections = episodeReport(patient).filter((section) => section.key !== 'observations');
  return <section className="episode-report">
    <header className="episode-report-header"><h2>Recorded episode facts</h2><span>{patient.episode?.startDate ? shortDate(patient.episode.startDate) : patient.episodeId}</span></header>
    <div className="episode-report-grid">{sections.map((section) => <section className={`report-section report-${section.key}`} key={section.title}>
      <h3>{section.title}</h3>
      {section.lines.length === 1 ? <p>{section.lines[0]}</p> : <ul>{section.lines.map((line, index) => <li key={`${section.title}-${index}`}>{line}</li>)}</ul>}
    </section>)}</div>
  </section>;
}

function PatientHeading({ patient, dfn }) {
  const demographics = patient?.demographics || {};
  return <div className="patient-heading">
    <div className="patient-heading-main">
      <div className="patient-name-row"><h1>{displayName(patient)}</h1></div>
      <div className="patient-demographics">
        <span><b>Patient ID</b> {demographics.uhid || dfn || '—'}</span>
        <span><b>Age / sex</b> {[demographics.age, demographics.sex].filter(Boolean).join(' / ') || '—'}</span>
        <span><b>DOB</b> {demographics.dob || '—'}</span>
        <span><b>IP number</b> {demographics.ipNo || '—'}</span>
        {demographics.primaryPhysician && <span><b>Primary physician</b> {demographics.primaryPhysician}</span>}
      </div>
    </div>
  </div>;
}

function PatientOverview({ shell, records, profile, failedRecords, onEpisode, longitudinal, onRegenerate }) {
  const conditions = profile.conditions;
  const allergies = profile.allergies.length ? profile.allergies : (shell?.allergies?.items || []);
  const history = longitudinal.backgroundHistory || records.flatMap((record) => record.patient.backgroundHistory || []);
  const synthesizing = ['queued', 'loading'].includes(longitudinal.status);
  const timelineRecords = useMemo(() => mergeTimelineEvidence(records, longitudinal.timelineEvidence), [records, longitudinal.timelineEvidence]);
  const medications = [...profile.medications].sort((left, right) => (
    Number(right.statuses.some((status) => status.toLowerCase() === 'active'))
      - Number(left.statuses.some((status) => status.toLowerCase() === 'active'))
    || left.name.localeCompare(right.name)
  ));
  const visibleConditions = conditions.slice(0, 8);
  const visibleMedications = medications.slice(0, 10);
  return <div className="view-stack">
    <div className="view-title-row">
      <div><h1>Patient overview</h1><p>{records.length} recorded episode{records.length === 1 ? '' : 's'}</p></div>
    </div>
    <Card title={longitudinal.provider === 'recorded' ? 'Recorded cross-episode highlights (AI unavailable)' : 'Longitudinal clinical summary'} eyebrow={longitudinal.provider === 'recorded' ? 'Source facts · across episodes' : 'AI synthesis · across episodes'} action={<button type="button" disabled={!records.length || synthesizing} onClick={onRegenerate}>{synthesizing ? 'Synthesizing…' : 'Regenerate'}</button>}>
      {longitudinal.error && <div className="error-banner" role="alert">{longitudinal.error}</div>}
      <GenerationSource state={longitudinal} />
      {longitudinal.summary ? <AiSummary summary={longitudinal.summary} exclude={['monitoring considerations', 'recorded background']} records={timelineRecords} onEpisode={onEpisode} /> : <Empty>{synthesizing ? 'Connecting the clinical story across dated episode records…' : longitudinal.status === 'error' ? 'The longitudinal synthesis is unavailable. Dated source records remain available below.' : 'The AI longitudinal synthesis will appear after episode records finish loading.'}</Empty>}
      {longitudinal.coverage && <p className="coverage-note">Covered {longitudinal.coverage.summarizedEpisodes} of {longitudinal.coverage.requestedEpisodes} selected episodes. {longitudinal.coverage.failedEpisodes?.length > 0 ? `${longitudinal.coverage.failedEpisodes.length} episodes could not be loaded. ` : ''}{longitudinal.coverage.truncated ? 'Coverage is limited to the selected episodes (maximum 30 per synthesis). ' : ''}Note detail and prompt inputs are bounded; source records remain available below.</p>}
      {longitudinal.coverage?.noteDetailLimitPerEpisode === 'all' && <p className="coverage-note">Summary retrieval requests all available note details for each selected visit. Source failures, index limits and extraction gaps are reported above.</p>}
    </Card>
    <div className="overview-brief-grid">
      <Card title="Personal, social & family history" eyebrow="Recorded background">
        {['Social history', 'Family history'].map((category) => <section className="background-category" key={category}>
          <h3>{category}</h3>
          {history.some((item) => item.category === category) ? <ul>{history.filter((item) => item.category === category).map((item, index) => <li key={`${category}-${index}`}><strong>{item.label}: </strong>{item.value}<small>{item.date || 'Date not recorded'} · {item.noteTitle} · episode {item.episodeId || 'not recorded'}</small></li>)}</ul> : <Empty>{category === 'Social history' ? 'Smoking, alcohol and other social history are not documented in the retrieved note details.' : 'Family history is not documented in the retrieved note details.'}</Empty>}
        </section>)}
      </Card>
      <section className="allergy-brief" aria-label="Recorded allergies">
        <h2>Allergies</h2>
        {allergies.length
          ? <ul>{allergies.map((allergy, index) => <li key={`${allergy.allergy}-${index}`}><strong>{allergy.allergy}</strong>{allergy.reaction && ` · ${allergy.reaction}`}{allergy.symptoms && ` · ${allergy.symptoms}`}</li>)}</ul>
          : <p>{shell?.allergies?.status || 'No allergy items returned.'}</p>}
      </section>
    </div>
    <Card title="Predictive analysis & monitoring priorities" eyebrow={longitudinal.provider === 'recorded' ? 'Source-derived review points' : 'AI-generated considerations for clinician review'}>
      <p className="coverage-note">Evidence-linked monitoring considerations, not a validated risk prediction or forecast. Historical findings do not establish the patient's current state.</p>
      {longitudinal.summary ? <AiSummary summary={longitudinal.summary} only={['monitoring considerations']} /> : <Empty>{synthesizing ? 'Reviewing recorded conditions and trends…' : 'Monitoring considerations require the longitudinal AI synthesis.'}</Empty>}
    </Card>
    <LabResults records={records} />
    <Card title="Vital-sign trends" className="span-two">
      <TrendCards readings={profile.vitalReadings} />
    </Card>
    <details className="overview-details">
      <summary>Expanded patient history · diagnoses, problems, and medication courses</summary>
      <div className="overview-grid">
      <Card title="Conditions recorded">
        {visibleConditions.length ? <div className="condition-list">{visibleConditions.map((condition) => <article className="condition-row" key={`${condition.kind}-${condition.label}`}>
          <div className="condition-main"><strong>{condition.label}</strong><div className="condition-meta"><span>{condition.kind}</span>{condition.primary && <StatusPill tone="blue">Primary</StatusPill>}{condition.statuses.map((status) => <StatusPill key={status}>{status}</StatusPill>)}</div></div>
          <div className="condition-episodes">{condition.episodes.map((episode) => <button type="button" className="text-link" key={episode.id} onClick={() => onEpisode(episode.id)}>{episode.date || episode.id}</button>)}</div>
        </article>)}</div> : <Empty />}
        {conditions.length > visibleConditions.length && <details className="more-records"><summary>Show {conditions.length - visibleConditions.length} more recorded conditions</summary><div className="condition-list">{conditions.slice(visibleConditions.length).map((condition) => <article className="condition-row" key={`${condition.kind}-${condition.label}`}><div className="condition-main"><strong>{condition.label}</strong><div className="condition-meta"><span>{condition.kind}</span>{condition.statuses.map((status) => <StatusPill key={status}>{status}</StatusPill>)}</div></div><div className="condition-episodes">{condition.episodes.map((episode) => <button type="button" className="text-link" key={episode.id} onClick={() => onEpisode(episode.id)}>{episode.date || episode.id}</button>)}</div></article>)}</div></details>}
      </Card>
      <Card title="Medication history">
        {visibleMedications.length ? <div className="table-wrap"><table className="clinical-table">
          <thead><tr><th>Medication</th><th>Recorded status</th><th>Schedule / course</th><th>Episodes</th></tr></thead>
          <tbody>{visibleMedications.map((medication) => <tr key={`${medication.name}-${medication.route}`}>
            <td><strong>{medication.name}</strong>{medication.route && <small>{medication.route}</small>}</td>
            <td>{medication.statuses.join(', ') || 'Not recorded'}</td>
            <td>{[...medication.schedules, medication.starts.length ? `Start ${medication.starts.join(', ')}` : '', medication.stops.length ? `Stop ${medication.stops.join(', ')}` : ''].filter(Boolean).join(' · ') || 'No schedule or dates recorded'}</td>
            <td><div className="episode-chip-list">{medication.episodes.map((episode) => <button type="button" className="text-link" key={episode.id} onClick={() => onEpisode(episode.id)}>{episode.date || episode.id}</button>)}</div></td>
          </tr>)}</tbody>
        </table></div> : <Empty />}
        {medications.length > visibleMedications.length && <details className="more-records"><summary>Show {medications.length - visibleMedications.length} more medication records</summary><div className="table-wrap"><table className="clinical-table"><thead><tr><th>Medication</th><th>Status</th><th>Schedule / course</th><th>Episodes</th></tr></thead><tbody>{medications.slice(visibleMedications.length).map((medication) => <tr key={`${medication.name}-${medication.route}`}><td><strong>{medication.name}</strong>{medication.route && <small>{medication.route}</small>}</td><td>{medication.statuses.join(', ') || 'Not recorded'}</td><td>{[...medication.schedules, ...medication.starts, ...medication.stops].filter(Boolean).join(' · ') || 'Not recorded'}</td><td>{medication.episodes.map((episode) => episode.date || episode.id).join('; ')}</td></tr>)}</tbody></table></div></details>}
      </Card>
      {failedRecords.length > 0 && <Card title="Episodes not loaded" eyebrow="Data availability" className="span-two">
        {failedRecords.map((record) => <div className="load-failure" key={record.episode.id}><strong>{episodeLabel(record.episode)}</strong><span>{record.error}</span></div>)}
      </Card>}
      </div>
    </details>
  </div>;
}

function DiagnosisCard({ patient }) {
  const diagnoses = patient.diagnoses || [];
  return <Card title="Diagnoses" eyebrow="Episode record">
    {diagnoses.length ? <div className="fact-list">{diagnoses.map((diagnosis, index) => <article className="fact-row" key={`${diagnosis.diagnosis}-${index}`}>
      <div><strong>{diagnosis.diagnosis}</strong>{diagnosis.isPrimary && <StatusPill tone="blue">Primary</StatusPill>}<span>{diagnosis.type || ''} {diagnosis.dateEntered ? `· ${diagnosis.dateEntered}` : ''}</span></div>
    </article>)}</div> : <Empty />}
  </Card>;
}

function EpisodeMedicationCard({ patient, alternatives = [], onEpisode }) {
  const [expanded, setExpanded] = useState(false);
  const medications = [...(patient.medications || [])].sort((left, right) => Number(String(right.status).toLowerCase() === 'active') - Number(String(left.status).toLowerCase() === 'active') || compareDateValues(left.startDate, right.startDate));
  const visible = expanded ? medications : medications.slice(0, 6);
  const coverage = patient.medicationCoverage;
  return <Card title={`Medications · ${medications.length} orders`} className="episode-medications">
    <p className="coverage-note">Recorded orders and dates; an ACTIVE order does not confirm administration or current use.</p>
    {coverage?.excludedOutsideWindow > 0 && <p className="medication-source-notice">Sansys returned {coverage.returnedOrders} orders; {coverage.excludedOutsideWindow} were dated outside this visit's fallback date window ({patient.episode?.dateFrom || 'start unknown'} – {patient.episode?.dateTo || 'open'}). Those orders are not assigned to this episode. The source response does not establish a complete medication history.</p>}
    {medications.length ? <div className="fact-list medication-course-grid">{visible.map((medication, index) => {
      const statuses = medicationStatuses(medication);
      return <article className="fact-row" key={`${medication.medication}-${index}`}>
        <div className="fact-row-top"><strong>{medication.medication}</strong><span className="fact-statuses">{statuses.length ? statuses.map((status) => <StatusPill key={status} tone={String(status).toLowerCase() === 'active' ? 'green' : 'neutral'}>{status}</StatusPill>) : <StatusPill>Not recorded</StatusPill>}</span></div>
      <span>{[medication.schedule, medication.scheduleType, medication.route].filter(Boolean).join(' · ') || 'Schedule / route not recorded'}</span>
       <dl className="medication-dates"><div><dt>Start</dt><dd>{medication.startDate || 'Not recorded'}</dd></div><div><dt>Stop</dt><dd>{medication.stopDate || 'Not recorded'}</dd></div></dl>
      </article>;
    })}</div> : <Empty>{coverage?.excludedOutsideWindow ? 'No dated medication orders match this episode window. Other-date source orders were excluded, not silently treated as this episode’s treatment.' : `Sansys returned no medication orders for this ${patient.episode?.visitType || 'recorded'} visit. This does not mean the patient has no medication history.`}</Empty>}
    {medications.length > 6 && <button className="text-link" type="button" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : `Show all ${medications.length} medication orders`}</button>}
    {!medications.length && alternatives.length > 0 && <div className="medication-other-visits"><strong>Orders available in other visits</strong>{alternatives.slice(0, 3).map(({ patient: other }) => <button className="text-link" type="button" key={other.episodeId} onClick={() => onEpisode?.(other.episodeId)}>{other.episode?.visitType || 'Visit'} · {shortTimestamp(episodeStartDateTime(other.episode) || other.episode?.startDate)} · {other.medications.length} orders · {other.episodeId}</button>)}</div>}
  </Card>;
}

function OrderCard({ title, items, labelKey, dateKey }) {
  return <Card title={title}>
    {items?.length ? <div className="fact-list">{items.map((item, index) => <article className="fact-row" key={`${item[labelKey]}-${index}`}>
      <div className="fact-row-top"><strong>{item[labelKey]}</strong><StatusPill>{item.status}</StatusPill></div>
      <span>{[item.section, item.imagingType].filter(Boolean).join(' · ') || 'Order record'}</span>
      {item[dateKey] && <small>{item[dateKey]}</small>}
    </article>)}</div> : <Empty />}
  </Card>;
}

function LabResults({ records }) {
  const [focus, setFocus] = useState('all');
  const profile = useMemo(() => buildPatientProfile(records), [records]);
  const orders = records.flatMap(({ patient }) => (patient.labOrders || []).filter((order) => !isVitalMeasurementOrder(order)).map((order) => ({ ...order, episodeId: patient.episodeId })));
  const results = orders.flatMap((order) => (order.results || []).map((result) => ({ ...result, name: result.name || order.name, episodeId: order.episodeId, orderDateTime: order.orderDateTime })));
  const patterns = { dengue: /platelet|hematocrit|haematocrit|wbc|white blood|haemoglobin|hemoglobin/i, diabetes: /glucose|blood sugar|hba1c|creatinine|ketone/i, renal: /creatinine|urea|egfr|potassium|sodium/i, liver: /bilirubin|ast|alt|albumin|inr/i };
  const pattern = patterns[focus];
  const visible = pattern ? results.filter((result) => pattern.test(result.name)) : results;
  const series = [...new Map(profile.labReadings.filter((reading) => !pattern || pattern.test(reading.name)).map((reading) => [`${reading.name}|${reading.unit}`, { name: reading.name, unit: reading.unit }])).values()];
  return <Card title="Laboratory results & trends" eyebrow="Measured results · timestamped" action={<label className="focus-picker">Clinical focus <select disabled={!results.length} value={focus} onChange={(event) => setFocus(event.target.value)}><option value="all">All results</option><option value="dengue">Dengue / haematology</option><option value="diabetes">Diabetes / glucose</option><option value="renal">Renal / electrolytes</option><option value="liver">Liver function</option></select></label>}>
    {!results.length && <p className="coverage-note">No measured results available to filter. {orders.length} laboratory order records loaded.</p>}
    <p className="coverage-note">Focus changes result emphasis only; it does not assign a diagnosis.</p>
    {visible.length ? <>
      {series.length > 0 && <div className="vitals-grid">{series.map((item) => <LabTrendChart key={`${item.name}-${item.unit}`} readings={profile.labReadings.filter((reading) => reading.unit === item.unit)} testName={item.name} />)}</div>}
      <div className="table-wrap"><table className="clinical-table result-table"><thead><tr><th>Test / episode</th><th>Result</th><th>Reference / flag</th><th>Result timestamp</th><th>Ordered</th></tr></thead><tbody>{visible.map((result, index) => <tr key={`${result.episodeId}-${result.name}-${index}`}><td><strong>{result.name}</strong><small>Episode {result.episodeId}</small></td><td><strong>{result.value} {result.unit}</strong></td><td>{result.referenceRange || 'Not supplied'}{result.flag && <StatusPill>{result.flag}</StatusPill>}</td><td>{result.dateTime || 'Not supplied'}</td><td>{result.orderDateTime || 'Not supplied'}</td></tr>)}</tbody></table></div>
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

function ProblemCard({ patient }) {
  const problems = patient.problems || [];
  return <Card title="Problem list" eyebrow="Recorded conditions">
    {problems.length ? <div className="fact-list">{problems.map((problem, index) => <article className="fact-row" key={`${problem.problem}-${index}`}>
      <div className="fact-row-top"><strong>{problem.problem}</strong><StatusPill tone={String(problem.status).toLowerCase() === 'active' ? 'green' : 'neutral'}>{problem.status}</StatusPill></div>
      {problem.dateOnset && <small>Onset recorded: {problem.dateOnset}</small>}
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
  'dated clinical timeline',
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
    .replace(/\*\*/g, '')
    .trim();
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

function AiSummary({ summary, only, exclude = [], records, onEpisode }) {
  const sections = parseAiSummary(summary).filter((section) => (!only || only.includes(section.title.toLowerCase())) && !exclude.includes(section.title.toLowerCase()));
  if (!sections.length) return <Empty>No supported information was generated for this section.</Empty>;
  return <div className="ai-summary-text">{sections.map((section) => <section className={`ai-summary-section summary-${section.title.toLowerCase().replace(/[^a-z]+/g, '-')}`} key={section.title}>
    <h3>{section.title}</h3>
    {section.title.toLowerCase() === 'dated clinical timeline' && records ? <ClinicalTimeline items={section.items} records={records} onEpisode={onEpisode} /> : <ul>{section.items.map((item, index) => <li key={`${section.title}-${index}`}>{item}</li>)}</ul>}
  </section>)}</div>;
}

function EpisodeView({ record, dfn, aiState, onRegenerate, medicationVisits, onEpisode }) {
  const [details, setDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState('');
  const detailController = useRef(null);
  useEffect(() => () => detailController.current?.abort(), []);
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
      <div><div className="eyebrow">{patient.episode?.visitType || 'Recorded'} episode · {patient.episodeId || patient.episode?.id || 'ID not recorded'}</div><h1>{episodeLabel(patient.episode)}</h1></div>
      <span className="episode-reference">Episode {patient.episodeId || patient.episode?.id || 'ID not recorded'}</span>
    </div>
    <Card title={aiState?.provider === 'recorded' ? 'Recorded episode highlights (AI unavailable)' : 'AI episode summary'} action={<button type="button" onClick={onRegenerate} disabled={aiLoading}>{aiLoading ? 'Generating…' : aiSummary ? 'Regenerate' : 'Generate summary'}</button>}>
      {aiError && <div className="error-banner" role="alert">{aiError}</div>}
      <GenerationSource state={aiState} />
      {aiSummary
        ? <AiSummary summary={aiSummary} />
        : <p className="empty-state">{aiLoading ? 'Generating this episode summary from its recorded data…' : aiError ? 'AI summary unavailable. Recorded episode facts are shown below.' : 'Historical episode summaries are generated only when requested. Recorded data is available below.'}</p>}
    </Card>
    {!aiSummary && <EpisodeReport patient={patient} />}
    <EpisodeMedicationCard patient={patient} alternatives={medicationVisits?.filter(({ patient: other }) => other.episodeId !== patient.episodeId)} onEpisode={onEpisode} />
    <VitalParameters records={episodeRecords} />
    <LabResults records={episodeRecords} />
     <Card title="Vital-sign trends" eyebrow="Recorded measurements"><TrendCards readings={vitals} emptyMessage="No numeric vital measurements are recorded within this episode's date range. Measurements from other episodes are excluded." /></Card>
    <details className="episode-details">
      <summary>Detailed episode records · {snapshot.diagnosisCount} diagnoses · {snapshot.medicationCount} medication entries · {snapshot.noteCount} notes</summary>
      <div className="overview-grid episode-record-grid">
        <DiagnosisCard patient={patient} />
        <ProblemCard patient={patient} />
        <Card title="Presenting complaints" eyebrow="Episode record">
          {snapshot.complaints.length ? <ul className="clean-list">{(patient.complaints || []).map((complaint, index) => <li key={`${complaint.name}-${index}`}><strong>{complaint.name}</strong>{complaint.type && <span>{complaint.type}</span>}{complaint.remark && <p>{complaint.remark}</p>}{complaint.date && <small>{complaint.date}</small>}</li>)}</ul> : <Empty />}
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
        if (isLongitudinal) setLongitudinal((current) => ({ ...current, progress }));
        else setAiSummaries((current) => ({ ...current, [job.episodeId]: { ...current[job.episodeId], progress } }));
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
    const contextEpisodeId = dfn === initialContext.dfn ? initialContext.episodeId : '';
    setSelectedEpisode(contextEpisodeId || OVERVIEW);
    setLoadedDfn(dfn);
    setProgress({ done: 0, total: 0 });

    try {
      const patientShell = await fetchPatientShell(dfn, controller.signal, contextEpisodeId);
      if (controller.signal.aborted) return;
      const episodes = patientShell.episodes || [];
      const latestId = latestEpisodeId(episodes, patientShell.episodeId);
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
            if (episode.id === latestId) queueEpisodeSummary(dfn, episode.id);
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
      createLongitudinalSummary(dfn, results.filter((record) => record?.patient).map((record) => record.episode.id));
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

  const [episodeOrder, setEpisodeOrder] = useState('newest');
  const navigationEpisodes = useMemo(() => [...(shell?.episodes || [])].sort((left, right) => (episodeOrder === 'oldest' ? 1 : -1) * compareEpisodes(left, right)), [shell, episodeOrder]);
  const briefs = useMemo(() => new Map([...successfulRecords.map(({ patient }) => [patient.episodeId, episodeBrief(patient)]), ...(longitudinal.episodeBriefs || []).map((brief) => [brief.episodeId, brief])]), [successfulRecords, longitudinal.episodeBriefs]);
  const latestIds = latestEpisodeIds(shell?.episodes);
  const latestId = latestEpisodeId(shell?.episodes, shell?.episodeId);
  const medicationVisits = useMemo(() => successfulRecords.filter(({ patient }) => patient.medications?.length).slice().sort((left, right) => compareEpisodes(right.patient.episode, left.patient.episode)), [successfulRecords]);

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
            <div className="sidebar-heading"><div className="eyebrow">Patient record</div><strong>Follow the clinical course</strong><label className="sidebar-order">Order <select value={episodeOrder} onChange={(event) => setEpisodeOrder(event.target.value)}><option value="oldest">Oldest first</option><option value="newest">Latest first</option></select></label></div>
            <button type="button" className={`nav-item nav-overview ${selectedEpisode === OVERVIEW ? 'nav-selected' : ''}`} onClick={() => setSelectedEpisode(OVERVIEW)}>
              <span><strong>Patient overview</strong><small>Across all episodes</small></span>
            </button>
            {latestId && <div className="latest-visits" data-summary-target={latestId}><strong>{latestIds.length > 1 ? `${latestIds.length} visits share the latest time` : 'Latest recorded visit'}</strong><span>{shortTimestamp(episodeStartDateTime(shell.episodes.find((episode) => episode.id === latestId)) || shell.episodes.find((episode) => episode.id === latestId)?.startDate)}</span><div>{shell.episodes.filter((episode) => latestIds.includes(episode.id)).map((episode) => <button type="button" key={episode.id} onClick={() => setSelectedEpisode(episode.id)}>{episode.visitType} · {episode.id}</button>)}</div>{latestIds.length > 1 && <small>Same timestamp; no visit is later than another. {latestIds.includes(shell.episodeId) ? 'The source default selects' : 'The summary target among these tied visits is'} {latestId} for automatic summarization.</small>}</div>}
            <div className="episode-nav-heading"><span>Recorded episodes</span><span>{navigationEpisodes.length}</span></div>
            <div className="episode-nav-list">{navigationEpisodes.map((episode) => {
              const brief = briefs.get(episode.id);
              const failure = failedRecords.find((item) => item.episode.id === episode.id);
              return <button type="button" className={`nav-item episode-nav-item ${selectedEpisode === episode.id ? 'nav-selected' : ''}`} data-episode-id={episode.id} key={episode.id} onClick={() => setSelectedEpisode(episode.id)}>
                <span className="nav-timeline-mark" />
                <span className="episode-brief"><strong>{episode.startDate ? shortTimestamp(episodeStartDateTime(episode) || episode.startDate) : episode.id}{latestIds.includes(episode.id) && <span className="latest-episode-badge">{latestIds.length > 1 ? 'Latest time · tied' : 'Latest'}</span>}</strong><small>{episode.visitType || 'Recorded'} · {episode.id}</small><span className="episode-place">{episodeLabel(episode)}</span>{brief ? <dl><div><dt>Primary diagnosis</dt><dd>{brief.primary}</dd></div><div><dt>Presentation</dt><dd>{brief.presentation}</dd></div><div><dt>Course</dt><dd>{brief.course}{brief.date && brief.courseSource === 'note' && <small>{shortDate(brief.date)}</small>}</dd></div></dl> : <small>{failure ? 'Could not load source records' : 'Loading clinical records…'}</small>}</span>
              </button>;
            })}</div>
          </aside>
          <section className="profile-content" aria-live="polite">
             {selectedEpisode === OVERVIEW ? <PatientOverview shell={shell} records={successfulRecords} profile={profile} failedRecords={failedRecords} onEpisode={setSelectedEpisode} longitudinal={longitudinal} onRegenerate={() => createLongitudinalSummary(loadedDfn, successfulRecords.map((record) => record.episode.id), true)} />
              : selectedRecord ? <EpisodeView key={`${loadedDfn}:${selectedRecord.patient.episodeId}`} record={selectedRecord} dfn={loadedDfn} aiState={aiSummaries[selectedRecord.patient.episodeId]} onRegenerate={() => regenerateEpisodeSummary(loadedDfn, selectedRecord.patient.episodeId)} medicationVisits={medicationVisits} onEpisode={setSelectedEpisode} />
                : selectedFailure ? <div className="error-banner episode-failure-view"><strong>Episode unavailable</strong><span>{selectedFailure.error}</span></div>
                : <div className="episode-pending"><span className="loading-spinner" /><strong>Loading episode summary…</strong><span>Episode records may take a short time to retrieve.</span></div>}
            <ProvenanceAppendix records={successfulRecords} />
          </section>
        </div>
      </>}

       {!shell && !loading && !error && <section className="welcome-card">
         <div><div className="eyebrow">Patient lookup</div><h2>Open the patient profile</h2><p>Enter a patient identifier to review episode summaries and recorded trends.</p></div>
      </section>}
    </main>
  </div>;
}
