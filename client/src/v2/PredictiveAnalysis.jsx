import React from 'react';
import { riskItems } from './data.js';
import { SourceChips } from './Evidence.jsx';

export default function PredictiveAnalysis({ narrative, factsById, onSource }) {
  const risks = riskItems(narrative);
  return <section id="predictive-analysis" className="card" aria-labelledby="risks-heading">
    <div className="card-heading"><h2 id="risks-heading">Predictive analysis</h2><span className="muted">{risks.length} {risks.length === 1 ? "risk" : "risks"}</span></div>
    <p className="section-intro">Anticipated risks drawn from the cited record facts. AI clinical reasoning, not a validated risk score.</p>
    {risks.length ? <div>{risks.map((risk, index) => <article className="risk" key={index}>
      <div className="risk-heading"><span className={`risk-priority ${risk.priority}`}>{risk.priorityLabel}</span><h3>{risk.title}</h3></div>
      <div className="risk-reasoning"><p>{risk.reasoning}</p><SourceChips ids={risk.factIds} factsById={factsById} onSource={onSource} /></div>
      {risk.watch?.trim() && <p className="risk-watch"><strong>Watch:</strong> {risk.watch}</p>}
      <span className={`basis ${risk.basis === 'documented' ? 'stated' : 'inferred'}`}>{risk.basisLabel}</span>
    </article>)}</div> : <p className="empty-state">No supported risks were returned.</p>}
  </section>;
}
