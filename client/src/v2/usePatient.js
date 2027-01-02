import { useCallback, useEffect, useState } from 'react';
import { fetchProfile, fetchRecord } from './api.js';

export default function usePatient(dfn) {
  const [record, setRecord] = useState(null);
  const [profile, setProfile] = useState(null);
  const [recordError, setRecordError] = useState('');
  const [profileError, setProfileError] = useState('');
  const [recordLoading, setRecordLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(true);
  const [progress, setProgress] = useState({ stage: 'fetching-record' });
  const [updated, setUpdated] = useState(null);
  const [request, setRequest] = useState({ revision: 0, recordRevision: 0, ai: false, fresh: false });
  const refresh = useCallback(() => setRequest((current) => ({ revision: current.revision + 1, recordRevision: current.recordRevision + 1,
    ai: profile?.ai?.requested !== false && !!profile, fresh: true })), [profile]);
  const generateOverview = useCallback(() => setRequest((current) => ({ ...current, revision: current.revision + 1, ai: true, fresh: false })), []);

  useEffect(() => {
    const controller = new AbortController();
    fetchRecord(dfn, controller.signal).then((result) => {
      if (!controller.signal.aborted) { setRecord((current) => current || result); setRecordError(''); }
    }).catch((error) => {
      if (!controller.signal.aborted) setRecordError(error.message);
    }).finally(() => { if (!controller.signal.aborted) setRecordLoading(false); });
    return () => controller.abort();
  }, [dfn]);

  useEffect(() => {
    const controller = new AbortController();
    setProfileLoading(true); setProfileError(''); setProgress({ stage: 'fetching-record' });
    fetchProfile(dfn, controller.signal, (next) => {
      if (!controller.signal.aborted && next) setProgress(next);
    }, request.fresh, request.ai).then((result) => {
      if (controller.signal.aborted) return;
      if (!result.record || !result.sections) throw new Error('The profile response did not include EHR records and sections.');
      setProfile(result); setRecord(result.record); setRecordError(''); setUpdated(new Date());
    }).catch((error) => {
      if (!controller.signal.aborted) setProfileError(error.message);
    }).finally(() => { if (!controller.signal.aborted) setProfileLoading(false); });
    return () => controller.abort();
  }, [dfn, request]);

  return { record, profile, recordError, profileError, recordLoading, profileLoading,
    generating: profileLoading && request.ai, progress, updated, refresh, generateOverview, revision: request.revision, recordRevision: request.recordRevision };
}
