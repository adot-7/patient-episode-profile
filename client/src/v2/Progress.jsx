import React from 'react';

const stages = [['fetching-record', 'Fetch record'], ['note-details', 'Retrieve notes'], ['extraction', 'Extract facts'], ['ingredients', 'Identify medicines'], ['reconcile', 'Reconcile'], ['clinical-map', 'Map diagnoses & allergies'], ['connections', 'Connect facts'], ['narrative', 'Draft course']];
export default function Progress({ progress = {} }) {
  const stage = progress.stage === 'extract' ? 'extraction' : progress.stage;
  const index = stages.findIndex(([key]) => key === stage);
  const current = index < 0 ? 0 : index;
  const description = stage === 'note-details' ? `Retrieving notes${progress.total != null ? ` · ${progress.completed ?? 0} / ${progress.total}` : ''}` : stages[current][1];
  return <section className="progress-panel" aria-label="Profile preparation" aria-busy="true">
    <div className="progress-caption" role="status"><span className="activity-dot" /> <strong>Preparing patient profile</strong><span>{description}</span></div>
    <ol className="progress-stages">{stages.map(([key, label], i) => <li key={key} className={i < current ? 'done' : i === current ? 'working' : ''} aria-current={i === current ? 'step' : undefined}><span>{i < current ? '✓' : i + 1}</span>{label}</li>)}</ol>
    <p className="muted">EHR records appear as soon as they arrive. Review sources before clinical use.</p>
  </section>;
}
