import { extractBackgroundHistory, factsFromNotes, mergeFacts } from './sansys.js';

const DEMO_DFN = 'DEMO-INPATIENT';
const demoEpisodes = [
  { id: 'demo-ip-001', label: '05 MAR, 2026 08:15 - DEMO MEDICAL ICU', visitType: 'inpatient', startDate: '2026-03-05', startDateTime: '2026-03-05T08:15', startPrecision: 'minute', dateFrom: '2026-03-05', dateTo: '2026-03-11', admissionId: 'demo-ip-001', admissionIen: 'demo-ip-001' },
  { id: 'demo-ip-002', label: '12 MAR, 2026 09:30 - DEMO MEDICAL WARD', visitType: 'inpatient', startDate: '2026-03-12', startDateTime: '2026-03-12T09:30', startPrecision: 'minute', dateFrom: '2026-03-12', dateTo: '', admissionId: 'demo-ip-002', admissionIen: 'demo-ip-002' },
  { id: 'demo-op-003', label: '25 MAR, 2026 10:00 - DEMO RESPIRATORY CLINIC', visitType: 'outpatient', startDate: '2026-03-25', startDateTime: '2026-03-25T10:00', startPrecision: 'minute', dateFrom: '2026-03-25', dateTo: '', admissionId: 'demo-op-003', admissionIen: 'demo-op-003' },
];

function provenance(endpoint, recordId) {
  return [{ sourceType: 'sansys-endpoint', endpoint, recordId: String(recordId), needsVerification: false }];
}

function note(noteIen, title, dateOfEntry, content, author = 'Synthetic demo record', patientObjects = {}) {
  return {
    noteIen, title, dateOfEntry, author, status: 'COMPLETED', content,
    episodeId: '', patientObjects,
    provenance: [{ sourceType: 'clinical-note', endpoint: `/clinical-notes/view/${noteIen}`, path: 'data.content', noteIen, noteTitle: title, noteDate: dateOfEntry }],
    needsVerification: false,
  };
}

const fixtureRecords = [
  {
    diagnoses: [
      { diagnosis: 'Community-acquired pneumonia', isPrimary: true, type: 'Primary', dateEntered: '2026-03-05 09:10', provenance: provenance('/diagnosis/dash/list', 'DEMO-DX-1') },
      { diagnosis: 'Asthma', isPrimary: false, type: 'Secondary', dateEntered: '2026-03-05 09:10', provenance: provenance('/diagnosis/dash/list', 'DEMO-DX-2') },
    ],
    problems: [{ problem: 'Asthma', status: 'ACTIVE', dateOnset: '2020-04-12', provenance: provenance('/problems/dash-list', 'DEMO-PR-1') }],
    complaints: [{ name: 'Fever', type: 'Chief Complaint', remark: 'Fever and productive cough for three days', date: '2026-03-05 08:15', provenance: provenance('/chiefcomplaint/dash-list', 'DEMO-CC-1') }],
    medications: [
      { medication: 'CEFTRIAXONE 1G INJECTION', status: 'UNRELEASED', schedule: 'Once daily', route: 'IV', startDate: '2026-03-05 11:00', stopDate: '2026-03-05 11:00', indication: 'Community-acquired pneumonia', provenance: provenance('/med/list', 'DEMO-MED-1') },
      { medication: 'PARACETAMOL 500MG TABLET', status: 'COMPLETED', schedule: 'As needed', route: 'Oral', startDate: '2026-03-05 12:00', stopDate: '2026-03-08 09:00', provenance: provenance('/med/list', 'DEMO-MED-2') },
    ],
    labOrders: [{ name: 'CBC', orderDateTime: '2026-03-05 09:20', resultDateTime: '2026-03-05 10:15', status: 'COMPLETED', isResultAvailable: true, results: [
      { name: 'White blood cell count', value: '15.2', unit: '10^9/L', dateTime: '2026-03-05 10:15', flag: 'HIGH' },
      { name: 'White blood cell count', value: '9.4', unit: '10^9/L', dateTime: '2026-03-08 08:30' },
    ], provenance: provenance('/lab/list', 'DEMO-LAB-1') }],
    radOrders: [{ procedure: 'Chest X-ray', dateTime: '2026-03-05 09:40', status: 'COMPLETED', imagingType: 'Radiograph', provenance: provenance('/rad/cpoe-list', 'DEMO-RAD-1') }],
    vitals: [
      { dateTime: '2026-03-05 08:20', measurements: [{ name: 'Oxygen saturation', value: '91', unit: '%' }, { name: 'Temperature', value: '38.2', unit: '°C' }], provenance: provenance('/vitals/dash/load', 'DEMO-VITAL-1') },
      { dateTime: '2026-03-08 08:15', measurements: [{ name: 'Oxygen saturation', value: '96', unit: '%' }, { name: 'Temperature', value: '37.1', unit: '°C' }], provenance: provenance('/vitals/dash/load', 'DEMO-VITAL-2') },
    ],
    notes: [
      note('DEMO-NOTE-101', 'Synthetic admission assessment', '2026-03-05 09:00', [
        'History of present illness: Fever and productive cough for three days.',
        'Assessment: Oxygen saturation 91% on room air; community-acquired pneumonia recorded.',
        'Smoking history: Former smoker; quit in 2018.',
      ]),
      note('DEMO-NOTE-102', 'Synthetic nursing medication note', '2026-03-05 12:05', [
        'Medication administration: CEFTRIAXONE NOT ADMINISTERED; prescriber approval was pending at 12:00.',
        'Assessment: Medication order status alone does not document administration.',
      ]),
      note('DEMO-NOTE-103', 'Synthetic progress note', '2026-03-08 09:00', [
        'Course: Oxygen saturation 96% on room air was recorded on 2026-03-08.',
        'Plan: Reassess respiratory symptoms at the next visit.',
      ]),
    ],
    backgroundHistory: [],
  },
  {
    diagnoses: [
      { diagnosis: 'Acute hypoxemia', isPrimary: true, type: 'Primary', dateEntered: '2026-03-12 10:10', provenance: provenance('/diagnosis/dash/list', 'DEMO-DX-3') },
      { diagnosis: 'Community-acquired pneumonia', isPrimary: false, type: 'Secondary', dateEntered: '2026-03-12 10:10', provenance: provenance('/diagnosis/dash/list', 'DEMO-DX-4') },
    ],
    problems: [{ problem: 'Asthma', status: 'ACTIVE', dateOnset: '2020-04-12', provenance: provenance('/problems/dash-list', 'DEMO-PR-2') }],
    complaints: [{ name: 'Shortness of breath', type: 'Chief Complaint', remark: 'Returned with increased shortness of breath', date: '2026-03-12 09:30', provenance: provenance('/chiefcomplaint/dash-list', 'DEMO-CC-2') }],
    medications: [
      { medication: 'PREDNISOLONE 20MG TABLET', status: 'PENDING', schedule: 'Once daily', route: 'Oral', startDate: '2026-03-12 11:00', indication: 'Acute hypoxemia', provenance: provenance('/med/list', 'DEMO-MED-3') },
      { medication: 'SALBUTAMOL INHALER', status: 'ACTIVE', schedule: 'As needed', route: 'Inhaled', startDate: '2026-03-12 11:30', indication: '', provenance: provenance('/med/list', 'DEMO-MED-4') },
    ],
    labOrders: [{ name: 'CBC', orderDateTime: '2026-03-12 10:30', resultDateTime: '2026-03-12 11:15', status: 'COMPLETED', isResultAvailable: true, results: [
      { name: 'White blood cell count', value: '8.1', unit: '10^9/L', dateTime: '2026-03-12 11:15' },
    ], provenance: provenance('/lab/list', 'DEMO-LAB-2') }],
    radOrders: [{ procedure: 'Chest X-ray', dateTime: '2026-03-12 10:20', status: 'ORDERED', imagingType: 'Radiograph', provenance: provenance('/rad/cpoe-list', 'DEMO-RAD-2') }],
    vitals: [{ dateTime: '2026-03-12 09:45', measurements: [{ name: 'Oxygen saturation', value: '93', unit: '%' }, { name: 'Pulse', value: '104', unit: '/min' }], provenance: provenance('/vitals/dash/load', 'DEMO-VITAL-3') }],
    notes: [
      note('DEMO-NOTE-201', 'Synthetic return-visit assessment', '2026-03-12 10:15', [
        'Chief complaint: Chest tightness',
        'Diagnosis: Bronchospasm.',
        'Assessment: Returned with shortness of breath; acute hypoxemia recorded.',
        'Recorded history: Prior visit for community-acquired pneumonia on 2026-03-05.',
      ], 'Synthetic demo record', { diagnoses: [{ diagnosis: 'Bronchospasm', isPrimary: false, type: 'Clinical note diagnosis', dateEntered: '2026-03-12 10:15' }] }),
      note('DEMO-NOTE-202', 'Synthetic medication status note', '2026-03-12 12:00', [
        'Plan: Prednisolone order is PENDING; the record does not confirm administration.',
        'Plan: Follow respiratory symptoms and oxygen saturation.',
      ]),
    ],
    backgroundHistory: [],
  },
  {
    diagnoses: [{ diagnosis: 'Pneumonia follow-up', isPrimary: false, type: 'Follow-up', dateEntered: '2026-03-25 10:20', provenance: provenance('/diagnosis/dash/list', 'DEMO-DX-5') }],
    problems: [{ problem: 'Asthma', status: 'ACTIVE', dateOnset: '2020-04-12', provenance: provenance('/problems/dash-list', 'DEMO-PR-3') }],
    complaints: [{ name: 'Cough', type: 'Chief Complaint', remark: 'Cough improved per patient', date: '2026-03-25 10:00', provenance: provenance('/chiefcomplaint/dash-list', 'DEMO-CC-3') }],
    medications: [{ medication: 'AMOXICILLIN/CLAVULANATE 875MG TABLET', status: 'COMPLETED', schedule: 'Twice daily', route: 'Oral', startDate: '2026-03-25 11:00', stopDate: '2026-04-01 11:00', indication: '', provenance: provenance('/med/list', 'DEMO-MED-5') }],
    labOrders: [{ name: 'CBC', orderDateTime: '2026-03-25 10:35', resultDateTime: '2026-03-25 11:05', status: 'COMPLETED', isResultAvailable: true, results: [
      { name: 'White blood cell count', value: '7.2', unit: '10^9/L', dateTime: '2026-03-25 11:05' },
    ], provenance: provenance('/lab/list', 'DEMO-LAB-3') }],
    radOrders: [],
    vitals: [{ dateTime: '2026-03-25 10:05', measurements: [{ name: 'Oxygen saturation', value: '97', unit: '%' }, { name: 'Temperature', value: '36.9', unit: '°C' }], provenance: provenance('/vitals/dash/load', 'DEMO-VITAL-4') }],
    notes: [note('DEMO-NOTE-301', 'Synthetic outpatient follow-up', '2026-03-25 10:25', [
      'Follow-up: Cough and fever improved per patient.',
      'Assessment: Oxygen saturation 97% on room air was recorded.',
      'Smoking history: Former smoker; quit in 2018.',
    ])],
    backgroundHistory: [],
  },
];

export function isDemoPatientDfn(dfn) {
  return String(dfn || '').trim().toUpperCase() === DEMO_DFN;
}

export function demoPatientShell(requestedEpisodeId = '') {
  const episodes = structuredClone(demoEpisodes);
  const episodeId = episodes.some((episode) => episode.id === requestedEpisodeId) ? requestedEpisodeId : episodes[1].id;
  return {
    dfn: DEMO_DFN,
    demographics: { firstName: 'DEMO', lastName: 'PATIENT', age: '58', sex: 'F', dob: '1968-01-01', uhid: 'SYNTHETIC-001', ipNo: 'SYN-IP-001', primaryPhysician: 'Synthetic clinician', syntheticDemo: true },
    allergies: { status: 'Known allergy record', items: [{ allergy: 'Sulfonamide antibiotics', reaction: 'Rash', symptoms: 'Itching', date: '2024-05-01', provenance: provenance('/allergies/dashboard-list', 'DEMO-ALLERGY-1') }] },
    episodes,
    episodeId,
    episode: structuredClone(episodes.find((episode) => episode.id === episodeId)),
    notes: [], complaints: [], diagnoses: [], problems: [], medications: [], activeMedications: [], dischargeMedications: [], labOrders: [], radOrders: [], vitals: [],
  };
}

export function demoEpisodePatient(requestedEpisodeId, options = {}) {
  const index = demoEpisodes.findIndex((episode) => episode.id === requestedEpisodeId);
  if (index < 0) throw Object.assign(new Error(`Synthetic demo visit ${requestedEpisodeId} was not found.`), { status: 404 });
  const episode = structuredClone(demoEpisodes[index]);
  const source = fixtureRecords[index];
  const headers = structuredClone(source.notes).map((item) => ({ ...item, episodeId: episode.id }));
  const requested = options.noteDetailLimit === 'all' ? headers.length : Math.max(0, Math.min(headers.length, Number(options.noteDetailLimit ?? 0) || 0));
  const notes = headers.map((item, noteIndex) => ({ ...item, content: options.includeNoteDetails !== false && noteIndex < requested ? item.content : [], patientObjects: options.includeNoteDetails !== false && noteIndex < requested ? item.patientObjects : {}, detailStatus: options.includeNoteDetails === false ? 'not-requested' : noteIndex < requested ? 'loaded' : 'not-requested' }));
  options.onProgress?.({ stage: 'retrieving-notes', episodeId: episode.id, completed: requested, total: requested });
  const medications = structuredClone(source.medications).map((item) => ({ ...item, needsVerification: false }));
  const noteFacts = factsFromNotes(notes);
  const labOrders = structuredClone(source.labOrders);
  const allergies = structuredClone(demoPatientShell().allergies);
  const noteCoverage = {
    returnedHeaders: headers.length, headerLimit: headers.length, sourceReportedTotal: headers.length, fetchedHeaderEntries: headers.length,
    filteredOutHeaders: 0, indexComplete: true, stopReason: 'exhausted', headersMayBeTruncated: false,
    scope: 'Synthetic demonstration fixture; not a real patient or EHR response.', retrievedAt: new Date().toISOString(),
    detailLimit: options.noteDetailLimit ?? 0, attemptedDetails: requested,
    loadedDetails: notes.filter((item) => item.detailStatus === 'loaded').length, emptyDetails: 0, failedDetails: 0, failedNoteIds: [],
    retrievalComplete: options.includeNoteDetails === false ? headers.length === 0 : true,
  };
  return structuredClone({
    dfn: DEMO_DFN,
    demographics: demoPatientShell().demographics,
    episodeId: episode.id,
    episode,
    notes,
    noteCoverage,
    diagnoses: mergeFacts(structuredClone(source.diagnoses), noteFacts.diagnoses, 'diagnoses'),
    problems: structuredClone(source.problems),
    complaints: mergeFacts(structuredClone(source.complaints), noteFacts.complaints, 'complaints'),
    medications,
    unassignedMedicationOrders: [],
    medicationCoverage: { returnedOrders: medications.length, matchedDatedWindow: medications.length, undatedOrders: 0, excludedOutsideWindow: 0, unassignedOrders: 0, laterOrdersOnOpenVisit: 0, openEndedWindow: !episode.dateTo, visitType: episode.visitType, association: 'Synthetic demo fixture; medication rows are orders, not confirmed administration.' },
    activeMedications: medications.filter((item) => item.status === 'ACTIVE'),
    dischargeMedications: [],
    allergies,
    labOrders,
    radOrders: structuredClone(source.radOrders),
    vitals: structuredClone(source.vitals),
    backgroundHistory: extractBackgroundHistory(notes),
  });
}
