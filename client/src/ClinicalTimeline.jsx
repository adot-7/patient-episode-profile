import React, { useMemo, useState } from 'react';
import { timelineContext } from './timelineData.js';
import { shortTimestamp } from './profileData.js';

export default function ClinicalTimeline({ items, records, onEpisode }) {
  const [selected, setSelected] = useState(null);
  const [days, setDays] = useState(3);
  const [visibleMeds, setVisibleMeds] = useState(15);
  const current = items.includes(selected) ? selected : null;
  const context = useMemo(() => current ? timelineContext(current, records, days) : null, [current, records, days]);
  return <div className="clinical-timeline">
    <p className="coverage-note">Select a dated event to inspect its source diagnoses, medication order dates and investigations.</p>
    <ol className="clinical-event-list">{items.map((item, index) => <li key={`${index}-${item}`}><button type="button" className={`clinical-event ${current === item ? 'clinical-event-selected' : ''}`} aria-expanded={current === item} onClick={() => { setSelected(current === item ? null : item); setVisibleMeds(15); }}>{item}<span aria-hidden="true">{current === item ? '−' : '+'}</span></button></li>)}</ol>
    {context && <section className="event-drilldown" aria-label="Clinical event source details">
      <div className="event-drilldown-header"><h4>Source records around {context.date || 'this event'}</h4><button type="button" className="text-link" onClick={() => setSelected(null)}>Close details</button></div>
      <p className="coverage-note">Medicines shown near a diagnosis are not assumed to have been prescribed because of it. Recorded indication is shown only when supplied.</p>
      {context.records.length ? <>
        {context.records.length > 1 && <p className="coverage-note">{context.records.length} loaded episodes overlap this date. They are shown as possible source context; no unique episode or treatment indication is inferred from a date alone.</p>}
        <div className="episode-chip-list">{context.records.map(({ patient }) => <button type="button" className="text-link" key={patient.episodeId} onClick={() => onEpisode(patient.episodeId)}>Open episode {patient.episodeId}</button>)}</div>
        <h4>Diagnoses / problems on this date</h4>
        {context.diagnoses.length ? <ul className="event-diagnoses">{context.diagnoses.map((item, index) => <li key={index}><strong>{item.label}</strong><span>{item.kind} · {shortTimestamp(item.date)} · episode {item.episodeId}</span></li>)}</ul> : <p>No dated diagnosis or problem-onset record matches this date. An episode-start event is not a diagnosis.</p>}
        <div className="event-med-heading"><h4>Medication order course</h4><label>Time window <select value={days} onChange={(event) => { setDays(Number(event.target.value)); setVisibleMeds(15); }}><option value="0">Same date</option><option value="1">±1 day</option><option value="3">±3 days</option><option value="7">±7 days</option></select></label></div>
        <div className="table-wrap">{context.medications.length ? <table className="clinical-table event-med-table"><thead><tr><th>Medicine / relationship</th><th>Order start</th><th>Order stop</th><th>Status / schedule</th></tr></thead><tbody>{context.medications.slice(0, visibleMeds).map((medication, index) => <tr key={index}><td><strong>{medication.medication}</strong><small>{medication.relationship}</small>{medication.indication && <small>Recorded indication: {medication.indication}</small>}</td><td>{medication.startDate || 'Not recorded'}</td><td>{medication.stopDate || 'Not recorded'}</td><td>{medication.status || 'Not supplied'}<small>{[medication.schedule, medication.route].filter(Boolean).join(' · ')}</small></td></tr>)}</tbody></table> : <p>No medication order start/stop dates fall in this window. Undated orders are not assigned to the event.</p>}</div>
        {context.medications.length > visibleMeds && <button className="text-link" type="button" onClick={() => setVisibleMeds(visibleMeds + 15)}>Show 15 more of {context.medications.length} orders</button>}
        {context.labs.length > 0 && <details><summary>Investigation orders on this date · {context.labs.length}</summary><ul>{context.labs.slice(0, 30).map((order, index) => <li key={index}>{order.name} · {order.orderDateTime} · {order.status || 'Status not supplied'}</li>)}</ul></details>}
      </> : <p>No loaded source episode can be matched to this generated date. No medication association has been inferred.</p>}
    </section>}
  </div>;
}
