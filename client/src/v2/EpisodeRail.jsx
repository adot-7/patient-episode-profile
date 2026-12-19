import React from 'react';
import { clinicalName, formatDate } from './format.js';

export default function EpisodeRail({ episodes = [], selected, onSelect, loading, error }) {
  const ordered = [...episodes].sort((a, b) => String(b.startDateTime || b.startDate || '').localeCompare(String(a.startDateTime || a.startDate || '')) || b.number - a.number);
  return <nav className="episode-rail" aria-label="Patient episodes"><h2>Chart navigation</h2>
    <button type="button" className={`episode-button overview-button ${!selected ? 'selected' : ''}`} aria-current={!selected ? 'page' : undefined} onClick={() => onSelect(null)}>Overview<span>All episodes</span></button>
    <div className="rail-label">Episodes <span>{episodes.length}</span></div>
    {loading ? <p className="muted">Loading episodes…</p> : error && !episodes.length ? <p className="muted">Episodes unavailable.</p> : !episodes.length && <p className="muted">No episodes returned.</p>}
    {ordered.map((episode) => <button type="button" className={`episode-button ${selected === episode.id ? 'selected' : ''}`} key={episode.id} onClick={() => onSelect(episode.id)} aria-current={selected === episode.id ? 'page' : undefined}>
      <span className="episode-top"><strong>Episode {episode.number}</strong><span className="badge neutral">{episode.visitType === 'inpatient' ? 'IP' : 'OP'}</span></span>
      <span>{formatDate(episode.startDate)}</span><span className="episode-place">{clinicalName(episode.location) || 'Location not recorded'}</span>
      {episode.isCurrent && <span className="current-marker">Current</span>}
    </button>)}
  </nav>;
}
