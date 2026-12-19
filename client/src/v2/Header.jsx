import React, { useEffect, useState } from 'react';

export default function Header({ dfn, onOpen, onRefresh, busy }) {
  const [input, setInput] = useState(dfn);
  useEffect(() => { setInput(dfn); }, [dfn]);
  return <header className="app-header"><a className="brand" href={import.meta.env.BASE_URL || '/'} aria-label="Patient Profile home"><span className="brand-symbol" aria-hidden="true">+</span><span>Patient Profile</span></a>
    <form className="patient-search" onSubmit={(event) => { event.preventDefault(); const value = input.trim(); if (value) onOpen(value); }}>
      <label htmlFor="patient-id">Patient ID</label><input id="patient-id" name="dfn" value={input} placeholder="Enter patient ID" autoComplete="off" spellCheck="false" required onChange={(event) => setInput(event.target.value)} />
      <button type="submit" className="primary">Open</button>
    </form>
    <button type="button" className="refresh-button" onClick={onRefresh} disabled={!dfn || busy}>{busy ? 'Updating from EHR…' : 'Refresh from EHR'}</button>
  </header>;
}
