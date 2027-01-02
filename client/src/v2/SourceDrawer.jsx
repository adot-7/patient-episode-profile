import React, { useEffect, useRef } from 'react';
import { clinicalName, episodeText, formatDate, formatDateTime, sourceName, splitQuote, statusLabel, titleCase } from './format.js';

function DefinitionList({ fields }) {
  return <dl className="source-fields">{fields.filter(([, value]) => value !== '' && value != null).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}</dl>;
}

function SourceContent({ fact, record }) {
  const markRef = useRef(null);
  useEffect(() => { markRef.current?.scrollIntoView?.({ block: 'center' }); }, [fact]);
  if (!fact) return <p className="notice error">This source was not returned with the current record. Refresh the profile and try again.</p>;
  const source = fact.source || {};
  const episodes = record?.episodes || [];
  if (source.type === 'note') {
    const note = record?.notes?.find((item) => item.id === source.noteId || item.id === fact.noteId);
    const text = note?.text ?? note?.lines?.join('\n') ?? '';
    const quote = splitQuote(text, source.quoteStart ?? fact.quoteStart, source.quoteEnd ?? fact.quoteEnd);
    return <><p className="eyebrow">Clinical note</p><h3>{clinicalName(note?.title || fact.noteTitle || 'Clinical note')}</h3>
      <DefinitionList fields={[
        ['Date / time', formatDateTime(note?.dateTime || fact.noteDateTime)], ['Author', note?.author || 'Not recorded'], ['Status', clinicalName(note?.status || 'Not recorded')], ['Episode', episodeText(note?.episodeIds || fact.episodeIds, episodes)],
      ]} />
      <p className="record-id">Record id: {source.noteIen || note?.noteIen || 'Not supplied'}</p>
      <h4>Exact text from the record</h4>
      {!text ? <p className="notice amber">The full note text is unavailable in this response.</p> : <>{!quote.mark && <p className="notice amber">Verified quote offsets are unavailable. Full note shown without highlighting.</p>}<div className="note-text">{quote.before}{quote.mark && <mark ref={markRef}>{quote.mark}</mark>}{quote.after}</div></>}
    </>;
  }
  const episode = fact.category === 'episode' || fact.id.startsWith('episode:') ? episodes.find((item) => `episode:${item.id}` === fact.id) : null;
  if (fact.id === 'patient' || fact.category === 'patient') {
    const patient = record?.demographics || fact;
    return <><p className="eyebrow">Patient demographics</p><h3>{titleCase(patient.name) || 'Patient'}</h3><DefinitionList fields={[
      ['Name', titleCase(patient.name)], ['Age', patient.age || fact.detail], ['Sex', patient.sex], ['UHID', patient.uhid], ['Date of birth', patient.dob && formatDate(patient.dob)], ['Status', clinicalName(patient.status)], ['Ward', patient.ward], ['Admission date', patient.admitDate && formatDate(patient.admitDate)], ['IP number', patient.ipNo],
    ]} /><p className="record-id">Record id: {source.recordId || record?.dfn || 'Not supplied'}</p></>;
  }
  if (episode) return <><p className="eyebrow">Episode record</p><h3>Episode {episode.number}</h3><DefinitionList fields={[
    ['Episode type', episode.visitType === 'inpatient' ? 'Inpatient' : 'Outpatient'], ['Started', formatDateTime(episode.startDateTime || episode.startDate)], ['Location', episode.location], ['Status', episode.isCurrent ? 'Current' : 'Previous episode'],
  ]} /><p className="record-id">Record id: {source.recordId || episode.id}</p></>;
  return <><p className="eyebrow">{sourceName(source.endpoint)}</p><h3>{clinicalName(fact.name || fact.allergen) || 'EHR record'}</h3><p className="record-id">Record id: {source.recordId || 'Not supplied'}</p>
    <DefinitionList fields={[
      ['Name', clinicalName(fact.name || fact.allergen)], ['Detail', fact.detail || fact.sig || fact.remark], ['Status', statusLabel(fact.status)], ['Date', (fact.dateTime || fact.date) && formatDateTime(fact.dateTime || fact.date)], ['Start date', fact.startDate && formatDate(fact.startDate)], ['Stop date', fact.stopDate && formatDate(fact.stopDate)], ['Episode', episodeText(fact.episodeIds, episodes)],
      ['Value', fact.value], ['Report range', fact.range], ['Result flag', fact.flag], ['Panel', fact.panel], ['Given', fact.counts?.given || null], ['Infusion started', fact.counts?.infusing || null], ['Infusion completed', fact.counts?.completed || null], ['Stopped', fact.counts?.stopped || null], ['Refused', fact.counts?.refused || null], ['Held', fact.counts?.held || null], ['Last given', fact.lastGiven && formatDateTime(fact.lastGiven)], ['Unit', fact.unit], ['Code', fact.code], [fact.ingredientSource === 'model-knowledge' ? 'Ingredient (AI drug knowledge)' : 'Ingredient', fact.generic], ['Primary diagnosis', fact.isPrimary == null ? null : fact.isPrimary ? 'Yes' : 'No'], ['Date type', fact.dateKind], ['Reaction type', fact.reactionType], ['Symptoms', clinicalName(fact.symptoms)], ['Observed / historical', fact.observedHistorical], ['Schedule', fact.schedule], ['Duration', fact.duration], ['Service', fact.service], ['Ordered by', fact.orderedBy], ['Sample', fact.sample], ['Section', fact.section], ['Imaging type', fact.imagingType],
    ]} /></>;
}

export default function SourceDrawer({ fact, record, onClose, openerRef }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  useEffect(() => {
    const previous = openerRef?.current || document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const handleKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key !== 'Tab') return;
      const focusable = [...dialogRef.current.querySelectorAll('button:not(:disabled), a[href], input, select, textarea, [tabindex="0"]')];
      const first = focusable[0]; const last = focusable.at(-1);
      if (!first) { event.preventDefault(); dialogRef.current.focus(); }
      else if (event.shiftKey && (document.activeElement === first || !dialogRef.current.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKey);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', handleKey); if (previous?.isConnected) previous.focus(); };
  }, [onClose, openerRef]);
  return <div className="drawer-overlay" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <aside className="source-drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title" tabIndex="-1" ref={dialogRef}>
      <header className="drawer-header"><div><p className="eyebrow">Record source</p><h2 id="drawer-title">Source detail</h2></div><button type="button" ref={closeRef} onClick={onClose} aria-label="Close source drawer">Close <span aria-hidden="true">×</span></button></header>
      <div className="drawer-body" tabIndex="0" aria-label="Source content"><SourceContent fact={fact} record={record} /></div>
    </aside>
  </div>;
}
