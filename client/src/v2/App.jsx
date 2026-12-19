import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Header from './Header.jsx';
import Banner from './Banner.jsx';
import AllergyStrip from './AllergyStrip.jsx';
import EpisodeRail from './EpisodeRail.jsx';
import Findings from './Findings.jsx';
import Handover from './Handover.jsx';
import EpisodeHandover from './EpisodeHandover.jsx';
import Connections from './Connections.jsx';
import Sections from './Sections.jsx';
import SourceDrawer from './SourceDrawer.jsx';
import Progress from './Progress.jsx';
import CoverageNotice from './CoverageNotice.jsx';
import usePatient from './usePatient.js';
import { filterFinding, inEpisode, makeFactIndex, recordView } from './data.js';
import { formatDateTime } from './format.js';

const queryPatient = () => new URLSearchParams(window.location.search).get('dfn')?.trim() || '';

function PatientWorkspace({ dfn, onOpen }) {
  const { record, profile, recordError, profileError, recordLoading, profileLoading, progress, updated, refresh, revision } = usePatient(dfn);
  const [episodeId, setEpisode] = useState(null);
  const [sourceId, setSource] = useState(null);
  const openerRef = useRef(null);
  const openSource = useCallback((id) => { openerRef.current = document.activeElement; setSource(id); }, []);
  const closeDrawer = useCallback(() => setSource(null), []);
  const mainRef = useRef(null);
  const fallback = useMemo(() => recordView(record), [record]);
  const sections = useMemo(() => ({ ...fallback.sections, ...profile?.sections }), [fallback, profile]);
  const factsById = useMemo(() => makeFactIndex(record, profile), [record, profile]);
  const episode = record?.episodes?.find((item) => item.id === episodeId);
  useEffect(() => {
    if (record && episodeId && !record.episodes?.some((item) => item.id === episodeId)) setEpisode(null);
  }, [record, episodeId]);
  const findings = useMemo(() => (profile?.findings || []).map((item) => filterFinding(item, episodeId, factsById)).filter(Boolean), [profile, episodeId, factsById]);
  const links = useMemo(() => (profile?.links || []).filter((link) => !episodeId || [link.from, link.to].every((id) => inEpisode(factsById.get(id) || {}, episodeId))), [profile, episodeId, factsById]);
  function selectEpisode(id) { setEpisode(id); mainRef.current?.focus(); }
  const hasAllergyError = Object.entries(record?.coverage?.perEndpoint || {}).some(([key, value]) => key.includes('/allergies/') && !value.ok);
  return <>
    <div className="app-shell" inert={sourceId ? '' : undefined}>
      <a href="#main-content" className="skip-link">Skip to patient content</a>
      <Header dfn={dfn} onOpen={onOpen} onRefresh={refresh} busy={profileLoading} />
      <div className="workspace">
        {record ? <Banner record={record} /> : <section className="patient-banner banner-placeholder" aria-label="Patient identity" aria-busy={recordLoading || profileLoading}>
          <h1>{recordLoading || profileLoading ? 'Loading patient chart…' : 'Patient chart unavailable'}</h1><p className="muted">Patient ID {dfn}</p>
        </section>}
        {record && <AllergyStrip rows={sections.allergies} assessment={record.allergies?.assessment} onSource={openSource} error={hasAllergyError} />}
        {!record && <div className="allergy-strip"><strong>Allergies</strong><span className="badge neutral">{recordLoading || profileLoading ? 'Awaiting allergy assessment' : 'Allergy list unavailable'}</span></div>}
        <div className="chart-status" role="status"><span>{profileLoading ? profile ? 'Refreshing profile · previous chart remains visible until updated' : 'Chart records first · profile preparation in progress' : profile ? 'Reconciled patient profile' : 'Chart records only'}</span><span>{updated ? `Updated ${formatDateTime(updated)}` : record?.retrievedAt ? `Chart retrieved ${formatDateTime(record.retrievedAt)}` : ''}</span></div>
        {recordError && !record && <div className="notice error" role="alert"><strong>Chart records could not be loaded.</strong><p>{recordError}</p>{profileLoading && <p>The profile request is still running.</p>}</div>}
        {profileError && <div className="notice error" role="alert"><strong>{profile ? 'Refresh failed. The previous profile is still displayed.' : 'Profile preparation failed. Available chart records remain visible.'}</strong><p>{profileError}</p><button type="button" onClick={refresh} disabled={profileLoading}>Retry from EHR</button></div>}
        <CoverageNotice coverage={record?.coverage} />
        {profileLoading && <Progress progress={progress} />}
        <div className="chart-layout">
          <EpisodeRail episodes={record?.episodes} selected={episodeId} onSelect={selectEpisode} loading={!record && recordLoading} error={recordError} />
          <main id="main-content" className="main-column" tabIndex="-1" ref={mainRef}>
            <div className="view-heading"><h2>{episode ? `Episode ${episode.number}` : 'Patient overview'}</h2><span className="muted">{episode ? 'Facts assigned to this episode' : 'Across the available chart'}</span></div>
            <Findings key={episodeId || 'all'} findings={findings} factsById={factsById} onSource={openSource} ready={!!profile} loading={profileLoading} error={profileError} />
            {episode ? <EpisodeHandover key={`${episode.id}-${revision}-${updated?.getTime() || 0}`} dfn={dfn} episode={episode} profile={profile} loading={profileLoading} factsById={factsById} onSource={openSource} /> : <Handover narrative={profile?.narrative} coverage={profile?.coverage} ai={profile?.ai} factsById={factsById} onSource={openSource} loading={profileLoading} />}
            <Connections key={episodeId || 'all'} links={links} factsById={factsById} onSource={openSource} ready={!!profile} loading={profileLoading} error={profileError} />
            <Sections sections={sections} record={record} episodeId={episodeId} factsById={factsById} onSource={openSource} loading={recordLoading || profileLoading} error={recordError || profileError} />
            <footer className="page-footer">Source chart remains the clinical record. Review all AI-drafted content before clinical use.</footer>
          </main>
        </div>
      </div>
    </div>
    {sourceId && <SourceDrawer fact={factsById.get(sourceId)} record={record} onClose={closeDrawer} openerRef={openerRef} />}
  </>;
}

export default function App() {
  const [dfn, setDfn] = useState(queryPatient);
  useEffect(() => {
    const handlePop = () => setDfn(queryPatient());
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);
  function openPatient(value) {
    const next = value.trim();
    if (!next) return;
    const url = new URL(window.location.href); url.searchParams.set('dfn', next);
    window.history.pushState({}, '', url); setDfn(next);
  }
  if (dfn) return <PatientWorkspace key={dfn} dfn={dfn} onOpen={openPatient} />;
  return <div className="app-shell"><Header dfn="" onOpen={openPatient} busy={false} /><main className="welcome-card card"><p className="eyebrow">A clear view of the patient chart</p><h1>Open a patient profile</h1><p>Enter a patient ID above to review episodes, medications, allergies and a handover linked to its chart sources.</p><p className="muted">No patient is selected.</p></main></div>;
}
