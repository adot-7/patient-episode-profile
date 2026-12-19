import React, { useState } from 'react';
import { findingTitle } from './format.js';
import { SourceChips } from './Evidence.jsx';

function Finding({ finding, factsById, onSource }) {
  return <article className={`finding ${finding.severity}`}><div className="finding-heading"><span className={`severity-label ${finding.severity}`}>{finding.severity === 'high' ? 'Priority review' : finding.severity === 'medium' ? 'Review' : 'Information'}</span><h3>{findingTitle(finding, factsById)}</h3></div>
    <p>{finding.detail}</p><SourceChips ids={finding.factIds} factsById={factsById} onSource={onSource} />
  </article>;
}

export default function Findings({ findings = [], factsById, onSource, ready, loading, error }) {
  const [expanded, setExpanded] = useState(false);
  const rank = { high: 0, medium: 1, info: 2 };
  const sorted = [...findings].sort((a, b) => (rank[a.severity] ?? 2) - (rank[b.severity] ?? 2));
  const main = sorted.filter((finding) => finding.severity !== 'info');
  const info = sorted.filter((finding) => finding.severity === 'info');
  return <section className="card findings-card" aria-labelledby="findings-heading"><div className="card-heading"><h2 id="findings-heading">Needs attention</h2>{ready && <span className="muted">{main.length} for review</span>}</div>
    {!ready ? <p className="empty-state">{error ? 'Reconciliation unavailable. Review chart records and allergy entries below.' : loading ? 'Checking the chart for discrepancies…' : 'Chart records only. Prepare the profile to check for discrepancies.'}</p> : !findings.length ? <p className="empty-state">No discrepancies identified in the available facts. Continue to review the chart.</p> : <>
      {main.map((finding) => <Finding key={finding.id} finding={finding} factsById={factsById} onSource={onSource} />)}
      {!!info.length && <div className="info-findings"><button type="button" className="disclosure" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><span>{expanded ? '−' : '+'}</span>{info.length === 1 ? findingTitle(info[0], factsById) : `${info.length} informational findings`}<span className="muted">{expanded ? 'Hide' : 'View'}</span></button>
        {expanded && info.map((finding) => <Finding key={finding.id} finding={finding} factsById={factsById} onSource={onSource} />)}</div>}
    </>}
  </section>;
}
