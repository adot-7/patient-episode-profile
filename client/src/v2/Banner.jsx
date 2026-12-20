import React from 'react';
import { clinicalName, titleCase } from './format.js';

export default function Banner({ record }) {
  const patient = record.demographics || {};
  return <section className="patient-banner" aria-label="Patient identity">
    <div><p className="eyebrow">Patient record</p><h1>{titleCase(patient.name) || 'Name not available'}</h1>
      <p className="patient-meta">{patient.age || 'Age not recorded'} · {patient.sex || 'Sex not recorded'} <span className="meta-divider">|</span> <span>UHID <strong>{patient.uhid || record.dfn}</strong></span></p></div>
    <div className="patient-location"><span className="status-label">{clinicalName(patient.status) || 'Status not recorded'}</span><span>{patient.ward || 'Ward not recorded'}</span></div>
  </section>;
}
