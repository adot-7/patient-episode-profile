import { removedProblem } from './diagnosisStatus.js';
// Chooses which facts the model sees for connections and narrative. Large charts
// (hundreds of orders) would otherwise drown the clinically decisive facts.
// Every fact remains available in the result; this only bounds model input.
const ACTIVE = new Set(['ACTIVE', 'HOLD', 'ON HOLD']);

export function salientFacts(facts, findings = [], { limit = 220 } = {}) {
  facts = facts.filter((fact) => !removedProblem(fact));
  const inFindings = new Set(findings.flatMap((finding) => finding.factIds));
  const keep = new Map();
  const add = (fact) => { if (fact && !keep.has(fact.id)) keep.set(fact.id, fact); };
  const byDateDesc = (a, b) => String(b.date || '').localeCompare(String(a.date || ''));

  facts.filter((fact) => fact.category === 'lab_result' && ['high', 'low'].includes(fact.flag)).forEach(add);
  facts.filter((fact) => fact.administration).forEach(add);
  // Note-derived facts first: they are what a colleague would otherwise miss.
  facts.filter((fact) => fact.source?.type === 'note').forEach(add);
  for (const fact of facts) {
    if (inFindings.has(fact.id)) add(fact);
    else if (['episode', 'diagnosis', 'allergy'].includes(fact.category)) add(fact);
  }
  const symptoms = new Map();
  for (const fact of facts.filter((item) => item.category === 'symptom').sort(byDateDesc)) {
    const key = String(fact.name).toLowerCase();
    if (!symptoms.has(key)) symptoms.set(key, fact);
  }
  [...symptoms.values()].slice(0, 25).forEach(add);
  const medications = facts.filter((fact) => fact.category === 'medication' && fact.source?.type !== 'note');
  medications.filter((fact) => ACTIVE.has(String(fact.status).toUpperCase())).forEach(add);
  const medNames = new Map();
  for (const fact of medications.sort(byDateDesc)) {
    const key = String(fact.name).toLowerCase();
    if (!medNames.has(key)) medNames.set(key, fact);
  }
  [...medNames.values()].slice(0, 40).forEach(add);
  // Latest reading per vital per episode, plus the earliest overall, to allow trends.
  const vitals = new Map();
  for (const fact of facts.filter((item) => item.category === 'vital').sort(byDateDesc)) {
    const key = `${String(fact.name).toLowerCase()}|${(fact.episodeIds || [])[0] || ''}`;
    if (!vitals.has(key)) vitals.set(key, fact);
  }
  [...vitals.values()].slice(0, 30).forEach(add);
  return [...keep.values()].slice(0, limit);
}

export function compactFact(fact) {
  return {
    id: fact.id, category: fact.category, name: fact.name,
    ...(fact.generic ? { generic: fact.generic } : {}),
    ...(fact.detail ? { detail: fact.detail } : {}),
    ...(fact.status ? { status: fact.status } : {}),
    ...(fact.nonBcma ? { nonBcma: true } : {}),
    ...(fact.administration ? { counts: fact.counts, lastGiven: fact.lastGiven } : {}),
    ...(fact.category === 'lab_result' ? { value: fact.value, unit: fact.unit, range: fact.range, flag: fact.flag } : {}),
    ...(fact.dateTime ? { dateTime: fact.dateTime } : {}),
    date: fact.date || '', episodes: fact.episodeNumbers || [],
    origin: fact.source?.type === 'note' ? `note: ${fact.noteTitle || 'clinical note'}` : 'record',
    ...(fact.source?.quote ? { quote: fact.source.quote } : {}),
  };
}

// Models sometimes drop the trailing ":category" from a fact id ("nf:123:40" for "nf:123:40:medication").
// Accept that only when exactly one fact id extends it; anything ambiguous or unknown stays unresolved.
export function resolveFactId(id, factMap) {
  const value = String(id ?? '');
  if (factMap.has(value)) return value;
  if (!value) return null;
  let match = null;
  for (const key of factMap.keys()) {
    if (key.startsWith(`${value}:`)) {
      if (match) return null;
      match = key;
    }
  }
  return match;
}
