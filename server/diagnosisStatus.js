export function diagnosisStatus(fact) {
  const status = String(fact.status || '').toUpperCase();
  return status === 'REMOVED' ? 'removed' : ['INACTIVE', 'RESOLVED', 'DENIED'].includes(status) ? 'inactive' : 'active';
}
export function groupedDiagnosisStatus(facts) {
  const statuses = facts.map(diagnosisStatus);
  return statuses.includes('active') ? 'active' : statuses.includes('inactive') ? 'inactive' : 'removed';
}
export const pastProblem = (fact) => fact?.category === 'diagnosis' && diagnosisStatus(fact) !== 'active';
export const removedProblem = (fact) => fact?.category === 'diagnosis' && diagnosisStatus(fact) === 'removed';
