import React, { useEffect, useState } from 'react';

export default function Header({ dfn, onOpen, onRefresh, busy }) {
  const [input, setInput] = useState(dfn);
  useEffect(() => { setInput(dfn); }, [dfn]);
  return <header className="app-header"><a className="brand" href={import.meta.env.BASE_URL || '/'} aria-label="Patient Profile home"><svg className="brand-symbol" viewBox="0 0 22 22" width="22" height="22" aria-hidden="true"><rect x=".5" y=".5" width="21" height="21" rx="2" fill="none" stroke="currentColor" /><path d="M11 5v12M5 11h12" fill="none" stroke="currentColor" strokeWidth="2" /></svg><span>Patient Profile</span></a>
    <form className="patient-search" onSubmit={(event) => { event.preventDefault(); const value = input.trim(); if (value) onOpen(value); }}>
      <label htmlFor="patient-id">Patient ID</label><input id="patient-id" name="dfn" value={input} placeholder="Enter patient ID" autoComplete="off" spellCheck="false" required onChange={(event) => setInput(event.target.value)} />
      <button type="submit" className="primary">Open</button>
    </form>
    <button type="button" className="refresh-button" onClick={onRefresh} disabled={!dfn || busy}>{busy ? 'Updating from EHR…' : 'Refresh from EHR'}</button>
  </header>;
}
