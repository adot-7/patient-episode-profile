import React, { useEffect, useRef, useState } from 'react';
import { draftEpisode } from './api.js';
import Handover from './Handover.jsx';

export default function EpisodeHandover({ dfn, episode, profile, loading, factsById, onSource }) {
  const [narrative, setNarrative] = useState(null);
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState('');
  const controllerRef = useRef(null);
  useEffect(() => () => controllerRef.current?.abort(), []);
  async function draft() {
    controllerRef.current?.abort();
    const controller = new AbortController(); controllerRef.current = controller;
    setDrafting(true); setError('');
    try {
      const result = await draftEpisode(dfn, episode.id, controller.signal);
      if (!controller.signal.aborted) {
        if (!result.headline) throw new Error('The episode draft did not contain a handover. Try again.');
        setNarrative(result);
      }
    } catch (failure) { if (!controller.signal.aborted) setError(failure.message); }
    finally { if (!controller.signal.aborted) setDrafting(false); }
  }
  return <Handover narrative={narrative} coverage={profile?.coverage} ai={profile?.ai} factsById={factsById} onSource={onSource} episode={episode} onDraft={draft} drafting={drafting} error={error} loading={loading} />;
}
