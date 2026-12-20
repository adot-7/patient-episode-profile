import React, { useEffect, useId, useMemo, useState } from 'react';
import { cooldownSeconds, dailyUsage, profileUsage } from './usage.js';
import { Citations } from './Evidence.jsx';
import { formatDateTime, withoutCodes } from './format.js';

export default function ClinicalCourse({ narrative, coverage, ai, factsById, onSource, episode, episodeCount = 0, onDraft, drafting, error, loading, usage }) {
  const [showRemoved, setShowRemoved] = useState(false);
  const removedId = useId();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!ai?.cooldowns?.some((entry) => cooldownSeconds(entry.until))) return;
    setNow(Date.now());
    const timer = setInterval(() => { const time = Date.now(); setNow(time); if (!ai.cooldowns.some((entry) => cooldownSeconds(entry.until, time))) clearInterval(timer); }, 1000);
    return () => clearInterval(timer);
  }, [ai?.cooldowns]);
  const removed = Array.isArray(narrative?.removed) ? narrative.removed : [];
  const removedCount = removed.length || (episode ? narrative?.dropped ?? 0 : coverage?.sentencesDropped ?? 0);
  const numbers = useMemo(() => {
    const ids = [narrative?.headline, ...(narrative?.story || [])].flatMap((sentence) => sentence?.factIds || []);
    return new Map([...new Set(ids)].map((id, index) => [id, index + 1]));
  }, [narrative]);
  const citations = (sentence) => <Citations ids={sentence?.factIds} numbers={numbers} factsById={factsById} onSource={onSource} />;
  return <section className="card course-card" aria-label="Clinical course"><div className="course-heading">
    <p className="eyebrow">Clinical course · {episode ? `Episode ${episode.number}` : `across ${episodeCount} episodes`} · AI-drafted, every sentence cited</p>
    {episode && <button type="button" className="primary" onClick={onDraft} disabled={drafting || loading}>{drafting ? 'Drafting episode course…' : 'Draft episode course'}</button>}
    </div>
    {ai?.mode === 'records-only' && <div className="notice amber" role="status"><strong>Clinical notes were not read by AI — showing EHR records only.</strong><p>The AI service is busy or unavailable. Try “Refresh from EHR” in a minute.</p>{ai.error && <details><summary>Technical detail</summary><p className="muted">{ai.error}</p></details>}</div>}
    {ai?.stale && <div className="notice amber" role="status"><strong>The AI service is busy, so this is the last complete profile.</strong><p>Generated {ai.stale.generatedAt ? formatDateTime(new Date(ai.stale.generatedAt)) : 'earlier'}; the latest refresh could not be processed. EHR changes since then are not reflected.</p><details><summary>Technical detail</summary><p className="muted">{ai.stale.reason}</p></details></div>}
    {ai?.mode === 'partial' && !ai?.stale && <p className="muted">Some AI steps did not complete ({String(ai.error || '').split(';').map((part) => part.split(':')[0].trim()).filter(Boolean).join(', ')}); the parts shown passed verification.</p>}
    {(ai?.cooldowns || []).filter((entry) => cooldownSeconds(entry.until, now)).map((entry) => <p className="notice amber" role="status" key={entry.model}>Gemini {entry.model} is cooling down — available again in ~{cooldownSeconds(entry.until, now)} s</p>)}
    {error && <p className="notice error" role="alert">{error}</p>}
    {narrative ? <div className="course-content"><h3>{withoutCodes(narrative.headline?.text || 'Clinical course draft')}{citations(narrative.headline)}</h3>
      {!!narrative.story?.length && <p className="course-story">{narrative.story.map((sentence, index) => <React.Fragment key={index}>{sentence.text}{citations(sentence)}{' '}</React.Fragment>)}</p>}
      {!narrative.story?.length && <p className="empty-state">No supported course sentences were returned.</p>}
    </div> : <p className="empty-state">{drafting ? 'Drafting a clinical course from this episode’s facts…' : loading ? 'Preparing the clinical course. EHR records are available below.' : episode ? 'Draft a clinical course from the facts assigned to this episode.' : 'No clinical course is available. Review the record sections below.'}</p>}
    {(coverage || removed.length > 0 || ai?.usage || usage) && <footer className="coverage-line">Read {coverage?.notesRead ?? 0} notes with text · {coverage?.factsExtracted ?? 0} facts extracted from notes ({coverage?.factsRejected ?? 0} rejected) · {removed.length ? <button type="button" className="removed-disclosure" aria-expanded={showRemoved} aria-controls={removedId} onClick={() => setShowRemoved(!showRemoved)}>{removedCount} unsupported sentences removed <span aria-hidden="true">{showRemoved ? '▴' : '▾'}</span></button> : `${removedCount} unsupported sentences removed`} · model {ai?.model || 'not available'}{ai?.usage && <span> · {profileUsage(ai.usage)}</span>}{dailyUsage(usage, ai?.model) && <span> · {dailyUsage(usage, ai?.model)}</span>}{episode && <span> · Note and fact coverage is for the whole profile.</span>}
      {removed.length > 0 && showRemoved && <div className="removed-sentences" id={removedId}><h4>Removed by source check</h4><ul>{removed.map((sentence, index) => <li key={index}><s>{sentence.text}</s><span className="removed-reason">{sentence.reason}</span></li>)}</ul></div>}
    </footer>}
  </section>;
}
