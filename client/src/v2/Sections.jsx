import React, { useMemo, useRef, useState } from 'react';
import { inEpisode } from './data.js';
import SectionRows from './SectionRows.jsx';
import Vitals from './Vitals.jsx';
import { sourceName } from './format.js';

const sectionEndpoints = {
  medications: ['/med/list'], diagnoses: ['/diagnosis/', '/problems/'], allergies: ['/allergies/'],
  presentation: ['/chiefcomplaint/'], results: ['/vitals/', '/lab/', '/rad/'],
};

function Orders({ rows, ...props }) {
  const [expanded, setExpanded] = useState(false);
  return <section className="orders-section"><button type="button" className="disclosure" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><span>{expanded ? '−' : '+'}</span>Lab &amp; imaging orders ({rows.length}) — results are not available through this API</button>
    {expanded && <SectionRows rows={rows} {...props} emptyMessage="No lab or imaging orders returned for this view." />}
  </section>;
}

export default function Sections({ sections = {}, record, episodeId, factsById, onSource, loading, error }) {
  const [active, setActive] = useState('medications');
  const tabRefs = useRef({});
  const filtered = useMemo(() => Object.fromEntries(Object.entries(sections).map(([key, rows]) => [key, rows.filter((row) => inEpisode(row, episodeId))])), [sections, episodeId]);
  const vitals = useMemo(() => (record?.vitals || []).filter((row) => inEpisode(row, episodeId)), [record, episodeId]);
  const orders = useMemo(() => [...(record?.labOrders || []), ...(record?.radOrders || [])].filter((row) => inEpisode(row, episodeId)).map((row) => ({ ...row, origin: 'record', factIds: [row.id] })), [record, episodeId]);
  const tabs = [
    { key: 'medications', label: 'Medications', rows: filtered.medications || [], always: true },
    { key: 'diagnoses', label: 'Diagnoses', rows: filtered.diagnoses || [], always: true },
    { key: 'allergies', label: 'Allergies', rows: filtered.allergies || [], always: true },
    { key: 'presentation', label: 'Presentation', rows: filtered.presentation || [] },
    { key: 'results', label: 'Results & vitals', rows: filtered.results || [], extra: vitals.length + orders.length },
    { key: 'procedures', label: 'Procedures & plans', rows: [...(filtered.procedures || []), ...(filtered.plans || [])] },
    { key: 'history', label: 'History', rows: filtered.history || [] },
  ].filter((tab) => tab.always || tab.rows.length || tab.extra);
  const selected = tabs.find((tab) => tab.key === active) || tabs[0];
  const coverageIssues = Object.entries(record?.coverage?.perEndpoint || {}).filter(([endpoint, data]) =>
    sectionEndpoints[selected.key]?.some((path) => endpoint.includes(path)) && (!data.ok || data.truncated));
  const common = { factsById, onSource, episodes: record?.episodes || [] };
  const handleKey = (event, index) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    setActive(tabs[target].key); tabRefs.current[tabs[target].key]?.focus();
  };
  return <section className="card sections-card" aria-labelledby="sections-heading"><div className="card-heading"><h2 id="sections-heading">Chart sections</h2><span className="muted">{episodeId ? 'This episode' : 'All episodes'}</span></div>
    <div className="tabs" role="tablist" aria-label="Chart sections">{tabs.map((tab, index) => <button type="button" role="tab" id={`tab-${tab.key}`} aria-controls={`panel-${tab.key}`} aria-selected={selected.key === tab.key} tabIndex={selected.key === tab.key ? 0 : -1} ref={(element) => { tabRefs.current[tab.key] = element; }} key={tab.key} onClick={() => setActive(tab.key)} onKeyDown={(event) => handleKey(event, index)}>{tab.label}<span className="tab-count">{tab.rows.length + (tab.extra || 0)}</span></button>)}</div>
    <div role="tabpanel" id={`panel-${selected.key}`} aria-labelledby={`tab-${selected.key}`} tabIndex="0" className="tab-panel">
      {coverageIssues.map(([endpoint, data]) => <p key={endpoint} className="notice amber">{sourceName(endpoint)} {data.ok ? 'returned a partial response. This list may be incomplete.' : 'could not be loaded. Available evidence is shown below.'}</p>)}
      {loading && !record ? <p className="empty-state" role="status">Loading chart records…</p> : !record && error ? <p className="notice error">Chart sections are unavailable. {error}</p> : <>
        {selected.key === 'results' && <p className="section-intro">{selected.rows.length} note-derived results · {vitals.length} vital readings · {orders.length} orders (no results supplied)</p>}
        <SectionRows key={`${selected.key}-${episodeId || 'all'}`} rows={selected.rows} medication={selected.key === 'medications'} {...common} emptyMessage={selected.key === 'results' ? 'No note-derived results returned for this view.' : 'No entries returned for this view.'} />
        {selected.key === 'results' && <><Vitals key={episodeId || 'all'} readings={vitals} {...common} /><Orders key={`orders-${episodeId || 'all'}`} rows={orders} {...common} /></>}
      </>}
    </div>
  </section>;
}
