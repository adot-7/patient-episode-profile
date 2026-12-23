import React, { useMemo } from 'react';
import { PatientWorkspace } from './App.jsx';
import { configureApi } from './api.js';
import './styles.css';

/**
 * Embeddable Patient Profile, for hosting inside another React app (the EHR).
 *
 *   <PatientProfile dfn="PAT123456" episodeId="1-9013" apiBaseUrl="/api/patient-profile" />
 *
 * dfn          patient ID (required). Changing it loads a new patient.
 * episodeId    optional episode to open first; omitted = all-episodes overview.
 * apiBaseUrl   where the profile backend's /api is reachable from the browser
 *              (normally the EHR's proxy path). Default: same-origin '/api'.
 * getHeaders   optional (sync or async) function returning extra request headers, e.g. auth.
 * showBanner   show our patient name/age banner (default false when embedded: the EHR has its own).
 * stickyTop    pixels of fixed EHR header above the page, so our sticky allergy strip sits below it.
 */
export default function PatientProfile({ dfn, episodeId = null, apiBaseUrl, getHeaders, credentials, showBanner = false, stickyTop = 0 }) {
  // Configure before the workspace's first request (its effects run after this render).
  useMemo(() => configureApi({ baseUrl: apiBaseUrl, getHeaders, credentials }), [apiBaseUrl, getHeaders, credentials]);
  if (!dfn) return <div className="pep-root"><p className="empty-state">No patient selected.</p></div>;
  return <div className="pep-embedded" style={{ '--pep-sticky-top': `${stickyTop}px` }}>
    <PatientWorkspace key={`${dfn}:${episodeId || ''}`} dfn={dfn} embedded initialEpisodeId={episodeId} showBanner={showBanner} />
  </div>;
}
