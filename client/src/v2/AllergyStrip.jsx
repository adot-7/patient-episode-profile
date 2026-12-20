import React from 'react';
import { clinicalName } from './format.js';

export default function AllergyStrip({ rows = [], assessment, onSource, error }) {
  return <section className="allergy-strip" aria-label="Patient allergies"><strong>Allergies</strong>
    <div className="allergy-chips">{rows.length ? rows.map((row, index) => <button type="button" key={row.id || index}
      className={`allergy-chip ${row.origin === 'note' ? 'note-only' : 'recorded'}`}
      aria-label={`View source for ${clinicalName(row.name || row.allergen)} allergy${row.origin === 'note' ? ', Note only' : ''}`}
      title={row.detail || row.symptoms || 'View allergy source'} onClick={() => onSource(row.factIds?.[0] || row.id)}>
      {clinicalName(row.name || row.allergen)}{row.origin === 'note' && <span className="note-tag">Note only</span>}
    </button>) : <span className="badge neutral">{error ? 'Allergy list unavailable' : assessment === 'nka' ? 'No known allergies' : assessment === 'not-assessed' ? 'Allergies not assessed' : 'No allergy entries returned — assessment not confirmed'}</span>}</div>
  </section>;
}
