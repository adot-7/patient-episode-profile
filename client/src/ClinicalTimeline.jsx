import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { timelineContext, compareEpisodes, episodeStartDateTime } from './timelineData.js';
import { shortTimestamp } from './profileData.js';

export function eventPresentation(item) {
  const date = String(item).match(/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?/)?.[0] || '';
  const title = String(item).replace(/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?\s*[:·–—-]?\s*/, '').replace(/^episode\s+[\w-]+:\s*/i, '');
  const kind = /^(?:admitted|admission|inpatient|outpatient|(?:new )?visit|(?:new )?episode)/i.test(title) ? 'Visit' : /diagnos|problem onset/i.test(title) ? 'Diagnosis' : /\bmedications?\b|\bmedicines? ordered\b|ordered.*\b(?:tab|inj)\b|\b(?:start|stop).*\b(?:tab|inj)\b/i.test(title) ? 'Medication' : /recorded vital|blood pressure|pulse|temperature|respiration/i.test(title) ? 'Observation' : /scan|imaging|radiolog|laborator|blood count|\bCT\b|\bMRI\b|\bCBC\b/i.test(title) ? 'Investigation' : 'Clinical event';
  return { date, title, kind };
}

function DateStamp({ date }) {
  if (!date) return <span className="event-date-stamp">Undated</span>;
  const parsed = new Date(`${date.slice(0, 10)}T12:00:00`);
  return <time className="event-date-stamp" dateTime={date}>
    <strong>{new Intl.DateTimeFormat('en', { day: '2-digit', month: 'short' }).format(parsed)}</strong>
    <span>{parsed.getFullYear()}{date.length > 10 ? ` · ${date.slice(11)}` : ''}</span>
  </time>;
}

function MedicationEntry({ medication }) {
  return <li className="event-medication-entry">
    <div className="event-medication-title"><h5>{medication.medication}</h5><span className={`order-status ${medication.status === 'ACTIVE' ? 'order-status-active' : ''}`}>{medication.status || 'Status not supplied'}</span></div>
    <p className="event-medication-dose">{[medication.schedule, medication.route].filter(Boolean).join(' · ') || 'Schedule / route not supplied'}</p>
    <dl className="event-order-dates"><div><dt>Order start</dt><dd>{medication.startDate ? shortTimestamp(medication.startDate) : 'Not recorded'}</dd></div><span aria-hidden="true">→</span><div><dt>Order stop</dt><dd>{medication.stopDate ? shortTimestamp(medication.stopDate) : 'Not recorded'}</dd></div></dl>
    {medication.indication && <p className="recorded-indication">Recorded indication: {medication.indication}</p>}
    {medication.relationship === 'Explicit recorded indication' && <p className="recorded-indication">Explicit diagnosis link in source</p>}
    {medication.episodeIds?.length > 1 && <p className="event-record-origin">Same order returned for {medication.episodeIds.length} visits. A unique visit association is not confirmed by those identical responses.</p>}
  </li>;
}

export default function ClinicalTimeline({ items, records, onEpisode }) {
  const [selected, setSelected] = useState(null);
  const [visit, setVisit] = useState('');
  const [tab, setTab] = useState('medications');
  const [scope, setScope] = useState('visit');
  const [days, setDays] = useState(3);
  const [search, setSearch] = useState('');
  const [visibleMeds, setVisibleMeds] = useState(12);
  const dialog = useRef(null);
  const trigger = useRef(null);
  const current = items.includes(selected) ? selected : null;
  const presentation = current ? eventPresentation(current) : null;
  const allContext = useMemo(() => current ? timelineContext(current, records, days) : null, [current, records, days]);
  const context = useMemo(() => current ? timelineContext(current, records, days, visit) : null, [current, records, days, visit]);

  useEffect(() => {
    if (!current) { if (dialog.current?.open) dialog.current.close(); return; }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    return () => { document.body.style.overflow = previousOverflow; };
  }, [current]);

  function close() {
    dialog.current?.close();
    setSelected(null);
    trigger.current?.focus();
  }

  function choose(item, element) {
    trigger.current = element;
    setSelected(item); setVisit(''); setTab('medications'); setScope('visit');
    setSearch(''); setVisibleMeds(12); setDays(3);
  }

  const medicationList = context ? (scope === 'visit' ? context.allMedications : context.medications) : [];
  const visible = medicationList.filter((medication) => !search || String(medication.medication).toLowerCase().includes(search.toLowerCase()));
  const visits = allContext?.records.slice().sort((left, right) => compareEpisodes(right.patient.episode, left.patient.episode)) || [];
  const otherMedicationVisits = records.filter(({ patient }) => patient.medications?.length && !visits.some((record) => record.patient.episodeId === patient.episodeId)).slice().sort((left, right) => compareEpisodes(right.patient.episode, left.patient.episode)).slice(0, 3);

  const panel = current && context ? <dialog ref={dialog} className="clinical-context-panel" onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === event.currentTarget) close(); }} aria-labelledby="clinical-context-title">
    <div className="context-panel-inner">
      <header className="context-panel-header"><div><span className="context-eyebrow">Clinical record explorer</span><h3 id="clinical-context-title">{presentation.kind} context</h3><p>{presentation.date ? shortTimestamp(presentation.date) : 'No event date supplied'}</p></div><button type="button" className="context-close" aria-label="Close clinical event details" onClick={close}>×</button></header>
      <div className="context-event-description"><span className="event-kind">{presentation.kind}</span><p>{presentation.title}</p></div>
      <div className="context-visit-control"><label htmlFor="event-visit-context">Visit context</label><select id="event-visit-context" value={visit} onChange={(event) => { setVisit(event.target.value); setSearch(''); setVisibleMeds(12); }}><option value="">{visits.length === 1 ? 'Matching visit record' : visits.length ? `All ${visits.length} matching visits` : 'No matching visit on the event date'}</option><optgroup label="Matching event context">{visits.map(({ patient }) => <option key={patient.episodeId} value={patient.episodeId}>{patient.episode?.visitType} · {shortTimestamp(episodeStartDateTime(patient.episode) || patient.episode?.startDate)} · {patient.episodeId}</option>)}</optgroup>{otherMedicationVisits.length > 0 && <optgroup label="Other visits with medication orders (not event-linked)">{otherMedicationVisits.map(({ patient }) => <option key={patient.episodeId} value={patient.episodeId}>{patient.episode?.visitType} · {patient.episodeId} · {patient.medications.length} orders</option>)}</optgroup>}</select>{visit && !visits.some(({ patient }) => patient.episodeId === visit) ? <small>Another source visit is selected. Its orders are not attributed to this event.</small> : visits.length > 1 ? <small>Several visits overlap this date. Select one to narrow the source records.</small> : null}</div>
      <nav className="context-tabs" aria-label="Event detail sections">{[
        ['medications', 'Medications', context.allMedications.length],
        ['diagnoses', 'Diagnoses', context.allDiagnoses.length],
        ['investigations', 'Investigations', context.investigations.length],
      ].map(([id, label, count]) => <button key={id} type="button" className={tab === id ? 'context-tab-active' : ''} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}<span>{count}</span></button>)}</nav>
      <div className="context-panel-body">
        {tab === 'medications' && <>
          <div className="medication-scope-control"><button type="button" aria-pressed={scope === 'visit'} onClick={() => { setScope('visit'); setVisibleMeds(12); }}>Visit orders <b>{context.allMedications.length}</b></button><button type="button" aria-pressed={scope === 'nearby'} onClick={() => { setScope('nearby'); setVisibleMeds(12); }}>Near event <b>{context.medications.length}</b></button></div>
          <p className="context-explanation">{scope === 'visit' ? 'All orders available in the selected visit context, including dates away from this event.' : 'Order starts/stops near the event date.'} Temporal proximity does not establish why a medicine was prescribed. An order is not proof of administration.</p>
          {scope === 'nearby' && <label className="context-window">Date window <select value={days} onChange={(event) => setDays(Number(event.target.value))}><option value="0">Same date</option><option value="1">±1 day</option><option value="3">±3 days</option><option value="7">±7 days</option></select></label>}
          {context.excludedMedicationOrders > 0 && <div className="context-source-gap"><strong>Historical medication data is incomplete</strong><p>The source returned medication orders dated outside the selected historical visit window. Those other-date orders have not been reassigned to this episode.</p></div>}
          {medicationList.length > 5 && <input className="context-medication-search" aria-label="Search medication orders" value={search} onChange={(event) => { setSearch(event.target.value); setVisibleMeds(12); }} placeholder="Search medication orders…" />}
          {visible.length ? <><ul className="event-medication-list">{visible.slice(0, visibleMeds).map((medication, index) => <MedicationEntry key={index} medication={medication} />)}</ul>{visible.length > visibleMeds && <button className="context-load-more" type="button" onClick={() => setVisibleMeds(visibleMeds + 12)}>Show more · {visible.length - visibleMeds} remaining</button>}</> : <div className="context-empty"><strong>{scope === 'nearby' && context.allMedications.length ? 'No order starts or stops near this event' : search ? 'No matching medication orders' : 'No medication orders in this visit response'}</strong><p>{scope === 'nearby' && context.allMedications.length ? `${context.allMedications.length} orders are available on other dates. Switch to Visit orders to inspect them.` : 'This is a source-data gap, not evidence that the patient had no medication history.'}</p>{scope === 'nearby' && context.allMedications.length > 0 && <button type="button" onClick={() => setScope('visit')}>View {context.allMedications.length} visit orders</button>}</div>}
          {!context.allMedications.length && otherMedicationVisits.length > 0 && <div className="context-other-visit-links"><strong>Medication orders are available in other visits</strong><p>Inspect their own source visit here; they have not been assigned to this event.</p>{otherMedicationVisits.map(({ patient }) => <button type="button" key={patient.episodeId} onClick={() => { setVisit(patient.episodeId); setScope('visit'); setSearch(''); setVisibleMeds(12); }}>{patient.episode?.visitType} · {patient.episodeId} · {patient.medications.length} orders →</button>)}</div>}
        </>}
        {tab === 'diagnoses' && (context.allDiagnoses.length ? <><p className="context-explanation">Diagnoses and problems returned in the selected visit context. {context.diagnoses.length} dated entries match this event date. Other entries retain their own dates; undated diagnoses are not assigned the event timestamp.</p><ul className="context-diagnosis-list">{context.allDiagnoses.slice(0, visibleMeds).map((diagnosis, index) => <li key={index}><h4>{diagnosis.label}</h4><p>{diagnosis.kind}{diagnosis.status ? ` · ${diagnosis.status}` : ''}</p><time>{diagnosis.date ? shortTimestamp(diagnosis.date) : 'Record date not supplied'}</time><small>Returned for visit {diagnosis.episodeId}</small></li>)}</ul>{context.allDiagnoses.length > visibleMeds && <button className="context-load-more" type="button" onClick={() => setVisibleMeds(visibleMeds + 12)}>Show more diagnoses</button>}</> : <div className="context-empty"><strong>No diagnosis records in this visit response</strong><p>The event may mark a visit or investigation, rather than a recorded diagnosis. Problem-onset dates and status-change dates are not interchangeable.</p></div>)}
        {tab === 'investigations' && (context.investigations.length ? <ul className="context-investigation-list">{context.investigations.slice(0, 30).map((order, index) => <li key={index}><strong>{order.name}</strong><span>{order.kind} · {order.status || 'Status not supplied'}</span><time>{shortTimestamp(order.orderDateTime)}</time><small>{order.results?.length ? `${order.results.length} result components supplied` : 'Result values / report not supplied'}</small></li>)}</ul> : <div className="context-empty"><strong>No investigation orders on this date</strong><p>No laboratory or imaging order matches this event date in the selected visit context.</p></div>)}
      </div>
      <footer className="context-panel-footer">{context.records.length === 1 ? <button type="button" onClick={() => { const id = context.records[0].patient.episodeId; close(); onEpisode(id); }}>Open full visit record →</button> : <span>Choose a visit above to narrow the record context.</span>}</footer>
    </div>
  </dialog> : null;

  return <div className="clinical-timeline">
    <div className="clinical-timeline-intro"><span>{items.length} dated events</span><span>Select an event to explore its records ↗</span></div>
    <ol className="clinical-event-list">{items.map((item, index) => { const event = eventPresentation(item); return <li key={`${index}-${item}`}><button type="button" className={`clinical-event ${current === item ? 'clinical-event-selected' : ''}`} aria-haspopup="dialog" aria-expanded={current === item} onClick={(event) => choose(item, event.currentTarget)}><DateStamp date={event.date} /><span className="clinical-event-copy"><span className="event-kind">{event.kind}</span><span className="clinical-event-title">{event.title}</span></span><span className="clinical-event-arrow" aria-hidden="true">↗</span></button></li>; })}</ol>
    {panel && createPortal(panel, document.body)}
  </div>;
}
