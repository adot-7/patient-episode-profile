import React, { useId, useMemo, useState } from 'react';
import { Citations } from './Evidence.jsx';
import { withoutCodes } from './format.js';

export default function Handover({ narrative, coverage, ai, factsById, onSource, episode, onDraft, drafting, error, loading }) {
  const [showRemoved, setShowRemoved] = useState(false);
  const removedId = useId();
  const removed = Array.isArray(narrative?.removed) ? narrative.removed : [];
  const removedCount = removed.length || (episode ? narrative?.dropped ?? 0 : coverage?.sentencesDropped ?? 0);
  const numbers = useMemo(() => {
    const ids = [narrative?.headline, ...(narrative?.story || []), ...(narrative?.attention || [])].flatMap((sentence) => sentence?.factIds || []);
    return new Map([...new Set(ids)].map((id, index) => [id, index + 1]));
  }, [narrative]);
  const citations = (sentence) => <Citations ids={sentence?.factIds} numbers={numbers} factsById={factsById} onSource={onSource} />;
  return <section className="card handover-card" aria-labelledby="handover-heading"><div className="card-heading"><h2 id="handover-heading">Handover{episode ? ` · Episode ${episode.number}` : ''}</h2>
    {episode && <button type="button" className="primary" onClick={onDraft} disabled={drafting || loading}>{drafting ? 'Drafting episode summary…' : narrative ? 'Redraft episode summary' : 'Draft episode summary'}</button>}</div>
    <p className="handover-disclaimer">AI-drafted from the chart · each sentence is linked to its source · review before clinical use</p>
    {ai?.mode === 'records-only' && <div className="notice amber" role="status"><strong>Clinical notes were not read by AI — showing chart records only.</strong>{ai.error && <p>{ai.error}</p>}</div>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {narrative ? <div className="handover-content"><h3>{withoutCodes(narrative.headline?.text || 'Handover draft')}{citations(narrative.headline)}</h3>
      {!!narrative.story?.length && <p className="handover-story">{narrative.story.map((sentence, index) => <React.Fragment key={index}>{sentence.text}{citations(sentence)}{' '}</React.Fragment>)}</p>}
      {!!narrative.attention?.length && <ul className="handover-attention">{narrative.attention.map((sentence, index) => <li key={index}>{sentence.text}{citations(sentence)}</li>)}</ul>}
      {!narrative.story?.length && !narrative.attention?.length && <p className="empty-state">No supported story or attention sentences were returned.</p>}
    </div> : <p className="empty-state">{drafting ? 'Drafting a handover from this episode’s facts…' : loading ? 'Preparing the handover. Chart records are available below.' : episode ? 'Create a handover from the facts assigned to this episode.' : 'No handover is available. Review the chart sections below.'}</p>}
    {(coverage || removed.length > 0) && <footer className="coverage-line">Read {coverage?.notesRead ?? 0} notes with text · {coverage?.factsExtracted ?? 0} facts extracted from notes ({coverage?.factsRejected ?? 0} rejected) · {removed.length ? <button type="button" className="removed-disclosure" aria-expanded={showRemoved} aria-controls={removedId} onClick={() => setShowRemoved(!showRemoved)}>{removedCount} unsupported sentences removed <span aria-hidden="true">{showRemoved ? '▴' : '▾'}</span></button> : `${removedCount} unsupported sentences removed`} · model {ai?.model || 'not available'}{episode && <span> · Note and fact coverage is for the whole profile.</span>}
      {removed.length > 0 && showRemoved && <div className="removed-sentences" id={removedId}><h4>Removed by source check</h4><ul>{removed.map((sentence, index) => <li key={index}><s>{sentence.text}</s><span className="removed-reason">{sentence.reason}</span></li>)}</ul></div>}
    </footer>}
  </section>;
}
