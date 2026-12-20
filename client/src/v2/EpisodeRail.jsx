import React, { useMemo } from 'react';
import { clinicalName, formatDate } from './format.js';
import { episodeBrief, orderEpisodes } from './data.js';

export default function EpisodeRail({ episodes = [], record, selected, onSelect, loading, error }) {
  const ordered = useMemo(() => orderEpisodes(episodes).map((episode) => ({ ...episode, brief: episodeBrief(record, episode.id) })), [episodes, record]);
  return <nav className="episode-rail" aria-label="Patient episodes"><h2>Episodes</h2>
    <button type="button" className={`episode-button overview-button ${!selected ? 'selected' : ''}`} aria-current={!selected ? 'page' : undefined} onClick={() => onSelect(null)}>Overview<span>All episodes</span></button>
    <div className="rail-label">Episodes <span>{episodes.length}</span></div>
    {loading ? <p className="muted">Loading episodes…</p> : error && !episodes.length ? <p className="muted">Episodes unavailable.</p> : !episodes.length && <p className="muted">No episodes returned.</p>}
    {ordered.map((episode) => <div className={`episode-item ${selected === episode.id ? 'selected' : ''}`} key={episode.id}>
      <button type="button" className="episode-select" onClick={() => onSelect(episode.id)} aria-current={selected === episode.id ? 'page' : undefined}>
        <span className="episode-top"><strong>Episode {episode.number}</strong><span className="badge neutral">{episode.visitType === 'inpatient' ? 'Inpatient' : 'Outpatient'}</span></span>
        <span>{formatDate(episode.startDate)}</span><span className="episode-place">{clinicalName(episode.location) || 'Location not recorded'}</span>
        {episode.isCurrent && <span className="current-marker">Current</span>}
      </button>
      <dl className="episode-brief">
        <dt>Primary diagnosis</dt><dd>{episode.brief.primaryDiagnosis}{episode.brief.notMarkedPrimary && <span className="muted"> (not marked primary)</span>}</dd>
        <dt>Presentation</dt><dd>{episode.brief.presentation}</dd>
        <dt>Course</dt><dd title={episode.brief.courseFull}>{episode.brief.course}</dd>
      </dl>
    </div>)}
  </nav>;
}
