import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Header from './Header.jsx';
import Banner from './Banner.jsx';
import AllergyStrip from './AllergyStrip.jsx';
import EpisodeRail from './EpisodeRail.jsx';
import Findings from './Findings.jsx';
import ClinicalCourse from './Handover.jsx';
import EpisodeCourse from './EpisodeHandover.jsx';
import Connections from './Connections.jsx';
import Sections from './Sections.jsx';
import SourceDrawer from './SourceDrawer.jsx';
import Progress from './Progress.jsx';
import CoverageNotice from './CoverageNotice.jsx';
import usePatient from './usePatient.js';
import { filterFinding, groupFindings, inEpisode, makeFactIndex, recordView, riskItems, sectionView, uniqueConnections } from './data.js';
import useUsage from './useUsage.js';
import { formatDateTime } from './format.js';

const queryPatient = () => new URLSearchParams(window.location.search).get('dfn')?.trim() || '';

export function SectionJumps({ findings = [], links = [], factsById, view, narrative, episode }) {
  const jumps = [
    ['needs-attention', 'Needs attention', groupFindings(findings).groups.length],
    ['connections', 'Connections', uniqueConnections(links, factsById).length],
    ['medications', 'Medications', view.medications.length], ['diagnoses', 'Diagnoses', view.diagnoses.length],
    ['allergies', 'Allergies', view.allergies.length], ['predictive-analysis', 'Predictive analysis', riskItems(narrative).length],
    ['timeline', 'Timeline', view.vitals.length], ...(episode ? [['presentation', 'Presentation & complaints', view.presentation.length]] : []),
    ['results-history', 'Results & history', view.results.length + view.orders.length],
  ];
  return <nav className="section-jumps" aria-label="Jump to record section">{jumps.map(([id, label, count]) => <a key={id} href={`#${id}`}>{label} <span>({count})</span></a>)}</nav>;
}

export function PatientWorkspace({ dfn, onOpen, embedded = false, initialEpisodeId = null, showBanner = true }) {
  const { record, profile, recordError, profileError, recordLoading, profileLoading, progress, updated, refresh, generateOverview, generating, revision, recordRevision } = usePatient(dfn);
  const usage = useUsage(!!profile);
  const [episodeId, setEpisode] = useState(initialEpisodeId);
  const [sourceId, setSource] = useState(null);
  const [episodeDrafts, setEpisodeDrafts] = useState({});
  useEffect(() => setEpisodeDrafts({}), [recordRevision]);
  const openerRef = useRef(null);
  const openSource = useCallback((id) => { openerRef.current = document.activeElement; setSource(id); }, []);
  const closeDrawer = useCallback(() => setSource(null), []);
  const mainRef = useRef(null);
  const activeProfile = episodeId && episodeDrafts[episodeId] ? episodeDrafts[episodeId] : profile;
  const fallback = useMemo(() => recordView(record), [record]);
  const sections = useMemo(() => ({ ...fallback.sections, ...activeProfile?.sections }), [fallback, activeProfile]);
  const factsById = useMemo(() => makeFactIndex(record, activeProfile), [record, activeProfile]);
  const episode = record?.episodes?.find((item) => item.id === episodeId);
  const narrative = episode ? episodeDrafts[episodeId]?.narrative : profile?.narrative;
  useEffect(() => {
    if (record && episodeId && !record.episodes?.some((item) => item.id === episodeId)) setEpisode(null);
  }, [record, episodeId]);
  const findings = useMemo(() => (activeProfile?.findings || []).map((item) => filterFinding(item, episodeId, factsById)).filter(Boolean), [activeProfile, episodeId, factsById]);
  const links = useMemo(() => (activeProfile?.links || []).filter((link) => !episodeId || [link.from, link.to].some((id) => inEpisode(factsById.get(id) || {}, episodeId))), [activeProfile, episodeId, factsById]);
  const view = useMemo(() => sectionView(sections, record, episodeId), [sections, record, episodeId]);
  function selectEpisode(id) { setEpisode(id); mainRef.current?.focus(); }
  const hasAllergyError = Object.entries(record?.coverage?.perEndpoint || {}).some(([key, value]) => key.includes('/allergies/') && !value.ok);
  return <div className="pep-root">
    <div className="app-shell" inert={sourceId ? '' : undefined}>
      {!embedded && <a href="#main-content" className="skip-link">Skip to patient content</a>}
      {embedded ? <div className="embedded-toolbar"><button type="button" className="refresh-button" onClick={refresh} disabled={profileLoading}>{profileLoading ? 'Refreshing…' : 'Refresh from EHR'}</button></div> : <Header dfn={dfn} onOpen={onOpen} onRefresh={refresh} busy={profileLoading} />}
      <div className="workspace">
        {!showBanner ? null : record ? <Banner record={record} /> : <section className="patient-banner banner-placeholder" aria-label="Patient identity" aria-busy={recordLoading || profileLoading}>
          <h1>{recordLoading || profileLoading ? 'Loading patient record…' : 'Patient record unavailable'}</h1><p className="muted">Patient ID {dfn}</p>
        </section>}
        {record && <AllergyStrip rows={sections.allergies} assessment={record.allergies?.assessment} onSource={openSource} error={hasAllergyError} />}
        {!record && <div className="allergy-strip"><strong>Allergies</strong><span className="badge neutral">{recordLoading || profileLoading ? 'Awaiting allergy assessment' : 'Allergy list unavailable'}</span></div>}
        <div className="record-status" role="status"><span>{profileLoading ? profile ? 'Refreshing profile · previous record remains visible until updated' : 'Loading EHR records' : profile ? profile.ai?.requested === false ? 'EHR records · AI has not been requested' : 'Reconciled patient profile' : 'EHR records only'}</span><span>{updated ? `Updated ${formatDateTime(updated)}` : record?.retrievedAt ? `Record retrieved ${formatDateTime(record.retrievedAt)}` : ''}</span></div>
        {recordError && !record && <div className="notice error" role="alert"><strong>EHR records could not be loaded.</strong><p>{recordError}</p>{profileLoading && <p>The profile request is still running.</p>}</div>}
        {profileError && <div className="notice error" role="alert"><strong>{profile ? 'Refresh failed. The previous profile is still displayed.' : 'Profile preparation failed. Available EHR records remain visible.'}</strong><p>{profileError}</p><button type="button" onClick={refresh} disabled={profileLoading}>Retry from EHR</button></div>}
        <CoverageNotice coverage={record?.coverage} />
        {generating && <Progress key={revision} progress={progress} ai={profile?.ai} />}
        <div className="record-layout">
          <EpisodeRail episodes={record?.episodes} record={record} selected={episodeId} onSelect={selectEpisode} loading={!record && recordLoading} error={recordError} />
          <main id="main-content" className="main-column" tabIndex="-1" ref={mainRef}>
            {(record?.episodes || []).map((item) => <div key={`${item.id}-${recordRevision}`} hidden={item.id !== episodeId}>
              <EpisodeCourse usage={usage} dfn={dfn} episode={item} loading={!record} factsById={makeFactIndex(record, episodeDrafts[item.id] || profile)} onSource={openSource} onNarrative={(next) => setEpisodeDrafts((current) => ({ ...current, [item.id]: next }))} />
            </div>)}
            {!episode && <ClinicalCourse usage={usage} narrative={profile?.narrative} episodeCount={record?.episodes?.length || 0} coverage={profile?.coverage} ai={profile?.ai} factsById={factsById} onSource={openSource} loading={profileLoading} onGenerate={generateOverview} />}
            <SectionJumps findings={findings} links={links} factsById={factsById} view={view} narrative={narrative} episode={episode} />
            <Findings key={`findings-${episodeId || 'all'}`} findings={findings} factsById={factsById} onSource={openSource} ready={!!activeProfile} loading={profileLoading} error={profileError} />
            <Connections key={`connections-${episodeId || 'all'}`} links={links} factsById={factsById} onSource={openSource} ready={!!activeProfile} loading={profileLoading} error={profileError} />
            <Sections profile={activeProfile} episodeId={episodeId} key={`sections-${episodeId || 'all'}`} view={view} record={record} narrative={narrative} factsById={factsById} onSource={openSource} loading={recordLoading || profileLoading} error={recordError || profileError} />
            <footer className="page-footer">The EHR remains the clinical record. Review AI-drafted content before clinical use.</footer>
          </main>
        </div>
      </div>
    </div>
    {sourceId && <SourceDrawer fact={factsById.get(sourceId)} record={record} onClose={closeDrawer} openerRef={openerRef} />}
  </div>;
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
  return <div className="pep-root"><div className="app-shell"><Header dfn="" onOpen={openPatient} busy={false} /><main className="welcome-card card"><p className="eyebrow">A clear view of the patient record</p><h1>Open a patient profile</h1><p>Enter a patient ID above to review episodes, medications, allergies and a clinical course linked to its record sources.</p><p className="muted">No patient is selected.</p></main></div></div>;
}
