import React, { useEffect, useRef, useState } from 'react';
import { draftEpisode } from './api.js';
import ClinicalCourse from './Handover.jsx';
import Progress from './Progress.jsx';

export default function EpisodeCourse({ dfn, episode, loading, factsById, onSource, onNarrative, usage }) {
  const [result, setResult] = useState(null);
  const [drafting, setDrafting] = useState(false);
  const [progress, setProgress] = useState({ stage: 'fetching-record' });
  const [error, setError] = useState('');
  const controllerRef = useRef(null);
  useEffect(() => () => controllerRef.current?.abort(), []);
  async function draft() {
    controllerRef.current?.abort();
    const controller = new AbortController(); controllerRef.current = controller;
    setDrafting(true); setError(''); setProgress({ stage: 'fetching-record' });
    try {
      const next = await draftEpisode(dfn, episode.id, controller.signal, (value) => {
        if (!controller.signal.aborted && value) setProgress(value);
      });
      if (!controller.signal.aborted) {
        if (!next.narrative?.headline) throw new Error('The episode draft did not contain a clinical course. Try again.');
        setResult(next); onNarrative(next);
      }
    } catch (failure) { if (!controller.signal.aborted) setError(failure.message); }
    finally { if (!controller.signal.aborted) setDrafting(false); }
  }
  return <>
    <ClinicalCourse usage={usage} narrative={result?.narrative} coverage={result?.coverage} ai={result?.ai || { requested: false }} factsById={factsById} onSource={onSource} episode={episode} onDraft={draft} drafting={drafting} error={error} loading={loading} />
    {drafting && <Progress progress={progress} ai={result?.ai} episode />}
  </>;
}
