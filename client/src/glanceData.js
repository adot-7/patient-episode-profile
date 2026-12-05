import { compareEpisodes } from '../../shared/episodes.js';
import { buildPatientProfile, compareDateValues } from './profileData.js';

export function clinicianGlance(records) {
  const visits = [...(records || [])].filter((record) => record.patient).sort((a, b) => compareEpisodes(a.patient.episode, b.patient.episode));
  const latest = visits.at(-1)?.patient;
  const presentations = visits.flatMap(({ patient }) => (patient.complaints || []).map((complaint) => ({ ...complaint, episodeId: patient.episodeId })))
    .sort((a, b) => compareDateValues(b.date, a.date)).slice(0, 5);
  const profile = buildPatientProfile(visits);
  const labs = profile.labReadings.slice().sort((a, b) => compareDateValues(b.dateTime, a.dateTime));
  const labNames = new Set();
  const recentLabs = labs.filter((reading) => {
    const key = `${reading.name}|${reading.unit}`;
    if (labNames.has(key)) return false;
    labNames.add(key);
    return true;
  }).slice(0, 2);
  const vitals = profile.vitalReadings.slice().sort((a, b) => compareDateValues(b.dateTime, a.dateTime));
  const latestOxygen = vitals.find((reading) => /oxygen saturation/i.test(reading.name)) || vitals[0];
  const reviewOrders = visits.flatMap(({ patient }) => (patient.medications || []).filter((order) => /^(pending|unreleased|hold|on hold)$/i.test(String(order.status || ''))).map((order) => ({ ...order, episodeId: patient.episodeId })))
    .sort((a, b) => compareDateValues(b.startDate, a.startDate)).slice(0, 2);
  return { latest, presentations, recentLabs, latestOxygen, reviewOrders };
}
