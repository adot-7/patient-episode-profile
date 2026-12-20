import { uiText } from './format.js';
import React, { useState } from 'react';
import { findingIssue, groupFindings } from './data.js';
import { SourceChips } from './Evidence.jsx';

export default function Findings({ findings = [], factsById, onSource, ready, loading, error }) {
  const [expanded, setExpanded] = useState(false);
  const { groups, info, orderCount } = groupFindings(findings);
  return <section id="needs-attention" className="card findings-card" aria-labelledby="findings-heading"><div className="card-heading"><h2 id="findings-heading">Needs attention{ready ? ` (${groups.length})` : ''}</h2></div>
    {!ready ? <p className="empty-state">{error ? 'Reconciliation unavailable. Review EHR records and allergy entries below.' : loading ? 'Checking the record for discrepancies…' : 'EHR records only. Prepare the profile to check for discrepancies.'}</p> : <>
      {!groups.length && <p className="empty-state">No discrepancies identified in the available facts. Continue to review the record.</p>}
      {groups.map((group) => <article key={group.subject} className={`finding ${group.severity}`}>
        <div className="finding-heading"><h3>{group.title}</h3><span className={`severity-label ${group.severity}`}>{group.severity === 'high' ? 'Priority review' : 'Review'}</span></div>
        <ul className="finding-issues">{group.issues.map((issue) => <li key={issue.id}>
          <div className="finding-issue"><span>{findingIssue(issue)}</span><SourceChips ids={issue.chipIds} factsById={factsById} onSource={onSource} /></div>
          {issue.detail && <p className="muted">{uiText(issue.detail)}</p>}
        </li>)}</ul>
      </article>)}
      {!!info.length && <div className="info-findings"><button type="button" className="disclosure" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><span aria-hidden="true">{expanded ? '−' : '+'}</span>{orderCount} orders not yet released (medications, labs, imaging)<span className="muted">{expanded ? 'Hide' : 'View'}</span></button>
        {expanded && <div>{info.map((finding) => <p className="muted" key={finding.id}>{uiText(finding.detail)}</p>)}<SourceChips ids={[...new Set(info.flatMap((finding) => finding.factIds || []))]} factsById={factsById} onSource={onSource} /></div>}
      </div>}
    </>}
  </section>;
}
