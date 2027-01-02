const SYNONYMS = new Map([
  ['acetaminophen', 'paracetamol'], ['pcm', 'paracetamol'], ['dolo', 'paracetamol'],
  ['crocin', 'paracetamol'], ['calpol', 'paracetamol'], ['paracetamol', 'paracetamol'],
  ['aspirin', 'aspirin'], ['acetylsalicylic', 'aspirin'],
]);

export function drugKey(name, generic = '') {
  const clean = String(generic || name || '').toLowerCase()
    .replace(/\d+(\.\d+)?\s*(?:mcg|mg|gm|ml|g|%|iu|units?)(?![a-z])/gi, ' ')
    .replace(/\b(?:tab|tabs|tablet|tablets|cap|capsule|inj|injection|syrup|lotion|btl|soap|cream|ointment|drops)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/)[0] || '';
  return SYNONYMS.get(clean) || clean;
}

const ingredientSchema = { type: 'object', additionalProperties: false, required: ['items'], properties: {
  items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'generic'],
    properties: { name: { type: 'string' }, generic: { type: 'string' } } } },
} };

export function createIngredientLookup(llm) {
  const cache = new Map();
  return async (names, client = llm) => {
    if (!llm) return new Map();
    const unique = [...new Set(names.filter(Boolean))].sort();
    if (!unique.length) return new Map();
    const key = JSON.stringify(unique);
    const cached = cache.get(key);
    if (cached && cached.expires > Date.now()) return new Map(cached.items);
    // Large charts carry hundreds of order names; chunk so each response stays well under the output limit.
    const items = new Map();
    for (let start = 0; start < unique.length; start += 60) {
      const chunk = unique.slice(start, start + 60);
      const chunkKey = JSON.stringify(chunk);
      const output = await client.json({ name: 'ingredient_lookup', schema: ingredientSchema, maxTokens: 6000,
        system: 'Map drug names to generic active ingredients using model knowledge. Return an empty generic when uncertain or when the name is not a drug (e.g. a lab test, food, or device). Copy each input name exactly. This mapping is model knowledge, not a clinical fact.',
        prompt: chunkKey, cacheKey: `ingredient-lookup-v2.2:${chunkKey}` });
      if (!Array.isArray(output?.items)) throw new Error('Ingredient lookup returned no items array.');
      for (const item of output.items) {
        if (chunk.includes(item?.name) && typeof item.generic === 'string' && item.generic.trim()) items.set(item.name, item.generic.trim().toLowerCase());
      }
    }
    cache.set(key, { items, expires: Date.now() + 6 * 60 * 60 * 1000 });
    while (cache.size > 500) cache.delete(cache.keys().next().value);
    return new Map(items);
  };
}

function structuredFacts(record, ingredients) {
  const groups = [
    ['diagnoses', 'diagnosis', record.diagnoses], ['problems', 'problem', record.problems],
    ['complaints', 'symptom', record.complaints], ['medications', 'medication', record.medications],
    ['allergies', 'allergy', record.allergies?.items], ['labOrders', 'lab_order', record.labOrders],
    ['radOrders', 'rad_order', record.radOrders], ['vitals', 'vital', record.vitals],
  ];
  const episodes = (record.episodes || []).map((episode) => ({
    id: `episode:${episode.id}`, kind: 'episode', category: 'episode',
    name: `${episode.visitType === 'inpatient' ? 'Inpatient admission' : 'Outpatient visit'}${episode.location ? ` (${episode.location})` : ''}`,
    detail: `Episode ${episode.number}${episode.isCurrent ? ' · current' : ''}`, status: episode.isCurrent ? 'current' : '',
    date: episode.startDate || '', episodeIds: [episode.id], source: { type: 'endpoint', endpoint: '/diagnosis/dash/list', recordId: episode.id },
  }));
  const demographics = record.demographics || {};
  const patient = { id: 'patient', kind: 'patient', category: 'patient', name: 'patient',
    detail: [demographics.age, demographics.sex].filter(Boolean).join(' '), status: demographics.status || '', date: '',
    episodeIds: (record.episodes || []).map((episode) => episode.id), source: { type: 'endpoint', endpoint: '/patientHome/load-demographics', recordId: 'demographics' } };
  return [patient, ...episodes].concat(groups.flatMap(([, kind, items]) => (items || []).map((item) => {
    const name = item.name || item.allergen || '';
    const mapped = ingredients.get(name);
    return { ...item, kind, category: kind === 'problem' ? 'diagnosis' : kind,
      name, detail: item.detail ?? item.sig ?? (kind === 'allergy'
        ? [item.reactionType, item.symptoms, item.observedHistorical].filter(Boolean).join(' · ')
        : kind === 'vital' ? [item.value, item.unit].filter((value) => value !== undefined && value !== '').join(' ') : ''),
      status: item.status || (kind === 'allergy' ? 'present' : ''), date: (item.date || item.startDate || item.dateTime || '').slice(0, 10),
      episodeIds: [...(item.episodeIds || [])], source: item.source,
      ...(mapped ? { generic: mapped, ingredientSource: 'model-knowledge' } : {}) };
  })));
}

const isNote = (fact) => fact.source?.type === 'note';
const keyOf = (fact) => drugKey(fact.name, fact.generic);
const normalName = (name) => String(name || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
function diagnosisMatches(a, b) {
  const left = normalName(a);
  const right = normalName(b);
  if (left === right) return true;
  const tokens = left.match(/\p{L}{4,}/gu) || [];
  const other = new Set(right.match(/\p{L}{4,}/gu) || []);
  return tokens.some((token) => other.has(token));
}

function row(fact) {
  return { ...fact, factIds: [fact.id], sources: [fact.source], origin: isNote(fact) ? 'note' : 'record' };
}

function attach(target, fact) {
  if (target.factIds.includes(fact.id)) return;
  target.factIds.push(fact.id);
  target.sources.push(fact.source);
  target.episodeIds = [...new Set([...target.episodeIds, ...fact.episodeIds])];
  if ((target.origin === 'record' && isNote(fact)) || (target.origin === 'note' && !isNote(fact))) target.origin = 'both';
}

function dateLabel(date) {
  const day = String(date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day))) return 'date not recorded';
  const [year, month, dateOfMonth] = day.split('-');
  return `${Number(dateOfMonth)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(month) - 1]} ${year}`;
}

function eventText(fact) {
  const source = isNote(fact) ? fact.noteTitle || 'clinical note' : fact.source?.endpoint || 'structured record';
  return fact.category === 'allergy'
    ? `Allergy to ${fact.name} documented ${dateLabel(fact.date)} (${source})`
    : `${fact.name}${fact.detail ? ` ${fact.detail}` : ''} ${fact.status || 'ordered'} ${dateLabel(fact.date)} (${source})`;
}

export function reconcile(record, noteFacts = [], { ingredients = new Map() } = {}) {
  const episodeNumbers = new Map((record.episodes || []).map((episode) => [episode.id, episode.number]));
  const facts = [...new Map([...structuredFacts(record, ingredients), ...noteFacts].map((fact) => [fact.id, {
    ...fact, episodeNumbers: (fact.episodeIds || []).map((id) => episodeNumbers.get(id)).filter((number) => number !== undefined),
  }])).values()];
  const sections = { presentation: [], medications: [], allergies: [], diagnoses: [], procedures: [], results: [], plans: [], history: [] };
  const medications = facts.filter((fact) => fact.category === 'medication');
  const allergies = facts.filter((fact) => fact.category === 'allergy' && fact.status.toLowerCase() !== 'denied');
  const diagnoses = facts.filter((fact) => fact.category === 'diagnosis');
  const orders = medications.filter((fact) => !isNote(fact));
  const listedAllergies = allergies.filter((fact) => !isNote(fact));
  const codedDiagnoses = diagnoses.filter((fact) => !isNote(fact));
  for (const fact of orders) sections.medications.push(row(fact));
  for (const fact of medications.filter(isNote)) {
    const matches = sections.medications.filter((item) => keyOf(fact) && keyOf(item) === keyOf(fact));
    if (matches.length) matches.forEach((item) => attach(item, fact));
    else sections.medications.push(row(fact));
  }
  for (const fact of allergies) {
    const existing = sections.allergies.find((item) => keyOf(fact) && keyOf(item) === keyOf(fact));
    if (existing) attach(existing, fact);
    else sections.allergies.push(row(fact));
  }
  for (const fact of diagnoses) {
    const existing = isNote(fact) && sections.diagnoses.find((item) => diagnosisMatches(item.name, fact.name));
    if (existing) attach(existing, fact);
    else sections.diagnoses.push(row(fact));
  }
  const destinations = { assessment: 'results', symptom: 'presentation', procedure: 'procedures', lab_result: 'results', vital: 'results', plan: 'plans', history: 'history' };
  for (const fact of facts.filter((item) => !isNote(item) && item.category === 'symptom')) sections.presentation.push(row(fact));
  for (const fact of facts.filter(isNote)) {
    if (destinations[fact.category]) sections[destinations[fact.category]].push(row(fact));
  }

  const findingsById = new Map();
  function finding(kind, severity, key, title, detail, relevant) {
    const id = `finding:${kind}:${key}`;
    const existing = findingsById.get(id);
    const factIds = [...new Set(relevant.map((fact) => fact.id))];
    if (existing) existing.factIds = [...new Set([...existing.factIds, ...factIds])];
    // subject groups findings about the same drug/allergen/diagnosis so the UI can show one card per subject.
    else findingsById.set(id, { id, kind, severity, subject: String(key || kind), title, detail, factIds });
  }
  for (const fact of allergies.filter(isNote)) {
    if (!listedAllergies.some((allergy) => keyOf(fact) && keyOf(allergy) === keyOf(fact))) {
      finding('allergy-not-on-list', 'high', keyOf(fact), `${fact.name}: allergy in note, absent from allergy list`, eventText(fact), [fact]);
    }
  }
  const allergyKeys = [...new Set(allergies.map(keyOf).filter(Boolean))];
  for (const key of allergyKeys) {
    const reactions = allergies.filter((fact) => keyOf(fact) === key);
    const drugs = medications.filter((fact) => keyOf(fact) === key && !['denied', 'not_given'].includes(fact.status.toLowerCase()));
    if (!drugs.length) continue;
    const events = [...drugs, ...reactions].sort((a, b) =>
      (a.date || '9999').localeCompare(b.date || '9999')
      || (a.noteDateTime || a.date || '').localeCompare(b.noteDateTime || b.date || '')
      || (a.category === 'allergy') - (b.category === 'allergy') || a.id.localeCompare(b.id));
    finding('allergy-medication-conflict', 'high', key, `${key}: medication and allergy both documented`,
      events.map(eventText).join(' · '), events);
  }
  for (const fact of medications.filter(isNote)) {
    if (['given', 'prescribed', 'started', 'continued'].includes(fact.status)
      && !orders.some((order) => keyOf(fact) && keyOf(order) === keyOf(fact))) {
      finding('medication-not-on-orders', 'medium', keyOf(fact), `${fact.name}: medication in note, absent from orders`, eventText(fact), [fact]);
    }
  }
  for (const fact of medications.filter(isNote)) {
    if (!['held', 'stopped', 'not_given'].includes(fact.status)) continue;
    const active = orders.filter((order) => keyOf(fact) && keyOf(order) === keyOf(fact) && String(order.status).toUpperCase() === 'ACTIVE');
    if (active.length) finding('order-status-mismatch', 'high', keyOf(fact), `${fact.name}: order still active, note says ${fact.status.replace('_', ' ')}`,
      `${active.map(eventText).join(' · ')} · ${eventText(fact)}`, [...active, fact]);
  }
  for (const fact of diagnoses.filter(isNote)) {
    if (!codedDiagnoses.some((diagnosis) => diagnosisMatches(fact.name, diagnosis.name))) {
      finding('diagnosis-not-coded', 'medium', normalName(fact.name), `${fact.name}: diagnosis in note, absent from coded diagnoses`, fact.detail || fact.name, [fact]);
    }
  }
  const pending = facts.filter((fact) => !isNote(fact) && ['medication', 'lab_order', 'rad_order'].includes(fact.category)
    && ['UNRELEASED', 'PENDING'].includes(fact.status.toUpperCase()));
  if (pending.length) finding('pending-orders', 'info', 'orders', 'Pending or unreleased orders',
    pending.map((fact) => `${fact.name} (${fact.status})`).join(' · '), pending);
  return { facts, sections, findings: [...findingsById.values()] };
}
